/** Offline-friendly formant exclamations. No recordings, speech service or voice cloning. */
export type VoiceLine = 'huHuuu' | 'woohoo' | 'yay' | 'whoa' | 'oof' | 'uhoh' | 'giggle';

const COOLDOWN: Record<VoiceLine, number> = { huHuuu: 6, woohoo: 6, yay: 3, whoa: 4, oof: 2.5, uhoh: 3, giggle: 8 };
const PRIORITY: Record<VoiceLine, number> = { huHuuu: 3, woohoo: 3, yay: 1, whoa: 0, oof: 2, uhoh: 1, giggle: 0 };
export const VOICE_GAP = 1.1;

/** A new level may rewind the supplied simulation clock; pausing never advances a cooldown. */
export class VoiceLimiter {
  private lastAt = -Infinity;
  private lastPriority = -1;
  private readonly lines = new Map<VoiceLine, number>();
  take(line: VoiceLine, now: number): boolean {
    if (!Number.isFinite(now)) return false;
    if (now < this.lastAt) this.reset();
    if (now - (this.lines.get(line) ?? -Infinity) < COOLDOWN[line]) return false;
    if (now - this.lastAt < VOICE_GAP && PRIORITY[line] <= this.lastPriority) return false;
    this.lastAt = now; this.lastPriority = PRIORITY[line]; this.lines.set(line, now);
    return true;
  }
  reset(): void { this.lastAt = -Infinity; this.lastPriority = -1; this.lines.clear(); }
}

type Vowel = 'u' | 'o' | 'a' | 'e' | 'i';
const FORMANTS: Record<Vowel, readonly number[]> = {
  u: [350, 920, 2650], o: [550, 1100, 2750], a: [880, 1500, 3100], e: [640, 1900, 3000], i: [350, 2600, 3400],
};
interface Syllable { at: number; duration: number; from: Vowel; to: Vowel; pitch: number; endPitch: number; breath?: number }
const LINES: Record<VoiceLine, readonly Syllable[]> = {
  huHuuu: [
    { at: 0, duration: .17, from: 'u', to: 'u', pitch: 330, endPitch: 390, breath: .15 },
    { at: .24, duration: .65, from: 'u', to: 'u', pitch: 420, endPitch: 300, breath: .2 },
  ],
  woohoo: [
    { at: 0, duration: .28, from: 'u', to: 'o', pitch: 290, endPitch: 410, breath: .03 },
    { at: .34, duration: .53, from: 'u', to: 'u', pitch: 460, endPitch: 330, breath: .16 },
  ],
  yay: [{ at: 0, duration: .48, from: 'i', to: 'e', pitch: 350, endPitch: 450, breath: .015 }],
  whoa: [{ at: 0, duration: .47, from: 'u', to: 'o', pitch: 300, endPitch: 400, breath: .05 }],
  oof: [{ at: 0, duration: .27, from: 'u', to: 'u', pitch: 280, endPitch: 190, breath: .12 }],
  uhoh: [
    { at: 0, duration: .23, from: 'a', to: 'a', pitch: 300, endPitch: 270, breath: .04 },
    { at: .3, duration: .34, from: 'o', to: 'o', pitch: 340, endPitch: 220, breath: .09 },
  ],
  giggle: [0,.18,.36].map((at,i)=>({at,duration:.13,from:'i' as const,to:'e' as const,pitch:420-i*25,endPitch:320+i*20,breath:.09})),
};

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let buffer = noiseBuffers.get(ctx);
  if (buffer) return buffer;
  buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0); let seed = 0x637859af;
  for (let i=0;i<data.length;i++) { seed ^= seed<<13; seed ^= seed>>>17; seed ^= seed<<5; data[i] = (seed>>>0)/2147483648-1; }
  noiseBuffers.set(ctx,buffer); return buffer;
}

/** Speech-like vowels with pitch glides, three moving formants and a soft breath layer. */
export function synthVoice(ctx: BaseAudioContext, destination: AudioNode, line: VoiceLine, at = ctx.currentTime): GainNode {
  const output = ctx.createGain(); output.gain.value=.9; output.connect(destination);
  const syllables = LINES[line];
  syllables.forEach((s, index) => {
    const start=at+s.at,end=start+s.duration;
    const source=ctx.createOscillator(), envelope=ctx.createGain(); source.type='sawtooth';
    source.frequency.setValueAtTime(s.pitch,start);
    source.frequency.exponentialRampToValueAtTime(s.endPitch,end);
    envelope.gain.setValueAtTime(.0001,start);
    envelope.gain.linearRampToValueAtTime(.65,start+.025);
    envelope.gain.setValueAtTime(.52,Math.max(start+.03,end-.08));
    envelope.gain.exponentialRampToValueAtTime(.0001,end);
    source.connect(envelope);
    const nodes: AudioNode[]=[source,envelope];
    FORMANTS[s.from].forEach((frequency,j)=>{
      const band=ctx.createBiquadFilter(),weight=ctx.createGain();
      band.type='bandpass';band.Q.value=[5,8,10][j];
      band.frequency.setValueAtTime(frequency,start);
      band.frequency.exponentialRampToValueAtTime(FORMANTS[s.to][j],end);
      weight.gain.value=[1.4,.75,.4][j];
      envelope.connect(band).connect(weight).connect(output);nodes.push(band,weight);
    });
    const breath=ctx.createBufferSource(),hp=ctx.createBiquadFilter(),air=ctx.createGain();
    breath.buffer=noiseBuffer(ctx);hp.type='highpass';hp.frequency.value=1300;
    air.gain.setValueAtTime(.0001,start);air.gain.linearRampToValueAtTime(s.breath??.03,start+.018);
    air.gain.exponentialRampToValueAtTime(.0001,Math.min(end,start+.16));
    breath.connect(hp).connect(air).connect(output);nodes.push(breath,hp,air);
    source.onended=()=>{for(const node of nodes)node.disconnect();if(index===syllables.length-1)output.disconnect();};
    source.start(start);source.stop(end+.03);breath.start(start);breath.stop(end+.025);
  });
  return output;
}
