import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { StaticMeshBatch } from '../../src/game/world/StaticMeshBatch';
import { batchChunkSurfaces } from '../../src/game/world/batchChunkSurfaces';
import type { ChunkData } from '../../src/game/world/ChunkStreamer';
import { createMaterial } from '../../src/game/materials/MaterialFactory';
import { FAMILY } from '../../src/game/materials/families';

describe('static surface batching',()=>{
 it('retains transforms and triangles, updates on recycling, and respects hidden LOD parents',()=>{
  const scene=new THREE.Scene(),lod=new THREE.Group();scene.add(lod);
  const mat=new THREE.MeshBasicMaterial(),g=new THREE.BoxGeometry();
  const a=new THREE.Mesh(g,mat),b=new THREE.Mesh(g,mat);lod.add(a,b);b.position.z=-48;
  scene.updateMatrixWorld(true);
  const batch=new StaticMeshBatch(scene,mat,'test');batch.add(a);batch.add(b);batch.sync();
  expect(batch.mesh.geometry.index!.count).toBe(g.index!.count*2);
  batch.mesh.geometry.computeBoundingBox();expect(batch.mesh.geometry.boundingBox!.min.z).toBe(-48.5);
  const previous=batch.mesh.geometry;batch.sync();expect(batch.mesh.geometry).toBe(previous);
  b.position.z=-96;scene.updateMatrixWorld(true);batch.sync();
  batch.mesh.geometry.computeBoundingBox();expect(batch.mesh.geometry.boundingBox!.min.z).toBe(-96.5);
  lod.visible=false;batch.sync();expect(batch.mesh.visible).toBe(false);
  lod.visible=true;scene.remove(lod);batch.sync();expect(batch.mesh.visible).toBe(false);
  batch.dispose();g.dispose();mat.dispose();
 });
 it('keeps flat colour, emission, roughness, metalness and planar lightmap coordinates',()=>{
  const root=new THREE.Group(),lod=new THREE.Group();root.add(lod);
  const red=createMaterial<THREE.MeshStandardMaterial>(FAMILY.World,{flat:true,color:0xff0000,roughness:0.3,metalness:0.2,emissive:0xffaa00,emissiveIntensity:2});
  const blue=createMaterial<THREE.MeshStandardMaterial>(FAMILY.World,{flat:true,color:0x0000ff,roughness:0.8,metalness:0.7});
  const a=new THREE.Mesh(new THREE.BoxGeometry(),red),b=new THREE.Mesh(new THREE.BoxGeometry(),blue);b.position.z=-20;lod.add(a,b);
  const data={root,lod0:[lod],lod1:[],materials:[red,blue],lmMaterials:[{material:red,mode:'planar'},{material:blue,mode:'planar'}],def:{length:48,atlas:{planar:{xMin:-14,xMax:14,u0:0,u1:0.625}}}} as unknown as ChunkData;
  batchChunkSurfaces(data);
  const merged=data.lod0[1].children[0] as THREE.Mesh;
  expect(merged.geometry.index!.count).toBe(72);
  const surface=merged.geometry.getAttribute('surface'),emission=merged.geometry.getAttribute('emission'),uv=merged.geometry.getAttribute('uv1'),pos=merged.geometry.getAttribute('position');
  expect(surface.getX(0)).toBe(1);expect(surface.getW(0)).toBeCloseTo(0.3);
  expect(surface.getZ(24)).toBe(1);expect(surface.getW(24)).toBeCloseTo(0.8);
  expect(emission.getX(0)).toBe(2);expect(emission.getW(24)).toBeCloseTo(0.7);
  for(let i=0;i<pos.count;i++){expect(uv.getX(i)).toBeCloseTo((pos.getX(i)+14)/28*0.625);expect(uv.getY(i)).toBeCloseTo(-pos.getZ(i)/48);}
  merged.geometry.dispose();for(const m of data.materials)m.dispose();
 });
});
