// Explicit local integration check; never reads .env or uses a remote database/provider.
import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import User from '../src/infastructure/schemas/user.js';
import Grade from '../src/infastructure/schemas/grade.js';

const database = 'ganitha_development';
const uri = `mongodb://127.0.0.1:27018/${database}`;
const api = 'http://127.0.0.1:8080';
let fixture;
async function request(route, body, token, method = body ? 'POST' : 'GET') {
  const response = await fetch(`${api}/api${route}`, {
    method, signal: AbortSignal.timeout(10000),
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}
try {
  assert.equal((await request('/health')).status, 200, 'Start npm run dev:local before the integration check');
  await mongoose.connect(uri, { dbName: database, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  assert.equal(mongoose.connection.host, '127.0.0.1');
  assert.equal(mongoose.connection.port, 27018);
  assert.equal(mongoose.connection.name, database);
  const grade = await Grade.findOne({ isActive: true });
  assert.ok(grade, 'Local demo seed must run before this check');
  const password = randomBytes(24).toString('base64url');
  const replacement = randomBytes(24).toString('base64url');
  const phonenumber = `079${randomInt(1000000, 10000000)}`;
  fixture = await User.create({
    name: 'Local auth integration fixture', phonenumber, password: await bcrypt.hash(password, 4),
    birthday: new Date('2015-01-01'), grade: grade._id, batchnumber: 'local-test', gender: 'male',
    district: 'Colombo', address: 'Local development fixture', role: 'student', isVerified: true, isActive: true,
  });
  const login = await request('/auth/signin', { phonenumber, password });
  assert.equal(login.status, 200, 'Password sign-in must succeed');
  assert.equal(typeof login.body.token, 'string');
  for (const key of ['password', 'otpCodeHash', 'resetTokenHash', 'resetTokenExpiresAt', 'tokenVersion']) {
    assert.equal(Object.hasOwn(login.body.user, key), false, `Sign-in must not expose ${key}`);
  }
  const token = login.body.token;
  assert.equal((await request('/auth/current', undefined, token)).status, 200);
  assert.equal((await request('/auth/verify-signup-otp', { phonenumber, code: '123456' })).status, 400);
  assert.equal((await request('/grade', { gradeId: 3 }, token)).status, 403, 'Student cannot create teaching content');
  assert.equal((await request('/auth/forgot-password/reset', { phonenumber, password: replacement, confirmPassword: replacement })).status, 400);

  // Seed the OTP directly in this temporary local fixture: no delivery endpoint is invoked.
  const code = String(randomInt(100000, 1000000));
  await User.updateOne({ _id: fixture._id }, { $set: { otpCodeHash: await bcrypt.hash(code, 4), otpExpiresAt: new Date(Date.now() + 120000), otpAttemptCount: 0 } });
  const verifications = await Promise.all(Array.from({ length: 4 }, () => request('/auth/forgot-password/verify-otp', { phonenumber, code })));
  assert.deepEqual(verifications.map(result => result.status).sort(), [200, 400, 400, 400], 'Concurrent OTP verification must issue exactly one reset proof');
  const resetToken = verifications.find(result => result.status === 200).body.resetToken;
  assert.equal(typeof resetToken, 'string');
  const resetBody = { phonenumber, password: replacement, confirmPassword: replacement, resetToken };
  const resets = await Promise.all(Array.from({ length: 4 }, () => request('/auth/forgot-password/reset', resetBody)));
  assert.deepEqual(resets.map(result => result.status).sort(), [200, 400, 400, 400], 'Concurrent resets must consume proof exactly once');
  assert.equal((await request('/auth/current', undefined, token)).status, 401, 'Password reset must revoke the old session');
  assert.equal((await request('/game/progress', undefined, token)).status, 401, 'Old game session must also be revoked');
  assert.equal((await request('/auth/signin', { phonenumber, password })).status, 401, 'Old password must stop working');
  assert.equal((await request('/auth/signin', { phonenumber, password: replacement })).status, 200, 'New password must work');
  const stored = await User.findById(fixture._id).select('+resetTokenHash +otpCodeHash +tokenVersion');
  assert.equal(stored.resetTokenHash, null);
  assert.equal(stored.otpCodeHash, null);
  assert.equal(stored.tokenVersion, 1);
  console.log('Local auth integration passed: login, private-field filtering, role checks, atomic OTP/reset, replay rejection and old-session revocation. No SMS was sent.');
} finally {
  if (fixture && mongoose.connection.readyState === 1 && mongoose.connection.host === '127.0.0.1' && mongoose.connection.port === 27018 && mongoose.connection.name === database) {
    await User.deleteOne({ _id: fixture._id });
  }
  await mongoose.disconnect();
}
