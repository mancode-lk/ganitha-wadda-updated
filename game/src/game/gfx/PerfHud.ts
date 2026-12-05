// Dev perf HUD (DESIGN §4.4, dev builds only): fps p50/p95/p99, JS ms, GPU ms, draws, triangles,
// programs, textures, geometries (renderer.info), the estimated GPU MB (MemoryLedger), DRS step,
// ladder step and tier. It reads RenderHost.perf() a few times a second; window.__ganitha.perf()
// returns the same JSON. Turned on with ?perfhud=1 (dev and VITE_PLAYTEST builds) and in dev/gfx.html.
import type { PerfReport } from './RenderHost';

const STYLE = [
  'position:fixed',
  'left:max(4px, env(safe-area-inset-left))',
  'top:max(4px, env(safe-area-inset-top))',
  'z-index:10000',
  'pointer-events:none',
  'font:10px/1.3 ui-monospace,Menlo,Consolas,monospace',
  'color:#e8fff4',
  'background:rgba(4,16,24,0.74)',
  'padding:4px 6px',
  'border-radius:4px',
  'white-space:pre',
  'max-width:calc(100vw - 8px)',
  'overflow:hidden',
].join(';');

function kilo(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n);
}

function ms(v: number | null | undefined): string {
  return v === null || v === undefined ? '-' : v.toFixed(1);
}

/** The HUD text for one report (also used by tests and dev tools). */
export function formatPerf(p: PerfReport): string {
  const lines = [
    `${p.tierLabel} (${p.tier}) ${p.pipeline} ${p.antialias ? 'MSAA' : 'no-MSAA'}  ${p.fpsTarget} fps / N=${p.pacingDivisor}`,
    `fps ${p.fps.toFixed(1)}  p50 ${ms(p.p50)}  p95 ${ms(p.p95)}  p99 ${ms(p.p99)} ms`,
    `JS ${ms(p.jsMs.p50)}/${ms(p.jsMs.p95)}  GPU ${p.gpuTimer ? `${ms(p.gpuMs)}/${ms(p.gpuMsP95)}` : 'n/a'} ms`,
    `draws ${p.draws}  tris ${kilo(p.tris)}  programs ${p.programs}`,
    `tex ${p.textures}  geo ${p.geometries}  GPU ~${p.gpuMB.toFixed(1)}/${p.budgets.totalMB} MB`,
    `DRS ${p.drsStep} (${p.drsScale.toFixed(2)})  ladder ${p.ladderStep}${p.ladderStages.length ? ` [${p.ladderStages.join(' ')}]` : ''}${p.thermalPacing ? ' thermal' : ''}`,
    `px ${p.drawingBuffer[0]}x${p.drawingBuffer[1]} (${p.megapixels.toFixed(2)} MP) dpr ${p.pixelRatio.toFixed(2)}`,
  ];
  return lines.join('\n');
}

export class PerfHud {
  readonly element: HTMLDivElement;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly source: () => PerfReport | null,
    parent: HTMLElement = document.body,
    intervalMs = 500,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'ganitha-perf-hud';
    this.element.setAttribute('aria-hidden', 'true');
    this.element.style.cssText = STYLE;
    parent.appendChild(this.element);
    this.timer = setInterval(() => this.refresh(), intervalMs);
    this.refresh();
  }

  refresh(): void {
    const p = this.source();
    this.element.textContent = p ? formatPerf(p) : 'gfx: no context';
  }

  dispose(): void {
    clearInterval(this.timer);
    this.element.remove();
  }
}
