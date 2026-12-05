import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
if (!args.includes('--local-development')) {
  throw new Error('This script makes a debug-signed local test APK only. Use --local-development explicitly; store releases require a separate signing setup.');
}
let logDirectory = path.join(repository, '.local-data', 'android-build');
for (let index = 0; index < args.length; index++) {
  if (args[index] === '--local-development') continue;
  if (args[index] === '--log-dir' && args[index + 1]) logDirectory = path.resolve(args[++index]);
  else throw new Error('Usage: node scripts/build-android.mjs --local-development [--log-dir <directory>]');
}
const jdk = process.env.JAVA_HOME;
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!jdk || !sdk) throw new Error('Set JAVA_HOME to JDK 21 and ANDROID_HOME to an Android SDK with platform/build tools 36.');
await stat(path.join(jdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'));
await stat(path.join(sdk, 'platforms', 'android-36'));
await stat(path.join(sdk, 'build-tools', '36.0.0'));
const apiUrl = process.env.EXPO_PUBLIC_ANDROID_API_URL || 'http://10.0.2.2:8080';
const url = new URL(apiUrl);
if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) {
  throw new Error('EXPO_PUBLIC_ANDROID_API_URL must be an HTTP(S) origin without credentials or query parameters.');
}
const env = { ...process.env };
const inheritedPath = env.PATH || env.Path || '';
for (const name of Object.keys(env)) if (name.toLowerCase() === 'path') delete env[name];
Object.assign(env, {
  PATH: [path.dirname(process.execPath), path.join(jdk, 'bin'), inheritedPath].join(path.delimiter),
  JAVA_HOME: jdk, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk,
  APP_VARIANT: 'development', NODE_ENV: 'production', EXPO_NO_DOTENV: '1', CI: '1',
  EXPO_PUBLIC_API_URL: url.origin, EXPO_PUBLIC_ANDROID_API_URL: url.origin,
  EXPO_PUBLIC_GAME_URL: `${url.origin}/games/ganitha-run/`,
  // Native CMake/Ninja and Metro can otherwise exceed Gradle's worker limit.
  CMAKE_BUILD_PARALLEL_LEVEL: '2',
});
await mkdir(logDirectory, { recursive: true });
const android = path.join(repository, 'android');

async function run(command, commandArgs, cwd, logName) {
  const logPath = path.join(logDirectory, logName);
  console.log(`Running ${logName}; log: ${logPath}`);
  const output = createWriteStream(logPath);
  const child = spawn(command, commandArgs, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(output, { end: false });
  child.stderr.pipe(output, { end: false });
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  await new Promise(resolve => output.end(resolve));
  if (code !== 0) throw new Error(`${logName} failed with exit ${code}. Inspect the build log; no APK was published.`);
}

// Prebuild merges generated native configuration; it never uses --clean or installs packages.
await run(process.execPath, [path.join(repository, 'node_modules', 'expo', 'bin', 'cli'), 'prebuild', '--platform', 'android', '--no-install'], repository, 'android-prebuild.log');
await writeFile(path.join(android, 'local.properties'), `sdk.dir=${sdk.replaceAll('\\', '\\\\')}\n`);
const propertiesFile = path.join(android, 'gradle.properties');
let properties = await readFile(propertiesFile, 'utf8');
const heap = 'org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m';
properties = /^org\.gradle\.jvmargs=.*$/m.test(properties)
  ? properties.replace(/^org\.gradle\.jvmargs=.*$/m, heap)
  : `${properties}\n${heap}\n`;
await writeFile(propertiesFile, properties);
const appGradlePath = path.join(android, 'app', 'build.gradle');
let appGradle = await readFile(appGradlePath, 'utf8');
if (!appGradle.includes('extraPackagerArgs = ["--max-workers", "2"]')) {
  if (!appGradle.includes('bundleCommand = "export:embed"')) throw new Error('Review the generated Expo bundle configuration before setting Metro workers');
  appGradle = appGradle.replace('bundleCommand = "export:embed"', 'bundleCommand = "export:embed"\n    extraPackagerArgs = ["--max-workers", "2"]');
  await writeFile(appGradlePath, appGradle);
}
if (!appGradle.includes("applicationId 'com.ganithawadda.app'")) throw new Error('Unexpected Android application ID');
if (!appGradle.includes('signingConfig signingConfigs.debug')) throw new Error('Expected the Expo local debug signing configuration');
const manifest = await readFile(path.join(android, 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
if (!manifest.includes('android:usesCleartextTraffic="true"')) throw new Error('The explicit development network configuration was not applied');

const gradleArgs = [':app:assembleRelease', '--no-daemon', '--console=plain', '--max-workers=2', '-PreactNativeArchitectures=arm64-v8a,x86_64', '-Dorg.gradle.parallel=false'];
if (process.platform === 'win32') {
  const command = 'gradlew.bat :app:assembleRelease --no-daemon --console=plain --max-workers=2 -PreactNativeArchitectures=arm64-v8a,x86_64 -Dorg.gradle.parallel=false';
  await run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], android, 'android-gradle.log');
} else await run(path.join(android, 'gradlew'), gradleArgs, android, 'android-gradle.log');

const artifact = path.join(logDirectory, 'ganitha-wadda-local-development.apk');
const builtApk = path.join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const java = path.join(jdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
const jar = path.join(jdk, 'bin', process.platform === 'win32' ? 'jar.exe' : 'jar');
const aapt = path.join(sdk, 'build-tools', '36.0.0', process.platform === 'win32' ? 'aapt.exe' : 'aapt');
await run(java, ['-jar', path.join(sdk, 'build-tools', '36.0.0', 'lib', 'apksigner.jar'), 'verify', '--print-certs', builtApk], repository, 'android-signature.log');
await run(aapt, ['dump', 'badging', builtApk], repository, 'android-apk-info.log');
await run(jar, ['tf', builtApk], repository, 'android-apk-files.log');
if (!(await readFile(path.join(logDirectory, 'android-apk-info.log'), 'utf8')).includes("package: name='com.ganithawadda.app'")) throw new Error('APK package verification failed');
if (!(await readFile(path.join(logDirectory, 'android-apk-files.log'), 'utf8')).includes('assets/index.android.bundle')) throw new Error('APK is missing its bundled JavaScript');
await copyFile(builtApk, artifact);
const apk = await readFile(artifact);
const result = {
  applicationId: 'com.ganithawadda.app', variant: 'release-with-development-network', signing: 'Android debug key; local testing only',
  architectures: ['arm64-v8a', 'x86_64'], metroRequired: false,
  backendRequired: url.origin, gameUrl: `${url.origin}/games/ganitha-run/`,
  bytes: apk.length, sha256: createHash('sha256').update(apk).digest('hex'), builtAt: new Date().toISOString(),
};
await writeFile(path.join(logDirectory, 'android-build-manifest.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ artifact, ...result }, null, 2));
