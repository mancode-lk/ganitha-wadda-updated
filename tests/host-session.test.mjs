import test from "node:test";
import assert from "node:assert/strict";
import { safeNavigationState } from "../app/navigation/session.js";
import { normalizeApiUrl } from "../app/api/url.js";
import webAlert from "../utils/alert.web.js";

test("navigation restores only the active screen appropriate to the restored session", () => {
  assert.deepEqual(safeNavigationState({ index: 1, routes: [{ name: "Signin" }, { name: "profile", params: { userId: "old" } }] }, false), { index: 0, routes: [{ name: "Signin" }] });
  assert.deepEqual(safeNavigationState({ routes: [{ name: "Signin" }] }, true), { index: 0, routes: [{ name: "home" }] });
  assert.deepEqual(safeNavigationState({ routes: [{ name: "viewrecording", params: { recordingId: "123" } }] }, true), { index: 0, routes: [{ name: "viewrecording", params: { recordingId: "123" } }] });
});

test("reset proofs, OTP identities and interrupted games are never persisted", () => {
  for (const name of ["ForgotPasswordOtp", "ResetPasswordScreen2"]) {
    assert.deepEqual(safeNavigationState({ routes: [{ name, params: { resetToken: "sensitive", phonenumber: "0700000000" } }] }, false), { index: 0, routes: [{ name: "ResetPassword1" }] });
  }
  assert.deepEqual(safeNavigationState({ routes: [{ name: "Otp" }] }, false), { index: 0, routes: [{ name: "Signin" }] });
  assert.deepEqual(safeNavigationState({ routes: [{ name: "GanithaRun", params: { gameSession: "stale" } }] }, true), { index: 0, routes: [{ name: "game" }] });
  const saved = safeNavigationState({ routes: [{ name: "profile", params: { nested: { token: "secret", password: "secret", code: "123456", label: "Profile" } } }] }, true);
  assert.deepEqual(saved.routes[0].params, { nested: { label: "Profile" } });
});

test("invalid or stale navigation data falls back to the normal entry screen", () => {
  for (const state of [null, {}, { routes: [] }, { routes: [{ name: "deleted-screen" }] }, { index: 99, routes: [{ name: "home" }] }]) assert.equal(safeNavigationState(state, true), undefined);
});

test("API bases are normalized once and refuse credentials or unsupported URLs", () => {
  assert.equal(normalizeApiUrl(" http://10.0.2.2:8080/api/ "), "http://10.0.2.2:8080");
  assert.equal(normalizeApiUrl("https://example.com/backend/"), "https://example.com/backend");
  for (const url of ["", "invalid", "file:///private", "https://user:secret@example.com", "https://example.com?token=x", "https://example.com/#hash"]) assert.throws(() => normalizeApiUrl(url));
});

test("browser alerts display feedback and run acknowledgement/choice callbacks", () => {
  const previousAlert = globalThis.alert, previousConfirm = globalThis.confirm;
  const seen = []; let accepted = 0, cancelled = 0;
  try {
    globalThis.alert = text => seen.push(text);
    webAlert.alert("Saved", "Avatar saved", [{ text: "OK", onPress: () => accepted++ }]);
    assert.deepEqual(seen, ["Saved\n\nAvatar saved"]); assert.equal(accepted, 1);
    const buttons = [{ text: "Cancel", style: "cancel", onPress: () => cancelled++ }, { text: "OK", onPress: () => accepted++ }];
    globalThis.confirm = () => false; webAlert.alert("Confirm", "Continue?", buttons);
    globalThis.confirm = () => true; webAlert.alert("Confirm", "Continue?", buttons);
    assert.equal(cancelled, 1); assert.equal(accepted, 2);
  } finally { globalThis.alert = previousAlert; globalThis.confirm = previousConfirm; }
});
