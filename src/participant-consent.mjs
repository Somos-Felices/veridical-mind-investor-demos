import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const RESTRICTED_PARTICIPANTS = new Set([
  'karen_neumann',
  'demian_muller',
  'marcela_thais',
]);

export const ALLOWED_CONSENT_SCOPES = new Set([
  'ingestion',
  'retrieval',
  'ai_processing',
  'audio_processing',
  'video_processing',
  'voice_generation',
  'avatar_rendering',
]);

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function validDate(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Verify the signed metadata register. Raw consent evidence remains outside the repository. */
export function participantConsentAuthorized(
  config,
  participantRef,
  requiredScopes,
  now = Date.now(),
) {
  if (!RESTRICTED_PARTICIPANTS.has(participantRef)) return true;
  const required = new Set(requiredScopes);
  if (!required.size || [...required].some((scope) => !ALLOWED_CONSENT_SCOPES.has(scope))) return false;

  const registryPath = String(config.VM_PARTICIPANT_CONSENT_REGISTRY_PATH || '').trim();
  const secret = String(config.VM_PARTICIPANT_CONSENT_HMAC_KEY || '');
  if (!registryPath || secret.length < 32) return false;

  try {
    const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
    if (!registry || registry.version !== 1 || !Array.isArray(registry.entries)) return false;
    if (typeof registry.signature !== 'string' || !/^[0-9a-f]{64}$/.test(registry.signature)) return false;
    const payload = stableStringify({ version: registry.version, entries: registry.entries });
    const expected = createHmac('sha256', secret).update(payload).digest('hex');
    const suppliedBytes = Buffer.from(registry.signature, 'hex');
    const expectedBytes = Buffer.from(expected, 'hex');
    if (suppliedBytes.length !== expectedBytes.length || !timingSafeEqual(suppliedBytes, expectedBytes)) return false;

    const entries = registry.entries.filter((entry) => entry?.participant_ref === participantRef);
    if (entries.length !== 1) return false;
    const entry = entries[0];
    if (entry.status !== 'granted') return false;
    if (typeof entry.consent_evidence_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.consent_evidence_sha256)) return false;
    if (typeof entry.verified_by !== 'string' || !entry.verified_by.trim()) return false;
    const verifiedAt = validDate(entry.verified_at);
    if (verifiedAt === null || verifiedAt > now) return false;
    if (entry.expires_at !== null && entry.expires_at !== undefined) {
      const expiresAt = validDate(entry.expires_at);
      if (expiresAt === null || expiresAt <= now) return false;
    }
    if (!Array.isArray(entry.scopes) || entry.scopes.some((scope) => typeof scope !== 'string' || !ALLOWED_CONSENT_SCOPES.has(scope))) return false;
    const granted = new Set(entry.scopes);
    return [...required].every((scope) => granted.has(scope));
  } catch {
    return false;
  }
}
