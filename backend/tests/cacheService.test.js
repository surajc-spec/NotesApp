const test = require("node:test");
const assert = require("node:assert/strict");

const cacheService = require("../src/services/cacheService");

test("cacheService stores and retrieves cached values", async () => {
  await cacheService.set("cache:/api/notes/view-notes?branch=CS", { notes: ["n1"] }, 60);
  const hit = await cacheService.get("cache:/api/notes/view-notes?branch=CS");

  assert.ok(hit);
  assert.deepEqual(hit.data, { notes: ["n1"] });
});

test("cacheService.flush only invalidates cache:* keys and preserves other keys", async () => {
  await cacheService.set("cache:/api/notes/test-1", { ok: true }, 60);
  await cacheService.set("ratelimit:127.0.0.1", { count: 5 }, 60);

  await cacheService.flush();

  const clearedCache = await cacheService.get("cache:/api/notes/test-1");
  const preservedKey = await cacheService.get("ratelimit:127.0.0.1");

  assert.equal(clearedCache, null);
  assert.ok(preservedKey);
  assert.deepEqual(preservedKey.data, { count: 5 });

  await cacheService.invalidatePrefix("ratelimit:");
});
