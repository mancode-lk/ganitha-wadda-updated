import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Life } from '../../src/game/fx/Life';
import { Particles, blankRecord } from '../../src/game/fx/Particles';
import { FX_STRIDE } from '../../src/game/fx/shader';
import { presetFor } from '../../src/game/gfx/Quality';

describe('shared life and event particle draws',()=>{
  it('protects persistent life slots when the event ring wraps and preserves event counts',()=>{
    const p=new Particles(new THREE.Scene(),{cap:64,capacity:64});
    const life=[0,1,2].map(i=>({...blankRecord(),x:100+i,mode:8,life:5,a0:.8,a1:.8}));
    p.alpha.setPersistent(life);p.reserveLife(life.length);
    for(let i=0;i<100;i++)p.alpha.write({...blankRecord(),x:i,life:10},0);
    const data=(p.alpha.mesh.geometry.getAttribute('aP') as THREE.InterleavedBufferAttribute).data.array;
    for(let i=0;i<3;i++)expect(data[i*FX_STRIDE]).toBe(100+i);
    p.update(1,{x:0,y:0,z:0},null);
    expect(p.liveEvents).toBe(61);expect(p.stats().live).toBe(64);
    p.alpha.setPersistentCount(1);p.reserveLife(1);p.update(2,{x:0,y:0,z:0},null);
    expect(data[19]).toBeCloseTo(.8);expect(data[FX_STRIDE+19]).toBe(0);
    expect(p.liveEvents).toBe(61);expect(p.stats().live).toBe(62);
    p.clear();p.update(3,{x:0,y:0,z:0},null);
    expect(p.liveEvents).toBe(0);expect(p.alpha.mesh.visible).toBe(true);
    p.alpha.setPersistent([]);p.reserveLife(0);p.update(3,{x:0,y:0,z:0},null);
    expect(p.alpha.mesh.visible).toBe(false);p.dispose();
  });
  it('adds no life meshes, survives ladder changes, and removes life without deleting event systems',()=>{
    const scene=new THREE.Scene(),p=new Particles(scene,{cap:300});
    const life=new Life(p,{zone:'jungle',seed:7});
    expect(life.count).toBeGreaterThan(0);expect(scene.children).toHaveLength(2);
    p.update(100,{x:0,y:0,z:-100},null);
    expect(p.stats().live).toBe(life.count);expect(p.liveEvents).toBe(0);
    p.spawn({...blankRecord(),life:10},'alpha');p.update(100,{x:0,y:0,z:-100},null);
    life.setScale(0);p.update(101,{x:0,y:0,z:-100},null);
    expect(p.stats().lifeReserved).toBe(0);expect(p.liveEvents).toBe(1);
    life.setScale(1);p.update(102,{x:0,y:0,z:-100},null);
    expect(p.stats().lifeReserved).toBe(life.count);
    life.dispose();p.update(103,{x:0,y:0,z:-100},null);
    expect(p.liveEvents).toBe(1);expect(scene.children).toHaveLength(2);
    p.dispose();expect(scene.children).toHaveLength(0);
  });
  it('enforces the requested per-tier draw and program ceilings',()=>{
    const caps={low:[66,22],medium:[107,26],high:[167,32],ultra:[205,32]} as const;
    for(const tier of ['low','medium','high','ultra'] as const){
      expect(presetFor(tier).budgets.draws).toBe(caps[tier][0]);
      expect(presetFor(tier).budgets.programs).toBe(caps[tier][1]);
    }
  });
});
