import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RecoveryFx, toyTrainGeometry, animateTrainWheels } from '../../src/game/extensions/recovery';
import { EventBus, type RunEventMap } from '../../src/game/events';
import { SettingsStore } from '../../src/game/settings';
import { LANE_X } from '../../src/game/config';
import type { RunContext, RunFrame } from '../../src/game/run/types';

describe('three passing recovery trains',()=>{
  it('fills every wrong track, keeps the correct track clear and freezes wheels with the recovery clock',()=>{
    for(let correctLane=0;correctLane<4;correctLane++){
      const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();camera.position.z=20;camera.updateMatrixWorld();
      const bus=new EventBus<RunEventMap>();
      const ctx={scene,camera,bus,settings:new SettingsStore(),quality:{pipeline:'direct'},world:null} as unknown as RunContext;
      const fx=new RecoveryFx(ctx),lane=(correctLane+1)%4;
      bus.emit('recovery',{phase:'start',lane,correctLane,rowZ:0,final:false});
      const frame={recoveryTime:.8,reduceMotion:false,runnerPos:new THREE.Vector3(),dt:1/60} as RunFrame;
      fx.update(frame);
      const mesh=scene.getObjectByName('RecoveryTrains') as THREE.InstancedMesh;
      expect(mesh.count).toBe(3);
      const matrix=new THREE.Matrix4(),xs:number[]=[];
      for(let i=0;i<3;i++){mesh.getMatrixAt(i,matrix);xs.push(matrix.elements[12]);expect(matrix.elements[14]).toBeGreaterThan(0);}
      expect(xs.sort((a,b)=>a-b)).toEqual(LANE_X.filter((_,i)=>i!==correctLane));
      const positions=Array.from(mesh.geometry.getAttribute('position').array);
      fx.update({...frame,dt:0});
      expect(Array.from(mesh.geometry.getAttribute('position').array)).toEqual(positions);
      bus.emit('recovery',{phase:'end',lane,correctLane,rowZ:0,final:false});
      expect(mesh.visible).toBe(false);fx.dispose();
    }
  });
  it('rotates mechanical parts without changing the coach body or accumulating vertex drift',()=>{
    const geo=toyTrainGeometry(),position=geo.getAttribute('position');
    const body=Array.from(position.array).slice(0,36*3);
    animateTrainWheels(geo,1.2);const first=Array.from(position.array);
    animateTrainWheels(geo,2.4);expect(Array.from(position.array)).not.toEqual(first);
    animateTrainWheels(geo,1.2);expect(Array.from(position.array)).toEqual(first);
    expect(Array.from(position.array).slice(0,36*3)).toEqual(body);
    expect(geo.getAttribute('iProbe').count).toBe(3);
    expect(position.count/3).toBeLessThan(7000);
    geo.dispose();
  });
  it('keeps cinematic effects on the recovery clock and alive for the longer knockout',()=>{
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();camera.position.z=20;camera.updateMatrixWorld();
    const bus=new EventBus<RunEventMap>();
    const fx=new RecoveryFx({scene,camera,bus,settings:new SettingsStore(),quality:{pipeline:'direct'},world:null} as unknown as RunContext);
    bus.emit('recovery',{phase:'start',lane:0,correctLane:3,rowZ:0,final:true});
    const frame={recoveryTime:.42,reduceMotion:false,runnerPos:new THREE.Vector3(),recoveryBody:new THREE.Vector3(1,.14,8),recoveryHead:new THREE.Vector3(1.3,.6,6.4),dt:1/60} as RunFrame;
    fx.update(frame);
    const glow=scene.getObjectByName('RecoveryGlow') as THREE.Mesh;
    const alpha=scene.getObjectByName('RecoveryTrainShadows') as THREE.Mesh;
    expect(scene.children).toHaveLength(3); // More effects never introduce more meshes or programs.
    expect(glow.geometry.drawRange.count).toBeGreaterThan(7*6);
    const frozen=Array.from(glow.geometry.getAttribute('position').array);
    fx.update({...frame,dt:0,paused:true});
    expect(Array.from(glow.geometry.getAttribute('position').array)).toEqual(frozen);
    fx.update({...frame,recoveryTime:3.4});expect(glow.visible).toBe(true);expect(fx.progress).toBe(3.4);
    const points=Array.from(glow.geometry.getAttribute('position').array).slice(0,glow.geometry.drawRange.count/6*12);
    expect(points.every(Number.isFinite)).toBe(true);
    // The final three quads orbit the transformed head, never the wrapper's foot position.
    const stars=points.slice(-36),center=new THREE.Vector3();
    for(let i=0;i<stars.length;i+=3)center.add(new THREE.Vector3(stars[i],stars[i+1],stars[i+2]));
    center.divideScalar(12);
    expect(center.x).toBeCloseTo(1.3);expect(center.y).toBeCloseTo(.85);expect(center.z).toBeCloseTo(6.4);
    fx.update({...frame,recoveryTime:5.01});expect(glow.visible).toBe(false);expect(alpha.visible).toBe(false);
    fx.dispose();
  });
  it('draws nothing outside recovery, including turbo and ordinary jump landings',()=>{
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();camera.updateMatrixWorld();
    const bus=new EventBus<RunEventMap>();
    const fx=new RecoveryFx({scene,camera,bus,settings:new SettingsStore(),quality:{pipeline:'direct'},world:null} as unknown as RunContext);
    const frame={recoveryTime:-1,reduceMotion:false,runnerPos:new THREE.Vector3(1,0,-20),dt:1/60,time:2,turbo:1,phase:'running',questionActive:true} as RunFrame;
    fx.update(frame);
    const glow=scene.getObjectByName('RecoveryGlow') as THREE.Mesh;
    expect(glow.visible).toBe(false);
    fx.update({...frame,reduceMotion:true});expect(glow.visible).toBe(false);
    fx.update({...frame,turbo:0});expect(scene.children.every(o=>!o.visible)).toBe(true);
    bus.emit('land',{x:1,z:-20});fx.update({...frame,turbo:0});
    expect(scene.children.every(o=>!o.visible)).toBe(true);
    fx.dispose();
  });
});
