import { test } from "node:test";
import assert from "node:assert/strict";
import { assertLocalDevelopmentTarget, LOCAL_DATABASE, LOCAL_MONGO_URL } from "../scripts/local-dev.mjs";

test("development fixtures cannot target remote, production or other local databases", () => {
  const local = { NODE_ENV: "development", GANITHA_LOCAL_DEVELOPMENT: "1", MONGODB_URL: LOCAL_MONGO_URL, MONGODB_DB_NAME: LOCAL_DATABASE };
  assert.doesNotThrow(() => assertLocalDevelopmentTarget(local));
  for (const overrides of [
    { NODE_ENV: "production" }, { GANITHA_LOCAL_DEVELOPMENT: "" },
    { MONGODB_URL: "mongodb+srv://example.invalid/ganitha_development" },
    { MONGODB_URL: "mongodb://127.0.0.1:27017/ganitha_development" },
    { MONGODB_DB_NAME: "students" },
  ]) assert.throws(() => assertLocalDevelopmentTarget({ ...local, ...overrides }), /isolated loopback database/);
});
