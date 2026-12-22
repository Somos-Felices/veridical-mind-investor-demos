import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHmac, timingSafeEqual, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { participantConsentAuthorized, RESTRICTED_PARTICIPANTS } from './src/participant-consent.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const IDENTITY_READINESS = Object.freeze({
  cristian: 'development_target',
  karen_neumann: 'onboarding_pending',
  demian_muller: 'not_onboarded',
  marcela_thais: 'not_onboarded',
});
const AVATAR_IDENTITIES = new Set(Object.keys(IDENTITY_READINESS));
const COOKIE = 'vm_demo_session';
const FMT_OWNER_COOKIE = 'vm_fmt_owner_session';
const LIMIT_WINDOW_MS = 60_000;
const REQUEST_LIMIT = 24;
const DEFAULT_SESSION_ATTEMPT_LIMIT = 5;
const DEFAULT_SESSION_WINDOW_MS = 15 * 60_000;
const DEFAULT_MAX_ACTIVE_SESSIONS = 1_024;
const DEFAULT_SESSION_TTL_MS = 60 * 60_000;
const MIN_SESSION_TTL_MS = 5 * 60_000;
const MAX_SESSION_TTL_MS = 2 * 60 * 60_000;
const MAX_BODY = 8_192;
const MAX_MEDIA_ASSET_BYTES = 24 * 1024 * 1024;
const MEDIA_MIME_TYPES = new Set(['audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/webm', 'video/mp4', 'video/webm']);
const MEDIA_ACK_STAGES = new Set([
  'audio_first_intelligible_presented', 'video_first_frame_presented', 'video_frame_presented',
  'playback_interrupted', 'playback_completed', 'audio_playback_failed',
  'video_playback_failed', 'network_interrupted',
  'audiovisual_sync_out_of_tolerance',
]);

const TERMINAL_MEDIA_JOB_STATES = new Set(['completed', 'failed', 'cancelled']);
const FAILED_MEDIA_OUTCOMES = new Set([
  'audio_playback_failed', 'video_playback_failed', 'network_interrupted',
  'audiovisual_sync_out_of_tolerance',
]);

function mediaJobStateForOutcome(outcome) {
  if (outcome === 'playback_completed') return 'completed';
  if (outcome === 'playback_interrupted') return 'cancelled';
  if (FAILED_MEDIA_OUTCOMES.has(outcome)) return 'failed';
  return null;
}

function recordMediaJobOutcome(entry, outcome, finishedAt = Date.now()) {
  if (!entry) return false;
  const targetState = mediaJobStateForOutcome(outcome);
  if (TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)) {
    // Identical terminal reports are idempotent; contradictory late reports
    // cannot replace the outcome already committed for this turn.
    return targetState !== null && entry.job.state === targetState;
  }
  if (targetState === 'cancelled') {
    entry.job.state = targetState;
    entry.job.cancellation.abort(new DOMException('Playback interrupted', 'AbortError'));
  } else if (targetState === 'failed') {
    entry.job.state = targetState;
    entry.job.cancellation.abort(new DOMException('Playback failed', 'AbortError'));
  } else if (targetState === 'completed') {
    entry.job.state = targetState;
  }
  if (targetState !== null) entry.job.finishedAt = finishedAt;
  return true;
}

export class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  res.end(JSON.stringify(body));
}

function constantTimeEqual(a, b) {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function sign(value, secret) { return createHmac('sha256', secret).update(value).digest('base64url'); }

function createSession(secret, now = Date.now(), ttlMs = DEFAULT_SESSION_TTL_MS) {
  const id = randomBytes(18).toString('base64url');
  const expiresAt = now + ttlMs;
  const payload = Buffer.from(JSON.stringify({ exp: expiresAt, id })).toString('base64url');
  return { id, expiresAt, token: `${payload}.${sign(payload, secret)}` };
}

function readSessionId(req, secret, sessions, now = Date.now(), cookieName = COOKIE) {
  const raw = req.headers.cookie?.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  if (!raw) return null;
  const [payload, signature, extra] = raw.split('.');
  if (!payload || !signature || extra || !constantTimeEqual(signature, sign(payload, secret))) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return typeof session.id === 'string' && session.exp > now && sessions.get(session.id) === session.exp ? session.id : null;
  } catch { return null; }
}

async function bodyJson(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'request_too_large', 'Request is too large.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'invalid_json', 'Request body must be valid JSON.'); }
}

function positiveInteger(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

function getIdentityReadiness(config, fmtOwnerAuthorized = false, syntheticFixtureE2ETestMode = false) {
  const configured = (config.INVESTOR_VERIFIED_IDENTITIES || '')
    .split(',')
    .map((identity) => identity.trim())
    .filter(Boolean);
  const verified = new Set(configured);
  if (
    verified.size !== configured.length
    || configured.some((identity) => !AVATAR_IDENTITIES.has(identity))
  ) {
    throw new HttpError(
      503,
      'identity_configuration_invalid',
      'Avatar readiness configuration is invalid.',
    );
  }
  const fmtScopeReady = String(config.FMT_OWNER_SOURCE_SCOPE_READY || '').toLowerCase() === 'true'
    && typeof config.FMT_OWNER_SOURCE_SCOPE_ID === 'string'
    && config.FMT_OWNER_SOURCE_SCOPE_ID.trim().length > 0
    && String(config.FMT_OWNER_CORE_SCOPE_VERIFIED || '').toLowerCase() === 'true';
  const fmtFirstSliceAccepted = String(config.FMT_FIRST_SLICE_ACCEPTED || '').toLowerCase() === 'true';
  return Object.entries(IDENTITY_READINESS).map(([identityRef, defaultReadiness]) => {
    // The explicit local synthetic-E2E mode exercises only generated fixture
    // data through Core's synthetic-only Investor endpoint. It never authorizes
    // real participant evidence or changes production readiness.
    const consented = syntheticFixtureE2ETestMode
      || !RESTRICTED_PARTICIPANTS.has(identityRef)
      || participantConsentAuthorized(config, identityRef, ['retrieval', 'ai_processing']);
    const ownerBoundarySatisfied = syntheticFixtureE2ETestMode
      ? true
      : identityRef === 'cristian'
        ? fmtOwnerAuthorized
          && String(config.FMT_OWNER_ONLY_ENABLED || '').toLowerCase() === 'true'
          && fmtScopeReady
        : fmtFirstSliceAccepted;
    return {
      identityRef,
      readiness: verified.has(identityRef) && consented && ownerBoundarySatisfied
        ? 'operational'
        : defaultReadiness,
    };
  });
}

function isLoopbackAddress(address) {
  if (typeof address !== 'string') return false;
  const normalized = address.toLowerCase().replace(/^::ffff:/, '');
  return normalized === 'localhost'
    || normalized === '::1'
    || normalized === '127.0.0.1'
    || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized);
}

function isLoopbackHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:'
      && isLoopbackAddress(parsed.hostname)
      && !parsed.username
      && !parsed.password
      && !parsed.search
      && !parsed.hash;
  } catch {
    return false;
  }
}

export function createRateLimiter({
  limit,
  windowMs,
  now = () => Date.now(),
  maxBuckets = 10_000,
}) {
  if (!Number.isSafeInteger(maxBuckets) || maxBuckets < 1) {
    throw new TypeError('maxBuckets must be a positive safe integer.');
  }

  const buckets = new Map();

  return (key) => {
    const current = now();
    let bucket = buckets.get(key);

    if (bucket) {
      // Refresh insertion order so the least recently used key is first.
      buckets.delete(key);
      if (current - bucket.start >= windowMs) {
        bucket = { start: current, count: 0 };
      }
    } else {
      // Bound memory when clients arrive from many different source IPs.
      if (buckets.size >= maxBuckets) {
        const leastRecentlyUsed = buckets.keys().next().value;
        if (leastRecentlyUsed !== undefined) {
          buckets.delete(leastRecentlyUsed);
        }
      }
      bucket = { start: current, count: 0 };
    }

    buckets.set(key, bucket);

    if (bucket.count >= limit) return false;
    bucket.count += 1;
    return true;
  };
}

function publicResult(data) {
  if (!data || !['A', 'B', 'C'].includes(data.category) || typeof data.response !== 'string' || typeof data.llm_invoked !== 'boolean' || !Array.isArray(data.evidence) || data.evidence.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
    throw new HttpError(502, 'invalid_core_response', 'The knowledge service returned an unexpected response.');
  }
  if ((data.category === 'C' && data.llm_invoked) || (data.category !== 'C' && !data.llm_invoked)) {
    throw new HttpError(502, 'invalid_core_response', 'The knowledge service returned an inconsistent authorization result.');
  }
  const evidence = data.evidence.slice(0, 8).map((item) => {
    const metadata = item?.metadata && typeof item.metadata === 'object' ? item.metadata : {};
    return {
        source: typeof metadata.source_id === 'string' ? metadata.source_id : (typeof item.source_doc === 'string' ? item.source_doc : 'Source reference'),
      title: typeof metadata.title === 'string' ? metadata.title : null,
      section: typeof metadata.chapter_or_section === 'string' ? metadata.chapter_or_section : null,
      language: typeof metadata.language === 'string' ? metadata.language : null,
      version: typeof metadata.source_version === 'string' ? metadata.source_version : null,
        locators: Array.isArray(item.source_locators) ? item.source_locators.slice(0, 20).flatMap((locator) => {
          if (!locator || typeof locator !== 'object') return [];
          if (typeof locator.locator_id !== 'string' || typeof locator.locator_type !== 'string' || typeof locator.locator_value !== 'string') return [];
          if (typeof metadata.source_version !== 'string' || locator.source_version !== metadata.source_version) return [];
          return [{ id: locator.locator_id, type: locator.locator_type, value: locator.locator_value }];
        }) : [],
    };
  });
  return {
    answer: data.response,
    category: data.category,
    llmInvoked: data.llm_invoked,
    turnId: randomBytes(18).toString('base64url'),
    status: data.category === 'C' ? 'insufficient' : 'answered',
    generation: data.llm_invoked ? 'invoked' : 'not_invoked',
    sources: evidence,
    media: { status: 'unavailable', reason: 'provider_not_configured' },
  };
}

function zeroBinaryValue(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    value.fill(0);
    return;
  }
  if (ArrayBuffer.isView(value)) {
    new Uint8Array(value.buffer, value.byteOffset, value.byteLength).fill(0);
    return;
  }
  if (value instanceof ArrayBuffer) {
    new Uint8Array(value).fill(0);
  }
}

async function discardMediaAsset(asset) {
  const data = asset?.data;
  if (Buffer.isBuffer(data) || data instanceof Uint8Array || ArrayBuffer.isView(data) || data instanceof ArrayBuffer) {
    zeroBinaryValue(data);
    return;
  }
  if (data && typeof data[Symbol.asyncIterator] === 'function') {
    try {
      const iterator = data[Symbol.asyncIterator]();
      const result = await iterator.return?.();
      zeroBinaryValue(result?.value);
    } catch {
      // Best-effort close for a provider stream that did not complete.
    }
  }
}

async function normalizeMediaAsset(asset, kind, signal) {
  if (!asset || !MEDIA_MIME_TYPES.has(asset.mimeType)) {
    await discardMediaAsset(asset);
    throw new Error('media asset type is not allowed');
  }
  if ((kind === 'audio') !== asset.mimeType.startsWith('audio/')) {
    await discardMediaAsset(asset);
    throw new Error('media asset kind does not match its type');
  }
  if (signal?.aborted) {
    await discardMediaAsset(asset);
    throw signal.reason || new DOMException('Media generation cancelled', 'AbortError');
  }
  let data;
  if (Buffer.isBuffer(asset.data) || asset.data instanceof Uint8Array) {
    data = Buffer.from(asset.data);
    // The provider-owned input is no longer needed after the protected copy.
    asset.data.fill(0);
  } else if (asset.data && typeof asset.data[Symbol.asyncIterator] === 'function') {
    const chunks = []; let size = 0;
    const iterator = asset.data[Symbol.asyncIterator]();
    try {
      while (true) {
        const pending = Promise.resolve().then(() => iterator.next());
        let abortHandler;
        const aborted = signal ? new Promise((_, reject) => {
          if (signal.aborted) reject(signal.reason || new DOMException('Media generation cancelled', 'AbortError'));
          else {
            abortHandler = () => reject(signal.reason || new DOMException('Media generation cancelled', 'AbortError'));
            signal.addEventListener('abort', abortHandler, { once: true });
          }
        }) : new Promise(() => {});
        let result;
        try {
          result = await Promise.race([pending, aborted]);
        } catch (error) {
          // Promise.race does not cancel iterator.next(). If a provider yields
          // a chunk after abort won the race, scrub that late chunk too.
          pending.then(
            (lateResult) => {
              if (lateResult) zeroBinaryValue(lateResult.value);
            },
            () => {},
          );
          throw error;
        } finally {
          if (abortHandler) signal.removeEventListener('abort', abortHandler);
        }
        if (result.done) {
          // Async iterators may return a final buffer with done=true.
          zeroBinaryValue(result.value);
          break;
        }
        const chunk = result.value;
        if (!(Buffer.isBuffer(chunk) || chunk instanceof Uint8Array)) {
          zeroBinaryValue(chunk);
          throw new Error('media stream chunk is invalid');
        }
        const copy = Buffer.from(chunk);
        if (typeof chunk.fill === 'function') chunk.fill(0);
        size += copy.byteLength;
        if (size > MAX_MEDIA_ASSET_BYTES) {
          copy.fill(0);
          throw new Error('media asset size is invalid');
        }
        chunks.push(copy);
      }
      data = Buffer.concat(chunks, size);
      for (const chunk of chunks) chunk.fill(0);
    } catch (error) {
      for (const chunk of chunks) chunk.fill(0);
      const closeResult = await Promise.resolve(iterator.return?.()).catch(() => null);
      zeroBinaryValue(closeResult?.value);
      throw error;
    }
  } else {
    // Unsupported typed-array/ArrayBuffer representations are rejected, but
    // their provider-owned backing bytes are still scrubbed.
    await discardMediaAsset(asset);
    data = null;
  }
  if (signal?.aborted) {
    if (data && typeof data.fill === 'function') data.fill(0);
    await discardMediaAsset(asset);
    throw signal.reason || new DOMException('Media generation cancelled', 'AbortError');
  }
  if (!data || data.length === 0 || data.length > MAX_MEDIA_ASSET_BYTES) {
    if (data && typeof data.fill === 'function') data.fill(0);
    throw new Error('media asset size is invalid');
  }
  const protectedCopy = Buffer.from(data);
  // Zero the intermediate aggregation buffer; the store owns only this copy.
  data.fill(0);
  return { data: protectedCopy, mimeType: asset.mimeType };
}

export class InMemoryProtectedMediaStore {
  constructor({ maxEntries = 256 } = {}) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 4096) throw new TypeError('Invalid protected media capacity.');
    this.maxEntries = maxEntries;
    this.entries = new Map();
  }
  prune(now = Date.now()) {
    for (const [id, item] of this.entries) if (item.expiresAt <= now) this.delete(id);
  }
  put(id, item, now = Date.now()) {
    this.prune(now);
    if (this.entries.size >= this.maxEntries) throw new Error('protected media capacity is full');
    this.entries.set(id, item);
  }
  get(id, now = Date.now()) {
    const item = this.entries.get(id);
    if (item?.expiresAt <= now) { this.delete(id); return null; }
    return item || null;
  }
  delete(id) {
    const item = this.entries.get(id);
    if (item?.asset?.data) item.asset.data.fill(0);
    this.entries.delete(id);
  }
  deleteSession(sessionId) {
    for (const [id, item] of this.entries) if (item.sessionId === sessionId) this.delete(id);
  }
  deleteTurn(sessionId, turnId) {
    for (const [id, item] of this.entries) if (item.sessionId === sessionId && item.turn?.turnId === turnId) this.delete(id);
  }
  get size() { return this.entries.size; }
}

function boundedMetric(value, max = 1_000_000) {
  return Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

export function createServer(config = process.env, fetchImpl = fetch, options = {}) {
  const secret = config.INVESTOR_SESSION_SECRET || '';
  const accessCode = config.INVESTOR_DEMO_ACCESS_CODE || '';
  const fmtOwnerAccessCode = config.FMT_OWNER_ACCESS_CODE || '';
  const fmtOwnerSecret = config.FMT_OWNER_SESSION_SECRET || '';
  const fmtOwnerEnabled = String(config.FMT_OWNER_ONLY_ENABLED || '').toLowerCase() === 'true';
  const fmtOwnerScopeId = typeof config.FMT_OWNER_SOURCE_SCOPE_ID === 'string'
    ? config.FMT_OWNER_SOURCE_SCOPE_ID.trim() : '';
  const coreUrl = (config.CORE_API_URL || '').replace(/\/$/, '');
  const coreKey = config.INVESTOR_DEMO_API_KEY || '';
  const syntheticE2ETestModeRequested = String(
    config.INVESTOR_SYNTHETIC_E2E_TEST_MODE || '',
  ).toLowerCase() === 'true';
  const syntheticFixtureE2ETestMode = syntheticE2ETestModeRequested
    && config.NODE_ENV === 'test'
    && isLoopbackAddress(config.HOST)
    && isLoopbackHttpUrl(coreUrl);
  if (syntheticE2ETestModeRequested && !syntheticFixtureE2ETestMode) {
    throw new Error(
      'Synthetic E2E test mode requires NODE_ENV=test, a loopback HOST, and a loopback HTTP Core URL.',
    );
  }
  // Core may execute a private local model. Give it more time than the default
  // Ollama generation budget while retaining a configurable upper bound.
  const coreQueryTimeoutMs = positiveInteger(
    config.INVESTOR_CORE_QUERY_TIMEOUT_MS,
    150_000,
    1_000,
    600_000,
  );
  const now = options.now || (() => Date.now());
  const sessions = new Map();
  const fmtOwnerSessions = new Map();
  const pendingCoreSessionCleanup = new Set();
  const coreSessionCleanupInFlight = new Set();
  const activeMediaJobs = new Map();

  const fmtOwnerSessionTtlMs = positiveInteger(
    config.FMT_OWNER_SESSION_TTL_MS, 30 * 60_000, 5 * 60_000, 2 * 60 * 60_000,
  );
  function readFmtOwnerSessionId(req) {
    return fmtOwnerSecret
      ? readSessionId(req, fmtOwnerSecret, fmtOwnerSessions, now(), FMT_OWNER_COOKIE)
      : null;
  }
  function requireFmtOwnerForIdentity(req, identityRef) {
    if (
      identityRef === 'cristian'
      && !syntheticFixtureE2ETestMode
      && !readFmtOwnerSessionId(req)
    ) {
      throw new HttpError(
        403,
        'fmt_owner_session_required',
        'Cristian access requires the separate local owner-only session.',
      );
    }
  }

  function cancelSessionRequests(sessionId, reason = 'Investor session ended') {
    const controllers = activeSessionRequests.get(sessionId);
    if (!controllers) return;
    for (const controller of controllers) {
      controller.abort(new DOMException(reason, 'AbortError'));
    }
    activeSessionRequests.delete(sessionId);
  }

  async function notifyCoreSessionEnded(sessionId) {
    if (!sessionId || !coreUrl || !coreKey) return false;
    pendingCoreSessionCleanup.add(sessionId);
    if (coreSessionCleanupInFlight.has(sessionId)) return false;
    coreSessionCleanupInFlight.add(sessionId);
    try {
      const response = await fetchImpl(`${coreUrl}/investor-demo/session/end`, {
        method: 'POST',
        headers: { authorization: `Bearer ${coreKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
        signal: AbortSignal.timeout(2_000),
      });
      if (!response.ok) return false;
      pendingCoreSessionCleanup.delete(sessionId);
      return true;
    } catch {
      // Keep only the opaque session ID for retry. No prompt, answer or media is queued.
      return false;
    } finally {
      coreSessionCleanupInFlight.delete(sessionId);
    }
  }
  const mediaTtlMs = positiveInteger(config.INVESTOR_MEDIA_TTL_MS, 5 * 60_000, 10_000, 60 * 60_000);
  // Terminal jobs remain briefly pollable for clients that need the final state,
  // but they must not occupy the active-job capacity for the full media TTL.
  const terminalJobRetentionMs = positiveInteger(
    config.INVESTOR_MEDIA_TERMINAL_RETENTION_MS,
    Math.min(60_000, mediaTtlMs),
    1_000,
    mediaTtlMs,
  );
  // The production entry point has no provider adapter. Tests and a future
  // explicitly reviewed server adapter may opt in through trusted options.
  const mediaEnabled = config.INVESTOR_MEDIA_ENABLED === 'true'
    && (options.enableMediaProvider === true || options.mediaProvider?.approved === true);
  const mediaProvider = mediaEnabled && typeof options.mediaProvider?.generate === 'function'
    ? options.mediaProvider : null;
  const mediaProviderTimeoutMs = positiveInteger(config.INVESTOR_MEDIA_TIMEOUT_MS, 15_000, 500, 60_000);
  const cleanupIntervalMs = positiveInteger(options.cleanupIntervalMs, 5_000, 10, 60_000);
  const maxMediaEntries = positiveInteger(config.INVESTOR_MEDIA_MAX_ENTRIES, 256, 1, 4096);
  const mediaStore = options.mediaStore || new InMemoryProtectedMediaStore({ maxEntries: maxMediaEntries * 2 });
  if (typeof mediaStore.put !== 'function' || typeof mediaStore.get !== 'function'
      || typeof mediaStore.deleteSession !== 'function' || typeof mediaStore.deleteTurn !== 'function'
      || typeof mediaStore.prune !== 'function') {
    throw new TypeError('Protected media store does not implement the required interface.');
  }
  const shutdownController = new AbortController();
  const activeRequestControllers = new Set();
  const activeSessionRequests = new Map();
  let emergencyShutdownLatched = false;
  let emergencyShutdownApplied = false;

  function emergencyShutdownActive() {
    if (String(config.INVESTOR_EMERGENCY_SHUTDOWN || '').trim().toLowerCase() === 'true') {
      emergencyShutdownLatched = true;
    }
    if (!emergencyShutdownLatched) return false;
    if (!emergencyShutdownApplied) {
      emergencyShutdownApplied = true;
      const reason = new DOMException('Investor emergency shutdown', 'AbortError');
      shutdownController.abort(reason);
      for (const controller of activeRequestControllers) controller.abort(reason);
      for (const sessionId of sessions.keys()) {
        cancelSessionRequests(sessionId, 'Investor emergency shutdown');
        try { mediaStore.deleteSession(sessionId); } catch { /* continue fail-closed revocation */ }
        void notifyCoreSessionEnded(sessionId);
      }
      sessions.clear();
      fmtOwnerSessions.clear();
      const currentTime = now();
      for (const entry of activeMediaJobs.values()) {
        if (!TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)) {
          entry.job.state = 'cancelled';
          entry.job.finishedAt = currentTime;
          entry.job.cancellation.abort(reason);
        }
      }
      activeMediaJobs.clear();
    }
    return true;
  }

  const sessionAttemptLimit = positiveInteger(config.INVESTOR_SESSION_RATE_LIMIT, DEFAULT_SESSION_ATTEMPT_LIMIT, 1, 100);
  const sessionWindowMs = positiveInteger(config.INVESTOR_SESSION_RATE_WINDOW_MS, DEFAULT_SESSION_WINDOW_MS, 1_000, 24 * 60 * 60_000);
  const maxActiveSessions = positiveInteger(config.INVESTOR_MAX_ACTIVE_SESSIONS, DEFAULT_MAX_ACTIVE_SESSIONS, 1, 10_000);
  const sessionTtlMs = positiveInteger(config.INVESTOR_SESSION_TTL_MS, DEFAULT_SESSION_TTL_MS, MIN_SESSION_TTL_MS, MAX_SESSION_TTL_MS);
  const allowSessionAttempt = createRateLimiter({ limit: sessionAttemptLimit, windowMs: sessionWindowMs, now });
  const fmtOwnerSessionAttemptLimit = positiveInteger(
    config.FMT_OWNER_SESSION_RATE_LIMIT, DEFAULT_SESSION_ATTEMPT_LIMIT, 1, 100,
  );
  const fmtOwnerSessionWindowMs = positiveInteger(
    config.FMT_OWNER_SESSION_RATE_WINDOW_MS, DEFAULT_SESSION_WINDOW_MS, 1_000, 24 * 60 * 60_000,
  );
  const allowFmtOwnerSessionAttempt = createRateLimiter({
    limit: fmtOwnerSessionAttemptLimit,
    windowMs: fmtOwnerSessionWindowMs,
    now,
  });
  const allowQuery = createRateLimiter({ limit: REQUEST_LIMIT, windowMs: LIMIT_WINDOW_MS, now });
  async function reportCoreMediaMetrics(turn) {
    if (!turn.runId || !coreUrl || !coreKey) return;
    const report = {
      run_id: turn.runId,
      session_id: turn.sessionId,
      turn_id: turn.turnId,
      identity_ref: turn.identityRef,
      presentation_at_ms: turn.presentationAtMs,
      presentation_clock_domain: 'browser_performance',
      provider_status: turn.providerStatus,
      audio_video_sync_error_ms: turn.syncErrorMs,
      dropped_frames: turn.droppedFrames,
      audio_underruns: turn.audioUnderruns,
      failure_category: turn.failureCategory,
      event_stage: turn.eventStage,
    };
    try {
      await fetchImpl(`${coreUrl}/avatar/presentation`, {
        method: 'POST',
        headers: { authorization: `Bearer ${coreKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(2_000),
      });
    } catch { /* playback is independent of best-effort telemetry */ }
  }
  const server = http.createServer(async (req, res) => {
    const requestId = randomUUID();
    res.setHeader('x-request-id', requestId);
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const emergencyShutdown = emergencyShutdownActive();
      const shutdownExemption = (req.method === 'GET' && url.pathname === '/api/health')
        || (req.method === 'POST' && url.pathname === '/api/session/end');
      if (emergencyShutdown && url.pathname.startsWith('/api/') && !shutdownExemption) {
        throw new HttpError(
          503,
          'emergency_shutdown',
          'This investor preview is temporarily disabled by its owner.',
        );
      }
      if (req.method === 'GET' && url.pathname === '/api/health') {
        const currentTime = now();
        let activeJobs = 0;
        let terminalJobs = 0;
        for (const entry of activeMediaJobs.values()) {
          if (entry.createdAt + mediaTtlMs <= currentTime) continue;
          if (TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)) {
            if (entry.job.finishedAt == null || entry.job.finishedAt + terminalJobRetentionMs > currentTime) terminalJobs += 1;
          } else activeJobs += 1;
        }
        return json(res, 200, {
          status: emergencyShutdown ? 'shutdown' : 'ok', emergencyShutdown,
          service: 'investor-app', coreConfigured: Boolean(coreUrl && coreKey),
          coreReachability: 'not_checked', mediaProviderConfigured: Boolean(mediaProvider),
          mediaStore: 'in_memory', mediaStoreDurable: false,
          activeMediaJobs: activeJobs, terminalMediaJobs: terminalJobs,
          pendingCoreSessionCleanup: pendingCoreSessionCleanup.size,
          mediaJobCapacity: 512, mediaJobRetentionMs: mediaTtlMs,
          terminalJobRetentionMs,
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/session') {
        if (!allowSessionAttempt(req.socket.remoteAddress || 'unknown')) {
          throw new HttpError(429, 'rate_limited', 'Too many sign-in attempts. Please wait before trying again.');
        }
        const body = await bodyJson(req);
        if (!accessCode || !secret) throw new HttpError(503, 'session_unconfigured', 'Demo access is not configured on this server.');
        if (!body || Object.keys(body).length !== 1 || typeof body.accessCode !== 'string') throw new HttpError(400, 'invalid_request', 'Enter the demo access code.');
        if (!constantTimeEqual(body.accessCode, accessCode)) throw new HttpError(401, 'invalid_access_code', 'That access code is not valid.');
        const currentTime = now();
        for (const [id, expiresAt] of sessions) {
          if (expiresAt > currentTime) continue;
          sessions.delete(id);
          cancelSessionRequests(id, 'Investor session expired');
          try { mediaStore.deleteSession(id); } catch { /* periodic cleanup retries protected media */ }
          for (const [turnId, entry] of activeMediaJobs) {
            if (entry.sessionId !== id) continue;
            if (!TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)) {
              entry.job.state = 'cancelled';
              entry.job.finishedAt = currentTime;
              entry.job.cancellation.abort(new DOMException('Session expired', 'AbortError'));
            }
            activeMediaJobs.delete(turnId);
          }
          void notifyCoreSessionEnded(id);
        }
        if (sessions.size >= maxActiveSessions) {
          throw new HttpError(503, 'session_capacity_reached', 'The demo is at session capacity. Please try again later.');
        }
        const identities = getIdentityReadiness(config, false, syntheticFixtureE2ETestMode);
        const session = createSession(secret, currentTime, sessionTtlMs);
        sessions.set(session.id, session.expiresAt);
        const cookieMaxAgeSeconds = Math.floor(sessionTtlMs / 1_000);
        return json(res, 200, { ok: true, identities, expiresAt: session.expiresAt }, { 'set-cookie': `${COOKIE}=${session.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${cookieMaxAgeSeconds}${config.NODE_ENV === 'production' ? '; Secure' : ''}` });
      }
      if (req.method === 'POST' && url.pathname === '/api/fmt-owner/session') {
        if (!isLoopbackAddress(req.socket.remoteAddress)) {
          throw new HttpError(403, 'fmt_owner_local_only', 'Cristian owner access is available only from this local machine.');
        }
        if (
          !fmtOwnerEnabled
          || Buffer.byteLength(fmtOwnerAccessCode) < 32
          || Buffer.byteLength(fmtOwnerSecret) < 32
          || constantTimeEqual(fmtOwnerAccessCode, accessCode)
          || constantTimeEqual(fmtOwnerSecret, secret)
        ) {
          throw new HttpError(503, 'fmt_owner_not_configured', 'The local owner-only access boundary is not configured.');
        }
        if (!secret || !readSessionId(req, secret, sessions, now())) {
          throw new HttpError(401, 'session_required', 'Enter the internal demo code before owner verification.');
        }
        if (!allowFmtOwnerSessionAttempt(req.socket.remoteAddress || 'unknown')) {
          throw new HttpError(429, 'rate_limited', 'Too many owner sign-in attempts. Please wait before trying again.');
        }
        const body = await bodyJson(req);
        if (!body || Object.keys(body).length !== 1 || typeof body.ownerAccessCode !== 'string') {
          throw new HttpError(400, 'invalid_request', 'Enter the separate Cristian owner-only code.');
        }
        if (!constantTimeEqual(body.ownerAccessCode, fmtOwnerAccessCode)) {
          throw new HttpError(401, 'invalid_fmt_owner_code', 'The Cristian owner-only code is not valid.');
        }
        const currentTime = now();
        for (const [id, expiresAt] of fmtOwnerSessions) {
          if (expiresAt <= currentTime) fmtOwnerSessions.delete(id);
        }
        if (fmtOwnerSessions.size >= maxActiveSessions) {
          throw new HttpError(503, 'session_capacity_reached', 'The local owner session is at capacity.');
        }
        const ownerSession = createSession(fmtOwnerSecret, currentTime, fmtOwnerSessionTtlMs);
        fmtOwnerSessions.set(ownerSession.id, ownerSession.expiresAt);
        const cookieMaxAgeSeconds = Math.floor(fmtOwnerSessionTtlMs / 1_000);
        return json(res, 200, {
          ok: true,
          identities: getIdentityReadiness(config, true),
          expiresAt: ownerSession.expiresAt,
          sourceScopeReady: Boolean(
            fmtOwnerScopeId
            && String(config.FMT_OWNER_SOURCE_SCOPE_READY || '').toLowerCase() === 'true'
            && String(config.FMT_OWNER_CORE_SCOPE_VERIFIED || '').toLowerCase() === 'true'
          ),
        }, {
          'set-cookie': `${FMT_OWNER_COOKIE}=${ownerSession.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${cookieMaxAgeSeconds}${config.NODE_ENV === 'production' ? '; Secure' : ''}`,
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/fmt-owner/session/end') {
        const ownerSessionId = readFmtOwnerSessionId(req);
        if (ownerSessionId) fmtOwnerSessions.delete(ownerSessionId);
        res.writeHead(204, {
          'cache-control': 'no-store',
          'set-cookie': `${FMT_OWNER_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${config.NODE_ENV === 'production' ? '; Secure' : ''}`,
        });
        return res.end();
      }
      if (req.method === 'POST' && url.pathname === '/api/session/end') {
        // Signed sessions are also tracked server-side so a copied cookie
        // stops working immediately after logout.
        if (secret) {
          const id = readSessionId(req, secret, sessions, now());
          if (id) {
            sessions.delete(id);
            cancelSessionRequests(id);
            try { mediaStore.deleteSession(id); } catch { /* Core trace deletion still proceeds */ }
            for (const [, entry] of activeMediaJobs) if (entry.sessionId === id) entry.job.cancellation.abort();
            for (const [turnId, entry] of activeMediaJobs) if (entry.sessionId === id) activeMediaJobs.delete(turnId);
            await notifyCoreSessionEnded(id);
          }
        }
        const ownerSessionId = readFmtOwnerSessionId(req);
        if (ownerSessionId) fmtOwnerSessions.delete(ownerSessionId);
        res.writeHead(204, {
          'cache-control': 'no-store',
          'set-cookie': [
            `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${config.NODE_ENV === 'production' ? '; Secure' : ''}`,
            `${FMT_OWNER_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${config.NODE_ENV === 'production' ? '; Secure' : ''}`,
          ],
        });
        return res.end();
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/media/jobs/') && url.pathname.endsWith('/cancel')) {
        if (!secret) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const sessionId = readSessionId(req, secret, sessions, now());
        if (!sessionId) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const match = /^\/api\/media\/jobs\/([A-Za-z0-9_-]{1,128})\/cancel$/.exec(url.pathname);
        if (!match) throw new HttpError(404, 'job_not_found', 'Media job is unavailable.');
        const entry = activeMediaJobs.get(match[1]);
        if (!entry || entry.sessionId !== sessionId) throw new HttpError(404, 'job_not_found', 'Media job is unavailable.');
        requireFmtOwnerForIdentity(req, entry.identityRef);
        if (['completed', 'failed', 'cancelled'].includes(entry.job.state)) throw new HttpError(409, 'job_terminal', 'Media job has already finished.');
        entry.job.cancellation.abort(new DOMException('Media job cancelled', 'AbortError'));
        entry.job.state = 'cancelled';
        entry.job.finishedAt = now();
        mediaStore.deleteTurn(sessionId, match[1]);
        return json(res, 200, { turnId: match[1], state: 'cancelled' });
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/media/jobs/') && url.pathname.endsWith('/event')) {
        if (!secret) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const sessionId = readSessionId(req, secret, sessions, now());
        if (!sessionId) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const match = /^\/api\/media\/jobs\/([A-Za-z0-9_-]{1,128})\/event$/.exec(url.pathname);
        const body = await bodyJson(req);
        const allowed = ['audio_first_intelligible_presented', 'video_first_frame_presented', 'playback_interrupted', 'playback_completed', 'audio_playback_failed', 'video_playback_failed', 'network_interrupted', 'audiovisual_sync_out_of_tolerance'];
        if (!match || body?.turnId !== match[1] || !allowed.includes(body?.outcome)) throw new HttpError(400, 'invalid_job_event', 'Media job event is invalid.');
        const entry = activeMediaJobs.get(match[1]);
        if (!entry || entry.sessionId !== sessionId) throw new HttpError(404, 'job_not_found', 'Media job is unavailable.');
        requireFmtOwnerForIdentity(req, entry.identityRef);
        if (RESTRICTED_PARTICIPANTS.has(entry.identityRef)
            && !participantConsentAuthorized(config, entry.identityRef, [
              'retrieval', 'ai_processing', 'audio_processing', 'video_processing',
              'voice_generation', 'avatar_rendering',
            ], now())) {
          throw new HttpError(403, 'participant_consent_not_authorized', 'Written participant consent does not authorize media events.');
        }
        recordMediaJobOutcome(entry, body.outcome, now());
        return json(res, 200, { turnId: match[1], state: entry.job.state });
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/media/') && !url.pathname.startsWith('/api/media/jobs/')) {
        if (!secret) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const sessionId = readSessionId(req, secret, sessions, now());
        if (!sessionId) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const match = /^\/api\/media\/([A-Za-z0-9_-]{32})$/.exec(url.pathname);
        if (!match) throw new HttpError(404, 'media_not_found', 'Media is unavailable.');
        const item = mediaStore.get(match[1], now());
        if (!item || item.sessionId !== sessionId || item.expiresAt <= now()) {
          throw new HttpError(404, 'media_not_found', 'Media is unavailable.');
        }
        requireFmtOwnerForIdentity(req, item.identityRef);
        if (RESTRICTED_PARTICIPANTS.has(item.identityRef)
            && !participantConsentAuthorized(config, item.identityRef, [
              'retrieval', 'ai_processing', 'audio_processing', 'video_processing',
              'voice_generation', 'avatar_rendering',
            ], now())) {
          mediaStore.delete(match[1]);
          throw new HttpError(403, 'participant_consent_not_authorized', 'Written participant consent does not authorize media access.');
        }
        res.writeHead(200, {
          'content-type': item.asset.mimeType,
          'content-length': item.asset.data.length,
          'cache-control': 'private, no-store, max-age=0',
          'x-content-type-options': 'nosniff',
          'content-disposition': 'inline',
        });
        return res.end(item.asset.data);
      }
      if (req.method === 'POST' && url.pathname === '/api/media/ack') {
        if (!secret) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const sessionId = readSessionId(req, secret, sessions, now());
        if (!sessionId) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const body = await bodyJson(req);
        const allowedKeys = new Set(['mediaUrl', 'turnId', 'identityRef', 'stage', 'atMs', 'sequence', 'presentationTimeMs', 'syncErrorMs', 'droppedFrames', 'audioUnderruns']);
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !allowedKeys.has(key))) {
          throw new HttpError(400, 'invalid_acknowledgement', 'Playback acknowledgement is invalid.');
        }
        const mediaMatch = typeof body.mediaUrl === 'string' ? /^\/api\/media\/([A-Za-z0-9_-]{32})$/.exec(body.mediaUrl) : null;
        if (!mediaMatch || !AVATAR_IDENTITIES.has(body.identityRef) || typeof body.turnId !== 'string' || !MEDIA_ACK_STAGES.has(body.stage) || boundedMetric(body.atMs, 1e9) === null) {
          throw new HttpError(400, 'invalid_acknowledgement', 'Playback acknowledgement is invalid.');
        }
        requireFmtOwnerForIdentity(req, body.identityRef);
        const item = mediaStore.get(mediaMatch[1], now());
        if (!item || item.sessionId !== sessionId || item.expiresAt <= now() || item.identityRef !== body.identityRef || item.turn.turnId !== body.turnId) {
          throw new HttpError(404, 'media_not_found', 'Media is unavailable.');
        }
        if (RESTRICTED_PARTICIPANTS.has(item.identityRef)
            && !participantConsentAuthorized(config, item.identityRef, [
              'retrieval', 'ai_processing', 'audio_processing', 'video_processing',
              'voice_generation', 'avatar_rendering',
            ], now())) {
          mediaStore.delete(mediaMatch[1]);
          throw new HttpError(403, 'participant_consent_not_authorized', 'Written participant consent does not authorize media acknowledgement.');
        }
        const turn = item.turn;
        if (body.stage === 'audio_first_intelligible_presented' || body.stage === 'video_frame_presented') {
          turn.presentationAtMs[body.stage === 'video_frame_presented' ? 'video_first_frame_presented' : body.stage] ??= body.atMs;
        }
        turn.eventStage = body.stage;
        const active = activeMediaJobs.get(body.turnId);
        const acceptedJobEvent = active?.sessionId === sessionId
          ? recordMediaJobOutcome(active, body.stage, now())
          : false;
        if (body.stage === 'video_first_frame_presented' || body.stage === 'video_frame_presented') {
          const sequence = Number.isInteger(body.sequence) && body.sequence >= 0 ? body.sequence : null;
          if (sequence !== null) turn.videoSequence = Math.max(turn.videoSequence, sequence);
        }
        if (acceptedJobEvent && (
          body.stage === 'playback_interrupted' || body.stage === 'playback_completed'
          || body.stage.endsWith('_failed') || body.stage === 'network_interrupted'
          || body.stage === 'audiovisual_sync_out_of_tolerance'
        )) {
          turn.failureCategory = body.stage === 'playback_completed' ? 'playback_completed' : body.stage;
        }
        turn.syncErrorMs = boundedMetric(body.syncErrorMs, 60_000) ?? turn.syncErrorMs;
        turn.droppedFrames = Math.max(turn.droppedFrames, Number.isInteger(body.droppedFrames) && body.droppedFrames >= 0 ? Math.min(body.droppedFrames, 1_000_000) : 0);
        turn.audioUnderruns = Math.max(turn.audioUnderruns, Number.isInteger(body.audioUnderruns) && body.audioUnderruns >= 0 ? Math.min(body.audioUnderruns, 1_000_000) : 0);
        await reportCoreMediaMetrics(turn);
        if (acceptedJobEvent && [
          'playback_interrupted', 'playback_completed', 'audio_playback_failed',
          'video_playback_failed', 'network_interrupted', 'audiovisual_sync_out_of_tolerance',
        ].includes(body.stage)) {
          mediaStore.deleteTurn(sessionId, body.turnId);
        }
        res.writeHead(204, { 'cache-control': 'no-store' });
        return res.end();
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/media/jobs/')) {
        if (!secret || !readSessionId(req, secret, sessions, now())) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const sessionId = readSessionId(req, secret, sessions, now());
        const match = /^\/api\/media\/jobs\/([A-Za-z0-9_-]{1,128})$/.exec(url.pathname);
        if (!match) throw new HttpError(404, 'job_not_found', 'Media job is unavailable.');
        const entry = activeMediaJobs.get(match[1]);
        if (!entry || entry.sessionId !== sessionId) throw new HttpError(404, 'job_not_found', 'Media job is unavailable.');
        requireFmtOwnerForIdentity(req, entry.identityRef);
        if (RESTRICTED_PARTICIPANTS.has(entry.identityRef)
            && !participantConsentAuthorized(config, entry.identityRef, [
              'retrieval', 'ai_processing', 'audio_processing', 'video_processing',
              'voice_generation', 'avatar_rendering',
            ], now())) {
          throw new HttpError(403, 'participant_consent_not_authorized', 'Written participant consent does not authorize media job access.');
        }
        return json(res, 200, { turnId: match[1], state: entry.job.state });
      }
      if (req.method === 'POST' && url.pathname === '/api/query') {
        const sessionId = secret ? readSessionId(req, secret, sessions, now()) : null;
        if (!sessionId) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const requestAbort = new AbortController();
        activeRequestControllers.add(requestAbort);
        if (!activeSessionRequests.has(sessionId)) activeSessionRequests.set(sessionId, new Set());
        activeSessionRequests.get(sessionId).add(requestAbort);
        const removeActiveRequest = () => {
          activeRequestControllers.delete(requestAbort);
          const controllers = activeSessionRequests.get(sessionId);
          controllers?.delete(requestAbort);
          if (controllers?.size === 0) activeSessionRequests.delete(sessionId);
        };
        res.once('finish', removeActiveRequest);
        res.once('close', () => {
          removeActiveRequest();
          if (!res.writableEnded) requestAbort.abort();
        });
        if (!allowQuery(req.socket.remoteAddress || 'unknown')) {
          throw new HttpError(429, 'rate_limited', 'Please wait a moment before asking another question.');
        }
        const body = await bodyJson(req);
        if (!body || Object.keys(body).length !== 2 || !AVATAR_IDENTITIES.has(body.identityRef) || typeof body.question !== 'string' || !body.question.trim() || body.question.length > 4_000) {
          throw new HttpError(400, 'invalid_request', 'Choose a configured avatar and enter a question of up to 4,000 characters.');
        }
        requireFmtOwnerForIdentity(req, body.identityRef);
        const fmtOwnerAuthorized = body.identityRef === 'cristian' && Boolean(readFmtOwnerSessionId(req));
        const identity = getIdentityReadiness(config, fmtOwnerAuthorized, syntheticFixtureE2ETestMode).find((item) => item.identityRef === body.identityRef);
        if (identity?.readiness !== 'operational') {
          throw new HttpError(503, 'identity_not_ready', 'This avatar is not available for queries yet.');
        }
        if (!coreUrl || !coreKey) throw new HttpError(503, 'core_unconfigured', 'The Veridical Mind knowledge service is not configured.');
        let upstream;
        try {
          upstream = await fetchImpl(`${coreUrl}/investor-demo/query`, {
            method: 'POST', headers: {
              authorization: `Bearer ${coreKey}`,
              'content-type': 'application/json',
              'x-request-id': requestId,
              ...(body.identityRef === 'cristian' ? { 'x-vm-owner-scope-id': fmtOwnerScopeId } : {}),
            },
            body: JSON.stringify({ demo_id: body.identityRef, query: body.question.trim(), session_id: sessionId }), signal: AbortSignal.any([AbortSignal.timeout(coreQueryTimeoutMs), requestAbort.signal, shutdownController.signal]),
          });
        } catch (e) {
          if (emergencyShutdownActive()) {
            throw new HttpError(503, 'emergency_shutdown', 'This investor preview is temporarily disabled by its owner.');
          }
          if (requestAbort.signal.aborted) {
            throw new HttpError(410, 'session_ended', 'This investor session has ended.');
          }
          throw new HttpError(e?.name === 'TimeoutError' ? 504 : 502, e?.name === 'TimeoutError' ? 'core_timeout' : 'core_unavailable', e?.name === 'TimeoutError' ? 'The knowledge service took too long. Try again.' : 'The knowledge service is temporarily unavailable. Try again.');
        }
        if (upstream.status === 401 || upstream.status === 403) throw new HttpError(502, 'core_authentication_failed', 'The knowledge service rejected its server credentials.');
        if (!upstream.ok) throw new HttpError(upstream.status === 429 ? 503 : 502, 'core_request_failed', 'The knowledge service could not answer right now. Try again.');
        let data;
        try { data = await upstream.json(); } catch { throw new HttpError(502, 'invalid_core_response', 'The knowledge service returned an unexpected response.'); }
        if (body.identityRef === 'cristian' && !syntheticFixtureE2ETestMode && data?.owner_evaluation_scope_id !== fmtOwnerScopeId) {
          throw new HttpError(502, 'owner_scope_not_enforced', 'Core did not confirm the configured owner-only source scope.');
        }
        if (emergencyShutdownActive()) {
          throw new HttpError(503, 'emergency_shutdown', 'This investor preview is temporarily disabled by its owner.');
        }
        if (requestAbort.signal.aborted) {
          throw new HttpError(410, 'session_ended', 'This investor session has ended.');
        }
        const result = publicResult(data);
        if (result.category === 'A' || result.category === 'B') {
          if (!result.llmInvoked) {
            result.media = { status: 'unavailable', reason: 'core_not_authorized' };
          } else if (RESTRICTED_PARTICIPANTS.has(body.identityRef)
              && !syntheticFixtureE2ETestMode
              && !participantConsentAuthorized(config, body.identityRef, [
                'retrieval', 'ai_processing', 'audio_processing', 'video_processing',
                'voice_generation', 'avatar_rendering',
              ], now())) {
            result.media = { status: 'unavailable', reason: 'participant_consent_not_authorized' };
          } else if (!mediaEnabled) {
            result.media = { status: 'unavailable', reason: 'provider_not_configured' };
          } else if (!mediaProvider) {
            result.media = { status: 'unavailable', reason: 'provider_adapter_unavailable' };
          } else {
            const turn = {
              sessionId,
              identityRef: body.identityRef,
              turnId: result.turnId,
              runId: typeof data.trace?.run_id === 'string' ? data.trace.run_id : null,
              mediaStatus: 'pending',
              presentationAtMs: {},
              syncErrorMs: null,
              droppedFrames: 0,
              audioUnderruns: 0,
              failureCategory: null,
              providerStatus: 'ready',
              eventStage: null,
              videoSequence: 0,
            };
            const job = { state: 'queued', cancellation: new AbortController(), finishedAt: null };
            const jobNow = now();
            for (const [turnId, entry] of activeMediaJobs) {
              const expired = entry.createdAt + mediaTtlMs <= jobNow;
              const terminalExpired = TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)
                && entry.job.finishedAt !== null
                && entry.job.finishedAt !== undefined
                && entry.job.finishedAt + terminalJobRetentionMs <= jobNow;
              if (expired || terminalExpired) activeMediaJobs.delete(turnId);
            }
            // A terminal job may be evicted early only when the registry is at
            // capacity. Active jobs are never pruned to make room for new work.
            if (activeMediaJobs.size >= 512) {
              for (const [turnId, entry] of activeMediaJobs) {
                if (!TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)) continue;
                activeMediaJobs.delete(turnId);
                if (activeMediaJobs.size < 512) break;
              }
            }
            if ([...activeMediaJobs.values()].filter((entry) => !TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)).length >= 512) throw new Error('media job capacity is full');
            const createdAt = now();
            activeMediaJobs.set(result.turnId, { sessionId, identityRef: body.identityRef, job, createdAt });
            let timeout;
            const controller = new AbortController();
            requestAbort.signal.addEventListener('abort', () => controller.abort(), { once: true });
            const timeoutPromise = new Promise((_, reject) => {
              timeout = setTimeout(() => {
                const error = new Error('media provider timed out');
                error.name = 'TimeoutError';
                controller.abort(error);
                reject(error);
              }, mediaProviderTimeoutMs);
            });
            const requestAborted = new Promise((_, reject) => {
              if (requestAbort.signal.aborted) {
                const error = new Error('request was cancelled');
                error.name = 'AbortError';
                reject(error);
              } else {
                requestAbort.signal.addEventListener('abort', () => {
                  const error = new Error('request was cancelled');
                  error.name = 'AbortError';
                  reject(error);
                }, { once: true });
              }
            });
            try {
              job.state = 'running';
              const providerSignal = AbortSignal.any([controller.signal, job.cancellation.signal, shutdownController.signal]);
              const generated = await Promise.race([
                Promise.resolve().then(async () => {
                  const output = await mediaProvider.generate({
                    identityRef: body.identityRef,
                    answer: result.answer,
                    sources: result.sources,
                    category: result.category,
                    turnId: result.turnId,
                  }, { signal: providerSignal });

                  // The timeout/cancellation race may already have returned to
                  // the caller while a provider that ignores AbortSignal is still
                  // running. Dispose of any late result before normalizing it.
                  if (providerSignal.aborted) {
                    await Promise.all([
                      discardMediaAsset(output?.audio),
                      discardMediaAsset(output?.video),
                    ]);
                    throw providerSignal.reason || new DOMException('Media generation cancelled', 'AbortError');
                  }

                  let audio;
                  let video;
                  try {
                    audio = await normalizeMediaAsset(output?.audio, 'audio', providerSignal);
                    video = await normalizeMediaAsset(output?.video, 'video', providerSignal);
                    return { ...output, audio, video };
                  } catch (error) {
                    audio?.data?.fill(0);
                    video?.data?.fill(0);
                    await Promise.all([
                      discardMediaAsset(output?.audio),
                      discardMediaAsset(output?.video),
                    ]);
                    throw error;
                  }
                }),
                timeoutPromise,
                requestAborted,
              ]);
              const audio = generated.audio;
              const video = generated.video;
              // A session logout or job cancellation may race a provider that
              // returns buffered media despite its AbortSignal being set.
              if (
                requestAbort.signal.aborted
                || controller.signal.aborted
                || job.cancellation.signal.aborted
                || job.state !== 'running'
              ) {
                audio.data.fill(0);
                video.data.fill(0);
                throw new DOMException('Media generation cancelled', 'AbortError');
              }
              mediaStore.prune(now());
              if (mediaStore.size + 2 > maxMediaEntries) {
                throw new Error('protected media capacity is full');
              }
              const audioId = randomBytes(24).toString('base64url');
              const videoId = randomBytes(24).toString('base64url');
              const expiresAt = now() + mediaTtlMs;
              try {
                mediaStore.put(audioId, { sessionId, identityRef: body.identityRef, expiresAt, asset: audio, turn }, now());
                mediaStore.put(videoId, { sessionId, identityRef: body.identityRef, expiresAt, asset: video, turn }, now());
              } catch (error) {
                // Publishing the audio/video pair is transactional: if either
                // insert fails, remove any first-half insert and scrub both
                // normalized buffers before returning unavailable media.
                try {
                  mediaStore.deleteTurn(sessionId, result.turnId);
                } catch {
                  // The byte buffers are scrubbed below even if store cleanup fails.
                }
                audio.data.fill(0);
                video.data.fill(0);
                throw error;
              }
              const offset = boundedMetric(generated.audioFirstIntelligibleOffsetMs, 60_000);
              result.media = {
                status: 'ready',
                audioUrl: `/api/media/${audioId}`,
                videoUrl: `/api/media/${videoId}`,
                audioFirstIntelligibleOffsetMs: offset ?? 0,
                audioFirstIntelligibleSequence: Number.isInteger(generated.audioFirstIntelligibleSequence) && generated.audioFirstIntelligibleSequence >= 0 ? generated.audioFirstIntelligibleSequence : 0,
                syncToleranceMs: boundedMetric(generated.syncToleranceMs, 500) ?? 80,
                expiresAt: new Date(expiresAt).toISOString(),
              };
              turn.mediaStatus = 'ready';
              job.state = 'ready';
            } catch (error) {
              if (emergencyShutdownActive()) {
                job.state = 'cancelled';
                job.finishedAt = now();
                job.cancellation.abort(new DOMException('Investor emergency shutdown', 'AbortError'));
                turn.providerStatus = 'failed';
                turn.mediaStatus = 'interrupted';
                turn.failureCategory = 'emergency_shutdown';
                mediaStore.deleteTurn(sessionId, result.turnId);
                return json(res, 503, {
                  error: {
                    code: 'emergency_shutdown',
                    message: 'This investor preview is temporarily disabled by its owner.',
                  },
                });
              }
              if (requestAbort.signal.aborted) {
                // A disconnected browser is also a job cancellation. Mark the
                // record terminal so polling cannot report a stale "running"
                // state until the periodic TTL sweep eventually removes it.
                recordMediaJobOutcome(activeMediaJobs.get(result.turnId), 'playback_interrupted', now());
                if (!TERMINAL_MEDIA_JOB_STATES.has(job.state)) {
                  job.state = 'cancelled';
                  job.finishedAt = now();
                }
                turn.providerStatus = 'failed';
                turn.mediaStatus = 'interrupted';
                turn.failureCategory = 'request_aborted';
                mediaStore.deleteTurn(sessionId, result.turnId);
                return;
              }
              if (job.cancellation.signal.aborted) {
                turn.providerStatus = 'failed'; turn.failureCategory = 'playback_interrupted';
                await reportCoreMediaMetrics(turn);
                result.media = { status: 'unavailable', reason: 'provider_cancelled' };
                return json(res, 200, result);
              }
              if (!TERMINAL_MEDIA_JOB_STATES.has(job.state)) {
                job.state = 'failed';
                job.finishedAt = now();
              }
              turn.providerStatus = 'failed';
              turn.mediaStatus = 'failed';
              turn.failureCategory = error?.name === 'TimeoutError' ? 'provider_timeout' : 'provider_failure';
              await reportCoreMediaMetrics(turn);
              result.media = {
                status: 'unavailable',
                reason: error?.name === 'TimeoutError' ? 'provider_timeout' : 'provider_failed',
              };
            } finally {
              clearTimeout(timeout);
              controller.abort();
              if (job.state === 'running') {
                job.state = 'failed';
                job.finishedAt = now();
              }
            }
          }
        } else {
          result.media = { status: 'unavailable', reason: 'core_not_authorized' };
        }
        return json(res, 200, result);
      }
      if (req.method === 'POST' && url.pathname === '/api/avatar/synthetic/query') {
        if (!secret || !readSessionId(req, secret, sessions, now())) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        if (!allowQuery(req.socket.remoteAddress || 'unknown')) {
          throw new HttpError(429, 'rate_limited', 'Please wait a moment before asking another question.');
        }
        const body = await bodyJson(req);
        if (!body || Object.keys(body).length !== 2 || !AVATAR_IDENTITIES.has(body.identityRef) || typeof body.question !== 'string' || !body.question.trim() || body.question.length > 4_000) {
          throw new HttpError(400, 'invalid_request', 'Choose a configured avatar and enter a question of up to 4,000 characters.');
        }
        // Synthetic fixtures are not participant data; this route must remain bound
        // to Core's synthetic-only retrieval and synthetic media adapters.
        if (!coreUrl || !coreKey) throw new HttpError(503, 'core_unconfigured', 'The Veridical Mind knowledge service is not configured.');
        let upstream;
        try {
          upstream = await fetchImpl(`${coreUrl}/avatar/synthetic/query`, {
            method: 'POST', headers: { authorization: `Bearer ${coreKey}`, 'content-type': 'application/json', 'x-request-id': requestId },
            body: JSON.stringify({ identity_ref: body.identityRef, query: body.question.trim() }), signal: AbortSignal.timeout(20_000),
          });
        } catch (e) {
          throw new HttpError(e?.name === 'TimeoutError' ? 504 : 502, e?.name === 'TimeoutError' ? 'core_timeout' : 'core_unavailable', e?.name === 'TimeoutError' ? 'The knowledge service took too long. Try again.' : 'The knowledge service is temporarily unavailable. Try again.');
        }
        if (upstream.status === 401 || upstream.status === 403) throw new HttpError(502, 'core_authentication_failed', 'The knowledge service rejected its server credentials.');
        if (!upstream.ok) throw new HttpError(upstream.status === 404 ? 503 : 502, 'core_avatar_unavailable', 'The Core synthetic avatar path is unavailable.');
        let data;
        try { data = await upstream.json(); } catch { throw new HttpError(502, 'invalid_core_response', 'The knowledge service returned an unexpected response.'); }
        if (!data || data.identity_ref !== body.identityRef || !['A', 'B', 'C'].includes(data.category) || typeof data.response !== 'string' || typeof data.llm_invoked !== 'boolean' || !data.media || !Number.isInteger(data.media.tts_calls) || !Number.isInteger(data.media.renderer_calls) || (data.category === 'C' && (data.llm_invoked || data.media.tts_calls !== 0 || data.media.renderer_calls !== 0)) || (data.category !== 'C' && !data.llm_invoked)) {
          throw new HttpError(502, 'invalid_core_response', 'The knowledge service returned an inconsistent authorization result.');
        }
        return json(res, 200, {
          identity: data.identity_ref,
          answer: data.response,
          category: data.category,
          llmInvoked: data.llm_invoked,
          status: data.category === 'C' ? 'insufficient' : 'answered',
          media: data.media,
        });
      }
      if (req.method === 'GET' && url.pathname === '/') {
        const html = await readFile(path.join(PUBLIC, 'index.html'));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-security-policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
        return res.end(html);
      }
      if (req.method === 'GET' && ['/app.css', '/app.js', '/avatar-client.mjs', '/avatar.css'].includes(url.pathname)) {
        const ext = path.extname(url.pathname);
        const body = await readFile(path.join(PUBLIC, path.basename(url.pathname)));
        return res.writeHead(200, { 'content-type': ext === '.css' ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }).end(body);
      }
      return json(res, 404, { error: { code: 'not_found', message: 'Page not found.' } });
    } catch (e) {
      if (res.destroyed) return;
      const error = e instanceof HttpError ? e : new HttpError(500, 'internal_error', 'Something went wrong. Please try again.');
      return json(res, error.status, { error: { code: error.code, message: error.message } });
    }
  });

  // Expiry must not depend on a later request arriving to trigger cleanup.
  const cleanupTimer = setInterval(() => {
    const currentTime = now();
    emergencyShutdownActive();
    try {
      mediaStore.prune(currentTime);
    } catch {
      // The store remains fail-closed on reads; the next sweep retries cleanup.
    }

    for (const [ownerSessionId, expiresAt] of fmtOwnerSessions) {
      if (expiresAt <= currentTime) fmtOwnerSessions.delete(ownerSessionId);
    }

    for (const [sessionId, expiresAt] of sessions) {
      if (expiresAt > currentTime) continue;
      sessions.delete(sessionId);
      cancelSessionRequests(sessionId, 'Investor session expired');
      void notifyCoreSessionEnded(sessionId);
      try {
        mediaStore.deleteSession(sessionId);
      } catch {
        // Continue cancelling jobs even if a custom store reports a deletion error.
      }
      for (const [turnId, entry] of activeMediaJobs) {
        if (entry.sessionId !== sessionId) continue;
        if (!TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)) {
          entry.job.state = 'cancelled';
          entry.job.finishedAt = currentTime;
          entry.job.cancellation.abort(new DOMException('Session expired', 'AbortError'));
        }
        activeMediaJobs.delete(turnId);
      }
    }

    for (const sessionId of pendingCoreSessionCleanup) {
      void notifyCoreSessionEnded(sessionId);
    }

    for (const [turnId, entry] of activeMediaJobs) {
      const mediaExpired = entry.createdAt + mediaTtlMs <= currentTime;
      const terminalExpired = TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)
        && entry.job.finishedAt != null
        && entry.job.finishedAt + terminalJobRetentionMs <= currentTime;
      if (!mediaExpired && !terminalExpired) continue;
      if (!TERMINAL_MEDIA_JOB_STATES.has(entry.job.state)) {
        entry.job.state = 'cancelled';
        entry.job.finishedAt = currentTime;
        entry.job.cancellation.abort(new DOMException('Media job expired', 'AbortError'));
      }
      activeMediaJobs.delete(turnId);
    }
  }, cleanupIntervalMs);
  cleanupTimer.unref?.();
  server.on('close', () => clearInterval(cleanupTimer));
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '127.0.0.1';
  createServer().listen(port, host, () => console.log(`Investor demo listening on http://${host}:${port}`));
}
