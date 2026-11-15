import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../server.mjs';

test('rate limiter enforces a fixed window independently per key', () => {
  let currentTime = 0;
  const allow = createRateLimiter({
    limit: 2,
    windowMs: 100,
    now: () => currentTime,
  });

  assert.equal(allow('client-a'), true);
  assert.equal(allow('client-a'), true);
  assert.equal(allow('client-a'), false);
  assert.equal(allow('client-b'), true);

  currentTime = 100;
  assert.equal(allow('client-a'), true);
});

test('rate limiter bounds buckets and evicts the least recently used key', () => {
  const allow = createRateLimiter({
    limit: 1,
    windowMs: 100,
    now: () => 0,
    maxBuckets: 2,
  });

  assert.equal(allow('client-a'), true);
  assert.equal(allow('client-b'), true);

  // Access A again: B becomes the least recently used entry.
  assert.equal(allow('client-a'), false);

  // Adding C evicts B, while A keeps its active limit.
  assert.equal(allow('client-c'), true);
  assert.equal(allow('client-a'), false);

  // B was evicted, so it receives a fresh bucket when it returns.
  assert.equal(allow('client-b'), true);
});

test('rate limiter rejects invalid bucket capacities', () => {
  assert.throws(
    () => createRateLimiter({ limit: 1, windowMs: 100, maxBuckets: 0 }),
    /maxBuckets must be a positive safe integer/,
  );
});
