# Local Android test APK

Install the repository dependencies first, then set `JAVA_HOME` to JDK 21 and `ANDROID_HOME` to the Android SDK with platform 36 and build tools 36.0.0. The Expo/React Native build downloads its required NDK/CMake packages from the configured official SDK repositories when necessary; Android SDK licences must already be accepted.

```powershell
node scripts/build-android.mjs --local-development
```

The script runs Expo prebuild without cleaning native files or installing packages, then Gradle `:app:assembleRelease` with two workers and a 2 GB heap. Only the app and its required dependencies are built. The release variant bundles JavaScript and assets, so Metro is not required. This is explicitly a **debug-signed local development APK**, not an app-store release. It targets `com.ganithawadda.app` and includes arm64-v8a for phones and x86_64 for the emulator.

By default the app connects to `http://10.0.2.2:8080`, Android Emulator's route to the development computer. Keep the isolated backend running with `npm run dev:api`, and stage the game with `npm run game:build`. Login, saved progress and the game's hosted assets still require this backend; the game is served from `/games/ganitha-run/`. For a physical test device, set `EXPO_PUBLIC_ANDROID_API_URL` to a reachable development backend origin before building and configure its listener/firewall appropriately.

`--local-development` explicitly enables the development cleartext network plugin. The script disables dotenv loading and supplies public API/game URLs directly; server secrets are never bundled. For a production distribution, configure HTTPS and a separate release signing process instead of using this script.

Logs, `ganitha-wadda-local-development.apk` and a SHA256 build manifest are written under ignored `.local-data/android-build/`. Pass `--log-dir <directory>` to choose another artifact directory. The generated Android project is ignored by Git and can be recreated from the checked-in Expo configuration.
