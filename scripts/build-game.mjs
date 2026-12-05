import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const game = path.join(repository, 'game');
const dist = path.join(game, 'dist');
const stageRoot = path.join(repository, 'backend', 'public', 'games');
const destination = path.join(stageRoot, 'ganitha-run');
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--playtest')) {
  throw new Error('Usage: node scripts/build-game.mjs [--playtest]');
}
const playtest = args.includes('--playtest');

async function owned(target) {
  const absolute = path.resolve(target);
  const relative = path.relative(repository, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Unsafe generated game output path');
  let current = repository;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new Error('Refusing a generated path containing a symbolic link');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return absolute;
}

async function packageBin(name, command) {
  const folder = path.join(game, 'node_modules', name);
  try {
    const definition = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'));
    const bin = typeof definition.bin === 'string' ? definition.bin : definition.bin[command];
    const executable = path.resolve(folder, bin);
    await stat(executable);
    return executable;
  } catch {
    throw new Error(`Missing game build dependency ${name}. Run npm ci --prefix game first.`);
  }
}

function run(script, args = []) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: game, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, VITE_PLAYTEST: playtest ? '1' : '0' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Game build failed (${path.basename(script)}, exit ${result.status}); previously staged game was preserved.`);
}

await owned(game);
await owned(dist);
await owned(destination);
// Resolve both tools before allowing Vite to replace its own generated dist/.
const typescript = await packageBin('typescript', 'tsc');
const vite = await packageBin('vite', 'vite');
run(typescript, ['--noEmit']);
run(vite, ['build']);
run(path.join(game, 'scripts', 'assets', 'budget-check.mjs'), ['--dist']);
await stat(path.join(dist, 'index.html'));

async function inventory(directory, base = directory, files = []) {
  for (const name of (await readdir(directory)).sort()) {
    const absolute = path.join(directory, name);
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) throw new Error('Built game contains a symbolic link');
    if (info.isDirectory()) await inventory(absolute, base, files);
    else {
      const contents = await readFile(absolute);
      files.push({ path: path.relative(base, absolute).split(path.sep).join('/'), bytes: contents.length, sha256: createHash('sha256').update(contents).digest('hex') });
    }
  }
  return files;
}

const files = await inventory(dist);
const manifest = {
  builtAt: new Date().toISOString(),
  playtest,
  files: files.length,
  bytes: files.reduce((sum, file) => sum + file.bytes, 0),
  treeSha256: createHash('sha256').update(files.map(file => `${file.sha256}  ${file.path}\n`).join('')).digest('hex'),
  entrySha256: files.find(file => file.path === 'index.html').sha256,
};
await mkdir(stageRoot, { recursive: true });
const temporary = await mkdtemp(path.join(stageRoot, '.ganitha-run-stage-'));
const backup = path.join(stageRoot, `.ganitha-run-backup-${process.pid}`);
let movedPrevious = false;
try {
  for (const entry of await readdir(dist)) {
    await cp(path.join(dist, entry), path.join(temporary, entry), { recursive: true, errorOnExist: true, force: false });
  }
  await writeFile(path.join(temporary, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await owned(backup);
  try {
    await lstat(backup);
    throw new Error('A prior game staging backup exists; inspect it before rebuilding.');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try {
    await rename(await owned(destination), backup);
    movedPrevious = true;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try {
    await rename(await owned(temporary), await owned(destination));
  } catch (error) {
    if (movedPrevious) await rename(await owned(backup), await owned(destination));
    throw error;
  }
  if (movedPrevious) await rm(await owned(backup), { recursive: true, force: true });
  console.log(JSON.stringify({ ...manifest, stagedAt: 'backend/public/games/ganitha-run/' }, null, 2));
} finally {
  await rm(await owned(temporary), { recursive: true, force: true });
}
