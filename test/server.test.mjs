import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter, createServer } from '../server.mjs';

const config = {
  NODE_ENV: 'test', INVESTOR_DEMO_ACCESS_CODE: 'local-test-code',
  INVESTOR_SESSION_SECRET: 'test-secret-with-more-than-thirty-two-bytes',
  CORE_API_URL: 'http://core.test', INVESTOR_DEMO_API_KEY: 'server-only-test-token',
};
const coreReply = {
  category: 'A', response: 'A source-grounded answer.', llm_invoked: true, icr: 0.8,
  evidence: [{ source_doc: 'approved-c01', source_locators: [{ locator_id: 'approved-loc-1', locator_type: 'paragraph', locator_value: 'paragraph-2', source_version: 'v1', excerpt_hash: 'private-hash' }], content: 'PRIVATE CHUNK', source_type: 'personal', metadata: { source_id: 'approved-c01', source_version: 'v1', title: 'Approved account', chapter_or_section: 'Chapter 2', sensitivity_level: 'private', provenance: 'secret provenance' } }],
  trace: { query_vector: [0.1, 0.2], private_diagnostic: 'not public' },
};

async function setup(fetchImpl = async () => Response.json(coreReply), configOverrides = {}, options = {}) {
  const server = createServer({ ...config, ...configOverrides }, fetchImpl, options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const close = () => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  const login = async () => {
    const res = await fetch(`${origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessCode: config.INVESTOR_DEMO_ACCESS_CODE }) });
    return { response: res, cookie: res.headers.get('set-cookie').split(';')[0] };
  };
  return { origin, close, login };
}

test('proxies the selected demo, keeps the core key server-side, and filters public output', async (t) => {
  let captured;
  const app = await setup(async (url, init) => { captured = { url, ...init }; return Response.json(coreReply); });
  t.after(app.close);
  const { cookie } = await app.login();
  const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'music_producer', question: 'Explain the process.' }) });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  assert.equal(captured.url, 'http://core.test/investor-demo/query');
  assert.equal(captured.headers.authorization, 'Bearer server-only-test-token');
  assert.equal(captured.headers['x-request-id'], res.headers.get('x-request-id'));
  assert.equal(captured.body, JSON.stringify({ demo_id: 'music_producer', query: 'Explain the process.' }));
  assert.match(body.turnId, /^[A-Za-z0-9_-]{24}$/);
  const { turnId, ...publicBody } = body;
  assert.deepEqual(publicBody, { answer: 'A source-grounded answer.', category: 'A', llmInvoked: true, status: 'answered', generation: 'invoked', sources: [{ source: 'approved-c01', title: 'Approved account', section: 'Chapter 2', language: null, version: 'v1', locators: [{ id: 'approved-loc-1', type: 'paragraph', value: 'paragraph-2' }] }], media: { status: 'unavailable', reason: 'provider_not_configured' } });
  assert.equal(JSON.stringify(body).includes('PRIVATE CHUNK'), false);
  assert.equal(JSON.stringify(body).includes('secret provenance'), false);
  assert.equal(JSON.stringify(body).includes('private_diagnostic'), false);
  assert.equal(JSON.stringify(body).includes('server-only-test-token'), false);
});

test('requires a valid session and rejects invalid demos and extra fields', async (t) => {
  let called = 0;
  const app = await setup(async () => { called++; return Response.json(coreReply); });
  t.after(app.close);
  const noSession = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'Question?' }) });
  assert.equal(noSession.status, 401);
  const { cookie } = await app.login();
  for (const body of [
    { demoId: 'invented', question: 'Question?' },
    { demoId: 'cristian', question: 'Question?', corpusId: 'producer-corpus' },
    { demoId: 'cristian', question: 'Question?', sourceDoc: 'private-source' },
    { demoId: 'cristian', question: '  ' },
  ]) {
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(res.status, 400);
  }
  assert.equal(called, 0);
});

test('rejects malformed, oversized, and overlong app requests', async (t) => {
  const app = await setup(); t.after(app.close);
  const malformed = await fetch(`${app.origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{broken' });
  assert.equal(malformed.status, 400);
  const oversized = await fetch(`${app.origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessCode: 'x'.repeat(9_000) }) });
  assert.equal(oversized.status, 413);
  const { cookie } = await app.login();
  const overlong = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'q'.repeat(4_001) }) });
  assert.equal(overlong.status, 400);
});

test('preserves core insufficient-evidence status and source references', async (t) => {
  const app = await setup(async () => Response.json({ ...coreReply, category: 'C', llm_invoked: false, response: 'There is not enough evidence.' }));
  t.after(app.close);
  const { cookie } = await app.login();
  const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'Unsupported question?' }) });
  const body = await res.json();
  assert.match(body.turnId, /^[A-Za-z0-9_-]{24}$/);
  const { turnId, ...publicBody } = body;
  assert.deepEqual(publicBody, {
    answer: 'There is not enough evidence.', category: 'C', llmInvoked: false, status: 'insufficient', generation: 'not_invoked',
    sources: [{ source: 'approved-c01', title: 'Approved account', section: 'Chapter 2', language: null, version: 'v1', locators: [{ id: 'approved-loc-1', type: 'paragraph', value: 'paragraph-2' }] }],
    media: { status: 'unavailable', reason: 'provider_not_configured' },
  });
});

test('proxies synthetic avatar turns for all four identities without exposing corpus selection', async (t) => {
  for (const identityRef of ['cristian', 'karen_neumann', 'demian_muller', 'marcela_thais']) {
    let captured;
    const reply = {
      identity_ref: identityRef,
      category: 'A',
      response: 'Core approved synthetic response.',
      llm_invoked: true,
      corpus_id: `private-${identityRef}-corpus`,
      media: { status: 'synthetic_completed', tts_calls: 1, renderer_calls: 1, audio_chunks: 2, video_frames: 2 },
    };
    const app = await setup(async (url, init) => { captured = { url, ...init }; return Response.json(reply); });
    t.after(app.close);
    const { cookie } = await app.login();
    const res = await fetch(`${app.origin}/api/avatar/synthetic/query`, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ identityRef, question: 'Synthetic question?' }),
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(captured.url, 'http://core.test/avatar/synthetic/query');
    assert.equal(captured.headers.authorization, 'Bearer server-only-test-token');
    assert.equal(captured.body, JSON.stringify({ identity_ref: identityRef, query: 'Synthetic question?' }));
    assert.equal(body.identity, identityRef);
    assert.equal(body.answer, 'Core approved synthetic response.');
    assert.equal('corpus_id' in body, false);
    assert.equal(body.media.tts_calls, 1);
  }
});

test('synthetic avatar proxy rejects invalid identities and category C media calls', async (t) => {
  let calls = 0;
  const app = await setup(async () => {
    calls++;
    return Response.json({
      identity_ref: 'cristian', category: 'C', response: 'Insufficient evidence.', llm_invoked: false,
      media: { status: 'suppressed', tts_calls: 0, renderer_calls: 1, audio_chunks: 0, video_frames: 0 },
    });
  });
  t.after(app.close);
  const { cookie } = await app.login();
  const invalid = await fetch(`${app.origin}/api/avatar/synthetic/query`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'unknown', question: 'Question?' }),
  });
  assert.equal(invalid.status, 400);
  assert.equal(calls, 0);
  const rejected = await fetch(`${app.origin}/api/avatar/synthetic/query`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Question?' }),
  });
  assert.equal(rejected.status, 502);
  assert.equal(calls, 1);
});

test('maps core authentication, timeout, and unavailable states to safe errors', async (t) => {
  for (const [fetchImpl, status, code] of [
    [async () => new Response('', { status: 401 }), 502, 'core_authentication_failed'],
    [async () => { const e = new Error('timeout'); e.name = 'TimeoutError'; throw e; }, 504, 'core_timeout'],
    [async () => { throw new Error('network detail'); }, 502, 'core_unavailable'],
  ]) {
    const app = await setup(fetchImpl); t.after(app.close);
    const { cookie } = await app.login();
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'Question?' }) });
    const raw = await res.text(); const body = JSON.parse(raw); assert.equal(res.status, status); assert.equal(body.error.code, code); assert.equal(raw.includes('network detail'), false);
  }
});

test('rejects malformed core response categories and evidence safely', async (t) => {
  for (const response of [
    { ...coreReply, category: 'Z' },
    { ...coreReply, category: 'C' },
    { ...coreReply, category: 'A', llm_invoked: false },
    { ...coreReply, evidence: null },
    { ...coreReply, evidence: [null] },
  ]) {
    const app = await setup(async () => Response.json(response)); t.after(app.close);
    const { cookie } = await app.login();
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'Question?' }) });
    const body = await res.json();
    assert.equal(res.status, 502);
    assert.equal(body.error.code, 'invalid_core_response');
  }
});

test('rejects incorrect access codes and missing production configuration', async (t) => {
  const app = await setup(); t.after(app.close);
  const wrong = await fetch(`${app.origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessCode: 'wrong' }) });
  assert.equal(wrong.status, 401);
  const unconfigured = createServer({}); await new Promise((resolve) => unconfigured.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise((resolve) => unconfigured.close(resolve)));
  const res = await fetch(`http://127.0.0.1:${unconfigured.address().port}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessCode: 'anything' }) });
  assert.equal(res.status, 503);
});

test('keeps signed session cookie flags and revokes it at logout', async (t) => {
  const app = await setup(undefined, { NODE_ENV: 'production' }); t.after(app.close);
  const { response, cookie } = await app.login();
  const setCookie = response.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Secure/);
  const before = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'Question?' }) });
  assert.equal(before.status, 200);
  const logout = await fetch(`${app.origin}/api/session/end`, { method: 'POST', headers: { cookie } });
  assert.equal(logout.status, 204);
  const after = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'Question?' }) });
  assert.equal(after.status, 401);
});

test('throttles repeated invalid access-code attempts with one safe JSON error', async (t) => {
  const app = await setup(undefined, { INVESTOR_SESSION_RATE_LIMIT: '3', INVESTOR_SESSION_RATE_WINDOW_MS: '60000' });
  t.after(app.close);
  for (let i = 0; i < 3; i++) {
    const attempt = await fetch(`${app.origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessCode: `wrong-${i}` }) });
    assert.equal(attempt.status, 401);
    assert.deepEqual(await attempt.json(), { error: { code: 'invalid_access_code', message: 'That access code is not valid.' } });
  }
  const throttled = await fetch(`${app.origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessCode: config.INVESTOR_DEMO_ACCESS_CODE }) });
  assert.equal(throttled.status, 429);
  const errorBody = await throttled.json();
  assert.deepEqual(errorBody, { error: { code: 'rate_limited', message: 'Too many sign-in attempts. Please wait before trying again.' } });
  assert.equal(throttled.headers.get('set-cookie'), null);
  assert.equal(JSON.stringify(errorBody).includes(config.INVESTOR_DEMO_ACCESS_CODE), false);
});

test('login attempt limiter recovers at window expiry using an injected clock', async (t) => {
  let time = 1_000;
  const app = await setup(undefined, { INVESTOR_SESSION_RATE_LIMIT: '2', INVESTOR_SESSION_RATE_WINDOW_MS: '5000' }, { now: () => time });
  t.after(app.close);
  const attempt = async (accessCode) => fetch(`${app.origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessCode }) });
  assert.equal((await attempt('wrong')).status, 401);
  assert.equal((await attempt('wrong')).status, 401);
  assert.equal((await attempt('wrong')).status, 429);
  time += 5_000;
  assert.equal((await attempt('wrong')).status, 401);
});

test('login and query limiters remain independent', async (t) => {
  const app = await setup(undefined, { INVESTOR_SESSION_RATE_LIMIT: '2', INVESTOR_SESSION_RATE_WINDOW_MS: '60000' });
  t.after(app.close);
  const { cookie } = await app.login(); // One login attempt.
  for (let i = 0; i < 24; i++) {
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: `Question ${i}?` }) });
    assert.equal(res.status, 200);
  }
  const queryLimited = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'One more question?' }) });
  assert.equal(queryLimited.status, 429);
  const loginStillAllowed = await fetch(`${app.origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessCode: 'wrong' }) });
  assert.equal(loginStillAllowed.status, 401);
});

test('rate limiter accepts a later attempt when its injected window has elapsed', () => {
  let time = 50;
  const allow = createRateLimiter({ limit: 1, windowMs: 100, now: () => time });
  assert.equal(allow('client-a'), true);
  assert.equal(allow('client-a'), false);
  time = 150;
  assert.equal(allow('client-a'), true);
  assert.equal(allow('client-b'), true);
});

test('serves the responsive interface with a restrictive content policy', async (t) => {
  const app = await setup(); t.after(app.close);
  const page = await fetch(app.origin);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(html, /Cristián Núñez/);
  assert.match(html, /Music producer/);
  assert.match(html, /NOT A LIKENESS/);
  assert.match(html, /Live microphone input, speech recognition, and audiovisual rendering are not configured/);
  assert.match(html, /does not request microphone or camera access/);
  assert.match(html, /type="module"/);
  const script = await fetch(`${app.origin}/app.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  const scriptText = await script.text();
  assert.match(scriptText, /Approved sources for this experience are still being prepared/);
  assert.match(scriptText, /References appear when available/);
  const avatarClient = await fetch(`${app.origin}/avatar-client.mjs`);
  assert.equal(avatarClient.status, 200);
  assert.match(avatarClient.headers.get('content-type'), /javascript/);
  assert.match(await avatarClient.text(), /core_not_authorized/);
  const avatarCss = await fetch(`${app.origin}/avatar.css`);
  assert.equal(avatarCss.status, 200);
  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.deepEqual(health, { status: 'ok', service: 'investor-app', coreConfigured: true, coreReachability: 'not_checked' });
});

test('rate limits query traffic and clears the session cookie on sign out', async (t) => {
  const app = await setup(); t.after(app.close);
  const { cookie } = await app.login();
  for (let i = 0; i < 24; i++) {
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: `Question ${i}?` }) });
    assert.equal(res.status, 200);
  }
  const limited = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'One more question?' }) });
  assert.equal(limited.status, 429);
  const logout = await fetch(`${app.origin}/api/session/end`, { method: 'POST', headers: { cookie } });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  const revoked = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ demoId: 'cristian', question: 'After logout?' }) });
  assert.equal(revoked.status, 401);
});

test('bounds active sessions and removes expired sessions before admitting a new one', async (t) => {
  let time = 1_000;
  const app = await setup(
    undefined,
    { INVESTOR_MAX_ACTIVE_SESSIONS: '1' },
    { now: () => time },
  );
  t.after(app.close);

  const first = await app.login();
  assert.equal(first.response.status, 200);

  const atCapacity = await fetch(`${app.origin}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accessCode: config.INVESTOR_DEMO_ACCESS_CODE }),
  });
  assert.equal(atCapacity.status, 503);
  assert.deepEqual(await atCapacity.json(), {
    error: {
      code: 'session_capacity_reached',
      message: 'The demo is at session capacity. Please try again later.',
    },
  });

  time += 8 * 60 * 60 * 1000 + 1;

  const afterExpiry = await app.login();
  assert.equal(afterExpiry.response.status, 200);
});
