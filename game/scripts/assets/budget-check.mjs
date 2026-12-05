#!/usr/bin/env node
// budget-check.mjs: the shipped-asset build gate (DESIGN.md §19.5).
//
//   node scripts/assets/budget-check.mjs [--skip a,b] [--only a,b] [--dist [dir]] [--json <file>] [--verbose]
//
// It reads only shipped files (public/, or a built dist/ with --dist) and their metadata, plus the CC0 ledger, and
// prints one table per gate. Exit code 1 when any gate that ran has a FAIL; warnings never fail the run.
//
//   size        §3.8, §19.5  shipped bytes per group: total <= 120 MB, each world <= 19 MB (Space <= 10), common <= 14,
//                             characters <= 10. Code and UI art (3 MB each) and the per-world lines are warnings only.
//   ktx2        §8.4, §8.5   every .ktx2: Basis header (ETC1S/BasisLZ or UASTC/zstd), full mip chain, colour space (DFD
//                             transfer) and maximum size for its class, and agreement with its metadata and GLB slot.
//   tris        §11.2, §13   triangle counts read from the GLBs: species against their design targets (or, where the
//                             design has none, their own species.json target + 5 %); chunks <= 45k / 15k, <= 400 scatter.
//   texmem      §3.6, §3.7   per-tier texture-memory estimate from the KTX2 headers and the skip tables, with the §3.7
//                             allowances for what is not built yet (runner, lightmaps, gameplay/VFX, water).
//   characters  §14.1        runner clips and morphs, LOD index ranges.
//   licence     §18, §19.5   every shipped file traces to a ledger entry (CC0, listed in LICENSES.md) or a custom source.
//   kidsafety   §1.3         no excluded ID in the ledger, the download manifest, shipped paths or GLB names.
//   meta        (loaders)    the numbers a runtime loader reads straight from sky.json, material.json, species.json and
//                             impostors.json are finite (a NaN written by JSON.stringify ships as null), and named files exist.
//
// MB = 10^6 bytes throughout (the stricter reading of §3.8). Read-only: it never writes into public/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  read as readKtx2,
  KHR_DF_MODEL_ETC1S,
  KHR_DF_MODEL_UASTC,
  KHR_DF_PRIMARIES_BT709,
  KHR_DF_PRIMARIES_UNSPECIFIED,
  KHR_DF_TRANSFER_LINEAR,
  KHR_DF_TRANSFER_SRGB,
  KHR_SUPERCOMPRESSION_BASISLZ,
  KHR_SUPERCOMPRESSION_NONE,
  KHR_SUPERCOMPRESSION_ZSTD,
} from 'ktx-parse';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOBILE = path.resolve(HERE, '..', '..');
const ROOT = MOBILE; // This portable runtime carries its own asset licence records.
const MB = 1e6;

// ---------------------------------------------------------------------------------------------------------------
// Design numbers
// ---------------------------------------------------------------------------------------------------------------
const ZONES = ['jungle', 'beach', 'city', 'tea-hills', 'space'];
const GATES = ['size', 'ktx2', 'tris', 'texmem', 'characters', 'licence', 'kidsafety', 'meta'];
const TIERS = ['low', 'medium', 'high', 'ultra'];

// §3.8 / §19.5 (MB). gate: true = the build fails above the limit; false = warning only.
const SIZE_LIMITS = {
  total: { mb: 120, gate: true, label: 'Total shipped' },
  world: { mb: 19, gate: true },
  space: { mb: 10, gate: true },
  common: { mb: 14, gate: true, label: 'Common pack' },
  characters: { mb: 10, gate: true, label: 'Characters (runners + companions)' },
  code: { mb: 3, gate: false, label: 'Code, decoders, fonts, data' },
  ui: { mb: 3, gate: false, label: 'UI art' },
};
// §3.8 per-world lines (MB). Space has one 10 MB line in the design; its lines are scaled by 10/19 (one sky = 2.8).
const WORLD_LINES = [
  { id: 'sky', label: 'skies', mb: 5.6 },
  { id: 'lightmaps', label: 'lightmaps', mb: 5.0 },
  { id: 'probes', label: 'probes/masks/scatter', mb: 0.4 },
  { id: 'materials', label: 'world materials', mb: 3.0 },
  { id: 'geometry', label: 'geometry', mb: 3.2 },
  { id: 'foliage', label: 'foliage+impostors', mb: 1.2 },
  { id: 'backdrop', label: 'backdrop strips', mb: 0.6 },
  { id: 'speciesTex', label: 'species textures', mb: null }, // no §3.8 line
  { id: 'meta', label: 'json/readme', mb: null },
];
const SPACE_SCALE = 10 / 19;

// §8.5 shipped maximum (w, h) and per-tier maximum dimension used to derive mip skips when no skip table is declared.
const CLASSES = {
  terrain: { label: 'terrain/track layer', max: [1024, 1024], tier: [512, 1024, 1024, 1024] },
  trim: { label: 'prop/structure trim', max: [1024, 1024], tier: [512, 1024, 1024, 1024] },
  bark: { label: 'bark', max: [1024, 1024], tier: [512, 1024, 1024, 1024] },
  decal: { label: 'decal (trim class)', max: [1024, 1024], tier: [512, 1024, 1024, 1024] },
  cutout: { label: 'cutout (trim class)', max: [1024, 1024], tier: [512, 1024, 1024, 1024] },
  foliage: { label: 'foliage atlas', max: [2048, 2048], tier: [512, 1024, 2048, 2048] },
  impostor: { label: 'impostor atlas', max: [2048, 1024], tier: [512, 1024, 2048, 2048] },
  lightmap: { label: 'lightmap', max: [1024, 1024], tier: [512, 1024, 1024, 1024] },
  lightmapSet: { label: 'lightmap (set piece)', max: [2048, 1024], tier: [512, 1024, 2048, 2048] },
  skyBand: { label: 'sky band', max: [4096, 1280], tier: [2048, 2048, 4096, 4096] },
  skyPano: { label: 'sky panorama', max: [3072, 1024], tier: [1536, 1536, 3072, 3072] },
  backdrop: { label: 'backdrop strip', max: [4096, 512], tier: [2048, 2048, 4096, 4096] },
  gameplay: { label: 'gameplay object', max: [1024, 1024], tier: [512, 1024, 1024, 1024] },
  vfx: { label: 'VFX atlas', max: [1024, 1024], tier: [512, 1024, 1024, 1024] },
  unclassified: { label: 'unclassified', max: null, tier: [Infinity, Infinity, Infinity, Infinity] },
};
// §8.4 codec per role (deviations are warnings: the §19.5 gate is colour space + size).
const ROLE_CODEC = {
  'terrain.albedoRough': 'ETC1S', 'terrain.normalHeight': 'UASTC', 'terrain.orm': 'ETC1S',
  'trim.albedoRough': 'ETC1S', 'trim.normal': 'UASTC', 'trim.orm': 'ETC1S',
  'bark.albedoRough': 'ETC1S', 'bark.normal': 'UASTC',
  'foliage.albedoAlpha': 'UASTC', 'foliage.normalThickness': 'UASTC',
  'species.normal': 'UASTC', 'species.albedo+coverage': 'UASTC', 'species.albedo': 'ETC1S', 'species.orm': 'ETC1S',
  'impostor.albedo': 'UASTC', 'impostor.normalDepth': 'UASTC',
  'skyBand.band': 'UASTC', 'skyPano.pano': 'UASTC', 'lightmap.main': 'UASTC', 'lightmap.finale': 'ETC1S',
};
const SRGB_ROLES = new Set(['albedoRough', 'albedoAlpha', 'albedo', 'albedo+coverage', 'baseColor', 'emissive', 'band', 'pano', 'backdrop', 'impostorAlbedo']);

// §3.6 texture memory (MB) and the §3.7 allowances for lines no pack delivers yet.
const TEXMEM_BUDGET = { low: 40, medium: 95, high: 150, ultra: 220 };
const TEXMEM_ALLOWANCE = {
  runner: { low: 11, medium: 16, high: 16, ultra: 16, label: 'active runner (§3.7)' },
  lightmaps: { low: 3, medium: 10, high: 10, ultra: 10, label: 'lightmaps, 7 chunks (§3.7)' },
  gameplay: { low: 4, medium: 9, high: 10, ultra: 10, label: 'gameplay, VFX, SDF, LUT, noise (§3.7)' },
  water: { low: 1, medium: 3, high: 4, ultra: 4, label: 'water, Beach only (§3.7)' },
};
// Same HalfFloat cube and sizing hook used by src/game/materials/pmrem.ts.
const pmremBytes = (size) => {
  let s = 0;
  for (let d = size; d >= 8; d >>= 1) s += d * d;
  return 6 * s * 8;
};
const R187_PMREM_MIN = 256;
const sizedPmremHook = typeof (await import('three')).PMREMGenerator.prototype._setSize === 'function';
const FOGSKY_BYTES = 64 * 32 * 8;

// §11.2 / §13 triangle targets (per variant). min = lower end of a range (warning when under it).
const ROCK = { lod0: 3000, lod0Min: 800, lod1: 800, lod1Min: 200, ref: '§11.2 rocks' };
const DESIGN_TRIS = {
  island_tree_02: { lod0: 16000, lod1: 5000, ref: '§11.2' },
  pachira_aquatica_01: { lod0: 8000, lod1: 2500, ref: '§11.2' },
  fern_02: { lod0: 1500, lod1: 450, ref: '§11.2' },
  calathea_orbifolia_01: { lod0: 4000, lod1: 1200, ref: '§11.2' },
  anthurium_botany_01: { lod0: 2500, lod1: 800, ref: '§11.2' },
  shrub_02: { lod0: 5000, lod1: 1500, ref: '§11.2' },
  shrub_04: { lod0: 4000, lod1: 1000, ref: '§11.2' },
  root_cluster_01: { lod0: 4000, lod1: 1800, ref: '§11.2 buttress (LOD1 shared with the canopy giant)' },
  rock_moss_set_01: ROCK, rock_moss_set_02: ROCK, boulder_01: ROCK,
  namaqualand_boulder_04: ROCK, namaqualand_boulder_05: ROCK,
  moon_rock_02: ROCK, moon_rock_04: ROCK, moon_rock_06: ROCK, moon_rock_07: ROCK,
  grass_bermuda_01: { lod0: 250, lod0Min: 150, lod1: null, ref: '§11.2 grass clumps' },
  grass_medium_02: { lod0: 250, lod0Min: 150, lod1: null, ref: '§11.2 grass clumps' },
  wooden_crate_01: { lod0: 1500, lod1: null, ref: '§13.6 obstacle' },
  wooden_crate_02: { lod0: 1500, lod1: null, ref: '§13.6 obstacle' },
  barrel_02: { lod0: 1500, lod1: null, ref: '§13.6 obstacle' },
};
// Species that §13.6 turns into an obstacle through a kit piece: a warning when the scan itself is over the cap.
const OBSTACLE_SOURCES = { dead_tree_trunk: 1500 };
const SELF_TARGET_SLACK = 0.05;
const CHUNK_CAPS = { lod0: 45000, lod1: 15000, scatter: 400 };

// §14.1 runner clips and morphs; companion clip sets as in scripts/sync-assets.mjs.
const RUNNER_CLIPS = ['Idle', 'Run', 'Jump', 'LaneChangeLeft', 'LaneChangeRight', 'Celebrate', 'TryAgain'];
const RUNNER_MORPHS = ['Blink', 'Smile', 'Fist'];
const COMPANION_CLIPS = { 'mithu.glb': ['Fly', 'Glide', 'Celebrate', 'Perch', 'Point'], 'ali.glb': ['Idle', 'Trot', 'Celebrate', 'Point'] };
const RUNNERS = ['navi.glb', 'tharu.glb', 'kavi.glb'];

// §1.3 never downloaded, plus Barrel_01 (asset-manifest: its glTF ships an explosive-hazard skin).
const KID_EXCLUDED = ['cannon_01', 'service_pistol', 'bolt_action_rifle_7_62', 'stick_grenade', 'ammo_box', 'wooden_military_crate',
  'old_military_crate', 'machete', 'baseball_bat', 'wooden_handle_saber', 'kite_shield', 'Barrel_01'];
const KID_EXCLUDED_PATTERNS = [/^dutch_ship_/i];
// Whole-word weapon keywords in shipped names (tokenised on non-letters and camelCase, trailing digits dropped), so
// "hammock", "bombax" or "bluegum" do not match.
const KID_WORDS = new Set(['cannon', 'cannons', 'pistol', 'pistols', 'rifle', 'rifles', 'grenade', 'grenades', 'ammo', 'ammunition', 'military',
  'machete', 'saber', 'sabre', 'sword', 'swords', 'weapon', 'weapons', 'explosive', 'explosives', 'bomb', 'bombs', 'gun', 'guns', 'missile', 'warship']);
const kidWordHit = (name) => String(name).replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).map((t) => t.replace(/\d+$/, '')).find((t) => KID_WORDS.has(t));
const TEXT_KEYWORDS = /graffiti|lettering|logo|brand/i;

// ---------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = { skip: new Set(), only: null, dist: null, json: null, verbose: false, ledger: null };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const next = () => argv[++i];
  if (a === '--skip') for (const g of next().split(',')) opt.skip.add(g.trim());
  else if (a === '--only') opt.only = new Set(next().split(',').map((g) => g.trim()));
  else if (a === '--dist') opt.dist = argv[i + 1] && !argv[i + 1].startsWith('--') ? path.resolve(next()) : path.join(MOBILE, 'dist');
  else if (a === '--json') opt.json = path.resolve(next());
  else if (a === '--ledger') opt.ledger = path.resolve(next());
  else if (a === '--verbose' || a === '-v') opt.verbose = true;
  else if (a === '--help' || a === '-h') {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
    process.exit(0);
  } else throw new Error(`unknown option ${a}`);
}
for (const g of [...opt.skip, ...(opt.only || [])]) if (!GATES.includes(g)) throw new Error(`unknown gate ${g} (gates: ${GATES.join(', ')})`);
const runs = (g) => !opt.skip.has(g) && (!opt.only || opt.only.has(g));

const PUBLIC = opt.dist || path.join(MOBILE, 'public');
const LEDGER_FILE = opt.ledger || path.join(ROOT, 'assets-src', 'cc0', 'ledger.json');
const CC0_DIR = path.dirname(LEDGER_FILE);
const LICENSES_FILE = path.join(CC0_DIR, 'LICENSES.md');
const MANIFEST_FILE = path.join(ROOT, 'docs', 'graphics-overhaul', 'asset-manifest.json');
const CREDITS_FILE = path.join(ROOT, 'CREDITS.md');

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------
const report = Object.fromEntries(GATES.map((g) => [g, { ran: runs(g), fails: [], warns: [], tables: {} }]));
const fail = (gate, msg) => report[gate].fails.push(msg);
const warn = (gate, msg) => report[gate].warns.push(msg);
const posix = (p) => p.split(path.sep).join('/');
const mb = (b, d = 2) => (b / MB).toFixed(d);
const readJson = (abs) => JSON.parse(fs.readFileSync(abs, 'utf8'));
const exists = (abs) => fs.existsSync(abs);

function walk(dir, base = dir, out = []) {
  if (!exists(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, base, out);
    else out.push({ rel: posix(path.relative(base, abs)), abs, bytes: fs.statSync(abs).size, mtime: fs.statSync(abs).mtime });
  }
  return out;
}

function table(headers, rows, align = []) {
  const cells = [headers, ...rows].map((r) => r.map((c) => (c === undefined || c === null ? '' : String(c))));
  const w = headers.map((_, i) => Math.max(...cells.map((r) => (r[i] || '').length)));
  const line = (r) => r.map((c, i) => (align[i] === 'r' ? c.padStart(w[i]) : c.padEnd(w[i]))).join('  ').trimEnd();
  return [line(cells[0]), w.map((n) => '-'.repeat(n)).join('  '), ...cells.slice(1).map(line)].map((l) => `  ${l}`).join('\n');
}

function readGlbJson(abs) {
  const buf = fs.readFileSync(abs);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB (bad magic)');
  if (buf.readUInt32LE(4) !== 2) throw new Error(`GLB version ${buf.readUInt32LE(4)}`);
  if (buf.readUInt32LE(8) !== buf.length) throw new Error(`GLB length field ${buf.readUInt32LE(8)} != file size ${buf.length} (truncated or being written?)`);
  const len = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error('first GLB chunk is not JSON');
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
}

function primTris(j, p) {
  const mode = p.mode ?? 4;
  const acc = p.indices !== undefined ? j.accessors[p.indices] : j.accessors[p.attributes.POSITION];
  const n = acc?.count ?? 0;
  if (mode === 4) return n / 3;
  if (mode === 5 || mode === 6) return Math.max(0, n - 2);
  return 0;
}
function nodeTris(j, ni, seen = new Set()) {
  if (seen.has(ni)) return 0;
  seen.add(ni);
  const n = j.nodes[ni];
  let t = 0;
  if (n.mesh !== undefined) for (const p of j.meshes[n.mesh].primitives) t += primTris(j, p);
  for (const c of n.children || []) t += nodeTris(j, c, seen);
  return t;
}

const fullMips = (w, h) => Math.floor(Math.log2(Math.max(w, h))) + 1;
// GPU block size on the Android reference (WebGL2 with ASTC + ETC2), following r187 KTX2Loader's format priorities:
// UASTC -> ASTC 4x4 (16 B per 4x4 block); ETC1S -> ETC2 RGBA8/EAC with alpha (16 B) or ETC2 RGB without (8 B).
const blockBytes = (k) => (k.model === 'ETC1S' && !k.alpha ? 8 : 16);
function levelBytes(k, level) {
  const lw = Math.max(1, k.width >> level);
  const lh = Math.max(1, k.height >> level);
  return Math.ceil(lw / 4) * Math.ceil(lh / 4) * blockBytes(k);
}
function gpuBytes(k, skip) {
  let s = 0;
  for (let l = Math.min(skip, k.levels - 1); l < k.levels; l++) s += levelBytes(k, l);
  return s;
}
function skipForMax(w, h, levels, maxDim) {
  let s = 0;
  while (s < levels - 1 && Math.max(w >> s, h >> s) > maxDim) s++;
  return s;
}

function parseKtx2(abs) {
  const c = readKtx2(new Uint8Array(fs.readFileSync(abs)));
  const dfd = c.dataFormatDescriptor[0];
  const model = dfd.colorModel === KHR_DF_MODEL_ETC1S ? 'ETC1S' : dfd.colorModel === KHR_DF_MODEL_UASTC ? 'UASTC' : `model${dfd.colorModel}`;
  const sc = { [KHR_SUPERCOMPRESSION_NONE]: 'none', [KHR_SUPERCOMPRESSION_BASISLZ]: 'BasisLZ', [KHR_SUPERCOMPRESSION_ZSTD]: 'zstd' }[c.supercompressionScheme] ?? `scheme${c.supercompressionScheme}`;
  const transfer = dfd.transferFunction === KHR_DF_TRANSFER_SRGB ? 'srgb' : dfd.transferFunction === KHR_DF_TRANSFER_LINEAR ? 'linear' : `transfer${dfd.transferFunction}`;
  const primaries = dfd.colorPrimaries === KHR_DF_PRIMARIES_BT709 ? 'bt709' : dfd.colorPrimaries === KHR_DF_PRIMARIES_UNSPECIFIED ? 'unspecified' : `primaries${dfd.colorPrimaries}`;
  const alpha = (dfd.samples || []).some((s) => s.channelType === 15 || (model === 'UASTC' && s.channelType === 3));
  return {
    vkFormat: c.vkFormat, width: c.pixelWidth, height: c.pixelHeight, depth: c.pixelDepth, layers: c.layerCount, faces: c.faceCount,
    levels: Math.max(1, c.levelCount), model, supercompression: sc, transfer, primaries, alpha,
    writer: c.keyValue?.KTXwriter, orientation: c.keyValue?.KTXorientation,
    levelBytes: c.levels.map((l) => l.levelData.byteLength),
  };
}

const normKey = (k) => k.replaceAll('/', '\\').replace(/^assets-src\\cc0\\/i, '');

// ---------------------------------------------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------------------------------------------
if (!exists(PUBLIC)) throw new Error(`no folder ${PUBLIC}`);
const files = walk(PUBLIC);
let codeFromDist = null;
if (!opt.dist) {
  const dist = path.join(MOBILE, 'dist');
  const extra = walk(path.join(dist, 'assets'), dist);
  if (exists(path.join(dist, 'index.html'))) extra.push({ rel: 'index.html', abs: path.join(dist, 'index.html'), bytes: fs.statSync(path.join(dist, 'index.html')).size, mtime: fs.statSync(path.join(dist, 'index.html')).mtime });
  if (extra.length) {
    codeFromDist = { files: extra, built: new Date(Math.max(...extra.map((f) => +f.mtime))) };
    for (const f of extra) files.push({ ...f, fromDist: true });
  }
}
const byRel = new Map(files.map((f) => [f.rel, f]));

function groupOf(rel) {
  const p = rel.split('/');
  if (p[0] === 'common') return 'common';
  if (p[0] === 'worlds') return p.length > 2 && ZONES.includes(p[1]) ? `world:${p[1]}` : `extra:worlds/${p.length > 2 ? p[1] : rel}`;
  if (p[0] === 'models') return 'characters';
  if (['basis', 'fonts', 'data', 'assets'].includes(p[0]) || rel === 'index.html' || rel === 'manifest.webmanifest') return 'code';
  if (['ui', 'icons', 'postcards', 'images', 'img'].includes(p[0]) || (p.length === 1 && /\.(svg|png|webp|avif|jpe?g|ico)$/i.test(rel))) return 'ui';
  return `other:${p[0]}`;
}
for (const f of files) f.group = groupOf(f.rel);

// Metadata discovery
const meta = { materials: new Map(), species: new Map(), impostors: new Map(), skies: new Map(), skyIndex: new Map(), packs: new Map(), luts: null, sdf: null };
const metaErrors = [];
for (const f of files) {
  const base = path.posix.basename(f.rel);
  const dir = path.posix.dirname(f.rel);
  const load = () => {
    try {
      return readJson(f.abs);
    } catch (e) {
      metaErrors.push(`${f.rel}: ${e.message}`);
      return null;
    }
  };
  if (base === 'material.json') meta.materials.set(dir, load());
  else if (base === 'species.json') meta.species.set(dir, load());
  else if (base === 'impostors.json') meta.impostors.set(dir, load());
  else if (base === 'sky.json') meta.skies.set(dir, load());
  else if (base === 'skies.json') meta.skyIndex.set(dir, load());
  else if (base === 'world.json' && /^worlds\/[^/]+$/.test(dir)) meta.packs.set(dir, { world: load(), manifest: exists(path.join(PUBLIC, dir, 'manifest.json')) ? readJson(path.join(PUBLIC, dir, 'manifest.json')) : null });
  else if (base === 'luts.json') meta.luts = { dir, json: load() };
  else if (base === 'gate-digits-sdf.json') meta.sdf = { dir, json: load() };
}
for (const e of metaErrors) for (const g of ['ktx2', 'licence']) fail(g, `unreadable metadata ${e}`);

// KTX2 registry: rel -> expectations from metadata, GLB slots and file locations.
const ktxInfo = new Map();
const reg = (rel, info) => {
  const cur = ktxInfo.get(rel) || { owners: [], slotExpect: [] };
  if (info.owner) cur.owners.push(info.owner);
  if (info.slot) cur.slotExpect.push(info.slot);
  for (const k of ['cls', 'role', 'srgb', 'declared', 'skip', 'world', 'codecRole']) if (info[k] !== undefined && cur[k] === undefined) cur[k] = info[k];
  ktxInfo.set(rel, cur);
};
const worldOfRel = (rel) => {
  const p = rel.split('/');
  return p[0] === 'common' ? 'common' : p[0] === 'worlds' ? p[1] : p[0];
};

for (const [dir, m] of meta.materials) {
  if (!m) continue;
  const cls = CLASSES[m.class] ? m.class : 'unclassified';
  for (const [key, map] of Object.entries(m.maps || {})) {
    reg(`${dir}/${map.file}`, {
      owner: `material ${m.id}.${key}`, cls, role: key, codecRole: `${m.class}.${key}`, srgb: SRGB_ROLES.has(key),
      declared: { width: map.width, height: map.height, levels: map.levels, bytes: map.bytes, codec: map.encoding, colorSpace: map.colorSpace },
      skip: map.skipLevels, world: worldOfRel(dir),
    });
  }
}
for (const [dir, s] of meta.species) {
  if (!s) continue;
  const famOf = new Map();
  for (const m of s.materials || []) for (const t of Object.values(m.textures || {})) famOf.set(t, m.family);
  for (const t of s.textures || []) {
    const fam = famOf.get(t.file);
    const cls = fam === 'leaf' || fam === 'leaf-cutout' ? 'foliage' : fam === 'bark' ? 'bark' : 'trim';
    reg(`${dir}/${t.file}`, {
      owner: `species ${s.id}.${t.role}`, cls, role: t.role, codecRole: `species.${t.role}`, srgb: SRGB_ROLES.has(t.role),
      declared: { width: t.size?.[0], height: t.size?.[1], levels: t.mips, bytes: t.bytes, codec: t.ktx2, colorSpace: t.colorSpace },
      world: worldOfRel(dir),
    });
  }
}
for (const [dir, im] of meta.impostors) {
  if (!im) continue;
  for (const [key, t] of Object.entries(im.textures || {})) {
    reg(`${dir}/${t.file}`, {
      owner: `impostors ${im.world}.${key}`, cls: 'impostor', role: key === 'albedo' ? 'impostorAlbedo' : key, codecRole: `impostor.${key}`, srgb: key === 'albedo',
      declared: { width: t.width, height: t.height, levels: t.levels, bytes: t.bytes, codec: t.model, colorSpace: t.srgb ? 'srgb' : 'linear' },
      world: worldOfRel(dir),
    });
  }
}
for (const [dir, s] of meta.skies) {
  if (!s) continue;
  for (const key of ['band', 'pano']) {
    const b = s[key];
    if (!b?.file) continue;
    reg(`${dir}/${b.file}`, {
      owner: `sky ${s.zone}/${s.slot}.${key}`, cls: key === 'band' ? 'skyBand' : 'skyPano', role: key, codecRole: `${key === 'band' ? 'skyBand' : 'skyPano'}.${key}`, srgb: true,
      declared: { width: b.width, height: b.height, bytes: b.bytes, codec: /UASTC/i.test(b.codec || '') ? 'UASTC' : /ETC1S/i.test(b.codec || '') ? 'ETC1S' : undefined },
      skip: b.skipLevels, world: worldOfRel(dir),
    });
  }
}
for (const [dir, p] of meta.packs) {
  const w = p.world;
  if (!w) continue;
  const at = (u) => posix(path.posix.normalize(path.posix.join(dir, u)));
  for (const c of Object.values(w.chunks || {})) {
    for (const [slot, lm] of Object.entries(c.lightmaps || {})) {
      if (!lm?.url) continue;
      reg(at(lm.url), {
        owner: `world ${w.zone} chunk ${c.id} lightmap.${slot}${lm.neutral ? ' (neutral)' : ''}`, cls: c.setPiece ? 'lightmapSet' : 'lightmap', role: 'lightmap', codecRole: lm.neutral ? undefined : `lightmap.${slot}`, srgb: false,
        declared: { width: lm.width, height: lm.height, codec: lm.codec?.toUpperCase() }, world: w.zone,
      });
    }
  }
  for (const s of ['main', 'finale']) for (const L of w.backdrop?.[s]?.layers || []) reg(at(L.url), { owner: `world ${w.zone} backdrop.${s}`, cls: 'backdrop', role: 'backdrop', srgb: true, declared: { width: L.width, height: L.height }, world: w.zone });
  for (const [id, m] of Object.entries(w.materials || {})) {
    for (const [k, u] of Object.entries(m.textures || {})) {
      const rel = at(u);
      if (!rel.startsWith(`${dir}/`)) continue; // a zone material: registered by its material.json
      reg(rel, { owner: `world ${w.zone} material ${id}.${k}`, cls: m.tile ? 'terrain' : 'trim', role: k === 'albedo' ? 'albedo' : k, srgb: k === 'albedo', world: w.zone });
    }
  }
}

// GLB scan (species, packs, characters): names, triangles, texture slots.
const glbs = new Map();
for (const f of files.filter((f) => f.rel.endsWith('.glb'))) {
  try {
    glbs.set(f.rel, readGlbJson(f.abs));
  } catch (e) {
    glbs.set(f.rel, { error: e.message });
  }
}
const SLOT_SRGB = { baseColorTexture: true, emissiveTexture: true, normalTexture: false, occlusionTexture: false, metallicRoughnessTexture: false };
for (const [rel, j] of glbs) {
  if (j.error || !j.images) continue;
  const dir = path.posix.dirname(rel);
  const imageOfTexture = (ti) => {
    const t = j.textures?.[ti];
    const src = t?.extensions?.KHR_texture_basisu?.source ?? t?.source;
    return src === undefined ? null : j.images[src];
  };
  for (const m of j.materials || []) {
    const slots = { ...m.pbrMetallicRoughness, normalTexture: m.normalTexture, occlusionTexture: m.occlusionTexture, emissiveTexture: m.emissiveTexture };
    for (const [slot, ref] of Object.entries(slots)) {
      if (!ref || typeof ref !== 'object' || ref.index === undefined || !(slot in SLOT_SRGB)) continue;
      const img = imageOfTexture(ref.index);
      if (img?.uri) reg(posix(path.posix.normalize(path.posix.join(dir, decodeURIComponent(img.uri)))), { slot: { glb: rel, material: m.name, slot, srgb: SLOT_SRGB[slot] } });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Gate: size
// ---------------------------------------------------------------------------------------------------------------
function categoryOf(rel) {
  const p = rel.split('/');
  const sub = p.slice(2).join('/');
  const top = p[2];
  if (top === 'sky') return 'sky';
  if (top === 'lm') return /\.(png|bin)$/.test(rel) ? 'probes' : 'lightmaps';
  if (/\.(probes|mask)\.png$|\.scatter\.bin$/.test(rel)) return 'probes';
  if (top === 'backdrop') return 'backdrop';
  if (top === 'materials') {
    const m = meta.materials.get(p.slice(0, 4).join('/'));
    return m?.class === 'foliage' ? 'foliage' : 'materials';
  }
  if (top === 'species') {
    if (p[3] === 'impostors') return 'foliage';
    if (rel.endsWith('.glb')) return 'geometry';
    if (rel.endsWith('.ktx2')) return 'speciesTex';
    return 'meta';
  }
  if (rel.endsWith('.glb')) return 'geometry';
  if (top === 'tex') return 'materials';
  void sub;
  return 'meta';
}

const groups = new Map();
for (const f of files) {
  const g = groups.get(f.group) || { files: 0, bytes: 0, lines: {} };
  g.files++;
  g.bytes += f.bytes;
  if (f.group.startsWith('world:') || f.group.startsWith('extra:worlds/')) {
    const c = categoryOf(f.rel);
    g.lines[c] = (g.lines[c] || 0) + f.bytes;
  }
  groups.set(f.group, g);
}
const total = files.reduce((s, f) => s + f.bytes, 0);
{
  const rows = [];
  const status = (bytes, lim) => (bytes > lim.mb * MB ? (lim.gate ? 'FAIL' : 'WARN') : 'PASS');
  const push = (key, label, lim) => {
    const g = groups.get(key) || { files: 0, bytes: 0 };
    const st = lim ? status(g.bytes, lim) : 'PASS';
    rows.push([label, g.files, mb(g.bytes), lim ? lim.mb.toFixed(2) : '-', lim ? `${((g.bytes / (lim.mb * MB)) * 100).toFixed(0)} %` : '', st]);
    if (st === 'FAIL') fail('size', `${label}: ${mb(g.bytes)} MB > ${lim.mb} MB (${lim.gate ? '§19.5' : '§3.8'})`);
    if (st === 'WARN') warn('size', `${label}: ${mb(g.bytes)} MB > ${lim.mb} MB (§3.8 line, not a §19.5 gate)`);
  };
  push('code', SIZE_LIMITS.code.label + (codeFromDist ? '' : ' (no dist/: bundle not counted)'), SIZE_LIMITS.code);
  push('ui', SIZE_LIMITS.ui.label, SIZE_LIMITS.ui);
  push('characters', SIZE_LIMITS.characters.label, SIZE_LIMITS.characters);
  push('common', SIZE_LIMITS.common.label, SIZE_LIMITS.common);
  for (const z of ZONES) push(`world:${z}`, `World ${z}`, z === 'space' ? SIZE_LIMITS.space : SIZE_LIMITS.world);
  for (const [k, g] of groups) {
    if (k.startsWith('extra:') || k.startsWith('other:')) {
      rows.push([`${k.replace(/^(extra|other):/, '')} (not in §3.8)`, g.files, mb(g.bytes), '-', '', 'WARN']);
      warn('size', `${k.replace(/^(extra|other):/, '')}: ${mb(g.bytes)} MB of shipped files outside the §3.8 groups${k.includes('testbed') ? ' (the WP04 testbed pack: keep it out of release builds)' : ''}`);
    }
  }
  const tl = SIZE_LIMITS.total;
  rows.push(['TOTAL', files.length, mb(total), tl.mb.toFixed(2), `${((total / (tl.mb * MB)) * 100).toFixed(0)} %`, total > tl.mb * MB ? 'FAIL' : 'PASS']);
  if (total > tl.mb * MB) fail('size', `total ${mb(total)} MB > ${tl.mb} MB (§19.5)`);
  report.size.tables.groups = { headers: ['Group', 'Files', 'MB', 'Limit', 'Used', 'Status'], rows, align: ['', 'r', 'r', 'r', 'r', ''] };

  // Per-world lines (§3.8) and a projection with the design allowance for every line the world builder has not delivered.
  const wrows = [];
  for (const z of ZONES) {
    const g = groups.get(`world:${z}`) || { bytes: 0, lines: {} };
    const scale = z === 'space' ? SPACE_SCALE : 1;
    const built = meta.packs.has(`worlds/${z}`);
    let projected = 0;
    const cells = WORLD_LINES.map((L) => {
      const b = g.lines[L.id] || 0;
      const lim = L.mb === null ? null : z === 'space' && L.id === 'sky' ? 2.8 : L.mb * scale;
      const pending = !built && ['lightmaps', 'probes', 'geometry', 'foliage', 'backdrop'].includes(L.id);
      projected += pending && lim !== null ? Math.max(b, lim * MB) : b;
      if (lim !== null && b > lim * MB) warn('size', `world ${z}: ${L.label} ${mb(b)} MB > the ${lim.toFixed(2)} MB §3.8 line${z === 'space' ? ' (Space lines scaled 10/19)' : ''}`);
      return `${mb(b)}${lim !== null && b > lim * MB ? '!' : ''}`;
    });
    const limit = (z === 'space' ? SIZE_LIMITS.space : SIZE_LIMITS.world).mb;
    if (projected > limit * MB) warn('size', `world ${z}: projected ${mb(projected)} MB > ${limit} MB once the world builder's lines (lightmaps, probes, chunk geometry, impostors/foliage, backdrops) land at their §3.8 allowance`);
    wrows.push([z, ...cells, mb(g.bytes), limit.toFixed(1), mb(projected), projected > limit * MB ? 'WARN' : 'ok']);
  }
  wrows.push(['§3.8 line', ...WORLD_LINES.map((L) => (L.mb === null ? '-' : L.mb.toFixed(2))), '', '19.0', '', '']);
  report.size.tables.worlds = { headers: ['World', ...WORLD_LINES.map((L) => L.id), 'total', 'limit', 'projected', 'proj.'], rows: wrows, align: ['', ...WORLD_LINES.map(() => 'r'), 'r', 'r', 'r', ''] };
}

// ---------------------------------------------------------------------------------------------------------------
// Gate: ktx2
// ---------------------------------------------------------------------------------------------------------------
const ktx = new Map();
{
  const aggWarn = new Map(); // kind -> [examples]
  const addWarn = (kind, ex) => aggWarn.set(kind, [...(aggWarn.get(kind) || []), ex]);
  const byClass = new Map();
  for (const f of files.filter((f) => f.rel.endsWith('.ktx2'))) {
    let h;
    try {
      h = parseKtx2(f.abs);
    } catch (e) {
      fail('ktx2', `${f.rel}: cannot parse (${e.message})`);
      continue;
    }
    ktx.set(f.rel, h);
    const info = ktxInfo.get(f.rel) || { owners: [], slotExpect: [] };
    const cls = info.cls || 'unclassified';
    const C = CLASSES[cls];
    const st = byClass.get(cls) || { files: 0, srgb: 0, linear: 0, maxW: 0, maxH: 0, bytes: 0, fails: 0, ETC1S: 0, UASTC: 0 };
    st.files++;
    st.bytes += f.bytes;
    st[h.transfer === 'srgb' ? 'srgb' : 'linear']++;
    if (h.model === 'ETC1S' || h.model === 'UASTC') st[h.model]++;
    st.maxW = Math.max(st.maxW, h.width);
    st.maxH = Math.max(st.maxH, h.height);
    const before = report.ktx2.fails.length;
    const where = `${f.rel}${info.owners.length ? ` (${info.owners[0]})` : ''}`;

    // Container
    if (h.vkFormat !== 0) fail('ktx2', `${where}: vkFormat ${h.vkFormat}, expected 0 (Basis Universal)`);
    if (!['ETC1S', 'UASTC'].includes(h.model)) fail('ktx2', `${where}: DFD colour model ${h.model}, expected ETC1S or UASTC`);
    if (h.model === 'ETC1S' && h.supercompression !== 'BasisLZ') fail('ktx2', `${where}: ETC1S without BasisLZ supercompression (${h.supercompression})`);
    if (h.model === 'UASTC' && !['zstd', 'none'].includes(h.supercompression)) fail('ktx2', `${where}: UASTC with ${h.supercompression} supercompression`);
    if (h.model === 'UASTC' && h.supercompression === 'none') addWarn('UASTC without zstd (§8.4 asks for UASTC + zstd)', f.rel);
    if (h.depth > 0 || h.faces !== 1 || h.layers > 1) fail('ktx2', `${where}: not a plain 2D texture (depth ${h.depth}, faces ${h.faces}, layers ${h.layers})`);
    if (!['srgb', 'linear'].includes(h.transfer)) fail('ktx2', `${where}: DFD transfer ${h.transfer}`);
    // r187 KTX2Loader derives texture.colorSpace from primaries + transfer: BT.709 gives SRGBColorSpace or
    // LinearSRGBColorSpace; unspecified primaries give NoColorSpace, which never decodes sRGB (colour maps would wash out).
    if (h.primaries === 'unspecified' && h.transfer === 'srgb') fail('ktx2', `${where}: sRGB transfer with unspecified DFD primaries: r187 KTX2Loader loads it as NoColorSpace (no sRGB decode)`);
    else if (h.primaries === 'unspecified') addWarn('DFD colour primaries unspecified (KTX2Loader gives NoColorSpace; harmless for data maps)', f.rel);
    else if (h.primaries !== 'bt709') addWarn('DFD colour primaries not BT.709 (KTX2Loader picks Display P3 or no colour space)', `${f.rel} ${h.primaries}`);
    if (h.width % 4 || h.height % 4) {
      if (!(h.width === 1 && h.height === 1)) addWarn('dimensions not a multiple of 4', `${f.rel} ${h.width}x${h.height}`);
    }
    const neutral = h.width <= 4 && h.height <= 4;
    if (!neutral && h.levels !== fullMips(h.width, h.height)) fail('ktx2', `${where}: ${h.levels} mip levels, a full chain is ${fullMips(h.width, h.height)} (§8.4)`);
    if (h.levelBytes.some((b) => b === 0)) fail('ktx2', `${where}: an empty mip level`);

    // Colour space against the class/role, the metadata and every GLB slot that samples it.
    if (info.srgb !== undefined && (h.transfer === 'srgb') !== info.srgb) fail('ktx2', `${where}: DFD transfer ${h.transfer}, a ${info.role} map must be ${info.srgb ? 'sRGB' : 'linear'} (§8.4)`);
    if (info.declared?.colorSpace && info.declared.colorSpace !== h.transfer) fail('ktx2', `${where}: metadata says ${info.declared.colorSpace}, the DFD says ${h.transfer}`);
    for (const s of info.slotExpect) if ((h.transfer === 'srgb') !== s.srgb) fail('ktx2', `${where}: bound as ${s.slot} in ${s.glb} (${s.material}) but its DFD transfer is ${h.transfer}`);

    // Maximum size per class (§8.5)
    if (C.max && (h.width > C.max[0] || h.height > C.max[1])) fail('ktx2', `${where}: ${h.width}x${h.height} is over the ${C.label} maximum ${C.max[0]}x${C.max[1]} (§8.5)`);
    if (cls === 'unclassified') addWarn('KTX2 not described by any metadata or GLB (class unknown; only the container was checked)', f.rel);

    // Metadata agreement
    const d = info.declared || {};
    if (d.width !== undefined && (d.width !== h.width || d.height !== h.height)) fail('ktx2', `${where}: metadata says ${d.width}x${d.height}, the file is ${h.width}x${h.height}`);
    if (d.levels !== undefined && d.levels !== h.levels) fail('ktx2', `${where}: metadata says ${d.levels} levels, the file has ${h.levels}`);
    if (d.codec && d.codec.toUpperCase() !== h.model) fail('ktx2', `${where}: metadata says ${d.codec}, the file is ${h.model}`);
    if (d.bytes !== undefined && d.bytes !== f.bytes) addWarn('metadata byte count differs from the file (stale metadata)', `${f.rel} ${d.bytes} != ${f.bytes}`);

    // §8.4 codec policy (documented deviations are warnings).
    const want = ROLE_CODEC[info.codecRole];
    if (want && want !== h.model) addWarn(`${info.codecRole} is ${h.model}, §8.4 asks for ${want}`, f.rel);
    if ((info.role === 'albedoAlpha' || info.role === 'albedo+coverage' || info.role === 'impostorAlbedo') && !h.alpha) fail('ktx2', `${where}: a ${info.role} map without an alpha channel`);

    if (report.ktx2.fails.length > before) st.fails++;
    byClass.set(cls, st);
  }
  for (const [rel, info] of ktxInfo) if (!byRel.has(rel)) fail('ktx2', `${rel}: referenced by ${[...info.owners, ...info.slotExpect.map((s) => `${s.glb} ${s.slot}`)][0]} but missing`);
  for (const [kind, ex] of aggWarn) warn('ktx2', `${kind}: ${ex.length} file(s), e.g. ${ex.slice(0, 3).join('; ')}`);
  const rows = [...byClass].sort((a, b) => a[0].localeCompare(b[0])).map(([cls, s]) => {
    const C = CLASSES[cls];
    return [C.label, s.files, s.ETC1S, s.UASTC, s.srgb, s.linear, `${s.maxW}x${s.maxH}`, C.max ? `${C.max[0]}x${C.max[1]}` : '-', mb(s.bytes), s.fails ? `FAIL ${s.fails}` : 'PASS'];
  });
  report.ktx2.tables.classes = { headers: ['Class (§8.5)', 'Files', 'ETC1S', 'UASTC', 'sRGB', 'linear', 'Largest', 'Max', 'MB', 'Status'], rows, align: ['', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', ''] };
}

// ---------------------------------------------------------------------------------------------------------------
// Gate: tris (species and chunks)
// ---------------------------------------------------------------------------------------------------------------
{
  const rows = [];
  const REQUIRED_EXT = ['EXT_meshopt_compression', 'KHR_mesh_quantization'];
  for (const [dir, s] of [...meta.species].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!s) continue;
    const world = worldOfRel(dir);
    const per = {}; // level -> {total, max, byVariant}
    let problems = 0;
    for (const L of s.lods || []) {
      const rel = `${dir}/${L.file}`;
      const j = glbs.get(rel);
      if (!j) {
        fail('tris', `${s.id}: LOD${L.level} file ${L.file} is missing`);
        problems++;
        continue;
      }
      if (j.error) {
        fail('tris', `${s.id}: ${L.file}: ${j.error}`);
        problems++;
        continue;
      }
      const req = j.extensionsRequired || [];
      for (const e of REQUIRED_EXT) if (!req.includes(e)) fail('tris', `${s.id}: ${L.file} does not require ${e} (§8.7)`);
      if ((j.images || []).length && !req.includes('KHR_texture_basisu')) fail('tris', `${s.id}: ${L.file} has images but does not require KHR_texture_basisu`);
      for (const img of j.images || []) {
        if (img.mimeType !== 'image/ktx2') fail('tris', `${s.id}: ${L.file} image ${img.name || img.uri} is ${img.mimeType || 'embedded'}, not KTX2`);
        if (img.uri && !byRel.has(posix(path.posix.normalize(path.posix.join(dir, decodeURIComponent(img.uri)))))) fail('tris', `${s.id}: ${L.file} references ${img.uri}, which is not shipped`);
      }
      const scene = j.scenes?.[j.scene ?? 0];
      const byVariant = {};
      for (const ni of scene?.nodes || []) {
        const n = j.nodes[ni];
        byVariant[n.name] = nodeTris(j, ni);
        if (n.translation || n.rotation || n.scale || n.matrix) warn('tris', `${s.id}: ${L.file} node ${n.name} has a transform (species contract: none)`);
      }
      const t = Object.values(byVariant).reduce((a, b) => a + b, 0);
      per[L.level] = { total: t, max: Math.max(0, ...Object.values(byVariant)), byVariant };
      if (L.tris !== undefined && L.tris !== t) {
        fail('tris', `${s.id}: species.json says LOD${L.level} ${L.tris} tris, ${L.file} has ${t}`);
        problems++;
      }
      for (const v of s.variants || []) {
        const dv = v[`lod${L.level}`];
        if (!dv) continue;
        const got = byVariant[dv.mesh] ?? byVariant[v.name];
        if (got === undefined) fail('tris', `${s.id}: variant ${v.name} (node ${dv.mesh}) is not in ${L.file}`);
        else if (dv.tris !== undefined && dv.tris !== got) fail('tris', `${s.id}: species.json says ${v.name} LOD${L.level} ${dv.tris} tris, the GLB has ${got}`);
      }
    }
    // Targets: design first, else the species' own target with slack.
    const design = DESIGN_TRIS[s.id];
    const own = Object.fromEntries((s.lods || []).map((L) => [L.level, typeof L.target === 'number' ? L.target : null]));
    const verdict = [];
    for (const lvl of [0, 1]) {
      const got = per[lvl]?.max;
      if (got === undefined) continue;
      const dt = design ? design[`lod${lvl}`] : undefined;
      if (dt) {
        if (got > dt) {
          fail('tris', `${s.id}: LOD${lvl} ${got} tris per variant > ${dt} (${design.ref})`);
          verdict.push('FAIL');
        }
        const lo = design[`lod${lvl}Min`];
        if (lo && Math.min(...Object.values(per[lvl].byVariant)) < lo) warn('tris', `${s.id}: LOD${lvl} smallest variant ${Math.min(...Object.values(per[lvl].byVariant))} tris is under the ${lo} lower end of ${design.ref}`);
      } else if (own[lvl]) {
        if (got > own[lvl] * (1 + SELF_TARGET_SLACK)) {
          fail('tris', `${s.id}: LOD${lvl} ${got} tris per variant > its species.json target ${own[lvl]} + ${SELF_TARGET_SLACK * 100} %`);
          verdict.push('FAIL');
        } else if (got > own[lvl]) {
          warn('tris', `${s.id}: LOD${lvl} ${got} tris per variant, ${(((got - own[lvl]) / own[lvl]) * 100).toFixed(1)} % over its own target ${own[lvl]} (no §11.2/§13 row; within ${SELF_TARGET_SLACK * 100} %)`);
          verdict.push('WARN');
        }
      }
    }
    if (per[1] && per[0]) for (const [v, t1] of Object.entries(per[1].byVariant)) if (per[0].byVariant[v] !== undefined && t1 > per[0].byVariant[v]) fail('tris', `${s.id}: ${v} LOD1 (${t1}) has more triangles than LOD0 (${per[0].byVariant[v]})`);
    if (OBSTACLE_SOURCES[s.id] && per[0]?.max > OBSTACLE_SOURCES[s.id]) warn('tris', `${s.id}: LOD0 ${per[0].max} tris; as the §13.6 barrier obstacle the kit piece must stay <= ${OBSTACLE_SOURCES[s.id]} (use LOD1, ${per[1]?.max ?? '-'} tris)`);
    const fromDesign = (lvl) => design && design[`lod${lvl}`];
    const src = design ? `${design.ref}${per[1] && !fromDesign(1) && own[1] ? ' + species.json LOD1' : ''}` : own[0] || own[1] ? 'species.json' : 'none (kit)';
    const tgt = (lvl) => (fromDesign(lvl) ? design[`lod${lvl}`] : (own[lvl] ?? '-'));
    rows.push([world, s.id, s.kind, (s.variants || []).length, per[0]?.max ?? '-', tgt(0), per[1]?.max ?? '-', per[1] ? tgt(1) : '-', per[0]?.total ?? '-', src,
      problems || verdict.includes('FAIL') ? 'FAIL' : verdict.includes('WARN') ? 'WARN' : 'PASS']);
  }
  report.tris.tables.species = { headers: ['World', 'Species', 'Kind', 'Vars', 'LOD0 max', 'target', 'LOD1 max', 'target', 'LOD0 all', 'Target from', 'Status'], rows, align: ['', '', '', 'r', 'r', 'r', 'r', 'r', 'r', '', ''] };

  // Chunks and far strips of built world packs (§19.5 chunk caps).
  const crow = [];
  for (const [dir, p] of meta.packs) {
    const w = p.world;
    if (!w) continue;
    for (const c of Object.values(w.chunks || {})) {
      const rel = posix(path.posix.normalize(path.posix.join(dir, c.glb)));
      const j = glbs.get(rel);
      if (!j || j.error) {
        fail('tris', `${w.zone} chunk ${c.id}: ${j ? j.error : `${c.glb} missing`}`);
        continue;
      }
      const g = {};
      for (const top of j.scenes[j.scene ?? 0].nodes) {
        const t = j.nodes[top];
        for (const ch of t.children || []) g[j.nodes[ch].name] = (g[j.nodes[ch].name] || 0) + nodeTris(j, ch);
        if (t.mesh !== undefined) g[t.name] = (g[t.name] || 0) + nodeTris(j, top);
      }
      const l0 = (g.LOD0 || 0) + (g.WATER || 0);
      const l1 = g.LOD1 || 0;
      const sc = c.scatterCount ?? 0;
      const bad = l0 > CHUNK_CAPS.lod0 || l1 > CHUNK_CAPS.lod1 || sc > CHUNK_CAPS.scatter;
      if (l0 > CHUNK_CAPS.lod0) fail('tris', `${w.zone} chunk ${c.id}: LOD0 ${l0} tris > ${CHUNK_CAPS.lod0}`);
      if (l1 > CHUNK_CAPS.lod1) fail('tris', `${w.zone} chunk ${c.id}: LOD1 ${l1} tris > ${CHUNK_CAPS.lod1}`);
      if (sc > CHUNK_CAPS.scatter) fail('tris', `${w.zone} chunk ${c.id}: ${sc} scatter instances > ${CHUNK_CAPS.scatter}`);
      if (c.tris && (c.tris.lod0 !== l0 || c.tris.lod1 !== l1)) fail('tris', `${w.zone} chunk ${c.id}: world.json says ${c.tris.lod0}/${c.tris.lod1} tris, the GLB has ${l0}/${l1}`);
      crow.push([w.zone, c.id, l0, CHUNK_CAPS.lod0, l1, CHUNK_CAPS.lod1, sc, CHUNK_CAPS.scatter, bad ? 'FAIL' : 'PASS']);
    }
  }
  report.tris.tables.chunks = { headers: ['Pack', 'Chunk', 'LOD0', 'cap', 'LOD1', 'cap', 'Scatter', 'cap', 'Status'], rows: crow, align: ['', '', 'r', 'r', 'r', 'r', 'r', 'r', ''] };
  if (!crow.length) warn('tris', 'no world pack has chunks yet: the chunk caps (45k / 15k / 400) were not exercised for a game zone');
}

// ---------------------------------------------------------------------------------------------------------------
// Gate: texmem
// ---------------------------------------------------------------------------------------------------------------
{
  const tierSkip = (rel, h, tier) => {
    const info = ktxInfo.get(rel) || {};
    if (info.skip && Number.isInteger(info.skip[tier])) return info.skip[tier];
    const C = CLASSES[info.cls || 'unclassified'];
    return skipForMax(h.width, h.height, h.levels, C.tier[TIERS.indexOf(tier)]);
  };
  // Component of a KTX2 for the breakdown (§3.7 rows).
  const partOf = (rel) => {
    const p = rel.split('/');
    const base = p[0] === 'common' ? 1 : 2;
    const top = p[base];
    if (top === 'sky') return 'sky';
    if (top === 'species') return p[base + 1] === 'impostors' ? 'impostors' : 'species';
    if (top === 'materials') return meta.materials.get(p.slice(0, base + 2).join('/'))?.class === 'foliage' ? 'foliage' : 'materials';
    if (top === 'lm') return 'lightmaps';
    if (top === 'backdrop') return 'backdrop';
    return 'materials';
  };
  const PARTS = ['materials', 'foliage', 'species', 'impostors', 'lightmaps', 'backdrop'];
  // Which worlds load a common asset: the world's world.json references when it exists, else the download manifest's
  // "use" text (a world named there; no world named = every world, the conservative reading).
  let manifest = [];
  try {
    const m = readJson(MANIFEST_FILE);
    manifest = Array.isArray(m) ? m : m.entries || [];
  } catch {
    warn('texmem', `asset manifest ${MANIFEST_FILE} unreadable: every common asset counted in every world`);
  }
  const WORLD_WORDS = { jungle: /\bjungle\b/i, beach: /\bbeach\b/i, city: /\bcity\b/i, 'tea-hills': /\btea[ -]hills\b/i, space: /\bspace\b/i };
  const commonId = (rel) => {
    const p = rel.split('/');
    const dir = p.slice(0, 3).join('/');
    return p[1] === 'species' ? meta.species.get(dir)?.source?.id || p[2] : p[2];
  };
  const usedBy = new Map();
  const worldsUsing = (id) => {
    if (usedBy.has(id)) return usedBy.get(id);
    const txt = manifest.filter((e) => String(e.id).toLowerCase() === String(id).toLowerCase()).map((e) => e.use || '').join(' ');
    let ws = ZONES.filter((z) => WORLD_WORDS[z].test(txt));
    if (/every grassy world/i.test(txt)) ws = ZONES.filter((z) => z !== 'space');
    usedBy.set(id, ws.length ? ws : ZONES);
    return usedBy.get(id);
  };
  const residentCommon = (z) => {
    const pack = meta.packs.get(`worlds/${z}`);
    if (!pack?.world) return { how: 'manifest "use"', test: (rel) => worldsUsing(commonId(rel)).includes(z) };
    const dir = `worlds/${z}`;
    const used = new Set();
    const add = (u) => used.add(posix(path.posix.normalize(path.posix.join(dir, u))));
    for (const m of Object.values(pack.world.materials || {})) for (const u of Object.values(m.textures || {})) add(u);
    for (const s of pack.world.species || []) for (const u of [s.speciesJson, ...(s.lods || []).map((l) => l.url)].filter(Boolean)) add(path.posix.dirname(u) + '/');
    return { how: 'world.json', test: (rel) => [...used].some((u) => (u.endsWith('/') ? rel.startsWith(u) : rel === u)) };
  };
  let pmremClampWarned = false;
  const rows = [];
  const detail = {};
  for (const z of ZONES) {
    const sum = Object.fromEntries(TIERS.map((t) => [t, { materials: 0, foliage: 0, species: 0, impostors: 0, lightmaps: 0, backdrop: 0, sky: 0, allowance: 0 }]));
    const slots = new Map(); // sky slot dir -> per tier bytes
    const lightmapSlots = new Map();
    const backdropSlots = new Map();
    const resident = residentCommon(z);
    const pmremSize = Object.fromEntries(TIERS.map((t) => [t, Math.max(0, ...[...meta.skies.values()].filter((s) => s?.zone === z).map((s) => s.environment?.pmremSize?.[t] ?? 256))]));
    for (const [rel, h] of ktx) {
      const w = worldOfRel(rel);
      if (w !== 'common' && w !== z) continue;
      if (w === 'common' && !resident.test(rel)) continue;
      // Packed trim atlases replace their source material sets in gameplay. Those sets remain
      // shipped for the menu/lookdev, but MenuScene.suspend releases them before a run. Count
      // only pack-referenced source maps, just as we already do for shared common materials.
      if (w === z && resident.how === 'world.json' && rel.startsWith(`worlds/${z}/materials/`) && !resident.test(rel)) continue;
      const skyDir = rel.match(/^(worlds\/[^/]+\/sky\/[^/]+)\//)?.[1];
      for (const t of TIERS) {
        const b = gpuBytes(h, tierSkip(rel, h, t));
        if (skyDir) {
          const s = slots.get(skyDir) || {};
          s[t] = (s[t] || 0) + b;
          slots.set(skyDir, s);
        } else if (/\/lm\/(main|finale)\//.test(rel)) {
          const slot = rel.match(/\/lm\/(main|finale)\//)[1];
          const key = `${slot}:${t}`;
          const sizes = lightmapSlots.get(key) || [];
          sizes.push(b); lightmapSlots.set(key, sizes);
        } else if (/\/backdrop\/(main|finale)_/.test(rel)) {
          const slot = rel.match(/\/backdrop\/(main|finale)_/)[1];
          const key = `${slot}:${t}`;
          backdropSlots.set(key, (backdropSlots.get(key) || 0) + b);
        } else sum[t][partOf(rel)] += b;
      }
    }
    const hasLm = [...ktx.keys()].some((r) => r.startsWith(`worlds/${z}/lm/`) && ktx.get(r).width > 4);
    let worst = false;
    for (const t of TIERS) {
      const s = sum[t];
      // ChunkStreamer keeps the view window plus two forward prefetches. One sky is active.
      const residentMaps = t === 'low' ? 8 : 9; // cinematics may keep two chunks behind
      s.lightmaps = Math.max(0, ...['main', 'finale'].map(slot => (lightmapSlots.get(`${slot}:${t}`) || []).sort((a, b) => b - a).slice(0, residentMaps).reduce((a, b) => a + b, 0)));
      s.backdrop = Math.max(backdropSlots.get(`main:${t}`) || 0, backdropSlots.get(`finale:${t}`) || 0);
      s.sky = Math.max(0, ...[...slots.values()].map((x) => x[t] || 0)) + pmremBytes(sizedPmremHook ? pmremSize[t] : Math.max(R187_PMREM_MIN, pmremSize[t])) + FOGSKY_BYTES;
      if (!sizedPmremHook && pmremSize[t] < R187_PMREM_MIN && !pmremClampWarned) {
        pmremClampWarned = true;
        warn('texmem', `PMREM sizing hook unavailable: stock minimum ${R187_PMREM_MIN} used in this estimate`);
      }
      s.allowance = (TEXMEM_ALLOWANCE.runner[t] + TEXMEM_ALLOWANCE.gameplay[t] + (z === 'beach' ? TEXMEM_ALLOWANCE.water[t] : 0) + (hasLm ? 0 : TEXMEM_ALLOWANCE.lightmaps[t])) * MB;
      s.measured = PARTS.reduce((a, k) => a + s[k], 0) + s.sky;
      s.total = s.measured + s.allowance;
      const over = s.total > TEXMEM_BUDGET[t] * MB;
      worst ||= over;
      if (over) fail('texmem', `${z} ${t}: estimated ${mb(s.total, 1)} MB of textures > ${TEXMEM_BUDGET[t]} MB (§3.6): measured ${mb(s.measured, 1)} (materials ${mb(s.materials, 1)}, species ${mb(s.species, 1)}, foliage+impostors ${mb(s.foliage + s.impostors, 1)}, sky+PMREM ${mb(s.sky, 1)}) + allowances ${mb(s.allowance, 1)}`);
      rows.push([t === 'low' ? z : '', t, mb(s.materials, 1), mb(s.foliage + s.impostors, 1), mb(s.species, 1), mb(s.lightmaps + s.backdrop, 1), mb(s.sky, 1), mb(s.measured, 1), mb(s.allowance, 1), mb(s.total, 1), TEXMEM_BUDGET[t], over ? 'FAIL' : 'PASS']);
    }
    detail[z] = { tiers: sum, lightmapsMeasured: hasLm, commonResidentFrom: resident.how, pmremSize };
    void worst;
  }
  report.texmem.commonUse = Object.fromEntries([...usedBy].sort());
  report.texmem.tables.tiers = {
    headers: ['World', 'Tier', 'materials', 'foliage+imp', 'species', 'lm+backdrop', 'sky+PMREM', 'measured', 'allowance', 'total', 'budget', 'Status'],
    rows, align: ['', '', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', ''],
  };
  report.texmem.detail = detail;
  report.texmem.notes = [
    'GPU bytes on the Android reference (ASTC + ETC2), as r187 KTX2Loader picks formats: UASTC -> ASTC 4x4, ETC1S -> ETC2 RGBA (alpha) or ETC2 RGB (opaque, half size).',
    'Mip levels kept per tier: skipLevels from material.json / sky.json, else the §8.5 tier size per class. This assumes the tiered loader (§8.6); stock r187 KTX2Loader keeps every level.',
    'Resident set: pack-referenced world material maps, all world species/atlases and referenced common assets; the larger sky and backdrop set; up to 8 Low / 9 other-tier lightmaps (including two cinematic chunks behind and two forward prefetches), PMREM and fog sky. Source maps already baked into a trim atlas are not counted twice. Menu assets are released before gameplay.',
    `Allowances (§3.7) for what no pack ships yet: runner ${TIERS.map((t) => TEXMEM_ALLOWANCE.runner[t]).join('/')}, gameplay+VFX+SDF+LUT ${TIERS.map((t) => TEXMEM_ALLOWANCE.gameplay[t]).join('/')}, lightmaps ${TIERS.map((t) => TEXMEM_ALLOWANCE.lightmaps[t]).join('/')} (until baked), water ${TIERS.map((t) => TEXMEM_ALLOWANCE.water[t]).join('/')} (Beach).`,
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Gate: characters
// ---------------------------------------------------------------------------------------------------------------
{
  const rows = [];
  for (const f of files.filter((f) => f.group === 'characters' && f.rel.endsWith('.glb'))) {
    const j = glbs.get(f.rel);
    const name = path.posix.basename(f.rel);
    if (j.error) {
      fail('characters', `${f.rel}: ${j.error}`);
      rows.push([name, '-', '-', '-', '-', mb(f.bytes), 'FAIL']);
      continue;
    }
    const runner = RUNNERS.includes(name);
    const needClips = runner ? RUNNER_CLIPS : COMPANION_CLIPS[name] || [];
    const clips = (j.animations || []).map((a) => a.name);
    const missingClips = needClips.filter((c) => !clips.includes(c));
    const morphs = new Set();
    for (const m of j.meshes || []) {
      for (const n of m.extras?.targetNames || []) morphs.add(n);
      for (const p of m.primitives) for (const n of p.extras?.targetNames || []) morphs.add(n);
    }
    const missingMorphs = runner ? RUNNER_MORPHS.filter((m) => !morphs.has(m)) : [];
    let prims = 0;
    let withLods = 0;
    for (const m of j.meshes || []) for (const p of m.primitives) {
      prims++;
      if (p.extras?.lods || m.extras?.lods) withLods++;
    }
    const ktxImgs = (j.images || []).filter((i) => i.mimeType === 'image/ktx2').length;
    if (missingClips.length) fail('characters', `${name}: missing clips ${missingClips.join(', ')} (§14.1)`);
    if (missingMorphs.length) fail('characters', `${name}: missing morphs ${missingMorphs.join(', ')} (§14.1)`);
    if (runner && !withLods) fail('characters', `${name}: no extras.lods index ranges on any primitive: the §14.1 LODs are not built yet`);
    if (!runner && !COMPANION_CLIPS[name]) warn('characters', `${name}: neither a runner nor a known companion`);
    rows.push([name, runner ? 'runner' : 'companion', `${needClips.length - missingClips.length}/${needClips.length}`, runner ? `${RUNNER_MORPHS.length - missingMorphs.length}/3` : '-', `${withLods}/${prims}`, `${ktxImgs}/${(j.images || []).length}`, mb(f.bytes),
      missingClips.length || missingMorphs.length || (runner && !withLods) ? 'FAIL' : 'PASS']);
  }
  report.characters.tables.models = { headers: ['Model', 'Role', 'Clips', 'Morphs', 'Prims with LODs', 'KTX2 images', 'MB', 'Status'], rows, align: ['', '', 'r', 'r', 'r', 'r', 'r', ''] };
}

// ---------------------------------------------------------------------------------------------------------------
// Gate: licence
// ---------------------------------------------------------------------------------------------------------------
let ledger = null;
{
  try {
    ledger = readJson(LEDGER_FILE).files;
  } catch (e) {
    fail('licence', `ledger ${LEDGER_FILE}: ${e.message}`);
  }
  const ledgerIds = new Map(); // id -> source
  for (const v of Object.values(ledger || {})) ledgerIds.set(v.id, v.source);
  const licensesMd = exists(LICENSES_FILE) ? fs.readFileSync(LICENSES_FILE, 'utf8') : '';
  if (!licensesMd) fail('licence', `${LICENSES_FILE} is missing`);
  const usedKeys = new Map(); // ledger key -> [shipped files]
  const traces = new Map(); // rel -> {kind, keys, note}
  const set = (rel, kind, keys = [], note = '') => traces.set(rel, { kind, keys, note });
  const useKey = (key, rel, ctx) => {
    const k = normKey(key);
    if (!ledger?.[k]) {
      fail('licence', `${ctx}: names ledger file ${key}, which is not in the ledger`);
      return null;
    }
    if (!/CC0/i.test(ledger[k].license || '')) fail('licence', `${ctx}: ledger file ${k} has licence "${ledger[k].license}"`);
    usedKeys.set(k, [...(usedKeys.get(k) || []), rel]);
    return k;
  };

  // Per-folder traces from metadata.
  const speciesKeys = new Map(); // species id -> keys
  for (const [dir, m] of meta.materials) {
    if (!m) continue;
    const keys = (m.source?.ledger || []).map((k) => useKey(k, `${dir}/material.json`, `material ${m.id}`)).filter(Boolean);
    if (!keys.length) fail('licence', `material ${m.id}: no ledger trace in material.json source.ledger`);
    const listed = new Set(['material.json', ...Object.values(m.maps || {}).map((x) => x.file)]);
    for (const f of files.filter((f) => path.posix.dirname(f.rel) === dir)) {
      const b = path.posix.basename(f.rel);
      if (b === 'README.md') set(f.rel, 'docs');
      else {
        set(f.rel, 'ledger', keys);
        if (!listed.has(b)) warn('licence', `${f.rel}: shipped in material ${m.id} but not referenced by its material.json (orphan)`);
      }
    }
  }
  for (const [dir, s] of meta.species) {
    if (!s) continue;
    const keys = (s.source?.ledgerFiles || []).map((k) => useKey(k, `${dir}/species.json`, `species ${s.id}`)).filter(Boolean);
    if (!keys.length) fail('licence', `species ${s.id}: no ledger trace in species.json source.ledgerFiles`);
    speciesKeys.set(s.id, keys);
    const listed = new Set(['species.json', ...(s.lods || []).map((l) => l.file), ...(s.textures || []).map((t) => t.file)]);
    for (const L of s.lods || []) for (const img of glbs.get(`${dir}/${L.file}`)?.images || []) if (img.uri) listed.add(decodeURIComponent(img.uri));
    for (const f of files.filter((f) => path.posix.dirname(f.rel) === dir)) {
      const b = path.posix.basename(f.rel);
      if (b === 'README.md') set(f.rel, 'docs');
      else {
        set(f.rel, 'ledger', keys);
        if (!listed.has(b)) warn('licence', `${f.rel}: shipped in species ${s.id} but not referenced by species.json or its GLBs (orphan)`);
      }
    }
  }
  for (const [dir, im] of meta.impostors) {
    if (!im) continue;
    const keys = [];
    for (const r of im.rowsLayout || []) {
      const k = speciesKeys.get(r.species);
      if (!k) fail('licence', `impostors ${im.world}: row ${r.row} species ${r.species} has no species.json trace`);
      else keys.push(...k);
    }
    for (const f of files.filter((f) => path.posix.dirname(f.rel) === dir)) set(f.rel, path.posix.basename(f.rel) === 'README.md' ? 'docs' : 'ledger', [...new Set(keys)]);
  }
  for (const [dir, s] of meta.skies) {
    if (!s) continue;
    let keys = [];
    let kind = 'ledger';
    let note = '';
    if (/^custom/.test(s.source?.kind || '')) {
      kind = 'custom';
      note = `${s.source.kind}: ${s.source.script || s.source.render?.generator || ''}`.trim();
      if (!/original|procedural/i.test(s.source.license || '')) warn('licence', `sky ${s.zone}/${s.slot}: custom source without an "original work" licence note`);
    } else {
      for (const sf of s.source?.files || []) {
        const k = useKey(sf.path, `${dir}/sky.json`, `sky ${s.zone}/${s.slot}`);
        if (!k) continue;
        keys.push(k);
        if (sf.md5 && ledger[k].md5 && sf.md5 !== ledger[k].md5) fail('licence', `sky ${s.zone}/${s.slot}: ${k} md5 ${sf.md5} != ledger ${ledger[k].md5}`);
      }
      if (!keys.length) fail('licence', `sky ${s.zone}/${s.slot}: no source files traced to the ledger`);
    }
    const listed = new Set(['sky.json', s.band?.file, s.pano?.file, s.environment?.file, s.fog?.file].filter(Boolean));
    for (const f of files.filter((f) => path.posix.dirname(f.rel) === dir)) {
      const b = path.posix.basename(f.rel);
      if (b === 'README.md') set(f.rel, 'docs');
      else {
        set(f.rel, kind, keys, note);
        if (!listed.has(b)) warn('licence', `${f.rel}: shipped in sky ${s.zone}/${s.slot} but not referenced by its sky.json (orphan)`);
      }
    }
    for (const b of listed) if (!byRel.has(`${dir}/${b}`)) fail('licence', `sky ${s.zone}/${s.slot}: sky.json names ${b}, which is not shipped`);
    if (s.grade?.id && !byRel.has(`common/luts/${s.grade.id}.png`)) fail('licence', `sky ${s.zone}/${s.slot}: grade ${s.grade.id} has no common/luts/${s.grade.id}.png`);
  }
  for (const [dir, k] of meta.skyIndex) {
    for (const [slot, e] of Object.entries(k?.skies || {})) if (e.json && !byRel.has(`${dir}/${e.json}`)) fail('licence', `${dir}/skies.json: slot ${slot} names ${e.json}, which is not shipped`);
  }
  // World-builder packs: manifest.json sources.
  for (const [dir, p] of meta.packs) {
    const man = p.manifest;
    if (!man) {
      fail('licence', `${dir}: world.json without manifest.json (no licence trace for the pack files)`);
      continue;
    }
    const listed = new Map((man.files || []).map((f) => [`${dir}/${f.path}`, f]));
    for (const [rel, f] of listed) {
      const srcs = f.sources || [];
      if (!srcs.length) fail('licence', `${rel}: manifest.json lists no sources`);
      const keys = [];
      for (const src of srcs) {
        if (src === 'custom') continue;
        if (!ledgerIds.has(src)) fail('licence', `${rel}: source "${src}" is neither "custom" nor a ledger id`);
        else {
          for (const [lk, v] of Object.entries(ledger || {})) {
            if (v.id !== src) continue;
            keys.push(lk);
            usedKeys.set(lk, [...(usedKeys.get(lk) || []), rel]);
          }
        }
      }
      if (byRel.has(rel)) set(rel, keys.length ? 'ledger' : 'custom', keys, keys.length ? '' : 'world builder (custom)');
    }
    for (const f of files.filter((f) => f.rel.startsWith(`${dir}/`))) {
      const top = f.rel.slice(dir.length + 1).split('/')[0];
      if (['sky', 'species', 'materials', 'lut'].includes(top) || traces.has(f.rel)) continue;
      fail('licence', `${f.rel}: in the ${dir} pack but not listed in its manifest.json`);
    }
  }
  // Generated and custom groups.
  for (const f of files) {
    if (traces.has(f.rel)) continue;
    const p = f.rel.split('/');
    const b = path.posix.basename(f.rel);
    if (b === 'README.md') set(f.rel, 'docs');
    else if (/^(common|worlds\/[^/]+)\/(materials|species)\/index\.json$/.test(f.rel) || /\/sky\/skies\.json$/.test(f.rel)) set(f.rel, 'docs', [], 'generated index');
    else if (p[0] === 'common' && p[1] === 'luts' && meta.luts?.json?.generator) set(f.rel, 'custom', [], `parametric grade (${meta.luts.json.generator})`);
    else if (p[0] === 'common' && p[1] === 'noise' && /^(tile|detail_normal|dapple|shaft|flares)\.png$/.test(b)) set(f.rel, 'custom', [], 'procedural deterministic generator: mobile/scripts/assets/noise.mjs (no external assets)');
    else if (p[0] === 'common' && p[1] === 'fx' && (b === 'atlas.ktx2' || b.endsWith('.json'))) set(f.rel, 'custom', [], 'game-authored effects: mobile/scripts/blender/vfx_atlas.py + mobile/scripts/fx/encode-fx.mjs');
    else if (p[0] === 'common' && p[1] === 'water' && /^ocean_n[01]\.ktx2$/.test(b)) set(f.rel, 'custom', [], 'procedural wave normals: mobile/scripts/blender/vfx_atlas.py + mobile/scripts/fx/encode-fx.mjs');
    else if (p[0] === 'common' && p[1] === 'ui' && /^gate-digits-sdf\./.test(b)) {
      const font = meta.sdf?.json?.font;
      set(f.rel, 'custom', [], `SDF from ${font?.family || font?.file || 'Fredoka'} (OFL)`);
      if (!byRel.has('fonts/OFL-Fredoka.txt')) fail('licence', `${f.rel}: derived from Fredoka, but fonts/OFL-Fredoka.txt is not shipped`);
    } else if (p[0] === 'fonts') {
      set(f.rel, 'custom', [], 'Fredoka, SIL OFL 1.1');
      if (/\.woff2?$/.test(b) && !byRel.has('fonts/OFL-Fredoka.txt')) fail('licence', `${f.rel}: font shipped without fonts/OFL-Fredoka.txt`);
    } else if (p[0] === 'basis') set(f.rel, 'custom', [], 'three.js Basis transcoder (third-party code)');
    else if (p[0] === 'data' || p[0] === 'assets' || b === 'index.html') set(f.rel, 'custom', [], 'game code and data');
    else if (p[0] === 'models') {
      set(f.rel, 'custom', [], 'game characters; third-party credits in CREDITS.md');
      if (!exists(CREDITS_FILE)) fail('licence', `${f.rel}: characters ship without ${CREDITS_FILE}`);
    } else if (f.group === 'ui') set(f.rel, 'custom', [], 'UI art');
  }
  for (const f of files) if (!traces.has(f.rel)) fail('licence', `${f.rel}: untraced (no ledger entry or custom source)`);

  // Ledger entries used: present on disk at their ledger size, and every id is credited in LICENSES.md.
  const usedIds = new Map();
  let missingOnDisk = 0;
  for (const k of usedKeys.keys()) {
    const v = ledger[k];
    usedIds.set(`${v.source}/${v.id}`, v);
    const abs = path.join(CC0_DIR, k);
    if (!exists(abs)) missingOnDisk++;
    else if (fs.statSync(abs).size !== v.bytes) fail('licence', `${k}: on disk ${fs.statSync(abs).size} bytes, ledger ${v.bytes}`);
  }
  if (missingOnDisk) warn('licence', `${missingOnDisk} traced ledger files are not on this disk (fine on a machine without assets-src)`);
  for (const [key, v] of usedIds) if (licensesMd && !licensesMd.includes(`| ${v.source} | ${v.id} |`)) fail('licence', `${key}: shipped but not credited in LICENSES.md`);
  const counts = { ledger: 0, custom: 0, docs: 0 };
  const bytes = { ledger: 0, custom: 0, docs: 0 };
  for (const [rel, t] of traces) {
    counts[t.kind]++;
    bytes[t.kind] += byRel.get(rel)?.bytes || 0;
  }
  const untraced = files.filter((f) => !traces.has(f.rel)).length;
  report.licence.tables.summary = {
    headers: ['Trace', 'Files', 'MB', 'Detail'],
    rows: [
      ['CC0 ledger', counts.ledger, mb(bytes.ledger), `${usedKeys.size} ledger files, ${usedIds.size} asset ids (${[...new Set([...usedIds.values()].map((v) => v.source))].join(', ')})`],
      ['custom', counts.custom, mb(bytes.custom), 'procedural Space sky, LUTs, SDF, world-builder output, characters, code, fonts (OFL)'],
      ['docs', counts.docs, mb(bytes.docs), 'README.md and generated indexes'],
      ['untraced', untraced, mb(files.filter((f) => !traces.has(f.rel)).reduce((s, f) => s + f.bytes, 0)), untraced ? 'FAIL' : ''],
    ],
    align: ['', 'r', 'r', ''],
  };
  report.licence.usedIds = [...usedIds.keys()].sort();
  report.licence.traces = Object.fromEntries([...traces].map(([k, v]) => [k, v]));

  // ---- kid safety (reuses the ledger) ----
  const ks = 'kidsafety';
  const excluded = (id) => KID_EXCLUDED.some((x) => x.toLowerCase() === String(id).toLowerCase()) || KID_EXCLUDED_PATTERNS.some((re) => re.test(String(id)));
  let scanned = { ledgerIds: 0, manifestIds: 0, paths: files.length, glbNames: 0 };
  for (const [k, v] of Object.entries(ledger || {})) {
    scanned.ledgerIds++;
    if (excluded(v.id)) fail(ks, `ledger entry ${k}: ${v.id} is on the §1.3 exclusion list`);
  }
  try {
    const man = readJson(MANIFEST_FILE);
    for (const e of Array.isArray(man) ? man : man.entries || []) {
      scanned.manifestIds++;
      if (excluded(e.id)) fail(ks, `asset-manifest entry ${e.id} is on the §1.3 exclusion list`);
    }
  } catch (e) {
    warn(ks, `asset manifest ${MANIFEST_FILE}: ${e.message}`);
  }
  for (const f of files) {
    const parts = f.rel.split('/');
    if (parts.some((p) => excluded(p.replace(/\.[^.]+$/, '')) || excluded(p))) fail(ks, `shipped path ${f.rel} names an excluded asset`);
    else if (f.group !== 'code' && kidWordHit(f.rel)) fail(ks, `shipped path ${f.rel} has the weapon keyword "${kidWordHit(f.rel)}"`);
  }
  for (const [rel, j] of glbs) {
    if (j.error || rel.startsWith('models/')) continue;
    const names = [...(j.nodes || []), ...(j.meshes || []), ...(j.materials || []), ...(j.images || []), ...(j.animations || [])].map((x) => x.name || x.uri || '').filter(Boolean);
    scanned.glbNames += names.length;
    for (const n of names) if (excluded(n) || kidWordHit(n)) fail(ks, `${rel}: object "${n}" looks like an excluded weapon/military part (§1.3)`);
  }
  for (const [dir, s] of meta.species) for (const v of s?.variants || []) if (excluded(v.name) || kidWordHit(v.name)) fail(ks, `${dir}/species.json: variant "${v.name}" looks like an excluded part (§1.3)`);
  for (const [k, rels] of usedKeys) if (TEXT_KEYWORDS.test(k)) warn(ks, `${k} (a text/graffiti source) is in the licence trace of ${[...new Set(rels.map((r) => r.split('/').slice(0, -1).join('/')))].join(', ')}: confirm it is not used (§1.3: no text in the world)`);
  report.kidsafety.tables.summary = {
    headers: ['Scanned', 'Count'],
    rows: [['ledger entries', scanned.ledgerIds], ['asset-manifest entries', scanned.manifestIds], ['shipped paths', scanned.paths], ['GLB object names', scanned.glbNames], ['excluded ids (§1.3 + Barrel_01)', KID_EXCLUDED.length + KID_EXCLUDED_PATTERNS.length]],
    align: ['', 'r'],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Gate: meta (loader contract)
// ---------------------------------------------------------------------------------------------------------------
{
  const G = 'meta';
  const counts = { sky: 0, material: 0, species: 0, impostors: 0, fields: 0 };
  const get = (o, p) => p.split('.').reduce((a, k) => (a === undefined || a === null ? a : a[k]), o);
  const num = (where, o, p, { min = -Infinity, gt = -Infinity } = {}) => {
    counts.fields++;
    const v = get(o, p);
    if (typeof v !== 'number' || !Number.isFinite(v)) return fail(G, `${where}: ${p} is ${JSON.stringify(v)}, a loader needs a finite number`), false;
    if (v < min || v <= gt) return fail(G, `${where}: ${p} = ${v} is out of range`), false;
    return true;
  };
  const vec = (where, o, p, n) => {
    counts.fields++;
    const v = get(o, p);
    if (!Array.isArray(v) || v.length !== n || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) return fail(G, `${where}: ${p} is ${JSON.stringify(v)}, expected ${n} finite numbers`), false;
    return true;
  };
  const file = (where, dir, name) => {
    if (name && !byRel.has(`${dir}/${name}`)) fail(G, `${where}: names ${name}, which is not shipped`);
  };
  for (const [dir, s] of meta.skies) {
    if (!s) continue;
    counts.sky++;
    const w = `${dir}/sky.json`;
    if (s.schema !== 'ganitha.sky/1') fail(G, `${w}: schema ${s.schema}`);
    if (vec(w, s, 'sun.dir', 3) && Math.abs(Math.hypot(...s.sun.dir) - 1) > 1e-3) fail(G, `${w}: sun.dir is not a unit vector`);
    vec(w, s, 'sun.color', 3);
    num(w, s, 'sun.intensity', { min: 0 });
    vec(w, s, 'sun.irradiance', 3);
    if (typeof s.sun?.disc?.visible !== 'boolean') fail(G, `${w}: sun.disc.visible is not a boolean`);
    if (s.sun?.disc?.visible) { num(w, s, 'sun.disc.radiusDeg', { gt: 0 }); vec(w, s, 'sun.disc.radianceMean', 3); }
    num(w, s, 'sun.glow.power', { gt: 0 });
    num(w, s, 'sun.glow.intensity', { min: 0 });
    num(w, s, 'exposure.ev');
    num(w, s, 'exposure.multiplier', { gt: 0 });
    num(w, s, 'environment.intensity', { gt: 0 });
    for (const t of TIERS) num(w, s, `environment.pmremSize.${t}`, { gt: 0 });
    file(w, dir, s.environment?.file);
    counts.fields++;
    const sh = s.sh9?.coefficients;
    if (!Array.isArray(sh) || sh.length !== 9 || sh.some((c) => !Array.isArray(c) || c.length !== 3 || c.some((x) => !Number.isFinite(x)))) fail(G, `${w}: sh9.coefficients is not 9 x 3 finite numbers`);
    vec(w, s, 'irradiance.up', 3);
    counts.fields++;
    const rgb8 = s.lightmapFallback?.rgb8;
    if (!Array.isArray(rgb8) || rgb8.length !== 3 || rgb8.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) fail(G, `${w}: lightmapFallback.rgb8 is ${JSON.stringify(rgb8)}`);
    for (const p of ['density', 'falloff', 'start', 'skyExposure', 'mieStrength', 'miePower', 'world.scale', 'world.clamp', 'gameplay.scale', 'gameplay.clamp']) num(w, s, `fog.${p}`, { min: 0 });
    if (s.fog?.falloff === 0 && s.fog?.baseY === null) counts.fields++; // no height falloff: baseY unused (Space)
    else num(w, s, 'fog.baseY');
    vec(w, s, 'fog.horizonColor', 3);
    file(w, dir, s.fog?.file);
    for (const k of ['band', 'pano']) {
      num(w, s, `${k}.width`, { gt: 0 });
      num(w, s, `${k}.height`, { gt: 0 });
      vec(w, s, `${k}.elevationDeg`, 2);
      for (const t of TIERS) num(w, s, `${k}.skipLevels.${t}`, { min: 0 });
      file(w, dir, s[k]?.file);
    }
    vec(w, s, 'band.azimuthDeg', 2);
    num(w, s, 'band.featherDeg', { min: 0 });
    num(w, s, 'encoding.exposure', { gt: 0 });
    if (typeof s.grade?.id !== 'string') fail(G, `${w}: grade.id missing`);
  }
  for (const [dir, m] of meta.materials) {
    if (!m) continue;
    counts.material++;
    const w = `${dir}/material.json`;
    for (const p of ['normalStrength', 'roughness', 'metalness', 'aoInAlbedo']) num(w, m, `factors.${p}`, { min: 0 });
    if (m.class === 'terrain') num(w, m, 'factors.heightRangeMetres', { min: 0 });
    if (m.alphaMode === 'MASK') num(w, m, 'factors.alphaCutoff', { gt: 0 });
    if (m.tiling?.metres === null && m.class !== 'foliage') fail(G, `${w}: tiling.metres is null for a tiling ${m.class} material`);
    else if (m.tiling?.metres !== null) vec(w, m, 'tiling.metres', 2);
    for (const [k, map] of Object.entries(m.maps || {})) {
      for (const t of TIERS) num(w, m, `maps.${k}.skipLevels.${t}`, { min: 0 });
      file(w, dir, map.file);
    }
  }
  for (const [dir, s] of meta.species) {
    if (!s) continue;
    counts.species++;
    const w = `${dir}/species.json`;
    for (const [i, v] of (s.variants || []).entries()) {
      for (const p of ['min', 'max', 'center']) vec(w, v, `bounds.${p}`, 3);
      for (const p of ['radius', 'radiusXZ', 'height']) num(w, v, `bounds.${p}`, { min: 0 });
      if (!v.name) fail(G, `${w}: variants[${i}] has no name`);
    }
    for (const L of s.lods || []) file(w, dir, L.file);
    for (const t of s.textures || []) file(w, dir, t.file);
    for (const m of s.materials || []) {
      if (typeof m.roughness === 'string' && /ORM/i.test(m.roughness) && m.textures?.orm) counts.fields++; // roughness from the ORM map
      else num(w, m, 'roughness', { min: 0 });
      for (const t of Object.values(m.textures || {})) file(w, dir, t);
    }
    if (s.impostor) {
      for (const r of s.impostor.rows || []) {
        num(w, r, 'quad.width', { gt: 0 });
        num(w, r, 'quad.height', { gt: 0 });
        num(w, r, 'quad.bottom');
      }
      for (const k of ['atlas', 'albedo', 'normalDepth']) if (s.impostor[k] && !byRel.has(posix(path.posix.normalize(path.posix.join(dir, s.impostor[k]))))) fail(G, `${w}: impostor.${k} ${s.impostor[k]} is not shipped`);
    }
  }
  for (const [dir, im] of meta.impostors) {
    if (!im) continue;
    counts.impostors++;
    const w = `${dir}/impostors.json`;
    vec(w, im, 'size', 2);
    vec(w, im, 'frameSize', 2);
    num(w, im, 'columns', { gt: 0 });
    num(w, im, 'rows', { gt: 0 });
    for (const r of im.rowsLayout || []) {
      num(w, r, 'quad.width', { gt: 0 });
      num(w, r, 'quad.height', { gt: 0 });
      num(w, r, 'quad.bottom');
      num(w, r, 'radius', { gt: 0 });
    }
    for (const t of Object.values(im.textures || {})) file(w, dir, t.file);
  }
  report.meta.tables.summary = {
    headers: ['Metadata', 'Files'],
    rows: [['sky.json', counts.sky], ['material.json', counts.material], ['species.json', counts.species], ['impostors.json', counts.impostors], ['numeric fields checked', counts.fields]],
    align: ['', 'r'],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------------------------------------------
const TITLES = {
  size: 'Shipped size (§3.8, §19.5)', ktx2: 'KTX2 headers: colour space and maximum size per class (§8.4, §8.5)', tris: 'Triangles from the GLBs (§11.2, §13, §19.5)',
  texmem: 'Texture memory estimate per tier (§3.6, §3.7)', characters: 'Characters (§14.1)', licence: 'Licence trace (§18, §19.5)', kidsafety: 'Kid safety (§1.3)',
  meta: 'Loader metadata: finite numbers, named files exist',
};
const now = new Date();
const stamp = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
console.log(`Ganitha Run asset budget gate (DESIGN.md §19.5)   ${stamp(now)}   MB = 10^6 bytes`);
console.log(`  shipped files: ${PUBLIC}${codeFromDist ? ` + dist/assets (vite build of ${stamp(codeFromDist.built)})` : ''}`);
console.log(`  ledger: ${LEDGER_FILE} (${ledger ? Object.keys(ledger).length : 0} files)`);
const MAX_LIST = opt.verbose ? Infinity : 25;
for (const g of GATES) {
  const r = report[g];
  if (!r.ran) continue;
  console.log(`\n== ${TITLES[g]}`);
  for (const t of Object.values(r.tables)) {
    if (!t.rows.length) continue;
    console.log(table(t.headers, t.rows, t.align));
    console.log('');
  }
  for (const n of r.notes || []) console.log(`  note: ${n}`);
  for (const m of r.fails.slice(0, MAX_LIST)) console.log(`  FAIL  ${m}`);
  if (r.fails.length > MAX_LIST) console.log(`  FAIL  ... ${r.fails.length - MAX_LIST} more (--verbose lists all)`);
  for (const m of r.warns.slice(0, MAX_LIST)) console.log(`  WARN  ${m}`);
  if (r.warns.length > MAX_LIST) console.log(`  WARN  ... ${r.warns.length - MAX_LIST} more (--verbose lists all)`);
}
console.log('\n== Summary');
const srows = GATES.map((g) => [g, TITLES[g].replace(/ \(.*$/, ''), report[g].ran ? (report[g].fails.length ? 'FAIL' : 'PASS') : 'skipped', report[g].ran ? report[g].fails.length : '-', report[g].ran ? report[g].warns.length : '-']);
console.log(table(['Gate', 'What', 'Status', 'Fails', 'Warnings'], srows, ['', '', '', 'r', 'r']));
const failed = GATES.filter((g) => report[g].ran && report[g].fails.length);
console.log(`\nRESULT: ${failed.length ? `FAIL (${failed.join(', ')})` : 'PASS'}${opt.skip.size || opt.only ? `   [skipped: ${GATES.filter((g) => !report[g].ran).join(', ')}]` : ''}`);
if (opt.json) {
  fs.mkdirSync(path.dirname(opt.json), { recursive: true });
  fs.writeFileSync(opt.json, JSON.stringify({ generated: now.toISOString(), public: PUBLIC, totalBytes: total, groups: Object.fromEntries(groups), report }, null, 1));
  console.log(`report: ${opt.json}`);
}
process.exitCode = failed.length ? 1 : 0;
