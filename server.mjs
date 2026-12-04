import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHmac, timingSafeEqual, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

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
const LIMIT_WINDOW_MS = 60_000;
const REQUEST_LIMIT = 24;
const DEFAULT_SESSION_ATTEMPT_LIMIT = 5;
const DEFAULT_SESSION_WINDOW_MS = 15 * 60_000;
const DEFAULT_MAX_ACTIVE_SESSIONS = 1_024;
const MAX_BODY = 8_192;
const MAX_MEDIA_ASSET_BYTES = 24 * 1024 * 1024;
const MEDIA_MIME_TYPES = new Set(['audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/webm', 'video/mp4', 'video/webm']);
const MEDIA_ACK_STAGES = new Set([
  'audio_first_intelligible_presented', 'video_first_frame_presented',
  'playback_interrupted', 'playback_completed', 'audio_playback_failed',
  'video_playback_failed', 'network_interrupted',
  'audiovisual_sync_out_of_tolerance',
]);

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

function createSession(secret, now = Date.now()) {
  const id = randomBytes(18).toString('base64url');
  const expiresAt = now + 8 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ exp: expiresAt, id })).toString('base64url');
  return { id, expiresAt, token: `${payload}.${sign(payload, secret)}` };
}

function readSessionId(req, secret, sessions, now = Date.now()) {
  const raw = req.headers.cookie?.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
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

function getIdentityReadiness(config) {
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
  return Object.entries(IDENTITY_READINESS).map(([identityRef, defaultReadiness]) => ({
    identityRef,
    readiness: verified.has(identityRef) ? 'operational' : defaultReadiness,
  }));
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

function normalizeMediaAsset(asset, kind) {
  if (!asset || !MEDIA_MIME_TYPES.has(asset.mimeType)) {
    throw new Error('media asset type is not allowed');
  }
  if ((kind === 'audio') !== asset.mimeType.startsWith('audio/')) {
    throw new Error('media asset kind does not match its type');
  }
  const data = Buffer.isBuffer(asset.data)
    ? asset.data
    : asset.data instanceof Uint8Array ? Buffer.from(asset.data) : null;
  if (!data || data.length === 0 || data.length > MAX_MEDIA_ASSET_BYTES) {
    throw new Error('media asset size is invalid');
  }
  return { data, mimeType: asset.mimeType };
}

function boundedMetric(value, max = 1_000_000) {
  return Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

export function createServer(config = process.env, fetchImpl = fetch, options = {}) {
  const secret = config.INVESTOR_SESSION_SECRET || '';
  const accessCode = config.INVESTOR_DEMO_ACCESS_CODE || '';
  const coreUrl = (config.CORE_API_URL || '').replace(/\/$/, '');
  const coreKey = config.INVESTOR_DEMO_API_KEY || '';
  const now = options.now || (() => Date.now());
  const sessions = new Map();
  // The production entry point has no provider adapter. Tests and a future
  // explicitly reviewed server adapter may opt in through trusted options.
  const mediaEnabled = config.INVESTOR_MEDIA_ENABLED === 'true'
    && (options.enableMediaProvider === true || options.mediaProvider?.approved === true);
  const mediaProvider = mediaEnabled && typeof options.mediaProvider?.generate === 'function'
    ? options.mediaProvider : null;
  const mediaTtlMs = positiveInteger(config.INVESTOR_MEDIA_TTL_MS, 5 * 60_000, 10_000, 60 * 60_000);
  const mediaProviderTimeoutMs = positiveInteger(config.INVESTOR_MEDIA_TIMEOUT_MS, 15_000, 500, 60_000);
  const maxMediaEntries = positiveInteger(config.INVESTOR_MEDIA_MAX_ENTRIES, 256, 1, 4096);
  const mediaEntries = new Map();
  const sessionAttemptLimit = positiveInteger(config.INVESTOR_SESSION_RATE_LIMIT, DEFAULT_SESSION_ATTEMPT_LIMIT, 1, 100);
  const sessionWindowMs = positiveInteger(config.INVESTOR_SESSION_RATE_WINDOW_MS, DEFAULT_SESSION_WINDOW_MS, 1_000, 24 * 60 * 60_000);
  const maxActiveSessions = positiveInteger(config.INVESTOR_MAX_ACTIVE_SESSIONS, DEFAULT_MAX_ACTIVE_SESSIONS, 1, 10_000);
  const allowSessionAttempt = createRateLimiter({ limit: sessionAttemptLimit, windowMs: sessionWindowMs, now });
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
  return http.createServer(async (req, res) => {
    const requestId = randomUUID();
    res.setHeader('x-request-id', requestId);
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { status: 'ok', service: 'investor-app', coreConfigured: Boolean(coreUrl && coreKey), coreReachability: 'not_checked', mediaProviderConfigured: Boolean(mediaProvider) });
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
          if (expiresAt <= currentTime) sessions.delete(id);
        }
        if (sessions.size >= maxActiveSessions) {
          throw new HttpError(503, 'session_capacity_reached', 'The demo is at session capacity. Please try again later.');
        }
        const identities = getIdentityReadiness(config);
        const session = createSession(secret, currentTime);
        sessions.set(session.id, session.expiresAt);
        return json(res, 200, { ok: true, identities }, { 'set-cookie': `${COOKIE}=${session.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${config.NODE_ENV === 'production' ? '; Secure' : ''}` });
      }
      if (req.method === 'POST' && url.pathname === '/api/session/end') {
        // Signed sessions are also tracked server-side so a copied cookie
        // stops working immediately after logout.
        if (secret) {
          const id = readSessionId(req, secret, sessions);
          if (id) {
            sessions.delete(id);
            for (const [mediaId, item] of mediaEntries) {
              if (item.sessionId === id) mediaEntries.delete(mediaId);
            }
          }
        }
        res.writeHead(204, { 'cache-control': 'no-store', 'set-cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${config.NODE_ENV === 'production' ? '; Secure' : ''}` });
        return res.end();
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/media/')) {
        if (!secret) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const sessionId = readSessionId(req, secret, sessions);
        if (!sessionId) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const match = /^\/api\/media\/([A-Za-z0-9_-]{32})$/.exec(url.pathname);
        if (!match) throw new HttpError(404, 'media_not_found', 'Media is unavailable.');
        const item = mediaEntries.get(match[1]);
        if (!item || item.sessionId !== sessionId || item.expiresAt <= now()) {
          if (item?.expiresAt <= now()) mediaEntries.delete(match[1]);
          throw new HttpError(404, 'media_not_found', 'Media is unavailable.');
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
        const sessionId = readSessionId(req, secret, sessions);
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
        const item = mediaEntries.get(mediaMatch[1]);
        if (!item || item.sessionId !== sessionId || item.expiresAt <= now() || item.identityRef !== body.identityRef || item.turn.turnId !== body.turnId) {
          if (item?.expiresAt <= now()) mediaEntries.delete(mediaMatch[1]);
          throw new HttpError(404, 'media_not_found', 'Media is unavailable.');
        }
        const turn = item.turn;
        if (body.stage === 'audio_first_intelligible_presented' || body.stage === 'video_first_frame_presented') {
          turn.presentationAtMs[body.stage] ??= body.atMs;
        }
        if (body.stage === 'video_first_frame_presented') {
          const sequence = Number.isInteger(body.sequence) && body.sequence >= 0 ? body.sequence : null;
          if (sequence !== null) turn.videoSequence = Math.max(turn.videoSequence, sequence);
        }
        if (body.stage === 'playback_interrupted' || body.stage === 'playback_completed' || body.stage.endsWith('_failed') || body.stage === 'network_interrupted' || body.stage === 'audiovisual_sync_out_of_tolerance') {
          turn.failureCategory = body.stage === 'playback_completed' ? null : body.stage;
        }
        turn.syncErrorMs = boundedMetric(body.syncErrorMs, 60_000) ?? turn.syncErrorMs;
        turn.droppedFrames = Math.max(turn.droppedFrames, Number.isInteger(body.droppedFrames) && body.droppedFrames >= 0 ? Math.min(body.droppedFrames, 1_000_000) : 0);
        turn.audioUnderruns = Math.max(turn.audioUnderruns, Number.isInteger(body.audioUnderruns) && body.audioUnderruns >= 0 ? Math.min(body.audioUnderruns, 1_000_000) : 0);
        await reportCoreMediaMetrics(turn);
        res.writeHead(204, { 'cache-control': 'no-store' });
        return res.end();
      }
      if (req.method === 'POST' && url.pathname === '/api/query') {
        const sessionId = secret ? readSessionId(req, secret, sessions) : null;
        if (!sessionId) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        const requestAbort = new AbortController();
        res.once('close', () => { if (!res.writableEnded) requestAbort.abort(); });
        if (!allowQuery(req.socket.remoteAddress || 'unknown')) {
          throw new HttpError(429, 'rate_limited', 'Please wait a moment before asking another question.');
        }
        const body = await bodyJson(req);
        if (!body || Object.keys(body).length !== 2 || !AVATAR_IDENTITIES.has(body.identityRef) || typeof body.question !== 'string' || !body.question.trim() || body.question.length > 4_000) {
          throw new HttpError(400, 'invalid_request', 'Choose a configured avatar and enter a question of up to 4,000 characters.');
        }
        const identity = getIdentityReadiness(config).find((item) => item.identityRef === body.identityRef);
        if (identity?.readiness !== 'operational') {
          throw new HttpError(503, 'identity_not_ready', 'This avatar is not available for queries yet.');
        }
        if (!coreUrl || !coreKey) throw new HttpError(503, 'core_unconfigured', 'The Veridical Mind knowledge service is not configured.');
        let upstream;
        try {
          upstream = await fetchImpl(`${coreUrl}/investor-demo/query`, {
            method: 'POST', headers: { authorization: `Bearer ${coreKey}`, 'content-type': 'application/json', 'x-request-id': requestId },
            body: JSON.stringify({ demo_id: body.identityRef, query: body.question.trim() }), signal: AbortSignal.any([AbortSignal.timeout(20_000), requestAbort.signal]),
          });
        } catch (e) {
          throw new HttpError(e?.name === 'TimeoutError' ? 504 : 502, e?.name === 'TimeoutError' ? 'core_timeout' : 'core_unavailable', e?.name === 'TimeoutError' ? 'The knowledge service took too long. Try again.' : 'The knowledge service is temporarily unavailable. Try again.');
        }
        if (upstream.status === 401 || upstream.status === 403) throw new HttpError(502, 'core_authentication_failed', 'The knowledge service rejected its server credentials.');
        if (!upstream.ok) throw new HttpError(upstream.status === 429 ? 503 : 502, 'core_request_failed', 'The knowledge service could not answer right now. Try again.');
        let data;
        try { data = await upstream.json(); } catch { throw new HttpError(502, 'invalid_core_response', 'The knowledge service returned an unexpected response.'); }
        if (requestAbort.signal.aborted) return;
        const result = publicResult(data);
        if (result.category === 'A' || result.category === 'B') {
          if (!result.llmInvoked) {
            result.media = { status: 'unavailable', reason: 'core_not_authorized' };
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
              presentationAtMs: {},
              syncErrorMs: null,
              droppedFrames: 0,
              audioUnderruns: 0,
              failureCategory: null,
              providerStatus: 'ready',
              videoSequence: 0,
            };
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
              const generated = await Promise.race([
                Promise.resolve().then(() => mediaProvider.generate({
                  identityRef: body.identityRef,
                  answer: result.answer,
                  sources: result.sources,
                  category: result.category,
                  turnId: result.turnId,
                }, { signal: controller.signal })),
                timeoutPromise,
                requestAborted,
              ]);
              const audio = normalizeMediaAsset(generated?.audio, 'audio');
              const video = normalizeMediaAsset(generated?.video, 'video');
              for (const [mediaId, item] of mediaEntries) {
                if (item.expiresAt <= now()) mediaEntries.delete(mediaId);
              }
              if (mediaEntries.size + 2 > maxMediaEntries) {
                throw new Error('protected media capacity is full');
              }
              const audioId = randomBytes(24).toString('base64url');
              const videoId = randomBytes(24).toString('base64url');
              const expiresAt = now() + mediaTtlMs;
              mediaEntries.set(audioId, { sessionId, identityRef: body.identityRef, expiresAt, asset: audio, turn });
              mediaEntries.set(videoId, { sessionId, identityRef: body.identityRef, expiresAt, asset: video, turn });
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
            } catch (error) {
              if (requestAbort.signal.aborted) return;
              turn.providerStatus = 'failed';
              turn.failureCategory = error?.name === 'TimeoutError' ? 'provider_timeout' : 'provider_failure';
              await reportCoreMediaMetrics(turn);
              result.media = {
                status: 'unavailable',
                reason: error?.name === 'TimeoutError' ? 'provider_timeout' : 'provider_failed',
              };
            } finally {
              clearTimeout(timeout);
              controller.abort();
            }
          }
        } else {
          result.media = { status: 'unavailable', reason: 'core_not_authorized' };
        }
        return json(res, 200, result);
      }
      if (req.method === 'POST' && url.pathname === '/api/avatar/synthetic/query') {
        if (!secret || !readSessionId(req, secret, sessions)) throw new HttpError(401, 'session_required', 'Enter the demo access code to continue.');
        if (!allowQuery(req.socket.remoteAddress || 'unknown')) {
          throw new HttpError(429, 'rate_limited', 'Please wait a moment before asking another question.');
        }
        const body = await bodyJson(req);
        if (!body || Object.keys(body).length !== 2 || !AVATAR_IDENTITIES.has(body.identityRef) || typeof body.question !== 'string' || !body.question.trim() || body.question.length > 4_000) {
          throw new HttpError(400, 'invalid_request', 'Choose a configured avatar and enter a question of up to 4,000 characters.');
        }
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
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '127.0.0.1';
  createServer().listen(port, host, () => console.log(`Investor demo listening on http://${host}:${port}`));
}
