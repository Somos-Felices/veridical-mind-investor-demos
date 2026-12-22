import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InMemoryProtectedMediaStore, createRateLimiter, createServer } from '../server.mjs';

const config = {
  NODE_ENV: 'test', INVESTOR_DEMO_ACCESS_CODE: 'local-test-code',
  INVESTOR_SESSION_SECRET: 'test-secret-with-more-than-thirty-two-bytes',
  CORE_API_URL: 'http://core.test', INVESTOR_DEMO_API_KEY: 'server-only-test-token',
  INVESTOR_VERIFIED_IDENTITIES: 'cristian',
  FMT_OWNER_ONLY_ENABLED: 'true',
  FMT_OWNER_ACCESS_CODE: 'synthetic-owner-access-code-with-at-least-32-bytes',
  FMT_OWNER_SESSION_SECRET: 'synthetic-owner-session-secret-with-more-than-32-bytes',
  FMT_OWNER_SOURCE_SCOPE_READY: 'true',
  FMT_OWNER_SOURCE_SCOPE_ID: 'synthetic-owner-scope-v1',
  FMT_OWNER_CORE_SCOPE_VERIFIED: 'true',
};
const coreReply = {
  category: 'A', response: 'A source-grounded answer.', llm_invoked: true, icr: 0.8,
  evidence: [{ source_doc: 'approved-c01', source_locators: [{ locator_id: 'approved-loc-1', locator_type: 'paragraph', locator_value: 'paragraph-2', source_version: 'v1', excerpt_hash: 'private-hash' }], content: 'PRIVATE CHUNK', source_type: 'personal', metadata: { source_id: 'approved-c01', source_version: 'v1', title: 'Approved account', chapter_or_section: 'Chapter 2', sensitivity_level: 'private', provenance: 'secret provenance' } }],
  owner_evaluation_scope_id: 'synthetic-owner-scope-v1',
  trace: { query_vector: [0.1, 0.2], private_diagnostic: 'not public' },
};

async function setup(fetchImpl = async () => Response.json(coreReply), configOverrides = {}, options = {}) {
  const serverConfig = { ...config, ...configOverrides };
  const server = createServer(serverConfig, fetchImpl, options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const close = () => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  const login = async () => {
    const res = await fetch(`${origin}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accessCode: serverConfig.INVESTOR_DEMO_ACCESS_CODE }),
    });
    const demoCookie = res.headers.get('set-cookie')?.split(';')[0];
    if (!res.ok || !demoCookie || !serverConfig.FMT_OWNER_ACCESS_CODE) {
      return { response: res, cookie: demoCookie || '' };
    }
    const demoPayload = await res.json();
    const ownerResponse = await fetch(`${origin}/api/fmt-owner/session`, {
      method: 'POST',
      headers: { cookie: demoCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ ownerAccessCode: serverConfig.FMT_OWNER_ACCESS_CODE }),
    });
    if (!ownerResponse.ok) {
      return {
        response: { status: res.status, headers: res.headers, json: async () => demoPayload },
        cookie: demoCookie,
      };
    }
    const ownerPayload = await ownerResponse.json();
    const ownerCookie = ownerResponse.headers.get('set-cookie')?.split(';')[0];
    return {
      // Keep the ordinary app-session expiry in the test response; owner expiry is
      // independently bounded and the real browser schedules the earlier of both.
      response: {
        status: res.status,
        headers: res.headers,
        json: async () => ({ ...demoPayload, identities: ownerPayload.identities }),
      },
      cookie: [demoCookie, ownerCookie].filter(Boolean).join('; '),
    };
  };
  return { origin, close, login, config: serverConfig };
}

test('shared investor access alone cannot query Cristian', async (t) => {
  let called = 0;
  const app = await setup(async () => { called++; return Response.json(coreReply); });
  t.after(app.close);
  const session = await fetch(`${app.origin}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accessCode: app.config.INVESTOR_DEMO_ACCESS_CODE }),
  });
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const res = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Private owner-only question?' }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error.code, 'fmt_owner_session_required');
  assert.equal(called, 0);
});

test('synthetic fixture E2E mode is loopback-only and does not weaken normal owner or consent gates', async (t) => {
  const invalidConfigurations = [
    { NODE_ENV: 'development', HOST: '127.0.0.1', CORE_API_URL: 'http://127.0.0.1:8000' },
    { NODE_ENV: 'test', HOST: '0.0.0.0', CORE_API_URL: 'http://127.0.0.1:8000' },
    { NODE_ENV: 'test', HOST: '127.0.0.1', CORE_API_URL: 'https://example.com' },
  ];
  for (const overrides of invalidConfigurations) {
    assert.throws(
      () => createServer({
        ...config,
        ...overrides,
        INVESTOR_SYNTHETIC_E2E_TEST_MODE: 'true',
      }),
      /Synthetic E2E test mode requires NODE_ENV=test, a loopback HOST, and a loopback HTTP Core URL/,
    );
  }

  let forwardedRequest;
  const app = await setup(async (url, init) => {
    forwardedRequest = { url, body: JSON.parse(init.body) };
    return Response.json({
      category: 'A',
      response: 'Synthetic fixture answer only.',
      llm_invoked: true,
      evidence: [{
        source_doc: 'synthetic-e2e-source',
        metadata: {
          source_id: 'synthetic-e2e-source',
          source_version: 'synthetic-v1',
          title: 'Synthetic E2E fixture',
          sensitivity_level: 'synthetic_public',
        },
      }],
    });
  }, {
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    CORE_API_URL: 'http://127.0.0.1:8000',
    INVESTOR_SYNTHETIC_E2E_TEST_MODE: 'true',
    INVESTOR_VERIFIED_IDENTITIES: 'cristian,karen_neumann',
    FMT_OWNER_ONLY_ENABLED: 'false',
    FMT_OWNER_ACCESS_CODE: '',
    FMT_OWNER_SESSION_SECRET: '',
    FMT_OWNER_SOURCE_SCOPE_READY: 'false',
    FMT_OWNER_CORE_SCOPE_VERIFIED: 'false',
    FMT_OWNER_SOURCE_SCOPE_ID: '',
  });
  t.after(app.close);

  const { response: loginResponse, cookie } = await app.login();
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  assert.equal(
    login.identities.find((item) => item.identityRef === 'cristian').readiness,
    'operational',
  );
  assert.equal(
    login.identities.find((item) => item.identityRef === 'karen_neumann').readiness,
    'operational',
  );

  const query = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      identityRef: 'cristian',
      question: 'Describe the synthetic fixture.',
    }),
  });
  assert.equal(query.status, 200);
  const result = await query.json();
  assert.equal(result.status, 'answered');
  assert.equal(result.answer, 'Synthetic fixture answer only.');
  assert.deepEqual(result.media, { status: 'unavailable', reason: 'provider_not_configured' });
  assert.equal(forwardedRequest.url, 'http://127.0.0.1:8000/investor-demo/query');
  assert.equal(forwardedRequest.body.demo_id, 'cristian');

  // This restricted identity uses generated fixture evidence only in this
  // explicitly loopback-only test mode. Real participant consent gates are
  // unchanged outside this mode, and no media provider is enabled here.
  const restrictedFixtureQuery = await fetch(app.origin + '/api/query', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      identityRef: 'karen_neumann',
      question: 'Describe the synthetic fixture for integration testing.',
    }),
  });
  assert.equal(restrictedFixtureQuery.status, 200);
  const restrictedFixtureResult = await restrictedFixtureQuery.json();
  assert.equal(restrictedFixtureResult.status, 'answered');
  assert.deepEqual(
    restrictedFixtureResult.media,
    { status: 'unavailable', reason: 'provider_not_configured' },
  );
  assert.equal(forwardedRequest.url, 'http://127.0.0.1:8000/investor-demo/query');
  assert.equal(forwardedRequest.body.demo_id, 'karen_neumann');
});

test('Cristian remains unavailable until both owner scope readiness gates are explicitly verified', async (t) => {
  let called = 0;
  const app = await setup(async () => { called++; return Response.json(coreReply); }, {
    FMT_OWNER_SOURCE_SCOPE_READY: 'false',
    FMT_OWNER_CORE_SCOPE_VERIFIED: 'false',
  });
  t.after(app.close);
  const { response, cookie } = await app.login();
  const session = await response.json();
  assert.equal(session.identities[0].readiness, 'development_target');
  const res = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Query before source scope verification?' }),
  });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, 'identity_not_ready');
  assert.equal(called, 0);
});

test('owner-only authentication rejects incorrect and unconfigured local owner codes', async (t) => {
  const app = await setup();
  t.after(app.close);
  const session = await fetch(`${app.origin}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accessCode: app.config.INVESTOR_DEMO_ACCESS_CODE }),
  });
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const wrong = await fetch(`${app.origin}/api/fmt-owner/session`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ ownerAccessCode: 'wrong' }),
  });
  assert.equal(wrong.status, 401);
  assert.equal((await wrong.json()).error.code, 'invalid_fmt_owner_code');

  const disabled = await setup(undefined, { FMT_OWNER_ONLY_ENABLED: 'false' });
  t.after(disabled.close);
  const base = await fetch(`${disabled.origin}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accessCode: disabled.config.INVESTOR_DEMO_ACCESS_CODE }),
  });
  const disabledCookie = base.headers.get('set-cookie').split(';')[0];
  const denied = await fetch(`${disabled.origin}/api/fmt-owner/session`, {
    method: 'POST',
    headers: { cookie: disabledCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ ownerAccessCode: disabled.config.FMT_OWNER_ACCESS_CODE }),
  });
  assert.equal(denied.status, 503);
  assert.equal((await denied.json()).error.code, 'fmt_owner_not_configured');

  const shared = 'same-long-test-credential-that-is-over-32-bytes';
  const sameCredentials = await setup(undefined, {
    INVESTOR_DEMO_ACCESS_CODE: shared,
    INVESTOR_SESSION_SECRET: shared,
    FMT_OWNER_ACCESS_CODE: shared,
    FMT_OWNER_SESSION_SECRET: shared,
  });
  t.after(sameCredentials.close);
  const ordinary = await fetch(`${sameCredentials.origin}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accessCode: shared }),
  });
  const ordinaryCookie = ordinary.headers.get('set-cookie').split(';')[0];
  const reused = await fetch(`${sameCredentials.origin}/api/fmt-owner/session`, {
    method: 'POST',
    headers: { cookie: ordinaryCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ ownerAccessCode: shared }),
  });
  assert.equal(reused.status, 503);
  assert.equal((await reused.json()).error.code, 'fmt_owner_not_configured');
});

test('Cristian query requires Core to echo the exact owner-evaluation scope ID', async (t) => {
  const app = await setup(async () => {
    const { owner_evaluation_scope_id, ...withoutScope } = coreReply;
    return Response.json(withoutScope);
  });
  t.after(app.close);
  const { cookie } = await app.login();
  const res = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Verify owner scope enforcement.' }),
  });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error.code, 'owner_scope_not_enforced');
});

test('proxies the selected Cristian identity through Core investor query, and filters public output', async (t) => {
  let captured;
  const app = await setup(async (url, init) => { captured = { url, ...init }; return Response.json(coreReply); });
  t.after(app.close);
  const { cookie } = await app.login();
  const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'Explain the FMT source.' }) });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  assert.equal(captured.url, 'http://core.test/investor-demo/query');
  assert.equal(captured.headers.authorization, 'Bearer server-only-test-token');
  assert.equal(captured.headers['x-request-id'], res.headers.get('x-request-id'));
  const sessionToken = cookie.slice(cookie.indexOf('=') + 1);
  const sessionPayload = JSON.parse(Buffer.from(sessionToken.split('.')[0], 'base64url').toString('utf8'));
  assert.equal(captured.body, JSON.stringify({
    demo_id: 'cristian',
    query: 'Explain the FMT source.',
    session_id: sessionPayload.id,
  }));
  assert.match(body.turnId, /^[A-Za-z0-9_-]{24}$/);
  const { turnId, ...publicBody } = body;
  assert.deepEqual(publicBody, { answer: 'A source-grounded answer.', category: 'A', llmInvoked: true, status: 'answered', generation: 'invoked', sources: [{ source: 'approved-c01', title: 'Approved account', section: 'Chapter 2', language: null, version: 'v1', locators: [{ id: 'approved-loc-1', type: 'paragraph', value: 'paragraph-2' }] }], media: { status: 'unavailable', reason: 'provider_not_configured' } });
  assert.equal(JSON.stringify(body).includes('PRIVATE CHUNK'), false);
  assert.equal(JSON.stringify(body).includes('secret provenance'), false);
  assert.equal(JSON.stringify(body).includes('private_diagnostic'), false);
  assert.equal(JSON.stringify(body).includes('server-only-test-token'), false);
});

test('requires a valid session and rejects unknown identities, legacy identity, and client-controlled fields', async (t) => {
  let called = 0;
  const app = await setup(async () => { called++; return Response.json(coreReply); });
  t.after(app.close);
  const noSession = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'Question?' }) });
  assert.equal(noSession.status, 401);
  const { cookie } = await app.login();
  for (const body of [
    { identityRef: 'invented', question: 'Question?' },
    { identityRef: 'music_producer', question: 'Question?' },
    { identityRef: 'cristian', question: 'Question?', corpusId: 'other-corpus' },
    { identityRef: 'cristian', question: 'Question?', collectionName: 'other-collection' },
    { identityRef: 'cristian', question: 'Question?', voiceId: 'other-voice' },
    { identityRef: 'cristian', question: 'Question?', avatarId: 'other-avatar' },
    { identityRef: 'cristian', question: 'Question?', providerVoiceId: 'other-voice' },
    { identityRef: 'cristian', question: 'Question?', providerAvatarId: 'other-avatar' },
    { identityRef: 'cristian', question: 'Question?', sourceDoc: 'private-source' },
    { identityRef: 'cristian', question: '  ' },
  ]) {
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(res.status, 400);
  }
  assert.equal(called, 0);
});

test('reports readiness and fails closed for unverified identities', async (t) => {
  let called = 0;
  const app = await setup(async () => { called++; return Response.json(coreReply); });
  t.after(app.close);
  const { response: loginResponse, cookie } = await app.login();
  const session = await loginResponse.json();
  assert.deepEqual(session.identities, [
    { identityRef: 'cristian', readiness: 'operational' },
    { identityRef: 'karen_neumann', readiness: 'onboarding_pending' },
    { identityRef: 'demian_muller', readiness: 'not_onboarded' },
    { identityRef: 'marcela_thais', readiness: 'not_onboarded' },
  ]);
  const unavailable = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'karen_neumann', question: 'Question?' }),
  });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error.code, 'identity_not_ready');
  assert.equal(called, 0);
});

test('K/D/M identities remain blocked even when the deployment allowlist marks them verified without individual written consent', async (t) => {
  let called = 0;
  const app = await setup(async () => { called++; return Response.json(coreReply); }, {
    INVESTOR_VERIFIED_IDENTITIES: 'cristian,karen_neumann,demian_muller,marcela_thais',
    INVESTOR_MEDIA_ENABLED: 'true',
  }, { enableMediaProvider: true, mediaProvider: { approved: true, generate: async () => { called++; return {}; } } });
  t.after(app.close);
  const { response, cookie } = await app.login();
  const session = await response.json();
  for (const identityRef of ['karen_neumann', 'demian_muller', 'marcela_thais']) {
    const readiness = session.identities.find((item) => item.identityRef === identityRef);
    assert.notEqual(readiness.readiness, 'operational');
    const query = await fetch(`${app.origin}/api/query`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ identityRef, question: 'Synthetic test question?' }),
    });
    assert.equal(query.status, 503);
    assert.equal((await query.json()).error.code, 'identity_not_ready');
  }
  assert.equal(called, 0);
});

test('other identities stay frozen until Cristian/FMT first-slice acceptance', async (t) => {
  const app = await setup(async () => Response.json(coreReply), {
    INVESTOR_VERIFIED_IDENTITIES: 'cristian,karen_neumann,demian_muller,marcela_thais',
    FMT_FIRST_SLICE_ACCEPTED: 'false',
  });
  t.after(app.close);
  const { response } = await app.login();
  const session = await response.json();
  for (const identityRef of ['karen_neumann', 'demian_muller', 'marcela_thais']) {
    const readiness = session.identities.find((item) => item.identityRef === identityRef);
    assert.notEqual(readiness.readiness, 'operational');
  }
});

test('participant consent scopes are enforced before media-provider invocation', async (t) => {
  const secret = 'synthetic-test-secret-with-more-than-32-bytes';
  const entries = [{
    participant_ref: 'karen_neumann',
    status: 'granted',
    scopes: ['retrieval', 'ai_processing'],
    consent_evidence_sha256: 'a'.repeat(64),
    verified_by: 'synthetic-test-reviewer',
    verified_at: '2020-01-01T00:00:00Z',
    expires_at: null,
  }];
  function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
  }
  const registryPayload = { version: 1, entries };
  const signature = createHmac('sha256', secret).update(stable(registryPayload)).digest('hex');
  const directory = mkdtempSync(path.join(os.tmpdir(), 'vm-consent-scope-'));
  const registryPath = path.join(directory, 'registry.json');
  writeFileSync(registryPath, JSON.stringify({ ...registryPayload, signature }), 'utf8');

  let providerCalls = 0;
  const app = await setup(
    async () => Response.json(coreReply),
    {
      INVESTOR_VERIFIED_IDENTITIES: 'cristian,karen_neumann',
      FMT_FIRST_SLICE_ACCEPTED: 'true',
      INVESTOR_MEDIA_ENABLED: 'true',
      VM_PARTICIPANT_CONSENT_REGISTRY_PATH: registryPath,
      VM_PARTICIPANT_CONSENT_HMAC_KEY: secret,
    },
    {
      enableMediaProvider: true,
      mediaProvider: {
        approved: true,
        generate: async () => { providerCalls++; return {}; },
      },
    },
  );
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const { response, cookie } = await app.login();
  const session = await response.json();
  assert.equal(session.identities.find((x) => x.identityRef === 'karen_neumann').readiness, 'operational');

  const query = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'karen_neumann', question: 'Synthetic fixture question?' }),
  });
  const result = await query.json();
  assert.equal(query.status, 200);
  assert.equal(result.media.status, 'unavailable');
  assert.equal(result.media.reason, 'participant_consent_not_authorized');
  assert.equal(providerCalls, 0);
});

test('Cristian remains a non-operational development target until explicitly verified', async (t) => {
  let called = 0;
  const app = await setup(async () => { called++; return Response.json(coreReply); }, { INVESTOR_VERIFIED_IDENTITIES: '' });
  t.after(app.close);
  const { response: loginResponse, cookie } = await app.login();
  const session = await loginResponse.json();
  assert.equal(session.identities[0].readiness, 'development_target');
  const query = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Question?' }),
  });
  assert.equal(query.status, 503);
  assert.equal(called, 0);
});

test('rejects malformed, oversized, and overlong app requests', async (t) => {
  const app = await setup(); t.after(app.close);
  const malformed = await fetch(`${app.origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{broken' });
  assert.equal(malformed.status, 400);
  const oversized = await fetch(`${app.origin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessCode: 'x'.repeat(9_000) }) });
  assert.equal(oversized.status, 413);
  const { cookie } = await app.login();
  const overlong = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'q'.repeat(4_001) }) });
  assert.equal(overlong.status, 400);
});

test('preserves core insufficient-evidence status and source references', async (t) => {
  const app = await setup(async () => Response.json({ ...coreReply, category: 'C', llm_invoked: false, response: 'There is not enough evidence.' }));
  t.after(app.close);
  const { cookie } = await app.login();
  const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'Unsupported question?' }) });
  const body = await res.json();
  assert.match(body.turnId, /^[A-Za-z0-9_-]{24}$/);
  const { turnId, ...publicBody } = body;
  assert.deepEqual(publicBody, {
    answer: 'There is not enough evidence.', category: 'C', llmInvoked: false, status: 'insufficient', generation: 'not_invoked',
    sources: [{ source: 'approved-c01', title: 'Approved account', section: 'Chapter 2', language: null, version: 'v1', locators: [{ id: 'approved-loc-1', type: 'paragraph', value: 'paragraph-2' }] }],
    media: { status: 'unavailable', reason: 'core_not_authorized' },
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
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'Question?' }) });
    const raw = await res.text(); const body = JSON.parse(raw); assert.equal(res.status, status); assert.equal(body.error.code, code); assert.equal(raw.includes('network detail'), false);
  }
});

test('uses the configured Core query timeout for slow local generation', async (t) => {
  let capturedSignal;
  const app = await setup(async (_url, init) => {
    capturedSignal = init.signal;
    return await new Promise((_, reject) => {
      if (init.signal.aborted) {
        reject(init.signal.reason);
        return;
      }
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    });
  }, { INVESTOR_CORE_QUERY_TIMEOUT_MS: '1000' });
  t.after(app.close);

  const { cookie } = await app.login();
  const startedAt = Date.now();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Use the configured local model timeout.' }),
  });
  const elapsedMs = Date.now() - startedAt;
  const body = await response.json();

  assert.equal(response.status, 504);
  assert.equal(body.error.code, 'core_timeout');
  assert.ok(capturedSignal?.aborted);
  assert.ok(elapsedMs >= 900 && elapsedMs < 4_000, `timeout fired after ${elapsedMs}ms`);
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
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'Question?' }) });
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
  const before = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'Question?' }) });
  assert.equal(before.status, 200);
  const logout = await fetch(`${app.origin}/api/session/end`, { method: 'POST', headers: { cookie } });
  assert.equal(logout.status, 204);
  const after = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'Question?' }) });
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
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: `Question ${i}?` }) });
    assert.equal(res.status, 200);
  }
  const queryLimited = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'One more question?' }) });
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
  assert.match(html, /Karen Neumann/);
  assert.match(html, /Demian Müller/);
  assert.match(html, /Marcela Thais/);
  assert.doesNotMatch(html, /music_producer|Music producer/);
  assert.match(html, /NOT A LIKENESS/);
  const script = await fetch(`${app.origin}/app.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  const scriptText = await script.text();
  assert.match(scriptText, /approved corpus and server configuration must be verified/);
  assert.match(scriptText, /identityRef: requestedIdentity/);
  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.deepEqual(health, { status: 'ok', emergencyShutdown: false, service: 'investor-app', coreConfigured: true, coreReachability: 'not_checked', mediaProviderConfigured: false, mediaStore: 'in_memory', mediaStoreDurable: false, activeMediaJobs: 0, terminalMediaJobs: 0, pendingCoreSessionCleanup: 0, mediaJobCapacity: 512, mediaJobRetentionMs: 300_000, terminalJobRetentionMs: 60_000 });
});

test('media provider stays disabled without explicit server gate', async (t) => {
  let providerCalls = 0;
  const app = await setup(async () => Response.json(coreReply), {}, {
    mediaProvider: { async generate() { providerCalls++; return {}; } },
  });
  t.after(app.close);
  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(health.mediaProviderConfigured, false);
  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Question?' }),
  });
  const body = await response.json();
  assert.equal(body.media.reason, 'provider_not_configured');
  assert.equal(providerCalls, 0);
});

test('protected media is session-bound, expires, and ACKs only safe metrics to Core', async (t) => {
  let time = Date.now();
  const coreCalls = [];
  const providerInput = [];
  const app = await setup(async (url, init) => {
    coreCalls.push({ url, init });
    if (url.endsWith('/avatar/presentation')) return new Response('', { status: 204 });
    return Response.json({ ...coreReply, trace: { run_id: 'test-run-id' } });
  }, { INVESTOR_MEDIA_ENABLED: 'true', INVESTOR_MEDIA_TTL_MS: '10000' }, {
    now: () => time,
    enableMediaProvider: true,
    mediaProvider: { async generate(input) {
      providerInput.push(input);
      const stream = async function* (text) {
        const bytes = Buffer.from(text);
        yield bytes.subarray(0, 4);
        yield bytes.subarray(4);
      };
      return {
        audio: { data: stream('TEST ONLY audio'), mimeType: 'audio/wav' },
        video: { data: stream('TEST ONLY video'), mimeType: 'video/mp4' },
      };
    } },
  });
  t.after(app.close);
  const { cookie: owner } = await app.login();
  const { cookie: other } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'TEST ONLY question' }),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media?.status, 'ready', JSON.stringify(result));
  assert.equal(providerInput.length, 1);
  assert.deepEqual(Object.keys(providerInput[0]).sort(), ['answer', 'category', 'identityRef', 'sources', 'turnId']);
  const audioPath = result.media.audioUrl;
  const videoPath = result.media.videoUrl;
  const protectedAudio = await fetch(`${app.origin}${audioPath}`, { headers: { cookie: owner } });
  assert.equal(protectedAudio.status, 200);
  assert.match(protectedAudio.headers.get('cache-control'), /no-store/);
  assert.equal(await protectedAudio.text(), 'TEST ONLY audio');
  assert.equal((await fetch(`${app.origin}${audioPath}`, { headers: { cookie: other } })).status, 404);
  assert.equal((await fetch(`${app.origin}${audioPath}`)).status, 401);

  const audioAck = await fetch(`${app.origin}/api/media/ack`, {
    method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' },
    body: JSON.stringify({ mediaUrl: audioPath, turnId: result.turnId, identityRef: 'cristian', stage: 'audio_first_intelligible_presented', atMs: 100 }),
  });
  assert.equal(audioAck.status, 204);
  const ack = await fetch(`${app.origin}/api/media/ack`, {
    method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' },
    body: JSON.stringify({ mediaUrl: videoPath, turnId: result.turnId, identityRef: 'cristian', stage: 'video_frame_presented', atMs: 120, sequence: 2, droppedFrames: 3, audioUnderruns: 1, syncErrorMs: 25 }),
  });
  assert.equal(ack.status, 204);
  const report = coreCalls.filter(({ url }) => url.endsWith('/avatar/presentation')).at(-1);
  assert.ok(report);
  const safeMetrics = JSON.parse(report.init.body);
  assert.equal(safeMetrics.identity_ref, 'cristian');
  assert.equal(safeMetrics.dropped_frames, 3);
  assert.equal(safeMetrics.audio_underruns, 1);
  assert.equal(safeMetrics.event_stage, 'video_frame_presented');
  assert.deepEqual(safeMetrics.presentation_at_ms, {
    audio_first_intelligible_presented: 100,
    video_first_frame_presented: 120,
  });
  assert.equal(JSON.stringify(safeMetrics).includes('TEST ONLY question'), false);

  time += 10_001;
  assert.equal((await fetch(`${app.origin}${audioPath}`, { headers: { cookie: owner } })).status, 404);
});

test('protected media storage scrubs expired and session-owned buffers', async (t) => {
  const { InMemoryProtectedMediaStore } = await import('../server.mjs');
  const store = new InMemoryProtectedMediaStore({ maxEntries: 2 });
  const bytes = Buffer.from('synthetic');
  store.put('synthetic-media', { sessionId: 'session-a', expiresAt: 100, asset: { data: bytes } }, 1);
  assert.equal(store.get('synthetic-media', 99).sessionId, 'session-a');
  store.deleteSession('session-a');
  assert.equal(store.get('synthetic-media', 1), null);
  assert.deepEqual(bytes, Buffer.alloc(bytes.length));
});

test('media job cancellation is session-bound and completion events are authenticated', async (t) => {
  let started;
  let resolveStarted;
  started = new Promise((resolve) => { resolveStarted = resolve; });
  let turnId;
  const app = await setup(async () => Response.json(coreReply), {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate(input, { signal }) {
      turnId = input.turnId;
      resolveStarted();
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('cancel'), { name: 'AbortError' })), { once: true }));
    } },
  });
  t.after(app.close);
  const { cookie } = await app.login();
  const { cookie: other } = await app.login();
  const pending = fetch(`${app.origin}/api/query`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic question' }),
  });
  await started;
  const forbidden = await fetch(`${app.origin}/api/media/jobs/${turnId}`, { headers: { cookie: other } });
  assert.equal(forbidden.status, 404);
  const cancelled = await fetch(`${app.origin}/api/media/jobs/${turnId}/cancel`, { method: 'POST', headers: { cookie } });
  assert.equal(cancelled.status, 200);
  const response = await pending;
  assert.equal(response.status, 200);
  assert.equal((await response.json()).media.reason, 'provider_cancelled');
  const status = await fetch(`${app.origin}/api/media/jobs/${turnId}`, { headers: { cookie } });
  assert.equal((await status.json()).state, 'cancelled');
});

test('provider timeout returns unavailable media without disrupting the Core transcript', async (t) => {
  const app = await setup(async () => Response.json(coreReply), {
    INVESTOR_MEDIA_ENABLED: 'true', INVESTOR_MEDIA_TIMEOUT_MS: '500',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate(_input, { signal }) {
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true }));
    } },
  });
  t.after(app.close);
  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Question?' }),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.answer, 'A source-grounded answer.');
  assert.equal(body.media.reason, 'provider_timeout');
});

test('provider stream is bounded by the generation timeout and abort signal', async (t) => {
  const app = await setup(async () => Response.json(coreReply), {
    INVESTOR_MEDIA_ENABLED: 'true', INVESTOR_MEDIA_TIMEOUT_MS: '500',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate(_input, { signal }) {
      const blocked = async function* () {
        yield Buffer.from('synthetic prefix');
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        yield Buffer.from('unreachable');
      };
      return { audio: { data: blocked(), mimeType: 'audio/wav' }, video: { data: Buffer.from('synthetic video'), mimeType: 'video/mp4' } };
    } },
  });
  t.after(app.close);
  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic question' }),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.reason, 'provider_timeout');
});

test('rate limits query traffic and clears the session cookie on sign out', async (t) => {
  const app = await setup(); t.after(app.close);
  const { cookie } = await app.login();
  for (let i = 0; i < 24; i++) {
    const res = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: `Question ${i}?` }) });
    assert.equal(res.status, 200);
  }
  const limited = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'One more question?' }) });
  assert.equal(limited.status, 429);
  const logout = await fetch(`${app.origin}/api/session/end`, { method: 'POST', headers: { cookie } });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  const revoked = await fetch(`${app.origin}/api/query`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ identityRef: 'cristian', question: 'After logout?' }) });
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

  time += 60 * 60 * 1000 + 1;

  const afterExpiry = await app.login();
  assert.equal(afterExpiry.response.status, 200);
});


test('terminal media job events cannot overwrite completion', async (t) => {
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'terminal-state-test-run' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate() {
      return {
        audio: { data: Buffer.from('TEST ONLY audio'), mimeType: 'audio/wav' },
        video: { data: Buffer.from('TEST ONLY video'), mimeType: 'video/mp4' },
      };
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic terminal-state test' }),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.status, 'ready');

  const sendEvent = (outcome) => fetch(`${app.origin}/api/media/jobs/${result.turnId}/event`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ turnId: result.turnId, outcome }),
  });

  const completed = await sendEvent('playback_completed');
  assert.equal(completed.status, 200);
  assert.equal((await completed.json()).state, 'completed');

  const lateFailure = await sendEvent('network_interrupted');
  assert.equal(lateFailure.status, 200);
  assert.equal((await lateFailure.json()).state, 'completed');

  const status = await fetch(`${app.origin}/api/media/jobs/${result.turnId}`, { headers: { cookie } });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).state, 'completed');
});


test('late buffered provider output is discarded after media job cancellation', async (t) => {
  let startedResolve;
  let providerResolve;
  let turnId;
  const started = new Promise((resolve) => { startedResolve = resolve; });
  const providerOutput = new Promise((resolve) => { providerResolve = resolve; });
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'cancel-buffer-race-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate(input) {
      turnId = input.turnId;
      startedResolve();
      // Intentionally ignore AbortSignal to emulate a badly behaved provider.
      return providerOutput;
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const pending = fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic cancellation race' }),
  });
  await started;

  const cancelled = await fetch(`${app.origin}/api/media/jobs/${turnId}/cancel`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
  });
  assert.equal(cancelled.status, 200);
  assert.equal((await cancelled.json()).state, 'cancelled');

  providerResolve({
    audio: { data: Buffer.from('MUST NOT BE STORED audio'), mimeType: 'audio/wav' },
    video: { data: Buffer.from('MUST NOT BE STORED video'), mimeType: 'video/mp4' },
  });
  const response = await pending;
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.reason, 'provider_cancelled');
  assert.equal(result.media.audioUrl, undefined);

  const status = await fetch(`${app.origin}/api/media/jobs/${turnId}`, { headers: { cookie } });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).state, 'cancelled');
});


test('provider-owned media buffers are scrubbed after protected copies are made', async (t) => {
  const providerAudio = Buffer.from('TEST ONLY audio bytes');
  const providerVideo = Buffer.from('TEST ONLY video bytes');
  const app = await setup(async (url) => {
    if (url.endsWith('/avatar/presentation')) return new Response('', { status: 204 });
    return Response.json({ ...coreReply, trace: { run_id: 'media-zeroization-test' } });
  }, {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate() {
      return {
        audio: { data: providerAudio, mimeType: 'audio/wav' },
        video: { data: providerVideo, mimeType: 'video/mp4' },
      };
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic zeroization test' }),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.status, 'ready');

  assert.deepEqual(providerAudio, Buffer.alloc(providerAudio.length));
  assert.deepEqual(providerVideo, Buffer.alloc(providerVideo.length));

  const storedAudio = await fetch(`${app.origin}${result.media.audioUrl}`, { headers: { cookie } });
  assert.equal(storedAudio.status, 200);
  assert.equal(await storedAudio.text(), 'TEST ONLY audio bytes');

  const completed = await fetch(`${app.origin}/api/media/ack`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      mediaUrl: result.media.audioUrl,
      turnId: result.turnId,
      identityRef: 'cristian',
      stage: 'playback_completed',
      atMs: 100,
    }),
  });
  assert.equal(completed.status, 204);
  assert.equal((await fetch(`${app.origin}${result.media.audioUrl}`, { headers: { cookie } })).status, 404);
});


test('scheduled expiry sweep scrubs protected media and revokes expired sessions', async (t) => {
  // Keep the injected test clock aligned with the signed-cookie verifier's real-time baseline.
  let time = Date.now();
  const mediaStore = new InMemoryProtectedMediaStore({ maxEntries: 4 });
  const app = await setup(async (url) => {
    if (url.endsWith('/avatar/presentation')) return new Response('', { status: 204 });
    return Response.json({ ...coreReply, trace: { run_id: 'expiry-sweeper-test' } });
  }, {
    INVESTOR_MEDIA_ENABLED: 'true',
    INVESTOR_MEDIA_TTL_MS: '10000',
  }, {
    now: () => time,
    cleanupIntervalMs: 10,
    mediaStore,
    enableMediaProvider: true,
    mediaProvider: { async generate() {
      return {
        audio: { data: Buffer.from('TEST ONLY expiring audio'), mimeType: 'audio/wav' },
        video: { data: Buffer.from('TEST ONLY expiring video'), mimeType: 'video/mp4' },
      };
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic expiry sweep test' }),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.status, 'ready');
  assert.equal(mediaStore.size, 2);

  const protectedBuffers = [...mediaStore.entries.values()].map((item) => item.asset.data);
  assert.ok(protectedBuffers.every((buffer) => buffer.length > 0));

  // Advance beyond both the media TTL and the default one-hour session lifetime.
  time += 2 * 60 * 60 * 1000;
  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.equal(mediaStore.size, 0);
  for (const buffer of protectedBuffers) {
    assert.deepEqual(buffer, Buffer.alloc(buffer.length));
  }
  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(health.activeMediaJobs, 0);
  assert.equal((await fetch(`${app.origin}/api/media/jobs/${result.turnId}`, { headers: { cookie } })).status, 401);
});


test('late provider output after timeout is zeroized before it can be retained', async (t) => {
  let startedResolve;
  let providerResolve;
  let turnId;
  const started = new Promise((resolve) => { startedResolve = resolve; });
  const providerOutput = new Promise((resolve) => { providerResolve = resolve; });
  const providerAudio = Buffer.from('LATE TEST ONLY audio');
  const providerVideo = Buffer.from('LATE TEST ONLY video');
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'late-timeout-output-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
    INVESTOR_MEDIA_TIMEOUT_MS: '500',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate(input) {
      turnId = input.turnId;
      startedResolve();
      // Deliberately ignore AbortSignal and return after the server timeout.
      return providerOutput;
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const pending = fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic late-timeout output' }),
  });
  await started;
  const response = await pending;
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.reason, 'provider_timeout');

  providerResolve({
    audio: { data: providerAudio, mimeType: 'audio/wav' },
    video: { data: providerVideo, mimeType: 'video/mp4' },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(providerAudio, Buffer.alloc(providerAudio.length));
  assert.deepEqual(providerVideo, Buffer.alloc(providerVideo.length));
  assert.equal(result.media.audioUrl, undefined);

  const status = await fetch(`${app.origin}/api/media/jobs/${turnId}`, { headers: { cookie } });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).state, 'failed');
});

test('partial media normalization failure zeroizes already normalized assets', async (t) => {
  const providerAudio = Buffer.from('PARTIAL TEST ONLY audio');
  const providerVideo = Buffer.from('PARTIAL TEST ONLY invalid video');
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'partial-normalization-failure-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate() {
      return {
        audio: { data: providerAudio, mimeType: 'audio/wav' },
        video: { data: providerVideo, mimeType: 'application/octet-stream' },
      };
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic partial normalization failure' }),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.reason, 'provider_failed');
  assert.deepEqual(providerAudio, Buffer.alloc(providerAudio.length));
  assert.deepEqual(providerVideo, Buffer.alloc(providerVideo.length));
});


test('async media chunks yielded after timeout abort are zeroized', async (t) => {
  let startedResolve;
  let turnId;
  const started = new Promise((resolve) => { startedResolve = resolve; });
  const firstChunk = Buffer.from('STREAM TEST ONLY prefix');
  const lateChunk = Buffer.from('STREAM TEST ONLY late sensitive chunk');
  let providerSignal;
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'late-stream-chunk-zeroization-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
    INVESTOR_MEDIA_TIMEOUT_MS: '500',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate(input, { signal }) {
      turnId = input.turnId;
      providerSignal = signal;
      const audioStream = {
        [Symbol.asyncIterator]() {
          let index = 0;
          return {
            next() {
              index += 1;
              if (index === 1) return Promise.resolve({ done: false, value: firstChunk });
              if (index === 2) {
                return new Promise((resolve) => {
                  signal.addEventListener('abort', () => {
                    setTimeout(() => resolve({ done: false, value: lateChunk }), 20);
                  }, { once: true });
                });
              }
              return Promise.resolve({ done: true, value: undefined });
            },
            return() {
              return Promise.resolve({ done: true, value: undefined });
            },
          };
        },
      };
      startedResolve();
      return {
        audio: { data: audioStream, mimeType: 'audio/wav' },
        video: { data: Buffer.from('STREAM TEST ONLY video'), mimeType: 'video/mp4' },
      };
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const pending = fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic delayed stream chunk' }),
  });
  await started;
  const response = await pending;
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.reason, 'provider_timeout');
  assert.equal(providerSignal.aborted, true);

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(firstChunk, Buffer.alloc(firstChunk.length));
  assert.deepEqual(lateChunk, Buffer.alloc(lateChunk.length));
  assert.equal(result.media.audioUrl, undefined);

  const status = await fetch(`${app.origin}/api/media/jobs/${turnId}`, { headers: { cookie } });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).state, 'failed');
});


test('partial protected-media store insertion rolls back and scrubs both assets', async (t) => {
  class OneEntryStore extends InMemoryProtectedMediaStore {
    constructor() {
      super({ maxEntries: 1 });
      this.attemptedBuffers = [];
    }

    put(id, item, currentTime) {
      this.attemptedBuffers.push(item.asset.data);
      return super.put(id, item, currentTime);
    }
  }

  const mediaStore = new OneEntryStore();
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'transactional-media-store-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    mediaStore,
    enableMediaProvider: true,
    mediaProvider: { async generate() {
      return {
        audio: { data: Buffer.from('TRANSACTION TEST ONLY audio'), mimeType: 'audio/wav' },
        video: { data: Buffer.from('TRANSACTION TEST ONLY video'), mimeType: 'video/mp4' },
      };
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic media store transaction' }),
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.media.status, 'unavailable');
  assert.equal(result.media.reason, 'provider_failed');
  assert.equal(mediaStore.size, 0);
  assert.equal(mediaStore.attemptedBuffers.length, 2);
  for (const buffer of mediaStore.attemptedBuffers) {
    assert.deepEqual(buffer, Buffer.alloc(buffer.length));
  }
});


test('async media iterator final return buffers are zeroized on normal completion', async (t) => {
  const yieldedChunk = Buffer.from('ITERATOR TEST ONLY audio');
  const finalReturnBuffer = Buffer.from('ITERATOR TEST ONLY final return payload');
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'iterator-final-return-zeroization-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate() {
      const audioStream = {
        [Symbol.asyncIterator]() {
          let index = 0;
          return {
            next() {
              index += 1;
              if (index === 1) return Promise.resolve({ done: false, value: yieldedChunk });
              return Promise.resolve({ done: true, value: finalReturnBuffer });
            },
            return() {
              return Promise.resolve({ done: true, value: undefined });
            },
          };
        },
      };
      return {
        audio: { data: audioStream, mimeType: 'audio/wav' },
        video: { data: Buffer.from('ITERATOR TEST ONLY video'), mimeType: 'video/mp4' },
      };
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic final iterator buffer' }),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.status, 'ready');
  assert.deepEqual(yieldedChunk, Buffer.alloc(yieldedChunk.length));
  assert.deepEqual(finalReturnBuffer, Buffer.alloc(finalReturnBuffer.length));

  const audio = await fetch(`${app.origin}${result.media.audioUrl}`, { headers: { cookie } });
  assert.equal(audio.status, 200);
  assert.equal(await audio.text(), 'ITERATOR TEST ONLY audio');
});

test('unsupported typed-array media input is zeroized before rejection', async (t) => {
  const unsupportedAudio = new Uint16Array([0x1234, 0x5678, 0x9abc]);
  const providerVideo = Buffer.from('UNSUPPORTED TEST ONLY video');
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'unsupported-typed-array-zeroization-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate() {
      return {
        audio: { data: unsupportedAudio, mimeType: 'audio/wav' },
        video: { data: providerVideo, mimeType: 'video/mp4' },
      };
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const response = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic unsupported typed-array input' }),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.media.reason, 'provider_failed');
  assert.deepEqual([...unsupportedAudio], [0, 0, 0]);
  assert.deepEqual(providerVideo, Buffer.alloc(providerVideo.length));
});


test('client disconnect marks an active media job terminally cancelled', async (t) => {
  let startedResolve;
  let abortedResolve;
  let turnId;
  const started = new Promise((resolve) => { startedResolve = resolve; });
  const providerAborted = new Promise((resolve) => { abortedResolve = resolve; });
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'request-disconnect-media-job-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    enableMediaProvider: true,
    mediaProvider: { async generate(input, { signal }) {
      turnId = input.turnId;
      startedResolve();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          abortedResolve();
          reject(Object.assign(new Error('request aborted'), { name: 'AbortError' }));
        }, { once: true });
      });
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const controller = new AbortController();
  const pending = fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic browser disconnect' }),
    signal: controller.signal,
  });
  await started;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await providerAborted;
  await new Promise((resolve) => setTimeout(resolve, 0));

  const status = await fetch(`${app.origin}/api/media/jobs/${turnId}`, { headers: { cookie } });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).state, 'cancelled');

  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(health.activeMediaJobs, 0);
  assert.equal(health.terminalMediaJobs, 1); // The cancelled result remains pollable briefly.
});


test('terminal media jobs leave the active count and expire before the media TTL', async (t) => {
  let time = Date.now();
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'terminal-job-retention-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
    INVESTOR_MEDIA_TTL_MS: '10000',
    INVESTOR_MEDIA_TERMINAL_RETENTION_MS: '1000',
  }, {
    now: () => time,
    cleanupIntervalMs: 10,
    enableMediaProvider: true,
    mediaProvider: { async generate() {
      return {
        audio: { data: Buffer.from('TERMINAL RETENTION TEST audio'), mimeType: 'audio/wav' },
        video: { data: Buffer.from('TERMINAL RETENTION TEST video'), mimeType: 'video/mp4' },
      };
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const query = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic terminal retention test' }),
  });
  const result = await query.json();
  assert.equal(query.status, 200);
  assert.equal(result.media.status, 'ready');

  const completed = await fetch(`${app.origin}/api/media/jobs/${result.turnId}/event`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ turnId: result.turnId, outcome: 'playback_completed' }),
  });
  assert.equal(completed.status, 200);
  assert.equal((await completed.json()).state, 'completed');

  const beforeExpiry = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(beforeExpiry.activeMediaJobs, 0);
  assert.equal(beforeExpiry.terminalMediaJobs, 1);
  assert.equal(beforeExpiry.terminalJobRetentionMs, 1000);

  time += 1001;
  await new Promise((resolve) => setTimeout(resolve, 40));

  const afterExpiry = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(afterExpiry.activeMediaJobs, 0);
  assert.equal(afterExpiry.terminalMediaJobs, 0);
  const status = await fetch(`${app.origin}/api/media/jobs/${result.turnId}`, { headers: { cookie } });
  assert.equal(status.status, 404);
});


test('default terminal job retention never exceeds the media TTL', async (t) => {
  const app = await setup(undefined, {
    INVESTOR_MEDIA_TTL_MS: '10000',
  });
  t.after(app.close);

  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(health.mediaJobRetentionMs, 10_000);
  assert.equal(health.terminalJobRetentionMs, 10_000);
});


test('failed media jobs are terminally retained only for the configured interval', async (t) => {
  let time = Date.now();
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'failed-terminal-job-retention-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
    INVESTOR_MEDIA_TTL_MS: '10000',
    INVESTOR_MEDIA_TERMINAL_RETENTION_MS: '1000',
  }, {
    now: () => time,
    cleanupIntervalMs: 10,
    enableMediaProvider: true,
    mediaProvider: { async generate() {
      throw new Error('synthetic provider failure');
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const query = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic failed job retention test' }),
  });
  const result = await query.json();
  assert.equal(query.status, 200);
  assert.equal(result.media.reason, 'provider_failed');

  const beforeExpiry = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(beforeExpiry.activeMediaJobs, 0);
  assert.equal(beforeExpiry.terminalMediaJobs, 1);
  const status = await fetch(`${app.origin}/api/media/jobs/${result.turnId}`, { headers: { cookie } });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).state, 'failed');

  time += 1001;
  await new Promise((resolve) => setTimeout(resolve, 40));

  const afterExpiry = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(afterExpiry.activeMediaJobs, 0);
  assert.equal(afterExpiry.terminalMediaJobs, 0);
  const expired = await fetch(`${app.origin}/api/media/jobs/${result.turnId}`, { headers: { cookie } });
  assert.equal(expired.status, 404);
});


test('session lifetime is short, configurable within a bounded range, and reflected in the cookie', async (t) => {
  let time = 1_000;
  const app = await setup(undefined, {
    INVESTOR_SESSION_TTL_MS: '300000',
  }, {
    now: () => time,
  });
  t.after(app.close);

  const { response, cookie } = await app.login();
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.expiresAt, time + 300_000);
  assert.match(response.headers.get('set-cookie'), /Max-Age=300/);

  const beforeExpiry = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Before session expiry?' }),
  });
  assert.equal(beforeExpiry.status, 200);

  time = body.expiresAt + 1;
  const expired = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'After session expiry?' }),
  });
  assert.equal(expired.status, 401);

  const newSession = await app.login();
  assert.equal(newSession.response.status, 200);
  assert.equal((await newSession.response.json()).expiresAt, time + 300_000);
});


test('invalid session lifetime configuration falls back to the one-hour default', async (t) => {
  const app = await setup(undefined, { INVESTOR_SESSION_TTL_MS: '28800000' });
  t.after(app.close);

  const { response } = await app.login();
  const body = await response.json();
  assert.equal(body.expiresAt - Date.now() <= 60 * 60 * 1000 + 2_000, true);
  assert.equal(body.expiresAt - Date.now() >= 60 * 60 * 1000 - 2_000, true);
  assert.match(response.headers.get('set-cookie'), /Max-Age=3600/);
});


test('browser transcript remains memory-only and is cleared on session termination', async (t) => {
  const app = await setup();
  t.after(app.close);

  const response = await fetch(`${app.origin}/app.js`);
  const source = await response.text();
  assert.equal(response.status, 200);
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB/);
  assert.match(source, /sessionExpiryTimer/);
  assert.match(source, /void endSession\('Your session expired/);
  assert.match(source, /activeQueryController\?\.abort\(\)/);
  assert.match(source, /showWelcome\(\)/);
  assert.match(source, /category-badge/);
  assert.match(source, /result\?\.category === 'B'/);
  assert.match(source, /source\.locators/);
  assert.match(source, /locator\.value/);
});

test('FMT AI disclosure appears on entry and throughout the experience; mobile support is responsive web', async (t) => {
  const app = await setup();
  t.after(app.close);

  const htmlResponse = await fetch(`${app.origin}/`);
  const html = await htmlResponse.text();
  assert.equal(htmlResponse.status, 200);
  const disclosure = 'This is an AI representation of Cristian based on approved sources. It is not Cristian himself.';
  assert.equal(html.split(disclosure).length - 1, 2);
  assert.match(html, /name="viewport"/);
  assert.match(html, /id="fmt-owner-access-code"/);
  assert.match(html, /local machine only/);

  const cssResponse = await fetch(`${app.origin}/app.css`);
  const css = await cssResponse.text();
  assert.equal(cssResponse.status, 200);
  assert.match(css, /@media\(max-width:780px\)/);
  assert.match(css, /@media\(max-width:470px\)/);
  assert.match(css, /focus-visible/);

  const appResponse = await fetch(`${app.origin}/app.js`);
  const appSource = await appResponse.text();
  assert.equal(appResponse.status, 200);
  assert.match(appSource, /function isSpanishQuestion/);
  assert.match(appSource, /EVIDENCIA PARCIAL/);
  assert.match(appSource, /EVIDENCIA INSUFICIENTE/);
  assert.match(appSource, /Ver referencias de las fuentes/);
  assert.ok(appSource.includes('/api/fmt-owner/session'));
});


test('emergency shutdown blocks new API access and aborts in-flight Core requests', async (t) => {
  let coreStartedResolve;
  let coreAbortedResolve;
  const coreStarted = new Promise((resolve) => { coreStartedResolve = resolve; });
  const coreAborted = new Promise((resolve) => { coreAbortedResolve = resolve; });
  let coreCalls = 0;
  let cleanupCalls = 0;
  const app = await setup(async (url, init) => {
    if (String(url).endsWith('/investor-demo/session/end')) {
      cleanupCalls += 1;
      return Response.json({ status: 'ended', deleted_in_memory_traces: 1, deleted_media_jobs: 0 });
    }
    coreCalls += 1;
    coreStartedResolve();
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        coreAbortedResolve();
        reject(Object.assign(new Error('synthetic Core request aborted'), { name: 'AbortError' }));
      }, { once: true });
    });
  }, {}, { cleanupIntervalMs: 10 });
  t.after(app.close);

  const { cookie } = await app.login();
  const pendingQuery = fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic emergency shutdown test' }),
  });

  await coreStarted;
  app.config.INVESTOR_EMERGENCY_SHUTDOWN = 'true';
  await coreAborted;

  const pendingResponse = await pendingQuery;
  assert.equal(pendingResponse.status, 503);
  assert.equal((await pendingResponse.json()).error.code, 'emergency_shutdown');
  assert.equal(coreCalls, 1);
  assert.equal(cleanupCalls, 1);

  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(health.status, 'shutdown');
  assert.equal(health.emergencyShutdown, true);
  assert.equal(health.activeMediaJobs, 0);

  const login = await fetch(`${app.origin}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accessCode: config.INVESTOR_DEMO_ACCESS_CODE }),
  });
  assert.equal(login.status, 503);
  assert.equal((await login.json()).error.code, 'emergency_shutdown');

  const logout = await fetch(`${app.origin}/api/session/end`, {
    method: 'POST',
    headers: { cookie },
  });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);

  const media = await fetch(`${app.origin}/api/media/synthetic-token`, { headers: { cookie } });
  assert.equal(media.status, 503);
  assert.equal((await media.json()).error.code, 'emergency_shutdown');
});


test('emergency shutdown is latched until process restart', async (t) => {
  const app = await setup();
  t.after(app.close);
  const { cookie } = await app.login();

  app.config.INVESTOR_EMERGENCY_SHUTDOWN = 'true';
  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(health.emergencyShutdown, true);

  app.config.INVESTOR_EMERGENCY_SHUTDOWN = 'false';
  const login = await fetch(`${app.origin}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accessCode: config.INVESTOR_DEMO_ACCESS_CODE }),
  });
  assert.equal(login.status, 503);

  const logout = await fetch(`${app.origin}/api/session/end`, {
    method: 'POST',
    headers: { cookie },
  });
  assert.equal(logout.status, 204);
});


test('emergency shutdown aborts an in-flight media provider and prevents answer or media delivery', async (t) => {
  let providerStartedResolve;
  let providerAbortedResolve;
  const providerStarted = new Promise((resolve) => { providerStartedResolve = resolve; });
  const providerAborted = new Promise((resolve) => { providerAbortedResolve = resolve; });
  const app = await setup(async () => Response.json({
    ...coreReply,
    trace: { run_id: 'emergency-shutdown-media-test' },
  }), {
    INVESTOR_MEDIA_ENABLED: 'true',
  }, {
    cleanupIntervalMs: 10,
    enableMediaProvider: true,
    mediaProvider: { async generate(_input, { signal }) {
      providerStartedResolve();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          providerAbortedResolve();
          reject(Object.assign(new Error('synthetic provider aborted'), { name: 'AbortError' }));
        }, { once: true });
      });
    } },
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const pending = fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic provider shutdown test' }),
  });
  await providerStarted;
  app.config.INVESTOR_EMERGENCY_SHUTDOWN = 'true';
  await providerAborted;

  const response = await pending;
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.error.code, 'emergency_shutdown');
  assert.equal(body.answer, undefined);
  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(health.emergencyShutdown, true);
  assert.equal(health.activeMediaJobs, 0);
  assert.equal(health.terminalMediaJobs, 0);
});


test('session logout requests Core deletion using only the opaque signed session ID', async (t) => {
  let coreEndPayload;
  let coreEndCalls = 0;
  const app = await setup(async (url, init) => {
    if (String(url).endsWith('/investor-demo/session/end')) {
      coreEndCalls += 1;
      coreEndPayload = JSON.parse(init.body);
      return Response.json({ status: 'ended', deleted_in_memory_traces: 1, deleted_media_jobs: 0 });
    }
    return Response.json(coreReply);
  });
  t.after(app.close);

  const { response, cookie } = await app.login();
  const sessionToken = cookie.slice(cookie.indexOf('=') + 1);
  const payload = JSON.parse(Buffer.from(sessionToken.split('.')[0], 'base64url').toString('utf8'));
  const ended = await fetch(`${app.origin}/api/session/end`, {
    method: 'POST',
    headers: { cookie },
  });

  assert.equal(response.status, 200);
  assert.equal(ended.status, 204);
  assert.equal(coreEndCalls, 1);
  assert.deepEqual(coreEndPayload, { session_id: payload.id });
  assert.equal(payload.id.length, 24);
  assert.equal((await (await fetch(`${app.origin}/api/health`)).json()).pendingCoreSessionCleanup, 0);
});


test('expired sessions retry Core trace deletion after a transient Core outage', async (t) => {
  let time = 10_000;
  let coreAttempts = 0;
  const app = await setup(async (url, init) => {
    if (String(url).endsWith('/investor-demo/session/end')) {
      coreAttempts += 1;
      if (coreAttempts === 1) throw new Error('synthetic Core offline');
      return Response.json({ status: 'ended' });
    }
    return Response.json(coreReply);
  }, { INVESTOR_SESSION_TTL_MS: '300000' }, {
    now: () => time,
    cleanupIntervalMs: 10,
  });
  t.after(app.close);

  const { response, cookie } = await app.login();
  assert.equal(response.status, 200);
  time += 300_001;
  await new Promise((resolve) => setTimeout(resolve, 60));

  const health = await (await fetch(`${app.origin}/api/health`)).json();
  assert.equal(coreAttempts >= 2, true);
  assert.equal(health.pendingCoreSessionCleanup, 0);
  const query = await fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'After expiry?' }),
  });
  assert.equal(query.status, 401);
});


test('logout aborts same-session in-flight Core query and purges its Core traces', async (t) => {
  let queryStarted;
  const started = new Promise((resolve) => { queryStarted = resolve; });
  let queryAborted = false;
  let coreCleanupCalls = 0;
  const app = await setup(async (url, init) => {
    if (String(url).endsWith('/investor-demo/session/end')) {
      coreCleanupCalls += 1;
      return Response.json({ status: 'ended', deleted_in_memory_traces: 1, deleted_media_jobs: 0 });
    }
    if (String(url).endsWith('/investor-demo/query')) {
      queryStarted();
      return await new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          queryAborted = true;
          reject(new DOMException('request aborted', 'AbortError'));
        }, { once: true });
      });
    }
    return Response.json(coreReply);
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const pendingQuery = fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic in-flight query' }),
  });
  await started;
  const logout = await fetch(`${app.origin}/api/session/end`, {
    method: 'POST',
    headers: { cookie },
  });
  const queryResult = await pendingQuery;

  assert.equal(logout.status, 204);
  assert.equal(queryAborted, true);
  assert.equal(coreCleanupCalls, 1);
  assert.equal(queryResult.status, 410);
  assert.equal((await queryResult.json()).error.code, 'session_ended');
});


test('emergency shutdown aborts in-flight queries and requests Core trace deletion', async (t) => {
  let queryStarted;
  const started = new Promise((resolve) => { queryStarted = resolve; });
  let queryAborted = false;
  let coreCleanupCalls = 0;
  const app = await setup(async (url, init) => {
    if (String(url).endsWith('/investor-demo/session/end')) {
      coreCleanupCalls += 1;
      return Response.json({ status: 'ended' });
    }
    if (String(url).endsWith('/investor-demo/query')) {
      queryStarted();
      return await new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          queryAborted = true;
          reject(new DOMException('shutdown', 'AbortError'));
        }, { once: true });
      });
    }
    return Response.json(coreReply);
  });
  t.after(app.close);

  const { cookie } = await app.login();
  const pendingQuery = fetch(`${app.origin}/api/query`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ identityRef: 'cristian', question: 'Synthetic in-flight query' }),
  });
  await started;
  app.config.INVESTOR_EMERGENCY_SHUTDOWN = 'true';
  const health = await (await fetch(`${app.origin}/api/health`)).json();
  const queryResult = await pendingQuery;

  assert.equal(health.emergencyShutdown, true);
  assert.equal(queryAborted, true);
  assert.equal(coreCleanupCalls, 1);
  assert.equal(queryResult.status, 503);
  assert.equal((await queryResult.json()).error.code, 'emergency_shutdown');
});
