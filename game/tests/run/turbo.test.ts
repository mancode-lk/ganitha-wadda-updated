import { describe,it,expect } from 'vitest';
import { makeSim } from './helpers';
import { TURBO,turboWeight } from '../../src/game/run/turbo';
const h=1/60;
describe('answer streak turbo',()=>{
  it('starts at three correct answers, ramps up, pauses and cancels on a wrong answer',()=>{
    const events:boolean[]=[];
    const {sim:s}=makeSim({seed:7,hooks:{turbo:on=>events.push(on)}});s.start();s.grace=999;
    for(let i=0;i<18000&&s.answered<3;i++){
      if(s.asking){const lane=s.options.indexOf(s.questions[s.questionIndex].answer);if(s.lane<lane)s.input('right');else if(s.lane>lane)s.input('left');}
      s.step(h);
    }
    expect(s.answered).toBe(3);expect(events).toEqual([true]);expect(s.turboLeft).toBe(TURBO.duration);
    for(let i=0;i<60;i++)s.step(h);
    expect(s.speed).toBeGreaterThan(s.cruise*1.2);
    const left=s.turboLeft;s.resumeWithCountdown();for(let i=0;i<60;i++)s.step(h);expect(s.turboLeft).toBe(left);
    for(let i=0;i<18000&&s.answered<4;i++){
      if(s.asking){const lane=(s.options.indexOf(s.questions[s.questionIndex].answer)+1)%4;if(s.lane<lane)s.input('right');else if(s.lane>lane)s.input('left');s.turboLeft=2;}
      s.step(h);
    }
    expect(s.combo).toBe(0);expect(s.turboLeft).toBe(0);expect(events.at(-1)).toBe(false);
  });
  it('fades both ends without residual boost',()=>{
    expect(turboWeight(0)).toBe(0);expect(turboWeight(TURBO.duration)).toBe(0);
    expect(turboWeight(2)).toBe(1);expect(turboWeight(.1)).toBeLessThan(.1);
  });
});
