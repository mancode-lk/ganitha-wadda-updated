// Track light probes (DESIGN §5.4; WP08). Each resident chunk has a 9 x 96 Float32 strip decoded from
// lm/<sky>/<id>.probes.png (x = -8..8 m every 2 m, d every 0.5 m, at 1.2 m height): R sun visibility,
// G sky visibility, B local light (x probeLocalScale, colour PackChunk.localLight), A bounce luminance
// (x probeBounceScale). Sampled bilinearly on the CPU (about 40 flops).
//   - The runner: RunScene calls sampleProbe() every frame and feeds runner.lighting.setProbe(). On
//     High/Ultra inside the CSM range the real-time shadow already holds the static casters, so sunVis
//     is 1 there (the shadow does the occlusion).
//   - Gameplay objects (WP09): sampleProbe() every 4th frame.
// Outside any strip (procedural worlds, gaps) the sample is open sky.
import * as THREE from 'three';
import type { ProbeSample } from '../run/types';
import { sampleProbes } from './pack/decoders';
import { PROBE_GRID, type ProbeGrid } from './pack/types';

/** Warm grey of the ground bounce (the strip stores luminance only). */
const BOUNCE_TINT = new THREE.Color(1.0, 0.92, 0.8);

export interface ProbeSource {
  /** The strip, local-light colour and chunk start z of the chunk at world z, or null. */
  stripAt(z: number): { strip: Float32Array; localLight: readonly [number, number, number]; z0: number } | null;
}

export interface ProbeOptions {
  grid?: ProbeGrid;
  bounceScale: number;
  localScale: number;
  /** High/Ultra: sunVis = 1 within this distance of the runner (the CSM range), else 0 = never. */
  csmRange: number;
  /** Open-sky answer when no strip covers a point. */
  openSky?: { sunVis: number; skyVis: number; bounce: number };
}

export class Probes {
  private readonly tmp = new Float32Array(4);
  private readonly grid: ProbeGrid;
  /** Runner z (the CSM range is measured from it). */
  runnerZ = 0;

  constructor(
    private readonly source: ProbeSource,
    private readonly opts: ProbeOptions,
  ) {
    this.grid = opts.grid ?? PROBE_GRID;
  }

  sample(x: number, _y: number, z: number, out: ProbeSample): ProbeSample {
    const s = this.source.stripAt(z);
    if (!s) {
      const o = this.opts.openSky ?? { sunVis: 1, skyVis: 1, bounce: 0.04 };
      out.sunVis = o.sunVis;
      out.skyVis = o.skyVis;
      out.local.setRGB(0, 0, 0);
      out.bounce.copy(BOUNCE_TINT).multiplyScalar(o.bounce);
      return out;
    }
    sampleProbes(s.strip, x, s.z0 - z, this.tmp, this.grid);
    const inCsm = this.opts.csmRange > 0 && Math.abs(z - this.runnerZ) < this.opts.csmRange;
    out.sunVis = inCsm ? 1 : this.tmp[0];
    out.skyVis = this.tmp[1];
    const l = this.tmp[2] * this.opts.localScale;
    out.local.setRGB(s.localLight[0] * l, s.localLight[1] * l, s.localLight[2] * l);
    out.bounce.copy(BOUNCE_TINT).multiplyScalar(this.tmp[3] * this.opts.bounceScale);
    return out;
  }
}
