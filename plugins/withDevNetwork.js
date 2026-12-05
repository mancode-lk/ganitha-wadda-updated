const { withAndroidManifest } = require("expo/config-plugins");

module.exports = (config, { enabled = false } = {}) => withAndroidManifest(config, result => {
  const application = result.modResults.manifest.application?.[0];
  if (application) {
    application.$ ??= {};
    // Explicit development builds can reach the local emulator backend. Release defaults to HTTPS.
    application.$["android:usesCleartextTraffic"] = enabled ? "true" : "false";
  }
  return result;
});
