// Map (DESIGN §17.5): one tall postcard band per world, bottom to top, with the level medallions on
// a glowing trail. The postcards are gradient paintings for now; WP14's photo mode
// (scripts/photo-mode.mjs) captures in-engine postcards and lists them in public/ui/postcards/index.json
// ({"postcards": {"jungle": "jungle.webp", ...}}), and a listed one is laid over its painting.
// Locked levels look frosted (gradients and a 1 px highlight, no filters). The 3D stage is stopped.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ZONES, type Level, type Zone } from '../../data/levels';
import { ZONE_ACCENTS, runnerInfo } from '../../data/runners';
import type { Translate } from '../../data/i18n';
import type { Progress } from '../../data/progress';
import { totalStars } from '../../data/progress';
import { IconButton, StarsRow, useBackButton } from '../components';
import { CoinCounter } from '../hud/CoinCounter';
import { GearIcon, HomeIcon, LockIcon, PlayIcon, StarShape } from '../icons';
import { Sprite } from '../sprites';

const STEP = 108;
const BAND = 1080;

/** Folder names of public/worlds and of the postcards. */
const ZONE_FOLDER: Record<Zone, string> = { Jungle: 'jungle', Beach: 'beach', City: 'city', 'Tea Hills': 'tea-hills', Space: 'space' };

/** Postcard paintings: sky, haze band and two silhouette layers per world (CSS gradients only). */
const POSTCARD: Record<Zone, string> = {
  Jungle:
    'radial-gradient(120% 40% at 50% 100%, #0d3a22 0 55%, transparent 56%), radial-gradient(90% 30% at 15% 82%, #145232 0 60%, transparent 61%), radial-gradient(90% 32% at 90% 78%, #1b6a3d 0 60%, transparent 61%), radial-gradient(80% 20% at 70% 18%, #fff4d6aa, transparent 70%), linear-gradient(#3f9fd1, #9fd6c8 55%, #d9efc8)',
  Beach:
    'radial-gradient(130% 30% at 50% 102%, #e9c98b 0 55%, transparent 56%), linear-gradient(transparent 52%, #1797b8 52% 70%, transparent 70%), radial-gradient(60% 14% at 80% 52%, #ffd59a, transparent 70%), linear-gradient(#2f8fd0, #8fd3ea 45%, #ffe2b0)',
  City:
    'repeating-linear-gradient(90deg, #ff9f6e 0 34px, #ffbf86 34px 48px, transparent 48px 74px, #f07c55 74px 104px, transparent 104px 130px), linear-gradient(transparent 0 58%, #0000 58%), linear-gradient(#2a6db0, #f7a96c 62%, #ffd7a6)',
  'Tea Hills':
    'repeating-radial-gradient(160% 60% at 50% 120%, #2f6f3a 0 18px, #5f9f45 18px 34px), linear-gradient(#7fb6c9, #cfe3c9 55%, #e8efd6)',
  Space:
    'radial-gradient(2px 2px at 20% 30%, #fff 50%, transparent 51%), radial-gradient(2px 2px at 70% 12%, #fff 50%, transparent 51%), radial-gradient(1.5px 1.5px at 40% 70%, #fff 50%, transparent 51%), radial-gradient(2px 2px at 85% 55%, #fff 50%, transparent 51%), radial-gradient(40% 18% at 78% 20%, #a884ff66, transparent 70%), radial-gradient(130% 36% at 50% 104%, #2a2160 0 55%, transparent 56%), linear-gradient(#070a22, #241a5c 60%, #4a2f86)',
};

/** Captured postcards (WP14), from public/ui/postcards/index.json; empty until they exist. */
function usePostcards(): Partial<Record<string, string>> {
  const [cards, setCards] = useState<Partial<Record<string, string>>>({});
  useEffect(() => {
    let live = true;
    fetch('./ui/postcards/index.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { postcards?: Record<string, string> } | null) => {
        if (live && j?.postcards) setCards(j.postcards);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return cards;
}

/** One world's postcard band background. */
function ZoneArt({ zone, photo }: { zone: Zone; photo?: string }) {
  return (
    <div className="postcard" style={{ background: POSTCARD[zone] }} aria-hidden="true">
      {photo && <img src={`./ui/postcards/${photo}`} alt="" draggable={false} decoding="async" loading="lazy" />}
      <i className="postcard-shade" />
    </div>
  );
}

export function MapScreen({
  t,
  levels,
  progress,
  currentLevel,
  onHome,
  onCrew,
  onSettings,
  onOpenLevel,
}: {
  t: Translate;
  levels: Level[];
  progress: Progress;
  currentLevel: number;
  onHome: () => void;
  onCrew: () => void;
  onSettings: () => void;
  onOpenLevel: (level: Level) => void;
}) {
  useBackButton(onHome);
  const scroller = useRef<HTMLDivElement>(null);
  const H = levels.length * STEP + 220;
  const points = useMemo(() => levels.map((_, i) => ({ x: 50 + Math.sin(i * 0.83) * 26, y: H - 155 - i * STEP })), [levels, H]);
  const path = useMemo(() => {
    if (!points.length) return '';
    let d = `M ${points[0].x * 6} ${points[0].y}`;
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1];
      const c = points[i];
      const my = (p.y + c.y) / 2;
      d += ` C ${p.x * 6} ${my}, ${c.x * 6} ${my}, ${c.x * 6} ${c.y}`;
    }
    return d;
  }, [points]);
  const runner = runnerInfo(progress.runner);
  const postcards = usePostcards();

  useLayoutEffect(() => {
    const el = scroller.current;
    const i = levels.findIndex((l) => l.number === currentLevel);
    if (el && i >= 0) el.scrollTop = Math.max(0, points[i].y - el.clientHeight / 2);
  }, [currentLevel, levels, points]);

  return (
    <section className="screen map">
      <div className="map-scroll" ref={scroller}>
        <div className="map-canvas" style={{ height: H }}>
          {ZONES.map((zone, i) => (
            <div key={zone} className="zone-band" style={{ top: H - 220 - (i + 1) * BAND, height: i === 0 ? 1320 : 1200, ['--accent' as string]: ZONE_ACCENTS[zone] }}>
              <ZoneArt zone={zone} photo={postcards[ZONE_FOLDER[zone]]} />
              <div className="zone-sign" style={{ top: 110 }}>
                <i style={{ background: ZONE_ACCENTS[zone] }} aria-hidden="true" />
                {t(`zone_${zone}`, zone.toUpperCase())}
                <small>{t('map_levels_range', 'Levels {a}–{b}', { a: i * 10 + 1, b: i * 10 + 10 })}</small>
              </div>
            </div>
          ))}
          <svg className="map-path" viewBox={`0 0 600 ${H}`} preserveAspectRatio="none" aria-hidden="true">
            <path d={path} stroke="#0a1626" strokeOpacity="0.55" strokeWidth="40" fill="none" />
            <path d={path} stroke="#ffe7a3" strokeOpacity="0.35" strokeWidth="18" fill="none" />
            <path d={path} stroke="#ffc94a" strokeWidth="6" strokeDasharray="1 16" strokeLinecap="round" fill="none" />
          </svg>
          {levels.map((level, i) => {
            const stars = progress.stars[level.number] ?? 0;
            const locked = level.number > currentLevel;
            const state = locked ? 'locked' : level.number === currentLevel ? 'current' : stars > 0 ? 'completed' : 'current';
            return (
              <div key={level.id} className="node" style={{ left: `${points[i].x}%`, top: points[i].y }}>
                {level.number === currentLevel && (
                  <>
                    <span className="you-are-here">{t('map_lets_go', "Let's go!")}</span>
                    <span className="avatar" style={{ background: runner.color }}>
                      {runner.name[0]}
                    </span>
                  </>
                )}
                <button
                  className={`node-btn medallion ${state}`}
                  disabled={locked}
                  aria-label={[`${t('level', 'Level')} ${level.number}`, locked ? t('j_locked') : stars ? t('j_world_stars', undefined, { n: stars, total: 3 }) : null].filter(Boolean).join(', ')}
                  onClick={() => onOpenLevel(level)}
                >
                  {!locked && <Sprite name="medallion" size={66} className="medal" />}
                  <span className="num">{locked ? <LockIcon size={24} /> : level.number}</span>
                </button>
                {stars > 0 && <StarsRow label={t('j_world_stars', undefined, { n: stars, total: 3 })} value={stars} size={20} />}
              </div>
            );
          })}
        </div>
      </div>
      <div className="map-header">
        <IconButton label={t('home_btn', 'Home')} onClick={onHome}>
          <HomeIcon size={22} />
        </IconButton>
        <span className="pill navy">
          {t('level', 'Level')} <b>{currentLevel}</b>
        </span>
        <CoinCounter value={progress.coins} label={t('a11y_coins', undefined, { n: progress.coins })} />
        <IconButton label={t('settings_btn', 'Settings')} onClick={onSettings}>
          <GearIcon size={22} />
        </IconButton>
      </div>
      <div className="map-footer">
        <button className="footer-btn" onClick={onCrew} aria-label={t('your_crew', 'Your crew')}>
          {t('your_crew', 'Your crew')}
        </button>
        <span className="total">
          <StarShape size={22} />
          {totalStars(progress)}
          <small>/ {levels.length * 3}</small>
        </span>
        <button
          className="footer-btn play"
          aria-label={`${t('play_btn', 'Play')} · ${t('level', 'Level')} ${currentLevel}`}
          onClick={() => {
            const level = levels.find((l) => l.number === currentLevel);
            if (level) onOpenLevel(level);
          }}
        >
          <PlayIcon size={16} /> {t('play_btn', 'Play')}
        </button>
      </div>
    </section>
  );
}
