import test from "node:test";
import assert from "node:assert/strict";
import { createGameService } from "../src/application/game.js";
import { resultFixture, progressFixture } from "./game-fixtures.js";

// Deterministic repository doubles inject the failure BETWEEN result insertion and progress
// persistence. Database-level atomicity is additionally exercised by game-mongo.test.js.
function repositories() {
  const progress = new Map(), results = new Map();
  let failMerge = false;
  const query = fn => ({ lean: async () => structuredClone(fn()) });
  const at = (target, path, value, max) => {
    const keys = path.split("."); let parent = target;
    for (const key of keys.slice(0, -1)) parent = parent[key] ??= {};
    const key = keys.at(-1); parent[key] = max ? Math.max(parent[key] ?? -Infinity, value) : value;
  };
  return {
    progress, results, failNextMerge: () => { failMerge = true; },
    progressModel: {
      updateOne: async ({ _id }, update) => { if (!progress.has(_id)) progress.set(_id, structuredClone({ _id, ...update.$setOnInsert })); },
      findById: id => query(() => progress.get(id)),
      findOneAndUpdate: ({ _id }, update) => query(() => {
        if (failMerge) { failMerge = false; throw Error("Injected progress outage"); }
        const doc = progress.get(_id);
        for (const [path, value] of Object.entries(update.$max ?? {})) at(doc, path, value, true);
        for (const [path, value] of Object.entries(update.$set ?? {})) at(doc, path, value, false);
        return doc;
      }),
    },
    resultModel: {
      create: async doc => { if (results.has(doc._id)) { const duplicate = new Error("duplicate _id"); duplicate.code = 11000; throw duplicate; } results.set(doc._id, structuredClone(doc)); },
      findById: id => query(() => results.get(id)),
    },
  };
}

test("retry completes a partial result save without duplicating coins, stats or records", async () => {
  const repo = repositories(), service = createGameService(repo), payload = resultFixture();
  repo.failNextMerge();
  await assert.rejects(service.saveResult("alice", payload), /Injected progress outage/);
  assert.equal(repo.results.size, 1);
  const retried = await service.saveResult("alice", payload);
  assert.equal(retried.duplicate, true); assert.equal(retried.progress.coins, 12); assert.equal(retried.progress.stats.runs, 1);
  const third = await service.saveResult("alice", payload);
  assert.equal(third.progress.coins, 12); assert.equal(repo.results.size, 1);
});

test("result replay is account-scoped, rejects changed payload and preserves newer preferences", async () => {
  const repo = repositories(), service = createGameService(repo), payload = resultFixture();
  assert.equal((await service.saveResult("alice", payload)).duplicate, false);
  assert.equal((await service.saveResult("bob", payload)).duplicate, false);
  assert.equal(repo.results.size, 2);
  await service.saveProgress("alice", { ...payload.progress, language: "si", coins: 20 });
  const replay = await service.saveResult("alice", payload);
  assert.equal(replay.progress.language, "si"); assert.equal(replay.progress.coins, 20);
  const changed = structuredClone(payload); changed.progress.language = "ta";
  await assert.rejects(service.saveResult("alice", changed), { status: 409 });
  assert.equal((await service.getProgress("bob")).language, "en");
});

test("older saves preserve earned per-level progress and accounts have independent saves", async () => {
  const repo = repositories(), service = createGameService(repo), newer = resultFixture().progress;
  assert.equal(await service.getProgress("alice"), null);
  await service.saveProgress("alice", newer);
  await service.saveProgress("bob", progressFixture());
  const stale = await service.saveProgress("alice", progressFixture());
  assert.equal(stale.coins, 12); assert.equal(stale.stars[1], 2); assert.equal(stale.bestScore[1], 900); assert.equal(stale.unlocked, 2);
  assert.equal(stale.stats.runs, 1); assert.equal(stale.stats.ops.add.correct, 9);
  assert.equal((await service.getProgress("bob")).coins, 0);
});
