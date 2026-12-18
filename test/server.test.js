"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("../server");

let base;
let server;

test.before(async () => {
  server = createServer({ rateLimit: 1000, allowedOrigins: "https://shop.example", log: () => {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => new Promise((resolve) => server.close(resolve)));

const post = (body, headers = { "Content-Type": "application/json" }) =>
  fetch(`${base}/api/validate`, { method: "POST", headers, body });

test("serves the form with security headers", async () => {
  const response = await fetch(`${base}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(await response.text(), /Prescription validator/);
  assert.equal((await fetch(`${base}/app.js`)).status, 200);
  assert.equal((await fetch(`${base}/../server.js`)).status, 404, "no files outside the whitelist");
});

test("health and limits endpoints", async () => {
  assert.equal((await (await fetch(`${base}/health`)).json()).status, "ok");
  assert.equal((await (await fetch(`${base}/api/limits`)).json()).limits.sph.max, 20);
});

test("valid prescription: 200, not cacheable", async () => {
  const response = await post(JSON.stringify({ right: { sph: "-1.00" }, left: { sph: "-1.25" } }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).valid, true);
});

test("invalid prescription: 422 with errors", async () => {
  const response = await post(JSON.stringify({ right: { sph: "abc" }, left: {} }));
  assert.equal(response.status, 422);
  assert.equal((await response.json()).errors.length, 2);
});

test("bad requests get a clear error and the server keeps going", async () => {
  const cases = [
    [post(""), 400, "body_empty"],
    [post("{ broken"), 400, "invalid_json"],
    [post("x".repeat(20_000)), 413, "body_too_large"],
    [post("right=1", { "Content-Type": "application/x-www-form-urlencoded" }), 415, "unsupported_media_type"],
    [fetch(`${base}/api/validate`), 405, "method_not_allowed"],
    [fetch(`${base}/nope`), 404, "not_found"],
  ];
  for (const [request, status, code] of cases) {
    const response = await request;
    assert.equal(response.status, status, code);
    assert.equal((await response.json()).errors[0].code, code);
  }
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test("CORS only for configured origins", async () => {
  const allowed = await post("{}", { "Content-Type": "application/json", Origin: "https://shop.example" });
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://shop.example");
  const other = await post("{}", { "Content-Type": "application/json", Origin: "https://evil.example" });
  assert.equal(other.headers.get("access-control-allow-origin"), null);
});

test("rate limit answers 429 with Retry-After", async () => {
  const limited = createServer({ rateLimit: 2, log: () => {} });
  await new Promise((resolve) => limited.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${limited.address().port}/api/validate`;
  const send = () => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  try {
    await send();
    await send();
    const third = await send();
    assert.equal(third.status, 429);
    assert.ok(Number(third.headers.get("retry-after")) > 0);
  } finally {
    await new Promise((resolve) => limited.close(resolve));
  }
});
