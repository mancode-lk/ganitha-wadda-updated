// Home (DESIGN §17.5): the live MenuScene diorama of the next level's world fills the screen behind
// this layer; on top sit the 3D gold-and-teal logo (Cycles render, public/ui/logo.webp, with the
// layered SVG as its fallback), the five worlds, the big gold PLAY pill with a shine sweep, and the
// crew link. The free band between the world chips and the Play button is reported to the stage so
// the runner is framed inside it at every phone size. The old cream gradients and leaf corners are gone.
import { useEffect, useRef, useState } from 'react';
import { ZONES } from '../../data/levels';
import { ZONE_ACCENTS } from '../../data/runners';
import type { Translate } from '../../data/i18n';
import { GameButton, IconButton } from '../components';
import { ArrowRightIcon, GearIcon, PlayIcon } from '../icons';

/** My Journey: a winding path between two flags. */
export const JourneyIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M5 20c0-4 6-3 7-7s-5-4-3-8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="1 3.6" />
    <path d="M5 21v-6l4 1.5L5 18" fill="#ffc94a" stroke="#ffc94a" strokeWidth="1.4" strokeLinejoin="round" />
    <path d="M15 9V3l4 1.5L15 6" fill="#ffc94a" stroke="#ffc94a" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);

/** The layered SVG word mark: the fallback of the rendered logo, and the logo on very old WebViews. */
function LogoSvg() {
  return (
    <svg viewBox="0 0 360 230" aria-hidden="true">
      {(
        [
          ['GANITHA', 92, 88, '#ffd140', ['#bb741c', '#eda12a'], -2],
          ['RUN', 205, 120, '#14d0c4', ['#00767a', '#00a09a'], 0],
        ] as const
      ).map(([word, y, size, fill, depth, spacing]) => (
        <g key={word} fontSize={size} fontWeight={700} textAnchor="middle" letterSpacing={spacing}>
          {/* Navy outline around the face and its extruded depth, then depth bands, then the face. */}
          {[y + 8, y].map((ty) => (
            <text key={ty} x="180" y={ty} fill="#0a2a3c" stroke="#0a2a3c" strokeWidth="12" strokeLinejoin="round">
              {word}
            </text>
          ))}
          <text x="180" y={y + 8} fill={depth[0]}>
            {word}
          </text>
          <text x="180" y={y + 4} fill={depth[1]}>
            {word}
          </text>
          <text x="180" y={y} fill={fill}>
            {word}
          </text>
        </g>
      ))}
    </svg>
  );
}

function Logo() {
  const [failed, setFailed] = useState(false);
  return (
    <h1 className="logo" aria-label="Ganitha Run">
      {failed ? <LogoSvg /> : <img src="./ui/logo.webp" alt="" aria-hidden="true" draggable={false} onError={() => setFailed(true)} />}
    </h1>
  );
}

export function Home({
  t,
  hasProgress,
  nextLevel,
  ready,
  onPlay,
  onCrew,
  onSettings,
  onJourney,
  onBand,
  onExit,
}: {
  t: Translate;
  hasProgress: boolean;
  nextLevel: number;
  ready: boolean;
  onPlay: () => void;
  onCrew: () => void;
  onSettings: () => void;
  /** FEATURES: opens My Journey. */
  onJourney?: () => void;
  /** The free band between the chips and the Play button (viewport rect), for framing the runner; null on unmount. */
  onBand?: (band: DOMRect | null) => void;
  /** Embedded edition returns to the learning app without changing game progress. */
  onExit?: () => void;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const spacer = spacerRef.current;
    const section = sectionRef.current;
    if (!onBand || !spacer || !section) return;
    const report = (): void => onBand(spacer.getBoundingClientRect());
    report();
    // Fonts, the safe areas and rotation all move the band: report again whenever the layout changes.
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(report) : null;
    observer?.observe(spacer);
    observer?.observe(section);
    window.addEventListener('resize', report);
    void document.fonts?.ready.then(report);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', report);
      onBand(null);
    };
  }, [onBand]);
  return (
    <section className="screen home has-stage" ref={sectionRef}>
      <i className="scrim top" aria-hidden="true" />
      <i className="scrim bottom" aria-hidden="true" />
      <div className="eyebrow">{t('home_eyebrow', 'YOUR ADVENTURE STARTS HERE')}</div>
      <Logo />
      <p className="tagline">{t('app_subtitle', 'A little adventure. A lot of learning.')}</p>
      <div className="chips" aria-label={t('home_worlds', 'Five worlds to explore')}>
        {ZONES.map((z) => (
          <span className="chip" key={z}>
            <i style={{ background: ZONE_ACCENTS[z] }} />
            {t(`zone_${z}`, z.toUpperCase())}
          </span>
        ))}
      </div>
      <div className="home-spacer" ref={spacerRef} />
      <div className="home-actions">
        <GameButton tone="gold" className="play-btn" icon={<PlayIcon size={30} />} onClick={onPlay} disabled={!ready}>
          {!ready ? t('loading_short', 'Loading…') : hasProgress ? t('continue_btn', 'Continue') : t('play_btn', 'Play')}
        </GameButton>
        <div className="home-links">
          {onExit && <button className="link-btn" onClick={onExit}>{t('back_to_app', 'Back to app')}</button>}
          <button className="link-btn" onClick={onCrew} aria-label={t('choose_runner_title', 'Choose your runner')}>
            {t('choose_runner_title', 'Choose your runner')}
            <ArrowRightIcon size={15} />
          </button>
          {onJourney && (
            <button className="link-btn journey-btn" onClick={onJourney} aria-label={t('journey_btn', 'My Journey')}>
              <JourneyIcon size={18} />
              {t('journey_btn', 'My Journey')}
            </button>
          )}
        </div>
        <div className="hint-line">
          {hasProgress ? t('home_next', 'Your next adventure: Level {n}', { n: nextLevel }) : t('home_first', '50 little adventures are waiting for you!')}
        </div>
      </div>
      <IconButton label={t('settings_btn', 'Settings')} className="corner-btn" onClick={onSettings}>
        <GearIcon size={22} />
      </IconButton>
    </section>
  );
}
