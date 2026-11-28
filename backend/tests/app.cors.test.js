const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret";
const app = require("../src/app");

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test("GET /api/health returns 200 ok", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const res = await fetch(`${baseUrl}/api/health`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.status, "ok");
  } finally {
    server.close();
  }
});

test("CORS allows whitelisted origin and rejects unknown origin", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const allowedRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://noteshare.online" },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.headers.get("access-control-allow-origin"), "https://noteshare.online");
    assert.equal(allowedRes.headers.get("access-control-allow-credentials"), "true");

    const blockedRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://evil-attacker.example" },
    });
    assert.equal(blockedRes.headers.get("access-control-allow-origin"), null);
    assert.equal(blockedRes.status, 500);
  } finally {
    server.close();
  }
});

test("GET /api/notes/view-notes requires authentication before cache", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const res = await fetch(`${baseUrl}/api/notes/view-notes`, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});
