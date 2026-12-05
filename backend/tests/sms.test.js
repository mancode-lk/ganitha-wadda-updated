import test from "node:test";
import assert from "node:assert/strict";
import { sendSMS, normalizeSmsPhone } from "../src/application/smsService.js";

const env = { SMSLENZ_USER_ID: "test-user", SMSLENZ_API_KEY: "test-key", SMSLENZ_SENDER_ID: "test-sender" };
test("SMS contact normalization matches the provider's international format", () => {
  assert.equal(normalizeSmsPhone("077-000 0000"), "+94770000000");
  assert.equal(normalizeSmsPhone("94770000000"), "+94770000000");
});
test("SMS request uses JSON POST and accepts the documented success contract without live delivery", async () => {
  let request;
  const result = await sendSMS("0770000000", "test-only message", { env, fetchImpl: async (url, options) => {
    request = { url, options };return { ok: true, json: async () => ({ success: true, data: { status: "success" } }) };
  } });
  assert.equal(result.success, true);assert.equal(request.options.method, "POST");
  assert.equal(JSON.parse(request.options.body).contact, "+94770000000");assert.equal(request.options.redirect, "error");
});
test("provider failure, non-JSON response and misleading success text cannot report OTP delivery", async () => {
  for (const response of [
    { ok: false, json: async () => ({ success: true, data: { status: "success" } }) },
    { ok: true, json: async () => ({ success: false, message: "unsuccessful" }) },
    { ok: true, json: async () => { throw Error("private provider data"); } },
  ]) await assert.rejects(sendSMS("0770000000", "test-only message", { env, fetchImpl: async () => response }), error => error.status === 502 && !error.message.includes("private"));
});
test("bad phone numbers are rejected before any provider call", async () => {
  let called = false;
  await assert.rejects(sendSMS("123", "test", { env, fetchImpl: async () => { called = true; } }), /valid Sri Lankan/);
  assert.equal(called, false);
});
test("isolated local development cannot send SMS even if credentials are present", async () => {
  let called = false;
  await assert.rejects(sendSMS("0770000000", "test", { env: { ...env, GANITHA_LOCAL_DEVELOPMENT: "1" }, fetchImpl: async () => { called = true; } }), error => error.status === 503 && error.message.includes("Use a demo account"));
  assert.equal(called, false);
});
