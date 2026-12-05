// FEATURES run extension: the recovery moment after a wrong answer. The original game sent trains
// down the wrong lanes (docs/rebuild-spec/gameplay-scene.md §8: trains on every lane but the right
// one, a bump, the right equation and a "glowing green track"). The simulation pauses at the
// fixed gate; trains cross all three wrong lanes at 0.38 s and continue down the rails while
// Navi flies into the screen, falls and recovers. Mithu lands on the correct gate.
// Recovery ends at 3.1 s (5 s for the longer final-heart knockout). All choreography
// shares the simulation clock, including pause/resume. Reduced motion removes the camera move,
// train approach and impact burst and uses a smaller stumble. No extra heart is deducted.
// Draws: one instanced lit draw (the obstacles' program), one alpha and one additive glow batch.
import * as THREE from 'three';
import { LANE_X } from '../config';
import { registerRunExtension } from '../run/registry';
import type { RunContext, RunExtension, RunFrame } from '../run/types';
import { createMaterial } from '../materials/MaterialFactory';
import { M, Parts } from '../entities/geometry';
import { GlowBatch } from '../entities/glow';
import { GAMEPLAY_FAMILY, GLOW_SHAPE, MAT_CLASS } from '../entities/materials';
import { STATE_COLORS } from '../entities/skins';
import { bendY } from '../world/Curve';
import { RECOVERY, recoveryEnd, recoveryRise, trainTravel } from '../run/recoveryTimeline';

/** The moment's timeline (seconds) and placement (metres). */
export const RECOVERY_FX = {
  rollIn: RECOVERY.impactAt,
  /** Root offset from the fixed row; the engine's front buffer extends 2.96 m towards the runner. */
  stopAhead: 3.1,
  end: RECOVERY.end,
  glowFrom: 0.15,
} as const;

interface TrainMotion { first: number; count: number; y: number; z: number; radius: number; rod?: boolean }
interface TrainRig { parts: TrainMotion[]; positions: Float32Array; normals: Float32Array }
class TrainParts extends Parts {
  vertices = 0;
  override add(...args: Parameters<Parts['add']>): this {
    this.vertices += args[0].index?.count ?? args[0].getAttribute('position').count;
    return super.add(...args);
  }
}

/** Engine, coal tender and two coaches. All details and moving wheels share one instanced draw. */
export function toyTrainGeometry(instances = 3): THREE.BufferGeometry {
  const p = new TrainParts();
  const moving: TrainMotion[] = [];
  const paint = M(0.42, 0.3, MAT_CLASS.plain);
  const shiny = M(0.28, 0.78, MAT_CLASS.plain);
  const dark = M(0.68, 0.2, MAT_CLASS.plain);
  const glass = M(0.16, 0.3, MAT_CLASS.plain);
  const lamp = M(0.3, 0, MAT_CLASS.accent);
  const blue = '#263c4b';
  const red = '#733526';
  const cream = '#c6bd9f';
  const ink = '#20252a';
  const steel = '#8c9392';
  // Engine: chassis, boiler (a cylinder lying along z), cab, roof, chimney, dome.
  p.box(1.4, 0.3, 3.0, 0, 0.45, 1.3, ink, dark);
  p.cyl(0.52, 0.52, 1.9, 18, 0, 1.08, 1.75, blue, paint, Math.PI / 2);
  p.cyl(0.54, 0.54, 0.09, 18, 0, 1.08, 2.72, steel, shiny, Math.PI / 2);
  p.cyl(0.47, 0.47, 0.12, 18, 0, 1.08, 2.78, ink, dark, Math.PI / 2);
  p.cyl(0.11, 0.11, 0.05, 10, 0, 1.08, 2.86, steel, shiny, Math.PI / 2);
  p.box(.27,.045,.03,0,1.08,2.9,steel,shiny);
  for(const z of [1.05,1.75,2.42])p.cyl(.535,.535,.045,18,0,1.08,z,steel,shiny,Math.PI/2);
  p.box(1.36, 1.15, 1.05, 0, 1.25, 0.25, blue, paint);
  p.box(1.52, 0.13, 1.28, 0, 1.89, 0.25, ink, dark);
  for(const s of [-1,1]) {
    p.box(.48,.47,.055,s*.31,1.5,.79,steel,shiny);
    p.box(.39,.38,.06,s*.31,1.5,.825,'#223b49',glass);
    p.box(.055,.5,.56,s*.7,1.5,.25,steel,shiny);
    p.box(.06,.41,.47,s*.735,1.5,.25,'#223b49',glass);
    p.box(.05,.035,2.3,s*.6,1.42,1.45,steel,shiny);
    for(const z of [.52,1.6,2.45])p.box(.035,.16,.035,s*.6,1.34,z,steel,shiny);
    p.box(.17,.07,.45,s*.74,.46,.04,steel,shiny);
    p.box(.15,.07,.4,s*.7,.66,.04,steel,shiny);
  }
  p.cyl(0.13, 0.17, 0.5, 10, 0, 1.55, 2.25, ink, dark);
  p.cyl(0.2, 0.2, 0.08, 10, 0, 2.03, 2.25, ink, dark);
  p.cyl(0.17, 0.2, 0.16, 10, 0, 1.56, 1.45, '#9c8051', shiny);
  // Cow-catcher and buffer bar.
  p.box(1.48, 0.2, 0.12, 0, 0.53, 2.82, red, paint);
  for(const s of [-1,1]) {
    p.cyl(.13,.13,.16,10,s*.52,.53,2.88,steel,shiny,Math.PI/2);
    p.cyl(.12,.12,.12,10,s*.53,1.62,2.59,ink,dark,Math.PI/2);
    p.cyl(.09,.09,.025,10,s*.53,1.62,2.66,'#fff0c4',lamp,Math.PI/2);
  }
  for(const x of [-.55,-.28,0,.28,.55])p.box(.06,.3,.055,x,.28,2.75,steel,shiny,0,-.38);
  p.box(1.35,.055,.1,0,.14,2.8,ink,dark);
  // Steel wheel rims, dark discs and six visible spokes; rotate in the merged geometry.
  const wheel = (x: number, z: number, r: number): void => {
    const first=p.vertices,y=r+.035;
    p.cyl(r, r, 0.14, 12, x, y, z, steel, shiny, 0, 0, Math.PI / 2);
    p.cyl(r*.84,r*.84,.155,12,x,y,z,ink,dark,0,0,Math.PI/2);
    for(let a=0;a<3;a++)p.box(.17,r*1.48,.035,x,y,z,steel,shiny,0,a*Math.PI/3);
    p.cyl(r*.2,r*.2,.19,8,x,y,z,steel,shiny,0,0,Math.PI/2);
    moving.push({first,count:p.vertices-first,y,z,radius:r});
  };
  for (const s of [-1, 1]) {
    wheel(s * 0.68, 2.3, 0.33);
    wheel(s * 0.68, 1.3, 0.33);
    wheel(s * 0.68, 0.2, 0.33);
    const first=p.vertices;
    p.box(.065,.075,2.14,s*.8,.365,1.25,steel,shiny);
    moving.push({first,count:p.vertices-first,y:0,z:0,radius:.33,rod:true});
  }
  // Coal tender with a dark coal bed, steel lip and visible underframe.
  p.box(0.2, 0.12, 0.5, 0, 0.42, -0.45, ink, dark);
  p.box(1.4, 0.3, 2.2, 0, 0.45, -1.85, ink, dark);
  p.box(1.4, 0.67, 2.1, 0, 0.91, -1.85, blue, paint);
  p.box(1.48, 0.08, 2.18, 0, 1.27, -1.85, steel, shiny);
  p.box(1.26,.08,1.93,0,1.32,-1.85,'#171a1b',dark);
  for(let i=0;i<7;i++)p.add(new THREE.IcosahedronGeometry(.19,0),i%2?'#242a2b':'#353939',dark,((i%3)-1)*.34,1.4,-1.25-Math.floor(i/3)*.53);
  for (const s of [-1, 1]) {
    wheel(s * 0.68, -1.3, 0.28);
    wheel(s * 0.68, -2.4, 0.28);
  }
  // Coupled passenger coaches make the passing train read as a train, not a moving bumper.
  for (const z of [-5.2, -9.3]) {
    p.box(.2,.14,.7,0,.42,z+2,ink,dark);
    p.box(1.48,.35,3.6,0,.45,z,ink,dark);
    p.box(1.45,1.4,3.5,0,1.27,z,blue,paint);
    p.box(1.48,.63,3.52,0,1.52,z,cream,paint);
    // Curved metal roof (upper half-cylinder along the coach).
    p.add(new THREE.CylinderGeometry(.79,.79,3.68,12,1,false,Math.PI*.5,Math.PI),ink,dark,0,1.92,z,Math.PI/2);
    p.box(1.5,.065,3.55,0,1.13,z,'#ad9157',shiny);
    for(const dz of [-1,0,1])p.box(.2,.08,.22,0,2.68,z+dz,steel,shiny);
    for (const s of [-1,1]) {
      for (const dz of [-.93,0,.93]) {
        p.box(.035,.52,.67,s*.754,1.53,z+dz,steel,shiny);
        p.box(.038,.44,.59,s*.775,1.53,z+dz,'#28414f',glass);
        p.box(.04,.025,.59,s*.8,1.66,z+dz,'#72838b',shiny);
      }
      p.box(.04,1.08,.3,s*.754,1.16,z+1.48,ink,dark);
      p.box(.045,.38,.22,s*.78,1.5,z+1.48,'#28414f',glass);
      p.box(.16,.07,.42,s*.75,.53,z+1.48,steel,shiny);
      wheel(s*.7,z-1.15,.31); wheel(s*.7,z+1.15,.31);
      for(const dz of [-1.15,1.15])p.box(.08,.1,.65,s*.7,.57,z+dz,ink,dark);
    }
    p.box(1.0,1.2,.08,0,1.25,z+1.8,ink,dark);
  }
  const geo=p.build(instances);
  const pos=geo.getAttribute('position') as THREE.BufferAttribute,norm=geo.getAttribute('normal') as THREE.BufferAttribute;
  pos.setUsage(THREE.DynamicDrawUsage);norm.setUsage(THREE.DynamicDrawUsage);
  geo.userData.trainRig={parts:moving,positions:new Float32Array(pos.array),normals:new Float32Array(norm.array)} satisfies TrainRig;
  return geo;
}

/** Shared rotating wheels/side rods; distance-derived phase also freezes exactly during pause. */
export function animateTrainWheels(geo: THREE.BufferGeometry,distance: number): void {
  const rig=geo.userData.trainRig as TrainRig;
  const pos=geo.getAttribute('position') as THREE.BufferAttribute,norm=geo.getAttribute('normal') as THREE.BufferAttribute;
  pos.clearUpdateRanges();norm.clearUpdateRanges();
  for(const part of rig.parts){
    const a=distance/part.radius,c=Math.cos(a),s=Math.sin(a);
    for(let i=part.first;i<part.first+part.count;i++){
      const o=i*3,y=rig.positions[o+1]-part.y,z=rig.positions[o+2]-part.z;
      if(part.rod){pos.setY(i,rig.positions[o+1]+.14*Math.sin(a));pos.setZ(i,rig.positions[o+2]+.14*Math.cos(a));}
      else {
        pos.setY(i,part.y+y*c-z*s);pos.setZ(i,part.z+y*s+z*c);
        const ny=rig.normals[o+1],nz=rig.normals[o+2];norm.setY(i,ny*c-nz*s);norm.setZ(i,ny*s+nz*c);
      }
    }
    pos.addUpdateRange(part.first*3,part.count*3);norm.addUpdateRange(part.first*3,part.count*3);
  }
  pos.needsUpdate=true;norm.needsUpdate=true;
}

const TRAINS = 3;

export class RecoveryFx implements RunExtension {
  private readonly mesh: THREE.InstancedMesh;
  private readonly material: THREE.Material;
  private readonly shadows: GlowBatch;
  private readonly glow: GlowBatch;
  private readonly offs: Array<() => void> = [];
  private readonly dummy = new THREE.Object3D();
  private readonly iProbe: THREE.InstancedBufferAttribute;
  /** Seconds since the wrong answer, or -1. */
  private t = -1;
  private lanes: number[] = [];
  private correctLane = 0;
  private stopZ = 0;
  private final = false;
  private readonly black = new THREE.Color(0, 0, 0);
  private readonly white = new THREE.Color(1, 1, 1);
  private readonly sparkle = new THREE.Color('#d9c8ff');
  private readonly lampGlow = new THREE.Color('#fff0cc');
  private readonly hotSpark = new THREE.Color('#ffbf70');
  private readonly smoke = new THREE.Color('#7d8389');
  private readonly dust = new THREE.Color('#978976');
  private readonly track = new THREE.Color();
  private readonly camRight = new THREE.Vector3(1, 0, 0);
  private readonly camUp = new THREE.Vector3(0, 1, 0);
  private readonly probe = { sunVis: 1, skyVis: 1, local: new THREE.Color(), bounce: new THREE.Color() };

  constructor(private readonly ctx: RunContext) {
    const geo = toyTrainGeometry(TRAINS);
    this.iProbe = geo.getAttribute('iProbe') as THREE.InstancedBufferAttribute;
    this.material = createMaterial(GAMEPLAY_FAMILY.Lit, {
      rimColor: '#ffffff',
      rimStrength: 0.15,
      accent: '#fff3c4',
      accentIntensity: (ctx.quality?.pipeline ?? 'direct') === 'direct' ? 1.2 : 2.5,
      name: 'RecoveryTrain',
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, TRAINS);
    this.mesh.name = 'RecoveryTrains';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < TRAINS; i++) this.mesh.setMatrixAt(i, zero);
    this.mesh.visible = false;
    this.shadows = new GlowBatch(48, { blending: 'alpha' }, 5);
    this.shadows.mesh.name = 'RecoveryTrainShadows';
    this.shadows.mesh.visible = false;
    this.glow = new GlowBatch(128, { blending: 'additive' }, 11);
    this.glow.mesh.name = 'RecoveryGlow';
    this.glow.mesh.visible = false;
    ctx.scene.add(this.mesh, this.shadows.mesh, this.glow.mesh);
    this.offs.push(
      ctx.bus.on('recovery', (e) => {
        if (e.phase === 'end') { this.t = -1; this.hide(); return; }
        if (e.phase !== 'start') return;
        this.t = 0;
        this.final = e.final;
        this.correctLane = e.correctLane;
        // Keep the struck lane first for diagnostics; all other wrong lanes also receive a train.
        this.lanes = [e.lane,...LANE_X.map((_,i)=>i).filter(i=>i!==e.correctLane&&i!==e.lane)];
        this.stopZ = e.rowZ - RECOVERY_FX.stopAhead;
      }),
      // A new run phase (try again after the last heart) never leaves trains behind.
      ctx.bus.on('finishStart', (e) => {
        if (e.success) this.t = -1;
      }),
    );
  }

  /** The moment's progress for probes (seconds since the wrong answer, -1 when idle). */
  get progress(): number {
    return this.t;
  }

  update(frame: RunFrame): void {
    const cam = this.ctx.camera;
    const e = cam.matrixWorld.elements;
    this.camRight.set(e[0], e[1], e[2]).normalize();
    this.camUp.set(e[4], e[5], e[6]).normalize();
    if (this.t < 0) {
      if (this.mesh.visible || this.shadows.mesh.visible || this.glow.mesh.visible) this.hide();
      return;
    }
    this.t = frame.recoveryTime ?? this.t + frame.dt;
    const t = this.t;
    const end = recoveryEnd(this.final);
    if (t >= end) {
      this.t = -1;
      this.hide();
      return;
    }
    const reduce = frame.reduceMotion;
    const runnerZ = frame.runnerPos.z;
    const direct = (this.ctx.quality?.pipeline ?? 'direct') === 'direct';
    const k = direct ? 1 : 1.8;
    const d = this.dummy;
    // Normal motion passes continuously; reduced motion uses a stationary fade.
    const sink = reduce ? Math.min(1, Math.max(0, (t - (end - .7)) / .7)) : 0;
    const appear = reduce ? Math.min(1, t / 0.3) : 1;
    const scaleY = Math.max(0.001, (1 - sink) * appear);
    const z = reduce ? this.stopZ : this.stopZ + trainTravel(t);
    animateTrainWheels(this.mesh.geometry,reduce?0:trainTravel(t));
    const bend = bendY(z, runnerZ);
    this.shadows.begin();
    this.glow.begin();
    // A single soft impact burst at the buffer; no extra render pass or damage.
    const impact = Math.max(0, 1 - Math.abs(t - RECOVERY.impactAt) / 0.18);
    if (impact > 0 && !reduce) this.glow.billboard(frame.runnerPos.x, 0.95, this.stopZ + 3.1, 0.55, 0.55, this.camRight, this.camUp, this.white, impact, GLOW_SHAPE.star, 1.4 * k);
    if (!reduce) this.impactDebris(t, frame.runnerPos.x, this.stopZ + 3.1, k);
    for (let i = 0; i < TRAINS; i++) {
      const lane = this.lanes[i];
      if (lane === undefined) {
        d.scale.setScalar(0);
        d.position.set(0, -1000, 0);
        d.updateMatrix();
        this.mesh.setMatrixAt(i, d.matrix);
        continue;
      }
      const x = LANE_X[lane];
      // A brief approach rock before contact.
      const rock = reduce ? 0 : Math.sin(Math.min(1, t / RECOVERY_FX.rollIn) * Math.PI) * 0.04 * Math.sin(t * 18 + i);
      d.position.set(x, bend, z);
      d.rotation.set(rock, 0, 0);
      d.scale.setScalar(scaleY);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
      const w = this.ctx.world;
      if (w && (i === 0 || t < 0.1)) {
        try {
          w.sampleProbe(x, 1, z, this.probe);
        } catch {
          this.probe.sunVis = 1;
          this.probe.skyVis = 1;
        }
      }
      this.iProbe.setXYZW(i, this.probe.sunVis, this.probe.skyVis, 1, 0);
      // Once the complete consist is behind the camera it emits no invisible smoke/glare draws.
      if (!reduce && z >= cam.position.z + 22) continue;
      this.shadows.ground(x, 0.16 + bend, z - 4.05, 0.83, 7.15, this.black, 0.45 * scaleY, GLOW_SHAPE.disc);
      // Smoke is alpha-blended in the existing shadow batch. Older puffs trail the moving chimney.
      const puffs = reduce ? 1 : 5;
      for (let j = 0; j < puffs; j++) {
        const age = (t * 1.6 + j / puffs + i * 0.13) % 1;
        const py = bend + 2.15 + age * 1.65;
        const size = 0.23 + age * 0.62;
        const a = (1 - age) * (1 - sink) * (t < RECOVERY_FX.rollIn + 0.3 ? 1 : 0.5);
        this.shadows.billboard(x + (reduce ? 0 : Math.sin(age * 5 + i) * age * .23), py, z + 2.25 - age * (reduce ? .6 : 7), size, size, this.camRight, this.camUp, this.smoke, a * .4, GLOW_SHAPE.disc);
      }
      if (!reduce) this.trainLightsAndSparks(t, x, z, bend, i, k);
      // Sparkles as it sinks away.
      if (sink > 0) {
        for (let j = 0; j < 5; j++) {
          const a2 = j * 2.399 + i;
          const r = 0.6 + 1.4 * sink;
          this.glow.billboard(x + Math.cos(a2) * r, bend + 0.8 + Math.sin(a2) * r * 0.6 + sink, z + 1 - j * 0.9, 0.18, 0.18, this.camRight, this.camUp, j % 2 ? this.white : this.sparkle, 1, GLOW_SHAPE.star, 2 * k * (1 - sink));
        }
      }
    }
    // The glowing right track: a soft strip from the runner forward, and rings that run along it.
    const glowIn = Math.min(1, Math.max(0, (t - RECOVERY_FX.glowFrom) / 0.25));
    const glowOut = 1 - Math.min(1, Math.max(0, (t - (end - 0.35)) / 0.35));
    const ga = glowIn * glowOut;
    if (ga > 0) {
      const assist = this.ctx.settings.get().colorAssist;
      this.track.set(assist ? STATE_COLORS.correctAssist : STATE_COLORS.correct);
      const x = LANE_X[this.correctLane];
      const breathe = reduce ? 1 : 0.85 + 0.15 * Math.sin(t * Math.PI * 2 * 1.2);
      for (let s = 0; s < 4; s++) {
        // The strip in 4 pieces so it follows the curve.
        const cz = runnerZ - 2 - s * 5;
        this.glow.ground(x, 0.2 + bendY(cz, runnerZ), cz, 0.85, 2.6, this.track, 1, GLOW_SHAPE.bar, 0.55 * k * ga * breathe * (1 - s * 0.18));
      }
      if (!reduce) {
        for (let r = 0; r < 3; r++) {
          const rt = (t * 1.1 + r / 3) % 1;
          const rz = runnerZ - 1 - rt * 18;
          this.glow.ground(x, 0.21 + bendY(rz, runnerZ), rz, 0.95, 0.95, this.track, 1, GLOW_SHAPE.ring, 1.4 * k * ga * (1 - rt));
        }
      }
    }
    if (!reduce) {
      const body = frame.recoveryBody ?? frame.runnerPos;
      // The model's head follows the whole-body fall/stand transform; a fixed forward offset
      // would put the halo beyond his feet when he is lying on the rails.
      const head = frame.recoveryHead;
      const hx = head?.x ?? body.x, hy = head?.y ?? body.y + .35, hz = head?.z ?? body.z - 1.6;
      this.landingDust(t - RECOVERY.downAt, body.x, body.z, runnerZ, .9);
      const dizzy = Math.min(1, Math.max(0, (t - RECOVERY.downAt) / .12)) * Math.max(0, Math.min(1, (recoveryRise(this.final) + .15 - t) / .2));
      for (let i = 0; i < 3 && dizzy > 0; i++) {
        const a = t * 4.8 + i * Math.PI * 2 / 3;
        this.glow.billboard(hx + Math.cos(a) * .48, hy + .25 + Math.sin(a) * .1, hz + Math.sin(a) * .24, .12, .12, this.camRight, this.camUp, i % 2 ? this.white : this.lampGlow, dizzy, GLOW_SHAPE.star, 1.8 * k);
      }
    }
    this.shadows.end();
    this.glow.end();
    this.mesh.instanceMatrix.needsUpdate = true;
    this.iProbe.needsUpdate = true;
    this.mesh.visible = reduce || z < cam.position.z + 22;
  }

  private trainLightsAndSparks(t: number, x: number, z: number, bend: number, lane: number, k: number): void {
    const approach = Math.min(1, t / RECOVERY.impactAt);
    // Warm cones consist of low-alpha overlapping ground pools; they never cover answer text.
    for (const side of [-1, 1]) {
      const hx = x + side * .53;
      this.glow.billboard(hx, bend + 1.62, z + 2.69, .16 + approach * .22, .16 + approach * .22, this.camRight, this.camUp, this.lampGlow, .3 + approach * .35, GLOW_SHAPE.disc, 1.6 * k);
      this.glow.billboard(hx, bend + 1.62, z + 2.7, .5 + approach * .25, .022, this.camRight, this.camUp, this.white, .15 + approach * .25, GLOW_SHAPE.bar, k);
      for (let p = 0; p < 3; p++) this.glow.ground(hx, bend + .14, z + 3.2 + p * .75, .16 + p * .13, .65, this.lampGlow, .075 - p * .015, GLOW_SHAPE.disc, k);
      const vibration = Math.sin(t * 57 + lane) * .018;
      this.glow.ground(x + side * (.62 + vibration), bend + .18, z + .9, .015, 2, this.white, .12 * (1 - approach), GLOW_SHAPE.bar, k);
      // Short, directional wheel sparks stay at rail height, below every gate plate.
      for (let s = 0; s < 2; s++) {
        const age = (t * 3.1 + s * .5 + lane * .17) % 1;
        this.glow.billboard(x + side * (.7 + age * .2), bend + .15 + Math.sin(age * Math.PI) * .18, z + 1.8 - age * 2.6, .025, .035 + age * .09, this.camRight, this.camUp, this.hotSpark, (1 - age) * .7, GLOW_SHAPE.bar, 1.5 * k);
      }
    }
  }

  private impactDebris(t: number, x: number, z: number, k: number): void {
    const age = t - RECOVERY.impactAt;
    if (age < 0 || age > .55) return;
    const fade = 1 - age / .55;
    for (let i = 0; i < 12; i++) {
      const a = i * 2.399, speed = 1.3 + (i % 4) * .45;
      const px = x + Math.cos(a) * age * speed;
      const py = Math.max(.12, .75 + (1.4 + (i % 3) * .65) * age - 5.6 * age * age);
      const pz = z + Math.sin(a) * age * speed;
      this.glow.billboard(px, py, pz, .035, .04 + age * .12, this.camRight, this.camUp, i % 3 ? this.hotSpark : this.white, fade, GLOW_SHAPE.bar, 1.8 * k);
      if (i % 2 === 0) this.shadows.billboard(px, Math.max(.1, py - .4), pz, .07 + age * .2, .05 + age * .15, this.camRight, this.camUp, this.dust, .45 * fade, GLOW_SHAPE.disc);
    }
  }

  private landingDust(age: number, x: number, z: number, runnerZ: number, strength: number): void {
    if (age < 0 || age > .48) return;
    const fade = (1 - age / .48) * strength;
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3, r = .2 + age * 1.6;
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      this.shadows.billboard(px, .13 + bendY(pz, runnerZ) + age * .35, pz, .16 + age * .3, .09 + age * .16, this.camRight, this.camUp, this.dust, .24 * fade, GLOW_SHAPE.disc);
    }
  }

  private hide(): void {
    this.mesh.visible = false;
    this.shadows.begin();
    this.shadows.end();
    this.glow.begin();
    this.glow.end();
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.dispose();
    this.material.dispose();
    this.shadows.dispose();
    this.glow.dispose();
  }
}

registerRunExtension((ctx) => new RecoveryFx(ctx));
