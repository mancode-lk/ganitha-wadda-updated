import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { MongoMemoryServer } from "mongodb-memory-server";

const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(backendRoot, "..");
const dataRoot = resolve(repositoryRoot, ".local-data");
export const accountsPath = resolve(dataRoot, "demo-accounts.json");
export const LOCAL_DATABASE = "ganitha_development";
export const LOCAL_MONGO_URL = `mongodb://127.0.0.1:27018/${LOCAL_DATABASE}`;

export function assertLocalDevelopmentTarget(env) {
  if (env.NODE_ENV !== "development" || env.GANITHA_LOCAL_DEVELOPMENT !== "1" ||
      env.MONGODB_URL !== LOCAL_MONGO_URL || env.MONGODB_DB_NAME !== LOCAL_DATABASE) {
    throw new Error("Local development requires its isolated loopback database");
  }
}

function assertLocalConnection() {
  assertLocalDevelopmentTarget(process.env);
  if (mongoose.connection.host !== "127.0.0.1" || mongoose.connection.port !== 27018 ||
      mongoose.connection.name !== LOCAL_DATABASE) {
    throw new Error("Refusing to seed a database outside the local development instance");
  }
}

async function assertPortAvailable(port) {
  await new Promise((resolveReady, reject) => {
    const probe = createServer();
    probe.once("error", () => reject(new Error(`Local development port ${port} is already in use`)));
    probe.listen(port, "127.0.0.1", () => probe.close(resolveReady));
  });
}

async function localAccounts() {
  await mkdir(dataRoot, { recursive: true });
  try {
    const password = () => randomBytes(24).toString("base64url");
    const initial = {
      database: LOCAL_DATABASE,
      createdAt: new Date().toISOString(),
      jwtSecret: randomBytes(48).toString("base64url"),
      student: { name: "Demo Student", phonenumber: "0700000001", password: password() },
      admin: { name: "Demo Admin", phonenumber: "0700000002", password: password() },
    };
    await writeFile(accountsPath, JSON.stringify(initial, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const accounts = JSON.parse(await readFile(accountsPath, "utf8"));
  if (accounts.database !== LOCAL_DATABASE || typeof accounts.jwtSecret !== "string" || accounts.jwtSecret.length < 32 ||
      accounts.student?.phonenumber !== "0700000001" || accounts.admin?.phonenumber !== "0700000002" ||
      [accounts.student, accounts.admin].some((account) => typeof account?.password !== "string" || account.password.length < 24)) {
    throw new Error("The local demo account file is invalid; restore a valid local backup before continuing");
  }
  return accounts;
}

async function seedFixtures(accounts) {
  assertLocalConnection();
  const [{ default: Grade }, { default: Class }, { default: User }] = await Promise.all([
    import("../src/infastructure/schemas/grade.js"),
    import("../src/infastructure/schemas/class.js"),
    import("../src/infastructure/schemas/user.js"),
  ]);
  // Production startup never creates indexes implicitly. This instance is explicitly local.
  for (const model of Object.values(mongoose.models)) await model.createIndexes();
  let demoGrade;
  for (const gradeId of [3, 4, 5]) {
    const grade = await Grade.findOneAndUpdate({ gradeId }, { $setOnInsert: { gradeId, isActive: true } },
      { upsert: true, new: true, runValidators: true });
    await Class.findOneAndUpdate({ grade: gradeId, batchnumber: `LOCAL-G${gradeId}` },
      { $setOnInsert: { grade: gradeId, batchnumber: `LOCAL-G${gradeId}`, teacherName: "Local Demo Teacher" } },
      { upsert: true, runValidators: true });
    if (gradeId === 3) demoGrade = grade;
  }
  for (const role of ["student", "admin"]) {
    const account = accounts[role];
    const existing = await User.findOne({ phonenumber: account.phonenumber }).select("+password");
    if (existing) {
      if (existing.role !== role || !existing.isVerified || !existing.isActive ||
          !(await bcrypt.compare(account.password, existing.password))) {
        throw new Error("A local demo account was changed; restore its matching credential file before continuing");
      }
      continue;
    }
    await User.create({
      name: account.name, phonenumber: account.phonenumber, password: await bcrypt.hash(account.password, 12),
      birthday: new Date(role === "student" ? "2017-01-01T00:00:00Z" : "1990-01-01T00:00:00Z"),
      grade: demoGrade._id, batchnumber: "LOCAL-G3", gender: "male", district: "Colombo",
      address: "Local development fixture", role, isVerified: true, verifiedAt: new Date(), isActive: true,
    });
  }
  return { grades: 3, classes: 3, demoAccounts: 2 };
}

export async function startLocalDevelopment({ prepareOnly = false } = {}) {
  dotenv.config({ path: resolve(backendRoot, ".env"), quiet: true });
  if (process.env.NODE_ENV === "production") throw new Error("Local development cannot run in production mode");
  const accounts = await localAccounts();
  // Override only this process. The supplied .env and its remote database URI are never changed or used.
  Object.assign(process.env, {
    NODE_ENV: "development", GANITHA_LOCAL_DEVELOPMENT: "1", MONGODB_URL: LOCAL_MONGO_URL,
    MONGODB_DB_NAME: LOCAL_DATABASE, JWT_SECRET: accounts.jwtSecret, HOST: "127.0.0.1", PORT: "8080",
    SMSLENZ_USER_ID: "", SMSLENZ_API_KEY: "", SMSLENZ_SENDER_ID: "",
  });
  assertLocalDevelopmentTarget(process.env);
  await assertPortAvailable(27018);
  if (!prepareOnly) await assertPortAvailable(8080);
  const dbPath = resolve(dataRoot, "mongo");
  await mkdir(dbPath, { recursive: true });
  const mongo = new MongoMemoryServer({
    instance: { port: 27018, portGeneration: false, ip: "127.0.0.1", dbName: LOCAL_DATABASE, dbPath, storageEngine: "wiredTiger" },
    spawn: { windowsHide: true },
  });
  let server;
  let stopping;
  const stop = () => stopping ||= (async () => {
    if (server) await new Promise((done) => { server.close(done); server.closeIdleConnections?.(); });
    await mongoose.disconnect();
    await mongo.stop({ doCleanup: false, force: false });
  })();
  try {
    console.log("Starting isolated local MongoDB (the first run downloads the official MongoDB binary).");
    await mongo.start(true);
    // Import application models only after the process environment is isolated.
    const { startServer } = await import("../src/index.js");
    const { default: connectDB } = await import("../src/infastructure/db.js");
    await connectDB({ mongoUrl: LOCAL_MONGO_URL, databaseName: LOCAL_DATABASE });
    const fixtures = await seedFixtures(accounts);
    console.log("Local fixtures ready: 3 grades, 3 classes, 2 verified demo accounts. SMS delivery is disabled.");
    console.log(`Demo credentials are saved locally in ${accountsPath}`);
    if (prepareOnly) {
      await stop();
      console.log("Local database preparation passed. Data was preserved for the next start.");
      return { fixtures, stop };
    }
    ({ server } = await startServer({ connect: async () => assertLocalConnection() }));
    return { server, fixtures, stop };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const prepareOnly = process.argv.includes("--prepare-only");
  let runtime;
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await runtime?.stop();
    if (process.connected) process.disconnect();
  };
  try {
    runtime = await startLocalDevelopment({ prepareOnly });
    if (!prepareOnly) {
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
      process.on("message", (message) => { if (message?.type === "shutdown") void shutdown(); });
      process.once("disconnect", shutdown);
      process.send?.({ type: "ready", apiUrl: "http://127.0.0.1:8080" });
    }
  } catch (error) {
    // Never print driver/provider errors: they may contain credentials or connection strings.
    console.error("Local development could not start. Check local ports 27018/8080, the demo account file and MongoDB download access.");
    console.error("Failure type:", error?.code || error?.name || "Error");
    process.exitCode = 1;
    if (process.connected) process.disconnect();
  }
}
