import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createMaterial } from '../materials/MaterialFactory';
import { FAMILY } from '../materials/families';
import { worldUniformsOf, type WorldParams } from '../materials/families/World';
import { bakedFloatGeometry } from './SpeciesLibrary';
import type { ChunkData } from './ChunkStreamer';

/** Bake static transforms and material factors; preserve all triangles and baked UVs.
 * Different flat colours become vertex factors, so rail, glow and trim no longer
 * each require a draw. Textured pieces merge only with identical sampler settings. */
export function batchChunkSurfaces(data: ChunkData): void {
  data.root.updateMatrixWorld(true);
  const inverse = data.root.matrixWorld.clone().invert();
  for (const lod of [data.lod0, data.lod1]) {
    const groups = new Map<string, THREE.Mesh[]>();
    for (const root of [...lod]) root.traverse(o => {
      const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      if (!m.isMesh || Array.isArray(m.material)) return;
      // The Space zone replaces these with animated shaders after streaming.
      if (m.material.name === 'track lane_strip' || m.material.name === 'structure holo') return;
      const u = worldUniformsOf(m.material);
      if (!u || m.material.transparent || m.material.vertexColors) return;
      const lm = data.lmMaterials.find(x => x.material === m.material);
      if (!lm) return;
      const flat = u.uSurfaceMode.value === 0;
      const key = flat ? 'flat' : [u.uAlbedoRough.value.uuid, u.uNormalTex.value.uuid, u.uOrmTex.value.uuid,
        u.uTile.value.toArray(), u.uNormalMode.value, u.uNormalStrength.value, u.uOrmMix.value].join('|');
      const list = groups.get(key) ?? []; list.push(m); groups.set(key, list);
    });
    const batchRoot = new THREE.Group(); batchRoot.name = 'chunk surface batches';
    batchRoot.matrixAutoUpdate = false;
    for (const [key, meshes] of groups) {
      if (meshes.length < 2) continue;
      const first = meshes[0].material as THREE.MeshStandardMaterial;
      const u = worldUniformsOf(first)!;
      const mat = createMaterial<THREE.MeshStandardMaterial>(FAMILY.World, {
        flat: key === 'flat', uv: 'mesh', color: 0xffffff, roughness: 1, metalness: 1,
        emissive: 0xffffff, emissiveIntensity: 1, name: `batched ${first.name}`,
        maps: { albedo: u.uAlbedoRough.value, normal: u.uNormalTex.value, normalMode: u.uNormalMode.value as 0 | 1,
          orm: u.uOrmMix.value ? u.uOrmTex.value : null },
        normalStrength: u.uNormalStrength.value, roughWiden: key !== 'flat',
      } satisfies WorldParams);
      worldUniformsOf(mat)!.uTile.value.copy(u.uTile.value);
      const parts = meshes.map(mesh => {
        const material = mesh.material as THREE.MeshStandardMaterial;
        const geometry = bakedFloatGeometry(mesh.geometry, inverse.clone().multiply(mesh.matrixWorld), false);
        for (const name of Object.keys(geometry.attributes)) if (!['position','normal','uv','uv1'].includes(name)) geometry.deleteAttribute(name);
        const position = geometry.getAttribute('position'), n = position.count;
        for (const name of ['uv','uv1']) if (!geometry.getAttribute(name)) geometry.setAttribute(name, new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
        const lm = data.lmMaterials.find(x => x.material === material)!;
        if (lm.mode === 'planar') {
          const p = data.def.atlas?.planar ?? {xMin:-14,xMax:14,u0:0,u1:0.625};
          const uv = geometry.getAttribute('uv1');
          for (let i=0;i<n;i++) uv.setXY(i, p.u0+(position.getX(i)-p.xMin)/(p.xMax-p.xMin)*(p.u1-p.u0), -position.getZ(i)/data.def.length);
        }
        const surface = new THREE.Float32BufferAttribute(new Float32Array(n*4),4);
        const emission = new THREE.Float32BufferAttribute(new Float32Array(n*4),4);
        const c=material.color,e=material.emissive.clone().multiplyScalar(material.emissiveIntensity);
        for(let i=0;i<n;i++) {surface.setXYZW(i,c.r,c.g,c.b,material.roughness);emission.setXYZW(i,e.r,e.g,e.b,material.metalness);}
        geometry.setAttribute('surface',surface); geometry.setAttribute('emission',emission);
        geometry.setAttribute('widen',new THREE.Float32BufferAttribute(new Float32Array(n).fill(worldUniformsOf(material)!.uRoughWiden.value),1));
        return geometry;
      });
      const geometry = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      if (!geometry) { mat.dispose(); throw new Error('Chunk surface batch attributes differ'); }
      const batch = new THREE.Mesh(geometry,mat); batch.name=mat.name;
      batch.receiveShadow=meshes[0].receiveShadow; batch.castShadow=meshes.some(m=>m.castShadow);
      batch.frustumCulled=false; batch.matrixAutoUpdate=false; batchRoot.add(batch);
      for (const mesh of meshes) { mesh.removeFromParent(); mesh.geometry.dispose(); }
      data.materials.push(mat); data.lmMaterials.push({material:mat,mode:'uv2'});
    }
    if (batchRoot.children.length) {data.root.add(batchRoot);lod.push(batchRoot);}
  }
}
