import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { participantConsentAuthorized } from '../src/participant-consent.mjs';

const secret = 'synthetic-test-secret-with-more-than-32-bytes';

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function registryFor({ status = 'granted', scopes = ['retrieval', 'ai_processing'], expires_at = null } = {}) {
  const entries = [{
    participant_ref: 'karen_neumann',
    status,
    scopes,
    consent_evidence_sha256: 'a'.repeat(64),
    verified_by: 'synthetic-test-reviewer',
    verified_at: '2026-12-12T00:00:00Z',
    expires_at,
  }];
  const payload = { version: 1, entries };
  const signature = createHmac('sha256', secret).update(stableStringify(payload)).digest('hex');
  return { ...payload, signature };
}

function withRegistry(registry, fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'vm-consent-'));
  const registryPath = path.join(dir, 'registry.json');
  writeFileSync(registryPath, JSON.stringify(registry), 'utf8');
  try {
    return fn({
      VM_PARTICIPANT_CONSENT_REGISTRY_PATH: registryPath,
      VM_PARTICIPANT_CONSENT_HMAC_KEY: secret,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('restricted participants are denied when no signed written-consent registry is configured', () => {
  assert.equal(participantConsentAuthorized({}, 'karen_neumann', ['retrieval']), false);
  assert.equal(participantConsentAuthorized({}, 'demian_muller', ['retrieval']), false);
  assert.equal(participantConsentAuthorized({}, 'marcela_thais', ['retrieval']), false);
});

test('verified written consent grants only explicit scopes', () => {
  const registry = registryFor();
  withRegistry(registry, (config) => {
    assert.equal(participantConsentAuthorized(config, 'karen_neumann', ['retrieval', 'ai_processing']), true);
    assert.equal(participantConsentAuthorized(config, 'karen_neumann', ['voice_generation']), false);
  });
});

test('revoked and expired consent are denied', () => {
  withRegistry(registryFor({ status: 'revoked' }), (config) => {
    assert.equal(participantConsentAuthorized(config, 'karen_neumann', ['retrieval']), false);
  });
  withRegistry(registryFor({ expires_at: '2026-12-11T00:00:00Z' }), (config) => {
    assert.equal(participantConsentAuthorized(config, 'karen_neumann', ['retrieval'], Date.parse('2026-12-12T00:00:00Z')), false);
  });
});

test('untrusted or duplicate registry entries are denied', () => {
  const tampered = registryFor();
  tampered.entries[0].scopes.push('avatar_rendering');
  withRegistry(tampered, (config) => {
    assert.equal(participantConsentAuthorized(config, 'karen_neumann', ['retrieval']), false);
  });
  const duplicate = registryFor();
  duplicate.entries.push({ ...duplicate.entries[0] });
  const payload = { version: duplicate.version, entries: duplicate.entries };
  duplicate.signature = createHmac('sha256', secret).update(stableStringify(payload)).digest('hex');
  withRegistry(duplicate, (config) => {
    assert.equal(participantConsentAuthorized(config, 'karen_neumann', ['retrieval']), false);
  });
});

test('Cristian is not subject to the K/D/M consent registry', () => {
  assert.equal(participantConsentAuthorized({}, 'cristian', ['retrieval', 'ai_processing']), true);
});
