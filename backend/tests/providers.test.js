import test from "node:test";
import assert from "node:assert/strict";
import configuredCloudinary from "../src/infastructure/schemas/cloudinary.js";
import Payment from "../src/infastructure/schemas/payment.js";

test("missing upload credentials affect upload configuration without preventing API startup", () => {
  assert.throws(() => configuredCloudinary({}), error => error.status === 503 && error.message === "Image uploads are not configured");
});

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, send(body) { this.body = body; return this; } });
function providerEnvironment(t, configured) {
  for (const [key, value] of Object.entries({ PAYHERE_MERCHANT_ID: configured ? "test-merchant" : "", PAYHERE_MERCHANT_SECRET: configured ? "test-secret" : "", PAYHERE_DISABLE_HASH: "false" })) {
    const previous = process.env[key];process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key];else process.env[key] = previous; });
  }
}
test("unconfigured payment callbacks cannot alter records", async t => {
  providerEnvironment(t, false);
  const { payhereNotify } = await import("../src/application/payment.js?unconfigured-test");
  const write = t.mock.method(Payment, "findOneAndUpdate", () => { throw Error("Must not write"); });
  const res = response();await payhereNotify({ body: { order_id: "test-order", status_code: 2 } }, res);
  assert.equal(res.statusCode, 503);assert.equal(write.mock.callCount(), 0);
});
test("invalid payment signatures cannot reset completed orders to pending", async t => {
  providerEnvironment(t, true);
  const { payhereNotify } = await import("../src/application/payment.js?configured-test");
  const write = t.mock.method(Payment, "findOneAndUpdate", () => { throw Error("Must not write"); });
  const res = response();await payhereNotify({ body: { order_id: "test-order", status_code: 2, md5sig: "invalid" } }, res);
  assert.equal(res.statusCode, 400);assert.equal(write.mock.callCount(), 0);
});
