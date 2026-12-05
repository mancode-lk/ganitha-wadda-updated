// My Journey (FEATURES), Glass & Gold (DESIGN §17): reached from Home. Everything comes from the
// saved progress (data/journey.ts): levels completed, stars and best score per world, coins, the
// questions answered and the right answers per operation (+, −, ×, ÷), and badges. The 3D stage is
// stopped behind it (like the map), so the screen costs no GPU time; no backdrop-filter, no CSS
// filter, transform/opacity animations only (§17.4).
import { useMemo, type ReactNode } from 'react';
import type { Level } from '../../data/levels';
import type { Translate } from '../../data/i18n';
import type { Progress } from '../../data/progress';
import { journeySummary, type Badge } from '../../data/journey';
import { ZONE_ACCENTS } from '../../data/runners';
import type { MathOp } from '../../game/run/sim';
import { IconButton, useBackButton } from '../components';
import { BackIcon, CheckIcon, CoinShape, StarShape } from '../icons';
import { Sprite } from '../sprites';
import { BookGlyph, ShieldGlyph } from './RunHud';

const OP_SIGN: Record<MathOp, string> = { add: '+', sub: '−', mul: '×', div: '÷' };

function BadgeIcon({ badge }: { badge: Badge }): ReactNode {
  switch (badge.id) {
    case 'first':
      return <b className="badge-sign">1</b>;
    case 'stars30':
    case 'stars90':
    case 'stars150':
    case 'perfect':
      return <StarShape size={26} />;
    case 'coins500':
      return <CoinShape size={26} />;
    case 'shield':
      return <ShieldGlyph size={26} />;
    case 'book5':
      return <BookGlyph size={26} />;
    case 'maths100':
      return <b className="badge-sign">+×</b>;
    case 'streak5':
      return <b className="badge-sign">5</b>;
    default:
      return <i className="badge-world" style={{ background: badge.zone ? ZONE_ACCENTS[badge.zone] : undefined }} />;
  }
}

export function Journey({ t, levels, progress, onBack }: { t: Translate; levels: Level[]; progress: Progress; onBack: () => void }) {
  useBackButton(onBack);
  const s = useMemo(() => journeySummary(progress, levels), [progress, levels]);
  const worldName = (zone: string): string => t(`world_${zone}`, zone);
  const badgeName = (b: Badge): string => (b.zone ? t('badge_world', '{world} hero', { world: worldName(b.zone) }) : t(`badge_${b.id}`));
  const badgeDesc = (b: Badge): string => (b.zone ? t('badge_world_desc', 'Finish all 10 levels of {world}', { world: worldName(b.zone) }) : t(`badge_${b.id}_desc`));
  const earned = s.badges.filter((b) => b.earned).length;
  return (
    <section className="screen journey-screen">
      <div className="topbar">
        <IconButton label={t('back_btn', 'Back')} onClick={onBack}>
          <BackIcon size={22} />
        </IconButton>
        <span className="tiny-label">{t('journey_title', 'My Journey')}</span>
        <span className="topbar-spacer" aria-hidden="true" />
      </div>
      <div className="journey-scroll">
        <header className="journey-head">
          <h2>{t('journey_title', 'My Journey')}</h2>
          <p>{t('journey_sub', 'Look how far you’ve come!')}</p>
        </header>

        <div className="j-summary glass">
          <div>
            <Sprite name="medallion" size={30} />
            <b>
              {s.levelsDone}
              <small>/{s.levelsTotal}</small>
            </b>
            <span>{t('j_levels', 'Levels')}</span>
          </div>
          <div>
            <Sprite name="star" size={30} />
            <b>
              {s.stars}
              <small>/{s.maxStars}</small>
            </b>
            <span>{t('j_stars', 'Stars')}</span>
          </div>
          <div>
            <Sprite name="coin" size={30} />
            <b>{s.coins.toLocaleString()}</b>
            <span>{t('j_coins', 'Coins')}</span>
          </div>
        </div>

        <div className="j-worlds">
          {s.worlds.map((w) => (
            <div className="j-world glass" key={w.zone} style={{ ['--accent' as string]: ZONE_ACCENTS[w.zone] }}>
              <div className="j-world-head">
                <i className="j-dot" aria-hidden="true" />
                <strong>{worldName(w.zone)}</strong>
                <span className="j-world-stars">
                  <StarShape size={16} />
                  {t('j_world_stars', '{n} / {total} stars', { n: w.stars, total: w.maxStars })}
                </span>
              </div>
              <div className="j-bar" aria-hidden="true">
                <i style={{ transform: `scaleX(${w.levels ? w.completed / w.levels : 0})` }} />
              </div>
              <div className="j-world-foot">
                <span>{t('j_levels_done', '{n} of {total} levels', { n: w.completed, total: w.levels })}</span>
                <span>
                  {t('j_best', 'Best score')}: <b>{w.bestScore ? w.bestScore.toLocaleString() : '–'}</b>
                </span>
              </div>
            </div>
          ))}
        </div>

        <h3 className="j-section">{t('j_maths', 'My maths')}</h3>
        <div className="j-maths glass">
          {s.questions > 0 ? (
            <>
              <div className="j-maths-top">
                <div>
                  <b>{s.questions}</b>
                  <span>{t('j_answered', 'Questions answered')}</span>
                </div>
                <div>
                  <b>{s.accuracy ?? 0}%</b>
                  <span>{t('j_accuracy', 'Right answers')}</span>
                </div>
                <div>
                  <b>{s.bestCombo}</b>
                  <span>{t('j_best_combo', 'Best streak')}</span>
                </div>
              </div>
              <ul className="j-ops">
                {s.ops.map((o) => (
                  <li key={o.op} className={o.asked ? '' : 'empty'}>
                    <span className="j-op-sign" aria-hidden="true">
                      {OP_SIGN[o.op]}
                    </span>
                    <span className="j-op-name">{t(`op_${o.op}`)}</span>
                    <span className="j-bar small" aria-hidden="true">
                      <i style={{ transform: `scaleX(${(o.percent ?? 0) / 100})` }} />
                    </span>
                    <span className="j-op-pct">{o.percent === null ? '–' : `${o.percent}%`}</span>
                    <small className="j-op-count">
                      {o.correct}/{o.asked}
                    </small>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="j-empty">{t('j_no_stats', 'Finish a level to see your maths here!')}</p>
          )}
        </div>

        <h3 className="j-section">
          {t('j_badges', 'Badges')} <small>
            {earned}/{s.badges.length}
          </small>
        </h3>
        <div className="j-badges">
          {s.badges.map((b) => (
            <div key={b.id} className={`j-badge ${b.earned ? 'earned' : 'locked'}`}>
              <span className="j-medal">
                <BadgeIcon badge={b} />
                {b.earned && (
                  <i className="j-tick" aria-hidden="true">
                    <CheckIcon size={10} />
                  </i>
                )}
              </span>
              <strong>{badgeName(b)}</strong>
              <small>{badgeDesc(b)}</small>
              {!b.earned && (
                <span className="j-bar tiny" aria-label={t('j_locked', 'Not yet')}>
                  <i style={{ transform: `scaleX(${b.progress})` }} />
                </span>
              )}
            </div>
          ))}
        </div>
        <span className="note">{t('progress_note', 'Progress stays on this device.')}</span>
      </div>
    </section>
  );
}
