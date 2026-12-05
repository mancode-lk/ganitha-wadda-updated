import { describe, expect, it } from 'vitest';
import { VOICE_GAP, VoiceLimiter } from '../../src/game/audio/voice';

describe('character voice rate limits',()=>{
  it('prevents repeated voices and low-priority coin/jump chatter',()=>{
    const l=new VoiceLimiter();expect(l.take('yay',0)).toBe(true);
    expect(l.take('whoa',.5)).toBe(false);expect(l.take('giggle',.6)).toBe(false);
    expect(l.take('yay',VOICE_GAP+.1)).toBe(false);expect(l.take('yay',3)).toBe(true);
  });
  it('lets a turbo call replace a same-beat correct answer, without letting it spam',()=>{
    const l=new VoiceLimiter();expect(l.take('yay',10)).toBe(true);
    expect(l.take('huHuuu',10)).toBe(true);expect(l.take('woohoo',10.1)).toBe(false);
    expect(l.take('huHuuu',12)).toBe(false);expect(l.take('huHuuu',16)).toBe(true);
  });
  it('lets the train impact interrupt its warning, while still limiting repeated impacts',()=>{
    const l=new VoiceLimiter();expect(l.take('uhoh',0)).toBe(true);
    expect(l.take('oof',.38)).toBe(true);
    expect(l.take('uhoh',.5)).toBe(false);expect(l.take('oof',.8)).toBe(false);
    expect(l.take('oof',2.88)).toBe(true);
  });
  it('keeps paused cooldowns fixed and resets on a new level clock',()=>{
    const l=new VoiceLimiter();expect(l.take('oof',20)).toBe(true);
    for(let i=0;i<60;i++)expect(l.take('oof',20)).toBe(false);
    expect(l.take('oof',22.5)).toBe(true);expect(l.take('oof',0)).toBe(true);
    expect(l.take('yay',Number.NaN)).toBe(false);expect(l.take('yay',Infinity)).toBe(false);
  });
});
