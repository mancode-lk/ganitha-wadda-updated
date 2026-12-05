import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createGameRouter } from "../src/api/game.js";
import { canonicalGameJSON, gameMergeUpdate, validateGameProgressBody, validateGameProgress, validateGameResultBody } from "../src/application/gameValidation.js";
import { gameResultId } from "../src/application/game.js";
import errorHandler from "../src/api/middlewares/error-handling.js";
import { progressFixture, resultFixture } from "./game-fixtures.js";

async function serve(t, options) {
  const app = express(); app.use(express.json()); app.use("/api/game", createGameRouter(options)); app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}/api/game`;
}

test("game progress accepts the current schema and safe legacy perfect-run counters", () => {
  const p = progressFixture(); p.stats.perfectRuns = 2;
  assert.deepEqual(validateGameProgress(p), p);
  assert.deepEqual(validateGameResultBody(resultFixture()), resultFixture());
});

test("game saves reject oversized, prototype, unknown, identity and invalid counter fields", () => {
  for (const mutate of [p => p.coins = -1, p => p.coins = Infinity, p => p.coins = 1.2, p => p.coins = 1e10,
    p => p.unlocked = 51, p => p.stars[99] = 3, p => p.stars[1] = 4, p => p.runner = "../../remote",
    p => p.stats.correct = 1, p => p.stats.wins = 1, p => p.stats.ops.add.correct = 1,
    p => p.language = "other", p => p.token = "unused", p => p.sound = "true"] ) {
    const p = progressFixture(); mutate(p); assert.throws(() => validateGameProgress(p), { status: 400 });
  }
  const p = progressFixture(); p["__proto__"] = null; // A null prototype itself is harmless; own poison keys are not.
  assert.throws(() => validateGameProgress(JSON.parse(JSON.stringify(progressFixture()).replace('"version":2', '"version":2,"__proto__":{"polluted":true}'))), { status: 400 });
  assert.throws(() => validateGameProgressBody({ progress: progressFixture(), accountId: "another-user" }), { status: 400 });
  assert.throws(() => validateGameProgressBody({ progress: progressFixture(), padding: "x".repeat(130000) }), { status: 400 });
  assert.equal({}.polluted, undefined);
});

test("run results reject inconsistent answers/stars, unsupported fields and invalid IDs", () => {
  for (const mutate of [p => p.runId = "x", p => p.levelNumber = 0, p => p.result.stars = 3,
    p => p.result.review = [], p => p.result.ops.add.asked = 9, p => p.result.bestCombo = 10,
    p => p.progress.unlocked = 1, p => p.progress.coins = 0, p => p.progress.stats.runs = 0,
    p => p.accountId = "another-user"] ) {
    const p = resultFixture(); mutate(p); assert.throws(() => validateGameResultBody(p), { status: 400 });
  }
  const first = resultFixture(), reordered = Object.fromEntries(Object.entries(first).reverse());
  assert.equal(canonicalGameJSON(first), canonicalGameJSON(reordered));
  assert.notEqual(gameResultId("alice", first.runId), gameResultId("bob", first.runId));
});

test("merge updates keep numeric progress monotonic and old result replays cannot revert preferences", () => {
  const p = resultFixture().progress;
  const update = gameMergeUpdate(p);
  assert.equal(update.$max["progress.stars.1"], 2);
  assert.equal(update.$max["progress.stats.ops.add.correct"], 9);
  assert.equal(update.$max["progress.coins"], 12);
  assert.equal(update.$set["progress.language"], "en");
  assert.equal(gameMergeUpdate(p, false).$set, undefined);
  assert.equal(update.$inc, undefined);
});

test("all game endpoints require authentication", async t => {
  const base = await serve(t, undefined);
  for (const [method, path] of [["GET", "/progress"], ["PUT", "/progress"], ["POST", "/results"], ["GET", "/results"]]) {
    const response = await fetch(base + path, { method }); assert.equal(response.status, 401);
  }
});

test("routes bind to req.user.id and reject caller identity or unbounded listing requests", async t => {
  const calls = [];
  const base = await serve(t, { auth: (req, res, next) => { req.user = { id: "alice" }; next(); }, service: {
    getProgress: async user => { calls.push(user); return null; },
    saveProgress: async (user, p) => { calls.push(user); return p; },
    saveResult: async (user, p) => { calls.push(user); return { duplicate: false, progress: p.progress }; },
    listResults: async (user, limit) => { calls.push([user, limit]); return []; },
  } });
  let response = await fetch(base + "/progress?accountId=bob");
  assert.deepEqual(await response.json(), { progress: null }); assert.equal(calls.at(-1), "alice");
  response = await fetch(base + "/progress", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ progress: progressFixture() }) });
  assert.equal(response.status, 200); assert.equal(calls.at(-1), "alice");
  response = await fetch(base + "/results", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(resultFixture()) });
  assert.equal(response.status, 200); assert.equal(calls.at(-1), "alice");
  response = await fetch(base + "/results?limit=5"); assert.equal(response.status, 200); assert.deepEqual(calls.at(-1), ["alice", 5]);
  for (const query of ["limit=0", "limit=100", "limit=x", "limit=2&limit=3", "accountId=bob"]) {
    response = await fetch(base + "/results?" + query); assert.equal(response.status, 400);
  }
  const n = calls.length;
  response = await fetch(base + "/progress", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ progress: progressFixture(), accountId: "bob" }) });
  assert.equal(response.status, 400); assert.equal(calls.length, n);
});
