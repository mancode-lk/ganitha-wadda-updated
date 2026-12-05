import { describe, expect, it } from 'vitest';
import { makeSim } from './helpers';
import { RECOVERY, recoveryEnd, recoveryRate, recoveryPose, screenFlight, screenLanding, screenCrack, trainTravel } from '../../src/game/run/recoveryTimeline';

const h=1/60;
function wrongAnswer(final=false, shield=false) {
  const phases:string[]=[];
  const rig=makeSim({seed:3,hooks:{recovery:p=>phases.push(p),finishStart:()=>phases.push('finish')}});
  const s=rig.sim;s.start();s.grace=999;s.hearts=final?1:3;s.shield=shield;
  for(let i=0;i<2400&&s.answered===0;i++){
    if(s.asking){const lane=(s.options.indexOf(s.questions[0].answer)+1)%4;
      if(s.lane<lane)s.input('right');else if(s.lane>lane)s.input('left');}
    s.step(h);
  }
  expect(s.answered).toBe(1);return {...rig,phases};
}

describe('physical gate and recovery sequence',()=>{
  it('cannot answer a stationary runner merely because wall-clock thinking time passed',()=>{
    const {sim:s}=makeSim();s.start();s.grace=999;
    while(!s.asking)s.step(h);
    const z=s.gateZ,cruise=s.cruise;s.cruise=0;s.speed=0;
    for(let i=0;i<60*20;i++)s.step(h);
    expect(s.asking).toBe(true);expect(s.answered).toBe(0);expect(s.gateZ).toBe(z);
    s.cruise=cruise;
    while(!s.answered)s.step(h);
    expect(s.z).toBe(z);
  });
  it('locks movement/input through impact, then recovers without a second damage event',()=>{
    const {sim:s,phases}=wrongAnswer();const z=s.z,lane=s.lane;
    s.input('left');s.input('jump');expect(s.lane).toBe(lane);expect(s.jumpT).toBe(-1);
    while(s.recoveryT<1)s.step(h);
    expect(s.z).toBe(z);expect(s.gateZ).toBe(z);expect(phases).toEqual(['start','impact','screen']);
    expect(s.hearts).toBe(2);
    while(s.recoveryT>=0)s.step(h);
    expect(phases).toEqual(['start','impact','screen','hop','end']);
    expect(s.hearts).toBe(2);expect(s.y).toBe(0);
    expect(s.lane).toBe(s.options.indexOf(s.questions[0].answer));
    for(let i=0;i<10;i++)s.step(h);
    expect(s.z).toBeLessThan(z);expect(s.gateZ).toBe(z);
  });
  it('shows the impact and fall before a last-heart failure starts Try Again',()=>{
    const {sim:s,phases}=wrongAnswer(true);
    expect(s.hearts).toBe(0);expect(s.phase).toBe('running');
    while(s.recoveryT<1)s.step(h);
    expect(phases).toEqual(['start','impact','screen']);
    while(s.recoveryT>=0)s.step(h);
    expect(phases).toEqual(['start','impact','screen','end','finish']);expect(s.phase).toBe('finishing');
  });
  it('preserves shield saves and freezes the recovery during a resume countdown',()=>{
    const {sim:s}=wrongAnswer(false,true);expect(s.hearts).toBe(3);expect(s.shield).toBe(false);
    for(let i=0;i<30;i++)s.step(h);
    const t=s.recoveryT,z=s.z;s.resumeWithCountdown();
    for(let i=0;i<60;i++)s.step(h);
    expect(s.recoveryT).toBe(t);expect(s.z).toBe(z);
  });
  it('resumes from an impact pause with a normal-speed countdown',()=>{
    const {sim:s}=wrongAnswer();while(s.recoveryT<RECOVERY.impactAt)s.step(h);
    expect(s.clockRate).toBe(.2);const t=s.recoveryT;
    s.resumeWithCountdown();expect(s.clockRate).toBe(1);
    let steps=0;while(s.phase==='countdown'&&steps++<190)s.step(h);
    expect(s.phase).toBe('running');expect(steps).toBeLessThanOrEqual(181);
    expect(s.recoveryT).toBe(t);expect(s.clockRate).toBe(.2);
  });
  it('holds a grounded fall after contact and restores the whole-body pose',()=>{
    expect(recoveryPose(RECOVERY.impactAt).pitch).toBeCloseTo(0);
    expect(recoveryPose(1.8).pitch).toBeLessThan(-1.3);
    expect(recoveryPose(.9,true).pitch).toBeGreaterThan(-.5);
    expect(recoveryPose(RECOVERY.end)).toEqual(recoveryPose(-1));
  });
  it('synchronizes lens contact with glass cracks while the train continues past the runner',()=>{
    expect(screenFlight(RECOVERY.impactAt)).toBe(0);
    expect(screenFlight(RECOVERY.screenAt)).toBe(1);
    expect(screenCrack(RECOVERY.screenAt)).toBe(1);
    expect(screenCrack(RECOVERY.screenAt-.01)).toBe(0);
    expect(screenFlight(1,true)).toBe(0);expect(screenCrack(1,true)).toBe(0);
    expect(screenFlight(RECOVERY.end)).toBe(0);expect(screenCrack(RECOVERY.end)).toBe(0);
    expect(trainTravel(RECOVERY.impactAt)).toBe(0);
    let last=-Infinity;for(let t=0;t<RECOVERY.end;t+=.02){expect(trainTravel(t)).toBeGreaterThan(last);last=trainTravel(t);}
    expect(trainTravel(1.5)).toBeGreaterThan(24);
  });
  it.each([false,true])('resumes from the captured landing instead of snapping to the gate (final=%s)',final=>{
    const {sim:s}=wrongAnswer(final);const gate=s.gateZ;
    while(s.recoveryT<RECOVERY.screenAt)s.step(h);
    s.setRecoveryLanding(.5,gate+7);
    s.setRecoveryLanding(99,99); // Contact is immutable, including while the camera moves.
    while(s.recoveryT>=0)s.step(h);
    expect(s.z).toBe(gate+7);expect(s.prevZ).toBe(s.z);expect(s.gateZ).toBe(gate);
    if(final){expect(s.x).toBe(.5);expect(s.phase).toBe('finishing');for(let i=0;i<45;i++)s.step(h);expect(s.x).toBe(.5);expect(s.z).toBe(gate+7);}
    else {expect(s.x).toBeCloseTo([-3,-1,1,3][s.lane]);s.step(h);expect(s.z).toBeLessThan(gate+7);expect(s.z).toBeGreaterThan(gate+6);}
  });
  it('accelerates downward after release and finishes getting up before changing lanes',()=>{
    expect(screenLanding(RECOVERY.releaseAt).drop).toBe(0);
    const a=screenLanding(RECOVERY.releaseAt+.1).drop,b=screenLanding(RECOVERY.releaseAt+.2).drop;
    expect(b-a).toBeGreaterThan(a);
    expect(screenLanding(RECOVERY.downAt).drop).toBe(1);
    expect(screenLanding(RECOVERY.hopAt)).toEqual({drop:1,stand:1,hop:0,bounce:0});
  });
  it('uses simulation-driven impact dilation, a longer last-heart hold and reduced-motion bypass',()=>{
    expect(recoveryRate(.4)).toBe(.2);expect(recoveryRate(.4,true)).toBe(1);
    expect(recoveryRate(1.3,false,true)).toBe(.55);
    expect(recoveryEnd(true)).toBe(5);expect(screenLanding(3,true).stand).toBe(0);
    const {sim:s}=wrongAnswer();while(s.recoveryT<RECOVERY.impactAt)s.step(h);
    const start=s.recoveryT;for(let i=0;i<24;i++)s.step(h);
    expect(s.recoveryT-start).toBeGreaterThanOrEqual(.08-1e-6);
    expect(s.recoveryT-start).toBeLessThanOrEqual(.08+h); // fixed-step boundary may include one normal step
  });
});
