import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import User from "../src/infastructure/schemas/user.js";
import { verifySignupOtp, forgotPasswordVerifyOtp, forgotPasswordReset, signin, sendOtpToUser } from "../src/application/auth.js";
import { authenticate } from "../src/api/middlewares/authentication.js";
import { requestToken, verifySessionToken, sessionMatchesUser } from "../src/application/session.js";

process.env.JWT_SECRET = "test-only-session-secret-32-characters";
const id = "507f1f77bcf86cd799439011", phone = "0770000000";
const query = value => ({ select() { return this; }, populate() { return this; }, lean() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
function response() { return { statusCode: 200, body: null, cookies: [], status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, cookie(...args) { this.cookies.push(args); } }; }
const fail = error => { throw error; };

test("already verified phone numbers cannot exchange an arbitrary OTP for a session", async t => {
  t.mock.method(User, "findOne", () => query({ _id: id, isVerified: true, isActive: true }));
  const res = response();
  await verifySignupOtp({ body: { phonenumber: phone, code: "123456" } }, res, fail);
  assert.equal(res.statusCode, 400);assert.equal(res.cookies.length, 0);assert.equal(res.body.token, undefined);
});

test("password reset refuses a phone and password without verified reset proof", async t => {
  const update = t.mock.method(User, "findOneAndUpdate", () => { throw Error("Must not write"); });
  const res = response();
  await forgotPasswordReset({ body: { phonenumber: phone, password: "new-password", confirmPassword: "new-password" } }, res, fail);
  assert.equal(res.statusCode, 400);assert.equal(update.mock.callCount(), 0);
});

test("verified OTP mints only a hashed, expiring, single-use reset proof", async t => {
  const otpHash = await bcrypt.hash("123456", 4);
  const user = { _id: id, isVerified: true, isActive: true, otpCodeHash: otpHash, otpExpiresAt: new Date(Date.now() + 60000), otpAttemptCount: 0 };
  t.mock.method(User, "findOne", () => query(user));
  let persisted;
  const update = t.mock.method(User, "findOneAndUpdate", (filter, change) => { persisted = { filter, change }; return Promise.resolve(user); });
  const res = response();
  await forgotPasswordVerifyOtp({ body: { phonenumber: phone, code: "123456" } }, res, fail);
  assert.equal(res.statusCode, 200);assert.match(res.body.resetToken, /^[a-f\d]{64}$/);assert.equal(res.body.expiresIn, 600);
  assert.equal(persisted.change.$set.resetTokenHash, createHash("sha256").update(res.body.resetToken).digest("hex"));
  assert.equal(persisted.filter.otpCodeHash, otpHash);assert.equal(persisted.change.$set.otpCodeHash, null);
  assert.ok(persisted.change.$set.resetTokenExpiresAt.getTime() > Date.now());
  assert.equal(update.mock.callCount(), 1);
});

test("expired or used OTP cannot mint a reset proof", async t => {
  t.mock.method(User, "findOne", () => query({ _id: id, isVerified: true, otpCodeHash: "old", otpExpiresAt: new Date(1), otpAttemptCount: 0 }));
  const update = t.mock.method(User, "findOneAndUpdate", () => { throw Error("Must not write"); });
  const res = response();await forgotPasswordVerifyOtp({ body: { phonenumber: phone, code: "123456" } }, res, fail);
  assert.equal(res.statusCode, 400);assert.equal(update.mock.callCount(), 0);
});

test("reset proof is consumed atomically and reset revokes older sessions", async t => {
  const token = "ab".repeat(32);let available = true, stored;
  t.mock.method(User, "findOneAndUpdate", (filter, change) => {
    assert.equal(filter.phonenumber, phone);assert.equal(filter.resetTokenHash, createHash("sha256").update(token).digest("hex"));
    assert.ok(filter.resetTokenExpiresAt.$gt instanceof Date);
    if (!available) return Promise.resolve(null);
    available = false;stored = change;return Promise.resolve({ _id: id });
  });
  const req = { body: { phonenumber: phone, password: "new-password", confirmPassword: "new-password", resetToken: token } };
  let res = response();await forgotPasswordReset(req, res, fail);assert.equal(res.statusCode, 200);
  assert.equal(stored.$inc.tokenVersion, 1);assert.equal(stored.$set.resetTokenHash, null);
  assert.ok(await bcrypt.compare("new-password", stored.$set.password));
  res = response();await forgotPasswordReset(req, res, fail);assert.equal(res.statusCode, 400);
  assert.equal(sessionMatchesUser({ v: 0 }, { tokenVersion: 1 }), false);
});

test("login returns a sanitized user and current session version", async t => {
  const user = { _id: id, name: "Test student", password: await bcrypt.hash("correct-password", 4), isActive: true, isVerified: true, role: "student", tokenVersion: 2, resetTokenHash: "private", grade: { gradeId: 3 } };
  t.mock.method(User, "findOne", () => query(user));
  const res = response();await signin({ body: { phonenumber: phone, password: "correct-password" } }, res, fail);
  assert.equal(res.statusCode, 200);assert.equal(verifySessionToken(res.body.token).v, 2);
  assert.equal(res.body.user.password, undefined);assert.equal(res.body.user.resetTokenHash, undefined);assert.equal(res.body.user.tokenVersion, undefined);
  assert.equal(res.body.user.grade, 3);
});

test("bearer auth takes precedence and stale sessions are rejected before handlers", async t => {
  assert.equal(requestToken({ headers: { authorization: "bearer new" }, cookies: { token: "old" } }), "new");
  t.mock.method(User, "findById", () => query({ _id: id, isActive: true, isVerified: true, tokenVersion: 2, role: "student" }));
  const token = jwt.sign({ id, v: 1, role: "admin" }, process.env.JWT_SECRET, { expiresIn: "1m" });
  const res = response();let next = false;
  await authenticate({ headers: { authorization: `Bearer ${token}` } }, res, () => { next = true; });
  assert.equal(res.statusCode, 401);assert.equal(next, false);
});

test("failed SMS delivery restores the prior OTP instead of locking the user into a cooldown", async () => {
  let saves = 0;
  const user = { phonenumber: phone, otpCodeHash: "previous-code-hash", otpExpiresAt: new Date(1000), otpLastSentAt: new Date(500), otpAttemptCount: 2, save: async () => { saves++; } };
  const previous = { ...user };
  await assert.rejects(sendOtpToUser(user, async () => { throw Error("delivery unavailable"); }), /delivery unavailable/);
  assert.equal(saves, 2);assert.equal(user.otpCodeHash, previous.otpCodeHash);assert.equal(user.otpLastSentAt, previous.otpLastSentAt);assert.equal(user.otpAttemptCount, 2);
});
