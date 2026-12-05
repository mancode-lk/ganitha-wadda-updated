import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakedFloatGeometry } from './SpeciesLibrary';

/** Merge the visible window of static pieces sharing a material. Source meshes
 * remain in their LOD hierarchy on a non-rendered layer. Rebuild only on a window
 * or LOD change; shader animation continues on the merged geometry. */
export class StaticMeshBatch {
  readonly mesh: THREE.Mesh;
  readonly sources: THREE.Mesh[] = [];
  private signature = '';
  private readonly frustum=new THREE.Frustum();
  private readonly projection=new THREE.Matrix4();
  constructor(private readonly scene: THREE.Scene, material: THREE.Material, name: string, order=0, private readonly attributes=['position','normal','uv']) {
    this.mesh=new THREE.Mesh(new THREE.BufferGeometry(),material);
    this.mesh.name=name; this.mesh.renderOrder=order; this.mesh.frustumCulled=false;
    this.mesh.visible=false; this.mesh.matrixAutoUpdate=false; scene.add(this.mesh);
  }
  add(source: THREE.Mesh): void { source.layers.set(29); this.sources.push(source); }
  sync(camera?: THREE.Camera): void {
    if(camera){camera.updateMatrixWorld();this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));}
    const visible=this.sources.filter(m=>{
      if(camera && !this.frustum.intersectsObject(m)) return false;
      let o: THREE.Object3D | null=m;
      while(o){if(!o.visible)return false;if(o===this.scene)return true;o=o.parent;}
      return false;
    });
    const key=visible.map(m=>`${m.id}:${m.geometry.id}:${m.matrixWorld.elements.join(',')}`).join('|');
    if(key===this.signature)return;
    this.signature=key;this.mesh.visible=visible.length>0;
    if(!visible.length)return;
    const parts=visible.map(m=>{
      const g=bakedFloatGeometry(m.geometry,m.matrixWorld,false);
      // The animated lane/hologram families use only these attributes.
      for(const name of Object.keys(g.attributes))if(!this.attributes.includes(name))g.deleteAttribute(name);
      return g;
    });
    const geometry=mergeGeometries(parts,false);
    for(const g of parts)g.dispose();
    if(!geometry)throw new Error('Static batch attributes differ');
    this.mesh.geometry.dispose();this.mesh.geometry=geometry;
  }
  dispose(): void {this.mesh.removeFromParent();this.mesh.geometry.dispose();this.sources.length=0;}
}
