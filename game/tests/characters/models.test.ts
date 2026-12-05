// The packed character models in public/models (scripts/sync-assets.mjs, DESIGN §14.1): clips,
// morphs, LOD index ranges, the shadow proxy, KTX2 textures and the 10 MB characters budget. Reads
// the GLB JSON chunk only (no decoding).
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODELS = fileURLToPath(new URL('../../public/models/', import.meta.url));
const RUNNERS = ['navi.glb', 'tharu.glb', 'kavi.glb'];
const CLIPS = ['Idle', 'Run', 'Jump', 'LaneChangeLeft', 'LaneChangeRight', 'Celebrate', 'TryAgain'];
const MORPHS = ['Blink', 'Smile', 'Fist'];
const RATIOS = [0.5, 0.25, 0.12];

interface Gltf {
  asset: { extras?: { ganithaSync?: { version: number } } };
  meshes: Array<{ name?: string; extras?: { targetNames?: string[]; ganithaShadowProxy?: boolean }; primitives: Array<{ indices?: number; extras?: { lods?: number[][]; lodFull?: boolean } }> }>;
  nodes: Array<{ name?: string; mesh?: number; skin?: number; extras?: { ganithaShadowProxy?: boolean } }>;
  accessors: Array<{ count: number }>;
  animations: Array<{ name: string }>;
  images?: Array<{ mimeType?: string }>;
  extensionsUsed?: string[];
}

function readGltf(file: string): Gltf {
  const buf = readFileSync(file);
  expect(buf.readUInt32LE(0)).toBe(0x46546c67); // 'glTF'
  const len = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as Gltf;
}

describe('packed characters (§14.1)', () => {
  const files = readdirSync(MODELS).filter((f) => f.endsWith('.glb'));

  it('fit the characters budget (<= 10 MB for 3 runners and 2 companions)', () => {
    const total = files.reduce((s, f) => s + statSync(join(MODELS, f)).size, 0);
    expect(files.length).toBe(5);
    expect(total / 1048576).toBeLessThanOrEqual(10);
  });

  it('use KTX2 textures, meshopt and quantized geometry', () => {
    for (const f of files) {
      const j = readGltf(join(MODELS, f));
      expect(j.asset.extras?.ganithaSync?.version).toBeGreaterThanOrEqual(4);
      expect((j.images ?? []).every((i) => i.mimeType === 'image/ktx2')).toBe(true);
      expect(j.extensionsUsed).toContain('EXT_meshopt_compression');
      expect(j.extensionsUsed).toContain('KHR_mesh_quantization');
      expect(j.extensionsUsed).toContain('KHR_texture_basisu');
    }
  });

  for (const name of RUNNERS) {
    it(`${name}: 7 clips, Blink/Smile/Fist, LOD ranges at 50/25/12 % (+-5 %) and a skinned shadow proxy`, () => {
      const j = readGltf(join(MODELS, name));
      const clips = j.animations.map((a) => a.name);
      for (const c of CLIPS) expect(clips).toContain(c);
      const morphs = new Set(j.meshes.flatMap((m) => m.extras?.targetNames ?? []));
      for (const m of MORPHS) expect(morphs.has(m)).toBe(true);
      const sums = [0, 0, 0, 0];
      let lodPrims = 0;
      for (const mesh of j.meshes) {
        if (mesh.extras?.ganithaShadowProxy) continue;
        for (const p of mesh.primitives) {
          const lods = p.extras?.lods;
          expect(lods, `${mesh.name} has extras.lods`).toBeDefined();
          if (!lods) continue;
          expect(lods.length).toBe(4);
          const indexCount = j.accessors[p.indices!].count;
          for (const [start, count] of lods) {
            expect(count % 3).toBe(0);
            expect(start + count).toBeLessThanOrEqual(indexCount);
          }
          if (p.extras?.lodFull) continue;
          lodPrims++;
          lods.forEach(([, count], i) => (sums[i] += count / 3));
          // One index buffer: LOD0 first, then LOD1-3 back to back.
          expect(lods[0][0]).toBe(0);
          expect(lods[1][0]).toBe(lods[0][1]);
          expect(lods[3][0] + lods[3][1]).toBe(indexCount);
        }
      }
      expect(lodPrims).toBeGreaterThan(0);
      RATIOS.forEach((ratio, i) => {
        const share = sums[i + 1] / sums[0];
        expect(Math.abs(share / ratio - 1)).toBeLessThanOrEqual(0.05);
      });
      const proxyNode = j.nodes.find((n) => n.extras?.ganithaShadowProxy);
      expect(proxyNode?.skin).toBeTypeOf('number');
      const proxyMesh = j.meshes[proxyNode!.mesh!];
      const proxyTris = j.accessors[proxyMesh.primitives[0].indices!].count / 3;
      expect(proxyTris).toBeGreaterThan(8000);
      expect(proxyTris).toBeLessThan(30000);
      // About LOD3 of the whole runner.
      expect(Math.abs(proxyTris / sums[3] - 1)).toBeLessThan(0.05);
    });
  }
});
