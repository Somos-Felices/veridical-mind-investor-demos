import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ACCESS_CODE = process.env.INVESTOR_DEMO_ACCESS_CODE || '';
const SESSION_SECRET = process.env.INVESTOR_SESSION_SECRET || '';
const CORE_URL = process.env.CORE_API_URL || '';
const CORE_KEY = process.env.INVESTOR_DEMO_API_KEY || '';
const READINESS_MODE = process.argv.includes('--readiness');

function fail(message, code = 1) {
  console.error(`FAIL: ${message}`);
  process.exitCode = code;
}

function safeConfigError() {
  if (!ACCESS_CODE || ACCESS_CODE.startsWith('replace-with-')) return 'Set INVESTOR_DEMO_ACCESS_CODE in the app .env file; its value is never displayed.';
  if (!SESSION_SECRET || SESSION_SECRET.startsWith('replace-with-')) return 'Set INVESTOR_SESSION_SECRET in the app .env file; its value is never displayed.';
  if (!CORE_KEY || CORE_KEY.startsWith('replace-with-')) return 'Set INVESTOR_DEMO_API_KEY in the app .env file; its value is never displayed.';
  if (!CORE_URL) return 'Set CORE_API_URL in the app .env file.';
  let parsed;
  try { parsed = new URL(CORE_URL); } catch { return 'CORE_API_URL is not a valid URL.'; }
  if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsed.hostname.toLowerCase())) {
    return 'The end-to-end smoke check only permits a loopback CORE_API_URL; no remote service was contacted.';
  }
  if (parsed.username || parsed.password) return 'Remove URL-embedded credentials from CORE_API_URL; use the server-side API key setting.';
  return null;
}

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForApp(child, url) {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Investor app exited before its local health endpoint became ready.');
    try {
      const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) return response.json();
    } catch { /* app is still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Investor app did not become ready within 8 seconds.');
}

function cookiePair(response) {
  const all = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie') || ''];
  const header = all.find((value) => value.startsWith('vm_demo_session='));
  if (!header) return null;
  return header.split(';', 1)[0];
}

async function readJson(response) {
  try { return await response.json(); } catch { return null; }
}

async function coreHealth() {
  try {
    const response = await fetch(`${CORE_URL.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(3_000) });
    const body = await readJson(response);
    if (!response.ok) return { ok: false, message: `Core health returned HTTP ${response.status}.` };
    return { ok: true, body };
  } catch {
    return { ok: false, message: 'Core health is unreachable at the configured loopback URL. Start the local core and retry.' };
  }
}

const configurationError = safeConfigError();
if (configurationError) {
  fail(configurationError);
} else {
  let child;
  try {
    const port = await freePort();
    const appUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
      stdio: 'ignore',
    });
    child.on('error', () => {});

    const appHealth = await waitForApp(child, appUrl);
    console.log(`Investor app ready: HTTP 200 (core configured: ${appHealth.coreConfigured === true}; reachability is checked separately).`);

    const login = await fetch(`${appUrl}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accessCode: ACCESS_CODE }),
      signal: AbortSignal.timeout(3_000),
    });
    if (login.status === 401) {
      throw new Error('Login returned HTTP 401. The supported contract is POST /api/session with JSON {"accessCode": <configured value>}; a wrong route or field produces 404/400 instead. The supplied value is intentionally not displayed. Check for an environment override or a different code in the already-running server.');
    }
    if (!login.ok) {
      const error = await readJson(login);
      throw new Error(`Login returned HTTP ${login.status}${error?.error?.code ? ` (${error.error.code})` : ''}. Check the app session configuration.`);
    }
    const loginBody = await readJson(login);
    if (!loginBody?.identities?.some((identity) => identity.identityRef === 'cristian' && identity.readiness === 'operational')) {
      throw new Error('Cristian is not enabled for queries. Verify his approved corpus, permissions, and Core identity mapping before adding cristian to INVESTOR_VERIFIED_IDENTITIES.');
    }
    const cookie = cookiePair(login);
    const setCookie = login.headers.get('set-cookie') || '';
    if (!cookie || !/HttpOnly/i.test(setCookie) || !/SameSite=Strict/i.test(setCookie)) {
      throw new Error('Login succeeded but did not return the expected HttpOnly, SameSite=Strict session cookie.');
    }
    if (process.env.NODE_ENV === 'production' && !/;\s*Secure(?:;|$)/i.test(setCookie)) {
      throw new Error('Production login cookie is missing its Secure attribute.');
    }
    console.log('Login passed: POST /api/session accepted the configured access code and returned a protected session cookie.');

    const health = await coreHealth();
    if (health.ok) console.log(`Core health: HTTP 200 (Qdrant: ${health.body?.qdrant || 'status not reported'}).`);
    else console.error(`Core health: ${health.message}`);

    let fullGenerationVerified = true;
    let transportVerified = true;
    for (const [identityRef, question] of [
      ['cristian', 'Summarize the approved Veridical Mind product explanation for this investor demo.'],
    ]) {
      let response;
      try {
        response = await fetch(`${appUrl}/api/query`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ identityRef, question }),
          signal: AbortSignal.timeout(25_000),
        });
      } catch {
        transportVerified = false;
        fullGenerationVerified = false;
        console.error(`${identityRef}: app query request failed before receiving a response.`);
        continue;
      }
      const result = await readJson(response);
      if (!response.ok) {
        transportVerified = false;
        fullGenerationVerified = false;
        console.error(`${identityRef}: app query returned HTTP ${response.status}. Verify Core reachability and server credentials.`);
        continue;
      }
      if (!result || !['answered', 'insufficient'].includes(result.status) || !['invoked', 'not_invoked'].includes(result.generation) || !Array.isArray(result.sources)) {
        transportVerified = false;
        fullGenerationVerified = false;
        console.error(`${identityRef}: app returned an invalid query response shape.`);
        continue;
      }
      const substantive = result.status === 'answered' && result.generation === 'invoked' && result.sources.length > 0;
      console.log(`${identityRef}: HTTP 200; ${result.status}; generation ${result.generation}; sources ${result.sources.length}.`);
      if (!substantive) fullGenerationVerified = false;
    }

    if (!health.ok) transportVerified = false;
    if (!transportVerified) {
      fail('The app session worked, but core end-to-end connectivity/routing did not pass. See the per-endpoint diagnostics above.');
    } else if (!fullGenerationVerified && !READINESS_MODE) {
      fail('Cristian returned no sourced answer with generation invoked. Insufficient evidence is a valid refusal, not proof that live generation works. Verify approved corpus records and Core model configuration.', 2);
    } else {
      console.log(READINESS_MODE ? 'PASS: Cristian route and Core are reachable; this mode does not certify FMT evidence or production readiness.' : 'PASS: Cristian returned a sourced answer and the Core reported generation invoked.');
    }
  } catch (error) {
    fail(error?.message || 'Unexpected smoke-test failure.');
  } finally {
    if (child && child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 2_000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
  }
}
