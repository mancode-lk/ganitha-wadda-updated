// GPU benchmark (DESIGN §4.3), run in the throwaway 1x1 probe context before the real context exists.
//   Part A, fill:     512^2 RGBA8 target, 24 full-screen triangles per frame with a PBR-like fragment
//                     shader (about 64 ALU, 6 fetches from a 256^2 texture), 8 frames.
//   Part B, geometry: 256^2 target, 120 draws of 2,000 triangles per frame, simple lit shader, 8 frames.
// Timing: EXT_disjoint_timer_query_webgl2 when exposed, otherwise fenceSync + clientWaitSync polling
// (both asynchronous: WebGL only updates query and sync status between tasks). A synchronous
// readPixels variant exists for the first launch, when the tier must be known before the first frame.
// The result is the median of frames 3-8 of each part; score = 1 / (wA*tA + wB*tB), normalised so an
// Adreno 618 scores 1.0. The constants are PROVISIONAL until the P0 calibration on reference phones;
// until then the GPU table decides on table devices (§4.3) and the score only decides for
// benchmark-only GPUs (Apple, desktop, emulator, unknown).
import type { TierId } from './Quality';

export type BenchTiming = 'timer' | 'fence' | 'readback';

export interface BenchResult {
  score: number;
  /** Median ms of Part A / Part B frames 3-8. */
  tA: number;
  tB: number;
  timing: BenchTiming;
  framesA: number[];
  framesB: number[];
  /** Wall time of the whole benchmark (ms). */
  totalMs: number;
}

/** PROVISIONAL constants (§4.3). refA/refB are guesses of an Adreno 618's per-frame times. */
export const BENCH_CONSTANTS = {
  calibrated: false,
  refA: 6.0,
  refB: 3.0,
  wA: 0.6,
  wB: 0.4,
} as const;

/** Provisional score thresholds (§4.3). */
export const BENCH_THRESHOLDS = { low: 0.45, lite: 1.0, medium: 2.2, high: 4.5 } as const;

export function benchScore(
  tA: number,
  tB: number,
  c: { refA: number; refB: number; wA: number; wB: number } = BENCH_CONSTANTS,
): number {
  const denom = (c.wA / c.refA) * tA + (c.wB / c.refB) * tB;
  return denom > 0 ? 1 / denom : 0;
}

/** Score -> tier: < 0.45 Low, 0.45-1.0 Medium-Lite, 1.0-2.2 Medium, 2.2-4.5 High, >= 4.5 Ultra. */
export function benchTier(score: number): TierId {
  if (score < BENCH_THRESHOLDS.low) return 'low';
  if (score < BENCH_THRESHOLDS.lite) return 'lite';
  if (score < BENCH_THRESHOLDS.medium) return 'medium';
  if (score < BENCH_THRESHOLDS.high) return 'high';
  return 'ultra';
}

const FRAMES = 8;
const FILL_SIZE = 512;
const GEO_SIZE = 256;
const FILL_TRIS = 24;
const GEO_DRAWS = 120;
const GEO_TRIS = 2000;

const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// About 64 ALU and 6 texture fetches per pixel: a small GGX-like loop.
const FILL_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uSeed;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / ${FILL_SIZE.toFixed(1)};
  vec3 n = normalize(vec3(sin(uv.x * 12.0 + uSeed), cos(uv.y * 9.0 - uSeed), 1.0));
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    vec4 t = texture(uTex, uv * (1.0 + fi * 0.37) + vec2(fi * 0.013, fi * 0.007) + uSeed * 0.001);
    vec3 l = normalize(vec3(cos(fi + uSeed), 0.6, sin(fi * 1.3)));
    vec3 h = normalize(l + vec3(0.0, 0.0, 1.0));
    float ndl = max(dot(n, l), 0.0);
    float ndh = max(dot(n, h), 0.0);
    float r = 0.3 + t.a * 0.5;
    float a2 = r * r * r * r;
    float d = ndh * ndh * (a2 - 1.0) + 1.0;
    acc += t.rgb * ndl + vec3(a2 / (3.14159 * d * d) * 0.04);
  }
  fragColor = vec4(acc / 6.0, 1.0);
}`;

const GEO_VS = `#version 300 es
in vec3 aPos;
in vec3 aNormal;
uniform vec4 uOffset;
out vec3 vN;
void main() {
  vN = aNormal;
  vec3 p = aPos * uOffset.w + vec3(uOffset.xy, 0.0);
  gl_Position = vec4(p.xy, p.z * 0.5 + uOffset.z, 1.0);
}`;

const GEO_FS = `#version 300 es
precision mediump float;
in vec3 vN;
out vec4 fragColor;
void main() {
  float l = max(dot(normalize(vN), normalize(vec3(0.3, 0.8, 0.5))), 0.0);
  fragColor = vec4(vec3(0.2 + 0.8 * l), 1.0);
}`;

interface BenchGL {
  fillProgram: WebGLProgram;
  geoProgram: WebGLProgram;
  fillFbo: WebGLFramebuffer;
  geoFbo: WebGLFramebuffer;
  objects: Array<{ kind: 'tex' | 'fbo' | 'rb' | 'buf' | 'vao' | 'prog'; obj: unknown }>;
  tex: WebGLTexture;
  vao: WebGLVertexArrayObject;
  uSeed: WebGLUniformLocation | null;
  uTex: WebGLUniformLocation | null;
  uOffset: WebGLUniformLocation | null;
}

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const make = (type: number, src: string): WebGLShader => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const p = gl.createProgram()!;
  const v = make(gl.VERTEX_SHADER, vs);
  const f = make(gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.bindAttribLocation(p, 1, 'aNormal');
  gl.linkProgram(p);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  return p;
}

function setup(gl: WebGL2RenderingContext): BenchGL {
  const objects: BenchGL['objects'] = [];
  const fillProgram = compile(gl, FULLSCREEN_VS, FILL_FS);
  const geoProgram = compile(gl, GEO_VS, GEO_FS);
  objects.push({ kind: 'prog', obj: fillProgram }, { kind: 'prog', obj: geoProgram });

  // 256^2 noise texture for the fill shader.
  const texData = new Uint8Array(256 * 256 * 4);
  let seed = 1234567;
  for (let i = 0; i < texData.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    texData[i] = seed >>> 24;
  }
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, texData);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  objects.push({ kind: 'tex', obj: tex });

  const target = (size: number, depth: boolean): WebGLFramebuffer => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    objects.push({ kind: 'tex', obj: t }, { kind: 'fbo', obj: fbo });
    if (depth) {
      const rb = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, size, size);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
      objects.push({ kind: 'rb', obj: rb });
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('benchmark fbo');
    return fbo;
  };
  const fillFbo = target(FILL_SIZE, false);
  const geoFbo = target(GEO_SIZE, true);

  // 2,000 small triangles (a 50 x 20 grid of quads) with jittered depth and random normals.
  const verts = new Float32Array(GEO_TRIS * 3 * 6);
  let k = 0;
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number): void => {
    verts[k++] = x;
    verts[k++] = y;
    verts[k++] = z;
    verts[k++] = nx;
    verts[k++] = ny;
    verts[k++] = nz;
  };
  const cols = 50;
  const rows = 20;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = -1 + (2 * c) / cols;
      const y0 = -1 + (2 * r) / rows;
      const x1 = x0 + 2 / cols;
      const y1 = y0 + 2 / rows;
      const z = ((r * 31 + c * 17) % 97) / 97 - 0.5;
      const nx = Math.sin(c * 0.7);
      const ny = Math.cos(r * 0.9);
      push(x0, y0, z, nx, ny, 1);
      push(x1, y0, z, nx, ny, 1);
      push(x1, y1, z, nx, ny, 1);
      push(x0, y0, z, nx, ny, 1);
      push(x1, y1, z, nx, ny, 1);
      push(x0, y1, z, nx, ny, 1);
    }
  }
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  gl.bindVertexArray(null);
  objects.push({ kind: 'buf', obj: buf }, { kind: 'vao', obj: vao });

  return {
    fillProgram,
    geoProgram,
    fillFbo,
    geoFbo,
    objects,
    tex,
    vao,
    uSeed: gl.getUniformLocation(fillProgram, 'uSeed'),
    uTex: gl.getUniformLocation(fillProgram, 'uTex'),
    uOffset: gl.getUniformLocation(geoProgram, 'uOffset'),
  };
}

function drawFill(gl: WebGL2RenderingContext, b: BenchGL, frame: number): void {
  gl.bindFramebuffer(gl.FRAMEBUFFER, b.fillFbo);
  gl.viewport(0, 0, FILL_SIZE, FILL_SIZE);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.useProgram(b.fillProgram);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, b.tex);
  gl.uniform1i(b.uTex, 0);
  gl.bindVertexArray(null);
  for (let i = 0; i < FILL_TRIS; i++) {
    gl.uniform1f(b.uSeed, frame * 31 + i);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

function drawGeo(gl: WebGL2RenderingContext, b: BenchGL, frame: number): void {
  gl.bindFramebuffer(gl.FRAMEBUFFER, b.geoFbo);
  gl.viewport(0, 0, GEO_SIZE, GEO_SIZE);
  gl.enable(gl.DEPTH_TEST);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.useProgram(b.geoProgram);
  gl.bindVertexArray(b.vao);
  for (let i = 0; i < GEO_DRAWS; i++) {
    const a = (i + frame) * 0.37;
    gl.uniform4f(b.uOffset, Math.sin(a) * 0.1, Math.cos(a) * 0.1, (i % 7) * 0.01, 0.9 + (i % 5) * 0.02);
    gl.drawArrays(gl.TRIANGLES, 0, GEO_TRIS * 3);
  }
  gl.bindVertexArray(null);
}

function release(gl: WebGL2RenderingContext, b: BenchGL): void {
  for (const { kind, obj } of b.objects) {
    if (kind === 'tex') gl.deleteTexture(obj as WebGLTexture);
    else if (kind === 'fbo') gl.deleteFramebuffer(obj as WebGLFramebuffer);
    else if (kind === 'rb') gl.deleteRenderbuffer(obj as WebGLRenderbuffer);
    else if (kind === 'buf') gl.deleteBuffer(obj as WebGLBuffer);
    else if (kind === 'vao') gl.deleteVertexArray(obj as WebGLVertexArrayObject);
    else gl.deleteProgram(obj as WebGLProgram);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

function medianOfTail(frames: number[]): number {
  const tail = frames.slice(2).sort((a, b) => a - b); // frames 3-8
  if (!tail.length) return 0;
  const m = tail.length >> 1;
  return tail.length % 2 ? tail[m] : (tail[m - 1] + tail[m]) / 2;
}

function result(framesA: number[], framesB: number[], timing: BenchTiming, t0: number): BenchResult {
  const tA = medianOfTail(framesA);
  const tB = medianOfTail(framesB);
  return { score: benchScore(tA, tB), tA, tB, timing, framesA, framesB, totalMs: now() - t0 };
}

function now(): number {
  return performance.now();
}

/**
 * Synchronous benchmark: each frame ends with a 1x1 readPixels, which blocks until the GPU is done.
 * Used on the first launch (no cache) when the tier depends on the score. Typically 20-150 ms.
 */
export function runBenchmarkSync(gl: WebGL2RenderingContext): BenchResult | null {
  let b: BenchGL | null = null;
  try {
    const t0 = now();
    b = setup(gl);
    const px = new Uint8Array(4);
    const time = (draw: (f: number) => void): number[] => {
      const out: number[] = [];
      for (let f = 0; f < FRAMES; f++) {
        const s = now();
        draw(f);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        out.push(now() - s);
      }
      return out;
    };
    const bg = b;
    const framesA = time((f) => drawFill(gl, bg, f));
    const framesB = time((f) => drawGeo(gl, bg, f));
    return result(framesA, framesB, 'readback', t0);
  } catch (e) {
    console.info('[gfx] benchmark failed', e);
    return null;
  } finally {
    if (b) release(gl, b);
  }
}

/** Yield to the event loop quickly (MessageChannel is not clamped like setTimeout). */
function yieldTask(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(0);
  });
}

interface TimerQueryExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

/**
 * Asynchronous benchmark with GPU timer queries (preferred) or fence polling. Resolves to null on
 * failure (or a disjoint timer); the caller may fall back to runBenchmarkSync.
 */
export async function runBenchmark(gl: WebGL2RenderingContext, mode: 'auto' | 'timer' | 'fence' = 'auto'): Promise<BenchResult | null> {
  let b: BenchGL | null = null;
  try {
    const t0 = now();
    b = setup(gl);
    const ext = mode === 'fence' ? null : (gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExt | null);
    const bg = b;
    if (ext) {
      const timed = async (draw: (f: number) => void): Promise<number[] | null> => {
        const queries: WebGLQuery[] = [];
        for (let f = 0; f < FRAMES; f++) {
          const q = gl.createQuery()!;
          gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
          draw(f);
          gl.endQuery(ext.TIME_ELAPSED_EXT);
          queries.push(q);
          gl.flush();
          await yieldTask();
        }
        const out: number[] = [];
        for (const q of queries) {
          const deadline = now() + 2000;
          while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
            if (now() > deadline) return null;
            await yieldTask();
          }
          if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
          out.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
          gl.deleteQuery(q);
        }
        return out;
      };
      const framesA = await timed((f) => drawFill(gl, bg, f));
      const framesB = framesA ? await timed((f) => drawGeo(gl, bg, f)) : null;
      if (framesA && framesB) return result(framesA, framesB, 'timer', t0);
      if (mode === 'timer') return null;
    }
    const fenced = async (draw: (f: number) => void): Promise<number[]> => {
      const out: number[] = [];
      for (let f = 0; f < FRAMES; f++) {
        const s = now();
        draw(f);
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
        gl.flush();
        const deadline = s + 2000;
        for (;;) {
          const st = gl.clientWaitSync(sync, 0, 0);
          if (st === gl.ALREADY_SIGNALED || st === gl.CONDITION_SATISFIED) break;
          if (st === gl.WAIT_FAILED || now() > deadline) break;
          await yieldTask();
        }
        out.push(now() - s);
        gl.deleteSync(sync);
      }
      return out;
    };
    const framesA = await fenced((f) => drawFill(gl, bg, f));
    const framesB = await fenced((f) => drawGeo(gl, bg, f));
    return result(framesA, framesB, 'fence', t0);
  } catch (e) {
    console.info('[gfx] benchmark failed', e);
    return null;
  } finally {
    if (b) release(gl, b);
  }
}
