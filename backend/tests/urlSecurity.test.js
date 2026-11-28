const test = require("node:test");
const assert = require("node:assert/strict");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret";
const {
  encryptId,
  decryptId,
  escapeRegex,
  serializeWithEncryptedId,
} = require("../src/utils/urlSecurity");

test("encryptId and decryptId round-trip a valid MongoDB ObjectId", () => {
  const rawId = "6748a1b2c3d4e5f60718293a";
  const token = encryptId(rawId);

  assert.notEqual(token, rawId);
  assert.equal(decryptId(token), rawId);
});

test("decryptId rejects raw ObjectIds and tampered tokens", () => {
  const rawId = "6748a1b2c3d4e5f60718293a";
  assert.equal(decryptId(rawId), null);

  const token = encryptId(rawId);
  const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
  assert.equal(decryptId(tampered), null);
});

test("escapeRegex neutralizes regex injection characters", () => {
  assert.equal(escapeRegex("  CS.*(101)+?[a-z]$  "), "CS\\.\\*\\(101\\)\\+\\?\\[a-z\\]\\$");
});

test("serializeWithEncryptedId masks _id without mutating source object", () => {
  const source = { _id: "6748a1b2c3d4e5f60718293a", title: "OS Notes" };
  const serialized = serializeWithEncryptedId(source);

  assert.notEqual(serialized._id, source._id);
  assert.equal(decryptId(serialized._id), source._id);
  assert.equal(serialized.title, "OS Notes");
});
