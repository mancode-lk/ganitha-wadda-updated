import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { loadConfig, allowedOriginsFor } from "../src/config.js";

const env = { NODE_ENV: "test", JWT_SECRET: "test-only-session-secret-32-characters", MONGODB_URL: "mongodb://127.0.0.1:27017/test" };
async function serve(t, options = {}) {
  const app = createApp({ env, databaseReady: () => true, ...options });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("configuration rejects incomplete secrets and malformed ports without exposing values", () => {
  assert.throws(() => loadConfig({ ...env, JWT_SECRET: "short" }), /JWT_SECRET/);
  assert.throws(() => loadConfig({ ...env, MONGODB_URL: "https://example.invalid" }), /MONGODB_URL/);
  assert.throws(() => loadConfig({ ...env, PORT: "0" }), /PORT/);
  assert.equal(loadConfig(env).host, "127.0.0.1");
  assert.ok(allowedOriginsFor(env).includes("http://127.0.0.1:8081"));
  assert.deepEqual(allowedOriginsFor({ NODE_ENV: "production", FRONTEND_URL: "https://example.test/" }), ["https://example.test"]);
  assert.throws(() => allowedOriginsFor({ FRONTEND_URL: "https://example.test/path" }), /origins/);
});

test("health reflects database readiness and disconnected API calls fail promptly", async t => {
  const base = await serve(t, { databaseReady: () => false });
  let res = await fetch(base + "/api/health");
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, database: "unavailable" });
  res = await fetch(base + "/api/auth/current");
  assert.equal(res.status, 503);
});

test("allowed development origins work; unknown origins, malformed JSON and missing routes use JSON errors", async t => {
  const base = await serve(t);
  let res = await fetch(base + "/api/health", { headers: { Origin: "http://127.0.0.1:8081" } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "http://127.0.0.1:8081");
  res = await fetch(base + "/api/health", { headers: { Origin: "https://untrusted.invalid" } });
  assert.equal(res.status, 403);
  res = await fetch(base + "/api/auth/signin", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { message: "Request body must be valid JSON" });
  res = await fetch(base + "/api/not-a-route");
  assert.equal(res.status, 404);
  assert.equal((await res.json()).message, "Route not found");
});

test("anonymous callers cannot create privileged accounts or mutate teaching content", async t => {
  const base = await serve(t);
  for (const path of ["user/create", "class/create", "grade/seed", "live/create", "recording/create", "shortlesson/createshortlesson", "shortsublesson/createshortsublesson", "activity/createactivity"]) {
    const res = await fetch(base + "/api/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "admin" }) });
    assert.equal(res.status, 401, path);
  }
  const game = await fetch(base + "/api/game/progress");
  assert.equal(game.status, 401);
});

test("bundled game is served at its subpath with correct binary types, independently of database readiness", async t => {
  const dir = await mkdtemp(join(tmpdir(), "ganitha-static-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [file, body] of [["index.html", "<!doctype html><title>Game test</title>"], ["test.glb", "glTF"], ["test.ktx2", "KTX"], ["test.wasm", "WASM"]]) await writeFile(join(dir, file), body);
  const base = await serve(t, { gamePath: dir, databaseReady: () => false });
  const res = await fetch(base + "/games/ganitha-run/");
  assert.equal(res.status, 200);assert.match(await res.text(), /Game test/);
  for (const [file, type] of [["test.glb", "model/gltf-binary"], ["test.ktx2", "image/ktx2"], ["test.wasm", "application/wasm"]]) {
    const asset = await fetch(base + "/games/ganitha-run/" + file);
    assert.equal(asset.status, 200);assert.equal(asset.headers.get("content-type"), type);
  }
});

test("iframe/native game assets allow public origins while API CORS remains restricted", async t => {
  const dir = await mkdtemp(join(tmpdir(), "ganitha-static-origin-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "index.html"), '<script type="module" src="./game.js"></script>');
  await writeFile(join(dir, "game.js"), 'export const ready = true;');
  await writeFile(join(dir, "game.css"), 'body { margin: 0; }');
  const frontend = "https://students.example.test";
  const base = await serve(t, { gamePath: dir, env: { ...env, NODE_ENV: "production", FRONTEND_URL: frontend } });

  // Module fetches send the game document's origin, not the host app's origin.
  for (const origin of ["http://127.0.0.1:8080", "http://10.0.2.2:8080", "https://untrusted.invalid"]) {
    for (const [file, type] of [["game.js", /javascript/], ["game.css", /text\/css/]]) {
      const response = await fetch(`${base}/games/ganitha-run/${file}`, { headers: { Origin: origin } });
      assert.equal(response.status, 200, `${origin}: ${file}`);
      assert.match(response.headers.get("content-type"), type);
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      assert.equal(response.headers.get("access-control-allow-credentials"), null);
    }
    const denied = await fetch(`${base}/api/health`, { headers: { Origin: origin } });
    assert.equal(denied.status, 403, `API stays restricted for ${origin}`);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
  }
  const nativeHeaders = { Origin: "http://10.0.2.2:8080", "Access-Control-Request-Method": "GET" };
  const preflight = await fetch(`${base}/games/ganitha-run/game.js`, { method: "OPTIONS", headers: nativeHeaders });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  assert.equal(preflight.headers.get("access-control-allow-methods"), "GET,HEAD,OPTIONS");
  const missing = await fetch(`${base}/games/ganitha-run/missing.js`, { headers: nativeHeaders });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(await missing.json(), { message: "Game asset not found" });
  const mutation = await fetch(`${base}/games/ganitha-run/game.js`, { method: "POST", headers: nativeHeaders });
  assert.equal(mutation.status, 405);

  const api = await fetch(`${base}/api/health`, { headers: { Origin: frontend } });
  assert.equal(api.status, 200);
  assert.equal(api.headers.get("access-control-allow-origin"), frontend);
  assert.equal(api.headers.get("access-control-allow-credentials"), "true");
  const foreignPreflight = await fetch(`${base}/api/game/progress`, { method: "OPTIONS", headers: { ...nativeHeaders, "Access-Control-Request-Method": "PUT" } });
  assert.equal(foreignPreflight.status, 403);
});
