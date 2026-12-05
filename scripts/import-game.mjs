import { appendFile, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const destination = path.join(repository, 'game');
const sourceArgument = process.argv[2];
if (!sourceArgument || process.argv.length !== 3) {
  throw new Error('Usage: node scripts/import-game.mjs <path/to/original/mobile>. Existing game source is never overwritten.');
}
const source = await realpath(path.resolve(sourceArgument));
const authoringRoot = path.dirname(source);

async function owned(target) {
  const absolute = path.resolve(target);
  const relative = path.relative(repository, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Unsafe repository output path');
  let current = repository;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new Error('Refusing an output path containing a symbolic link');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return absolute;
}

await owned(destination);
try {
  await stat(destination);
  throw new Error('game/ already exists. Develop that source directly; import only into a fresh checkout without game/.');
} catch (error) { if (error.code !== 'ENOENT') throw error; }
if (source === repository || source.startsWith(destination + path.sep)) throw new Error('The import source must be outside the generated game directory');
const packageJson = JSON.parse(await readFile(path.join(source, 'package.json'), 'utf8'));
if (packageJson.name !== 'ganitha-run-mobile') throw new Error('The source is not the Ganitha Run mobile project');

const temporary = await mkdtemp(path.join(repository, '.game-import-'));
const exclusions = [
  'tests/run/contact-shadow-batch.test.ts', // An unwired experiment imports an authoring artifact, not the shipped renderer.
  'tests/world/blender_corridor.py', // Requires Blender and the original authoring pipeline, not a runtime test.
];
const copied = [];
async function copyTree(from, to, relative) {
  const info = await lstat(from);
  if (info.isSymbolicLink()) throw new Error(`Import refuses symbolic links: ${relative}`);
  if (exclusions.includes(relative)) return;
  if (info.isDirectory()) {
    await mkdir(to, { recursive: true });
    for (const name of (await readdir(from)).sort()) await copyTree(path.join(from, name), path.join(to, name), `${relative}/${name}`);
  } else if (info.isFile()) {
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
    const bytes = await readFile(from);
    copied.push({ path: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  } else throw new Error(`Unsupported import entry: ${relative}`);
}

try {
  for (const entry of ['src', 'public', 'tests', 'art/layouts', 'tsconfig.json', 'index.html', 'vite.config.ts', 'package.json', 'package-lock.json', 'scripts/assets/budget-check.mjs', 'scripts/assets/pack/jsonschema.mjs']) {
    await copyTree(path.join(source, entry), path.join(temporary, entry), entry);
  }
  for (const entry of ['assets-src/cc0/ledger.json', 'assets-src/cc0/LICENSES.md', 'docs/graphics-overhaul/asset-manifest.json', 'CREDITS.md']) {
    await copyTree(path.join(authoringRoot, entry), path.join(temporary, entry), entry);
  }

  packageJson.description = 'Ganitha Run runtime bundled with the Ganitha learning app.';
  packageJson.scripts = {
    dev: 'vite --host 127.0.0.1 --port 5180 --strictPort',
    build: 'tsc --noEmit && vite build && node scripts/assets/budget-check.mjs --dist',
    test: 'vitest run',
    check: 'npm run build && npm test',
  };
  await writeFile(path.join(temporary, 'package.json'), JSON.stringify(packageJson, null, 2) + '\n');
  const changes = [
    ['scripts/assets/budget-check.mjs', "const ROOT = path.resolve(MOBILE, '..');", 'const ROOT = MOBILE; // This portable runtime carries its own asset licence records.'],
    ['tests/levels.test.ts', "new URL('../../public/data/sample-levels.json'", "new URL('../public/data/sample-levels.json'"],
    ['tests/run/helpers.ts', "new URL('../../../public/data/sample-levels.json'", "new URL('../../public/data/sample-levels.json'"],
  ];
  for (const [file, before, after] of changes) {
    const target = path.join(temporary, file);
    const text = await readFile(target, 'utf8');
    if (!text.includes(before)) throw new Error(`Source changed; review the portability adaptation for ${file}`);
    await writeFile(target, text.replace(before, after));
  }
  copied.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  const sourceTreeSha256 = createHash('sha256').update(copied.map(file => `${file.sha256}  ${file.path}\n`).join('')).digest('hex');
  const manifest = {
    version: 1,
    sourceProject: packageJson.name,
    sourceVersion: packageJson.version,
    importedAt: new Date().toISOString(),
    sourceTreeSha256,
    sourceBytes: copied.reduce((sum, file) => sum + file.bytes, 0),
    excluded: exclusions,
    adaptations: ['package.json scripts and description', ...changes.map(([file]) => file)],
    sourceFiles: copied,
  };
  await writeFile(path.join(temporary, 'IMPORT.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(path.join(temporary, 'README.md'), `# Ganitha Run bundled runtime\n\nThis is the editable game runtime used by the learning app. Its source assets are committed under public/. Native projects, Blender sources, downloaded original scans, node_modules, build outputs and authoring artifacts are excluded. Dependencies and package-lock.json retain the original versions.\n\nRun from the app repository:\n\n\`\`\`sh\nnpm ci --prefix game\nnpm test --prefix game\nnode scripts/build-game.mjs\n\`\`\`\n\nThe build type-checks, bundles and validates the shipped asset budget before replacing backend/public/games/ganitha-run. It never installs dependencies implicitly. Runtime development uses \`npm run dev --prefix game\`. The app host and API must also run for account sync.\n\nThe asset licence ledger, asset manifest and CREDITS.md are included locally for the build gate and attribution. art/layouts contains fixtures used by the runtime tests. The unused contact-shadow prototype test and Blender-only authoring test are excluded; all production runtime tests are retained. Two legacy level fixtures now resolve to this copy's public/data rather than a parent authoring folder.\n\nIMPORT.json records the imported file hashes before these documented portability adaptations. Reimporting refuses to overwrite an existing game/ directory so later development changes are preserved.\n`);
  await appendFile(path.join(temporary, 'README.md'), '\nFor local automated gameplay diagnostics, `node scripts/build-game.mjs --playtest` enables test hooks. The default build explicitly disables these hooks even if VITE_PLAYTEST is inherited. Rebuild without that flag before distribution; build-manifest.json records the mode.\n');
  await owned(temporary);
  await owned(destination);
  await rename(temporary, destination);
  console.log(JSON.stringify({ files: copied.length, sourceBytes: manifest.sourceBytes, sourceTreeSha256, destination: 'game/' }, null, 2));
} finally {
  await rm(await owned(temporary), { recursive: true, force: true });
}
