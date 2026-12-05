import { describe, expect, it } from 'vitest';
import { turboTrailRecord } from '../../src/game/fx/Effects';

describe('turbo particle readability', () => {
  it('keeps both complete streaks behind the runner throughout their lifetime', () => {
    for (const side of [-1, 1]) {
      const r=turboTrailRecord(1, 0, -20, side, 1);
      const halfLength=r.size*r.stretch/2;
      for(let age=0;age<=r.life;age+=.01)expect(r.z+r.vz*age-halfLength).toBeGreaterThan(-20);
      expect(Math.abs(r.x-1)).toBeGreaterThan(.5);
      expect(r.y).toBeLessThan(.5);expect(r.anchor).toBe(0);
    }
  });
  it('uses restrained fading alpha and clamps invalid strengths',()=>{
    expect(turboTrailRecord(0,0,0,1,2).a0).toBe(.3);
    expect(turboTrailRecord(0,0,0,1,-1).a0).toBe(0);
    expect(turboTrailRecord(0,0,0,1,1).a1).toBe(0);
  });
});
