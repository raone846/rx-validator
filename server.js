"use strict";
// Prescription validator: web form at /, JSON API at POST /api/validate.
// Run with: node server.js   (no packages needed; Node 18+)
//
// Settings (environment variables):
//   PORT             default 3100
//   HOST             default 127.0.0.1 (this computer only); 0.0.0.0 to serve the network
//   ALLOWED_ORIGINS  comma-separated origins allowed to call the API from a browser (CORS)
//   RATE_LIMIT       requests per minute per client, default 120
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { validatePrescription, LIMITS, WARN_AT } = require("./validate");
const { version } = require("./package.json");

const MAX_BODY_BYTES = 10 * 1024;
const PUBLIC_DIR = path.join(__dirname, "public");
// Only these files are served: no path from the URL ever reaches the file system.
const STATIC_FILES = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/style.css": { file: "style.css", type: "text/css; charset=utf-8" },
};

const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

function sendJson(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store", // prescriptions are health data: never cache them
    ...extraHeaders,
  });
  res.end(JSON.stringify(body, null, 2));
}

function requestError(code, message) {
  return { valid: false, errors: [{ path: "", code, message }], warnings: [] };
}

/** Reads the body; past the limit it keeps reading but discards, so the client still gets a 413. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    req.on("end", () => (size > MAX_BODY_BYTES ? reject(Object.assign(new Error("too large"), { status: 413 })) : resolve(Buffer.concat(chunks).toString("utf8"))));
    req.on("error", reject);
  });
}

/** Fixed one-minute windows per client address. In memory: fine for a single server process. */
function createRateLimiter(limitPerMinute) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now >= entry.resetAt) {
      if (hits.size > 10_000) hits.clear(); // bound memory under a flood of addresses
      hits.set(key, { count: 1, resetAt: now + 60_000 });
      return 0;
    }
    entry.count += 1;
    return entry.count > limitPerMinute ? Math.ceil((entry.resetAt - now) / 1000) : 0;
  };
}

function createServer(options = {}) {
  const allowedOrigins = new Set(
    (options.allowedOrigins ?? process.env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
  );
  const isRateLimited = createRateLimiter(Number(options.rateLimit ?? process.env.RATE_LIMIT) || 120);
  const log = options.log ?? ((line) => console.log(line));

  async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }

    const page = STATIC_FILES[url.pathname];
    if (page && (req.method === "GET" || req.method === "HEAD")) {
      res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": page.type });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(path.join(PUBLIC_DIR, page.file)).pipe(res);
      return;
    }

    if (url.pathname === "/health" && req.method === "GET") {
      return sendJson(res, 200, { status: "ok", version });
    }

    // Ranges and warning thresholds, so clients (and the form) show the same limits the server enforces.
    if (url.pathname === "/api/limits" && req.method === "GET") {
      return sendJson(res, 200, { limits: LIMITS, warnings: WARN_AT });
    }

    if (url.pathname === "/api/validate") {
      if (req.method === "OPTIONS" && origin && allowedOrigins.has(origin)) {
        res.writeHead(204, { "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "600" });
        return res.end();
      }
      if (req.method !== "POST") {
        req.resume();
        return sendJson(res, 405, requestError("method_not_allowed", "Use POST with a JSON body."), { Allow: "POST" });
      }
      const wait = isRateLimited(req.socket.remoteAddress || "unknown");
      if (wait) {
        req.resume();
        return sendJson(res, 429, requestError("rate_limited", `Too many requests. Try again in ${wait} seconds.`), { "Retry-After": String(wait) });
      }
      const contentType = (req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      if (contentType !== "application/json") {
        req.resume(); // drain the body
        return sendJson(res, 415, requestError("unsupported_media_type", 'Send the body as JSON with the header "Content-Type: application/json".'));
      }
      let raw;
      try {
        raw = await readBody(req);
      } catch (error) {
        return error.status === 413
          ? sendJson(res, 413, requestError("body_too_large", `Request body is larger than ${MAX_BODY_BYTES} bytes.`))
          : sendJson(res, 400, requestError("body_unreadable", "Could not read the request body."));
      }
      if (raw.trim() === "") {
        return sendJson(res, 400, requestError("body_empty", 'Request body is empty. Send JSON like {"right":{"sph":"-1.00"},"left":{"sph":"-1.25"}}.'));
      }
      let input;
      try {
        input = JSON.parse(raw);
      } catch (error) {
        return sendJson(res, 400, requestError("invalid_json", `Body is not valid JSON: ${error.message}`));
      }
      const result = validatePrescription(input);
      return sendJson(res, result.valid ? 200 : 422, result);
    }

    sendJson(res, 404, requestError("not_found", "Not found. Open / for the form or POST to /api/validate."));
  }

  const server = http.createServer((req, res) => {
    const started = Date.now();
    // Log method, path, status and timing only: never the body, which is patient data.
    res.on("finish", () => log(`${new Date().toISOString()} ${req.method} ${req.url.split("?")[0]} ${res.statusCode} ${Date.now() - started}ms`));
    // One bad request must never take the server down.
    handle(req, res).catch((error) => {
      console.error("Unexpected error:", error);
      if (!res.headersSent) sendJson(res, 500, requestError("server_error", "Unexpected server error."));
      else res.end();
    });
  });
  server.requestTimeout = 10_000; // slow or stalled clients are cut off
  server.headersTimeout = 5_000;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3100;
  const host = process.env.HOST || "127.0.0.1";
  const server = createServer();
  server.listen(port, host, () => console.log(`Prescription validator ${version} running at http://${host === "0.0.0.0" ? "localhost" : host}:${port}`));
  const shutdown = () => server.close(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = { createServer };
