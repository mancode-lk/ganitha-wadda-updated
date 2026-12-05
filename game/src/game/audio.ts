// All sounds are synthesised with WebAudio, exactly as in the original game (docs/rebuild-spec §7):
// no audio files, nothing to download, works offline.
import { noiseBuffer, synthVoice, VoiceLimiter, type VoiceLine } from './audio/voice';
export type { VoiceLine } from './audio/voice';

export type SoundName =
  | 'click'
  | 'swipe'
  | 'jump'
  | 'coin'
  | 'correct'
  | 'wrong'
  | 'trainWarning'
  | 'trainImpact'
  | 'glassImpact'
  | 'turbo'
  | 'nearMiss'
  | 'land'
  | 'respawnTick'
  | 'respawn'
  | 'win'
  | 'encourage';

/** [frequency, glideTo (0 = none), duration, type, peak gain, delay] */
type Tone = [number, number, number, OscillatorType, number, number];

const SOUNDS: Record<SoundName, Tone[]> = {
  turbo: [[180,650,.42,'triangle',.1,0]],
  nearMiss: [],
  land: [[100,45,.13,'sine',.1,0]],
  glassImpact: [[170, 45, .18, 'triangle', .24, 0], [2400, 800, .13, 'sine', .09, .025], [3400, 1400, .2, 'sine', .065, .055]],
  click: [[620, 880, 0.07, 'triangle', 0.14, 0]],
  swipe: [[340, 680, 0.09, 'sine', 0.14, 0]],
  jump: [[280, 740, 0.22, 'sine', 0.18, 0]],
  coin: [
    [987.77, 0, 0.08, 'sine', 0.14, 0],
    [1318.51, 0, 0.16, 'triangle', 0.16, 0.06],
  ],
  correct: [523.25, 659.25, 783.99, 1046.5].map((f, i) => [f, 0, 0.18, 'triangle', 0.18, i * 0.065] as Tone),
  wrong: [
    [310, 220, 0.18, 'sine', 0.16, 0],
    [220, 175, 0.24, 'triangle', 0.14, 0.12],
  ],
  trainWarning: [], // A detuned, vibrato steam whistle and rolling noise below.
  trainImpact: [
    [140, 55, 0.18, 'triangle', 0.18, 0],
    [440, 170, 0.15, 'sine', 0.08, 0.02],
  ],
  respawnTick: [[659.25, 0, 0.12, 'sine', 0.12, 0]],
  respawn: [392, 523.25, 659.25, 1046.5].map((f, i) => [f, 0, 0.19, 'triangle', 0.13, i * 0.075] as Tone),
  win: ([523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5] as number[]).map(
    (f, i) => [f, 0, 0.24, 'triangle', 0.2, [0, 0.1, 0.2, 0.32, 0.48, 0.62][i]] as Tone,
  ),
  encourage: [
    [392, 0, 0.18, 'sine', 0.14, 0],
    [440, 0, 0.22, 'sine', 0.14, 0.15],
    [523.25, 0, 0.3, 'triangle', 0.15, 0.3],
  ],
};

const MUSIC_NOTES = [
  523.25, 659.25, 783.99, 659.25, 880, 783.99, 659.25, 587.33, 523.25, 587.33, 659.25, 783.99, 659.25, 587.33, 523.25, 392,
];
const MUSIC_STEP_MS = 260;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private output: DynamicsCompressorNode | null = null;
  private capture: MediaStreamAudioDestinationNode | null = null;
  private activeVoice: GainNode | null = null;
  private readonly voiceLimiter = new VoiceLimiter();
  private turbo = 0;
  private coinPitch = 1;
  private soundEnabled = true;
  private musicTimer: number | null = null;
  private musicStep = 0;
  private wantMusic = false;
  get soundOn(): boolean { return this.soundEnabled; }
  set soundOn(on: boolean) {
    this.soundEnabled=on;
    if(this.sfxBus&&this.ctx)this.sfxBus.gain.setTargetAtTime(on ? .8 : 0,this.ctx.currentTime,.015);
  }
  musicOn = true;

  /** Creates/resumes the audio context. Call from a user gesture (autoplay rules on iOS/Android). */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.sfxBus=this.ctx.createGain();this.sfxBus.gain.value=this.soundOn ? .8 : 0;
      this.musicBus=this.ctx.createGain();this.musicBus.gain.value=this.musicOn?1:0;
      this.output=this.ctx.createDynamicsCompressor();
      this.output.threshold.value=-12;this.output.knee.value=18;this.output.ratio.value=5;
      this.output.attack.value=.003;this.output.release.value=.15;
      this.sfxBus.connect(this.output);this.musicBus.connect(this.output);this.output.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** App went to the background: silence everything until it comes back. */
  suspend(): void {
    if (this.ctx?.state === 'running') void this.ctx.suspend();
  }

  resume(): void {
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
  }

  private tone([freq, glide, duration, type, peak, delay]: Tone, gainScale = 1, pitch = 1, music = false): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq*pitch, start);
    if (glide) osc.frequency.exponentialRampToValueAtTime(glide*pitch, start + duration);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(peak * gainScale, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain).connect((music?this.musicBus:this.sfxBus)??ctx.destination);
    osc.onended=()=>{osc.disconnect();gain.disconnect();};
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  play(name: SoundName): void {
    if (!this.soundOn || !this.ctx) return;
    for (const t of SOUNDS[name]) this.tone(t,1,name==='coin'?this.coinPitch:1);
    if(name==='glassImpact') {
      this.noise(.36,.2,3800,'highpass');
      for(let i=0;i<7;i++){this.noise(.07,.045,2100+i*610,'bandpass',.025+i*.047);this.tone([1800+i*337,0,.13,'sine',.035,.035+i*.042]);}
    } else if(name==='trainWarning') {this.whistle();this.noise(1.05,.3,180,'lowpass');for(let i=0;i<7;i++)this.noise(.05,.08,650,'bandpass',i*.12);}
    else if(name==='trainImpact'){this.noise(.32,.32,320,'lowpass');this.noise(.14,.12,1800,'bandpass');}
    else if(name==='turbo')this.noise(.7,.2,1400,'bandpass',0,4200);
    else if(name==='nearMiss')this.noise(.28,.13,1800,'bandpass',0,500);
    else if(name==='land')this.noise(.16,.07,600,'lowpass');
  }

  /** Voices use the same Sound switch; priority replaces overlapping low-priority chatter. */
  voice(line: VoiceLine, simTime?: number): boolean {
    const ctx=this.ctx;
    if(!this.soundOn||!ctx||!this.sfxBus||!this.voiceLimiter.take(line,simTime??ctx.currentTime))return false;
    if(this.activeVoice){this.activeVoice.gain.cancelScheduledValues(ctx.currentTime);this.activeVoice.gain.setTargetAtTime(.0001,ctx.currentTime,.012);}
    this.activeVoice=synthVoice(ctx,this.sfxBus,line);
    return true;
  }

  /** Set before play('coin'); a short run of coins rises by up to seven semitones. */
  coinStreak(count: number): void { this.coinPitch=2**(Math.min(7,Math.max(0,count-1)) / 12); }
  setTurbo(weight: number): void { this.turbo=Math.max(0,Math.min(1,weight)); }

  /** Captures the actual mixed game output, without a microphone or an external recording. */
  captureStream(): MediaStream | null {
    if(!this.ctx||!this.output)return null;
    if(!this.capture||this.capture.stream.getAudioTracks().every(track=>track.readyState==='ended')){
      if(this.capture)this.output.disconnect(this.capture);
      this.capture=this.ctx.createMediaStreamDestination();this.output.connect(this.capture);
    }
    return this.capture.stream;
  }

  private noise(duration: number, peak: number, frequency: number, type: BiquadFilterType, delay=0, to=frequency): void {
    const ctx=this.ctx;if(!ctx||!this.sfxBus)return;
    const start=ctx.currentTime+delay,source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();
    source.buffer=noiseBuffer(ctx);source.loop=true;filter.type=type;filter.Q.value=.8;
    filter.frequency.setValueAtTime(frequency,start);filter.frequency.exponentialRampToValueAtTime(to,start+duration);
    gain.gain.setValueAtTime(.0001,start);gain.gain.linearRampToValueAtTime(peak,start+Math.min(.04,duration*.2));
    gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
    source.connect(filter).connect(gain).connect(this.sfxBus);
    source.onended=()=>{source.disconnect();filter.disconnect();gain.disconnect();};source.start(start);source.stop(start+duration+.02);
  }

  private whistle(): void {
    const ctx=this.ctx;if(!ctx||!this.sfxBus)return;
    const start=ctx.currentTime;
    for(const frequency of [660,671]){
      const osc=ctx.createOscillator(),gain=ctx.createGain(),vibrato=ctx.createOscillator(),depth=ctx.createGain();
      osc.type='sine';osc.frequency.setValueAtTime(frequency*.84,start);osc.frequency.exponentialRampToValueAtTime(frequency,start+.1);
      vibrato.frequency.value=5.6;depth.gain.value=8;vibrato.connect(depth).connect(osc.frequency);
      gain.gain.setValueAtTime(.0001,start);gain.gain.linearRampToValueAtTime(.105,start+.09);gain.gain.exponentialRampToValueAtTime(.0001,start+.7);
      osc.connect(gain).connect(this.sfxBus);osc.onended=()=>{osc.disconnect();gain.disconnect();vibrato.disconnect();depth.disconnect();};
      osc.start(start);vibrato.start(start);osc.stop(start+.72);vibrato.stop(start+.72);
    }
    this.noise(.65,.07,2300,'bandpass');
  }

  // ---- music: melody, bass and a light chord pulse; turbo raises the tempo 14% ----

  startMusic(): void {
    this.wantMusic = true;
    if (!this.musicOn || this.musicTimer !== null) return;
    this.scheduleMusic();
  }

  stopMusic(): void {
    this.wantMusic = false;
    if (this.musicTimer !== null) window.clearTimeout(this.musicTimer);
    this.musicTimer = null;
  }

  private musicTick(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || document.hidden) return;
    const freq = MUSIC_NOTES[this.musicStep % MUSIC_NOTES.length];
    this.musicStep++;
    this.tone([freq,0,.22,'triangle',.026,0],1,1,true);
    const n=this.musicStep-1,root=[130.81,110,87.31,98][Math.floor(n/4)%4];
    if(n%2===0)this.tone([root,0,.29,'sine',.045,0],1,1,true);
    if(n%4===0)for(const ratio of [2,2.5,3])this.tone([root*ratio,0,.42,'sine',.01,.015],1,1,true);
  }

  private scheduleMusic(): void {
    this.musicTimer=window.setTimeout(()=>{
      this.musicTimer=null;
      if(!this.wantMusic||!this.musicOn)return;
      this.musicTick();this.scheduleMusic();
    },MUSIC_STEP_MS/(1+.14*this.turbo));
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    if(this.musicBus&&this.ctx)this.musicBus.gain.setTargetAtTime(on?1:0,this.ctx.currentTime,.03);
    if (on) {
      const want = this.wantMusic;
      this.wantMusic = true;
      if (want || this.ctx) this.startMusic();
    } else {
      if (this.musicTimer !== null) window.clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }
}

export const audio = new AudioEngine();

// Test builds can record the real output bus without microphone permission or remote services.
if (typeof window !== 'undefined' && (import.meta.env.DEV || import.meta.env.VITE_PLAYTEST === '1')) {
  (window as Window & { __ganithaAudioCapture?: () => MediaStream | null }).__ganithaAudioCapture = () => audio.captureStream();
}
