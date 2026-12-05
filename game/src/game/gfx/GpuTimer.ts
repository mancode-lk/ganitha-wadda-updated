// GPU frame time from EXT_disjoint_timer_query_webgl2 (when the WebView exposes it). One
// TIME_ELAPSED query wraps each rendered frame; results are read a few frames later (they only
// become available between tasks). Disjoint results (GPU reset, power state) are dropped.

interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

const MAX_IN_FLIGHT = 4;

export class GpuTimer {
  /** Last measured GPU frame time (ms), or null before the first result. */
  lastMs: number | null = null;
  private readonly free: WebGLQuery[] = [];
  private readonly pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;

  private constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly ext: TimerExt,
  ) {}

  static create(gl: WebGL2RenderingContext): GpuTimer | null {
    try {
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null;
      return ext ? new GpuTimer(gl, ext) : null;
    } catch {
      return null;
    }
  }

  begin(): void {
    if (this.active || this.pending.length >= MAX_IN_FLIGHT) return;
    const q = this.free.pop() ?? this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  end(): void {
    if (!this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /** Reads finished queries; call once per frame before begin(). */
  poll(): void {
    const gl = this.gl;
    while (this.pending.length) {
      const q = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
      if (!disjoint) this.lastMs = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      this.free.push(q);
    }
  }

  dispose(): void {
    const gl = this.gl;
    if (this.active) {
      try {
        gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      } catch {
        // context lost
      }
    }
    for (const q of [...this.free, ...this.pending]) gl.deleteQuery(q);
    if (this.active) gl.deleteQuery(this.active);
    this.free.length = 0;
    this.pending.length = 0;
    this.active = null;
  }
}
