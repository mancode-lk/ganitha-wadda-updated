import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { GameProgress, GameResult } from "../src/infastructure/schemas/game.js";
import { createGameService } from "../src/application/game.js";
import { progressFixture, resultFixture } from "./game-fixtures.js";

// Opt-in, isolated LOCAL database only. Never read the application's MongoDB credentials.
const localURL = process.env.GANITHA_TEST_MONGO_URL;
test("real MongoDB: concurrent first saves, duplicate runs and stale updates stay account-safe", { skip: !localURL }, async t => {
  const url = new URL(localURL);
  assert.equal(url.protocol, "mongodb:");
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "Integration tests require loopback MongoDB");
  assert.equal(url.username, ""); assert.equal(url.password, "");
  const dbName = `ganitha_game_test_${randomUUID().replaceAll("-", "")}`;
  url.pathname = `/${dbName}`;
  await mongoose.connect(url.href, { autoIndex: false, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    assert.equal(mongoose.connection.name, dbName);
    await mongoose.connection.dropDatabase(); await mongoose.disconnect();
  });
  const service = createGameService();
  await Promise.all(Array.from({ length: 16 }, (_, i) => {
    const p = progressFixture(); p.coins = i; p.stars[i + 1] = 1; p.bestScore[i + 1] = i * 100; p.unlocked = i + 2;
    return service.saveProgress("alice", p);
  }));
  const merged = await service.getProgress("alice");
  assert.equal(merged.coins, 15); assert.equal(merged.unlocked, 17); assert.equal(Object.keys(merged.stars).length, 16);
  assert.equal(await GameProgress.countDocuments({ userId: "alice" }), 1);

  const payload = resultFixture();
  const replies = await Promise.all(Array.from({ length: 12 }, () => service.saveResult("alice", payload)));
  assert.equal(replies.filter(r => !r.duplicate).length, 1);
  assert.equal(await GameResult.countDocuments({ userId: "alice" }), 1);
  assert.equal((await service.getProgress("alice")).coins, 15);
  const newest = structuredClone(merged); newest.language = "si";
  await service.saveProgress("alice", newest);
  assert.equal((await service.saveResult("alice", payload)).progress.language, "si");
  const mismatch = structuredClone(payload); mismatch.progress.language = "ta";
  await assert.rejects(service.saveResult("alice", mismatch), { status: 409 });
  assert.equal((await service.saveResult("bob", payload)).duplicate, false);
  assert.equal((await service.getProgress("bob")).coins, 12);
  assert.equal((await service.listResults("bob", 5)).length, 1);
  assert.equal(await GameResult.countDocuments({}), 2);
});
