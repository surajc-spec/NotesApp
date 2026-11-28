const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret";
const { authUser, authAdmin } = require("../src/middlewares/auth.middleware");

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test("authUser returns 401 when no token is provided", async () => {
  const req = { cookies: {}, headers: {} };
  const res = createMockRes();
  let nextCalled = false;

  await authUser(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test("authUser accepts a valid Bearer token", async () => {
  const token = jwt.sign({ id: "u1", role: "user" }, process.env.JWT_SECRET);
  const req = { cookies: {}, headers: { authorization: `Bearer ${token}` } };
  const res = createMockRes();
  let nextCalled = false;

  await authUser(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.user.id, "u1");
  assert.equal(req.user.role, "user");
});

test("authUser accepts a valid cookie token", async () => {
  const token = jwt.sign({ id: "u2", role: "user" }, process.env.JWT_SECRET);
  const req = { cookies: { token }, headers: {} };
  const res = createMockRes();
  let nextCalled = false;

  await authUser(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.user.id, "u2");
});

test("authAdmin returns 403 for non-admin users", async () => {
  const token = jwt.sign({ id: "u3", role: "user" }, process.env.JWT_SECRET);
  const req = { cookies: {}, headers: { authorization: `Bearer ${token}` } };
  const res = createMockRes();
  let nextCalled = false;

  await authAdmin(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test("authAdmin allows admin users", async () => {
  const token = jwt.sign({ id: "a1", role: "admin" }, process.env.JWT_SECRET);
  const req = { cookies: { token }, headers: {} };
  const res = createMockRes();
  let nextCalled = false;

  await authAdmin(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.user.role, "admin");
});
