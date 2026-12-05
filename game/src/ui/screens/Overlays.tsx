// Modal overlays, Glass & Gold (DESIGN §17.5): the level intro title card (world, time of day),
// pause, the results sheet (a bottom glass sheet over the live celebration, star burst, count-up)
// and settings (Graphics §4.5, Reduce motion, Colour assist, Answer helper, credits).
import { useEffect, useState, type ReactNode } from 'react';
import type { Level } from '../../data/levels';
import type { Translate, Language } from '../../data/i18n';
import { LANGUAGES, emphasisParts } from '../../data/i18n';
import type { Progress } from '../../data/progress';
import { ZONE_ACCENTS, ZONE_TIME_OF_DAY } from '../../data/runners';
import type { RunResult } from '../../game/RunScene';
import type { GraphicsPreference } from '../../game/gfx/Quality';
import type { AnswerHelper } from '../../game/settings';
import { GameButton, Modal, StarsRow, Toggle } from '../components';
import {
  ArrowRightIcon,
  BackIcon,
  GearIcon,
  GlobeIcon,
  MapIcon,
  MusicIcon,
  PauseIcon,
  PlayIcon,
  ReplayIcon,
  SoundIcon,
  VibrateIcon,
} from '../icons';
import { Sprite } from '../sprites';

/** Counts up from 0 to `to` over `ms` (one React update per frame for under a second, menus only). */
function useCountUp(to: number, ms: number, instant: boolean): number {
  const [v, setV] = useState(instant ? to : 0);
  useEffect(() => {
    if (instant || to <= 0) {
      setV(to);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number): void => {
      const k = Math.min(1, (now - t0) / ms);
      setV(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, instant]);
  return v;
}

export function LevelIntro({
  t,
  level,
  bestStars,
  onStart,
  onClose,
}: {
  t: Translate;
  level: Level;
  bestStars: number;
  onStart: () => void;
  onClose: () => void;
}) {
  const inWorld = ((level.number - 1) % 10) + 1;
  const slot = inWorld >= 8 ? 'finale' : 'main';
  const tod = ZONE_TIME_OF_DAY[level.zone][slot];
  return (
    <Modal className={`intro ${slot}`} label={`${t('level', 'Level')} ${level.number}`} onClose={onClose} style={{ ['--accent' as string]: ZONE_ACCENTS[level.zone] }}>
      <div className="title-card" aria-hidden="true">
        <i className="title-sun" />
        <i className="title-hills" />
      </div>
      <span className="world-kicker">
        <i style={{ background: ZONE_ACCENTS[level.zone] }} />
        {t(`zone_${level.zone}`, level.zone.toUpperCase())} · {t(`tod_${tod.toLowerCase().replace(/\s+/g, '_')}`, tod)}
      </span>
      <div className="intro-signs">
        <span className="plank">
          {t('level', 'Level')} <b>{level.number}</b>
        </span>
        <span className="topic">{t(`topic_${level.topic}`, level.topic)}</span>
        <span className="meta">
          {level.questionCount} {t('questions_label', 'Questions')}
          {level.timeLimit > 0 ? ` · ${level.timeLimit}${t('seconds_short', 's')}` : ''}
        </span>
        <StarsRow value={bestStars} label={t('j_world_stars', undefined, { n: bestStars, total: 3 })} />
      </div>
      <div className="instructions">
        <strong>{t('intro_find', 'Find the answer. Choose your lane.')}</strong>
        <span>{t('intro_jump', 'Jump barriers. Collect coins. Keep learning!')}</span>
        <div className="gesture-row">
          <span>{t('intro_swipe_move', '← → Swipe to move')}</span>
          <span>{t('intro_swipe_jump', '↑ Swipe up to jump')}</span>
        </div>
      </div>
      <GameButton className="wide" icon={<PlayIcon size={26} />} onClick={onStart}>
        {t('start_run', 'START RUN!')}
      </GameButton>
    </Modal>
  );
}

export function PauseMenu({
  t,
  onResume,
  onRestart,
  onMap,
}: {
  t: Translate;
  onResume: () => void;
  onRestart: () => void;
  onMap: () => void;
}) {
  return (
    <Modal className="pause" label={t('pause_title', 'Game Paused')} onBack={onResume}>
      <span className="pause-badge" aria-hidden="true">
        <PauseIcon size={38} />
      </span>
      <h2>{t('pause_title', 'Game Paused')}</h2>
      <p>{t('pause_sub', 'Your adventure will be right here.')}</p>
      <GameButton className="wide" icon={<PlayIcon size={24} />} onClick={onResume}>
        {t('resume', 'Resume')}
      </GameButton>
      <GameButton className="wide" tone="cream" icon={<ReplayIcon size={22} />} onClick={onRestart}>
        {t('replay', 'Replay')}
      </GameButton>
      <GameButton className="wide" tone="gold" icon={<MapIcon size={22} />} onClick={onMap}>
        {t('back_to_map', 'Level Map')}
      </GameButton>
    </Modal>
  );
}

export function Results({
  t,
  result,
  isLastLevel,
  onNext,
  onRetry,
  onMap,
  reduceMotion,
}: {
  t: Translate;
  /** Reduce motion: the numbers appear at once (no count-up, no burst). */
  reduceMotion?: boolean;
  result: RunResult;
  isLastLevel: boolean;
  onNext: () => void;
  onRetry: () => void;
  onMap: () => void;
}) {
  const win = result.success;
  const instant = !!reduceMotion;
  const score = useCountUp(result.score, 900, instant);
  const coins = useCountUp(result.coins, 700, instant);
  return (
    <Modal className={`result sheet ${win ? 'win' : 'retry'}`} label={(win ? t('res_win', 'Well *done!*') : t('res_retry', 'Let’s *try again!*')).replace(/\*/g, '')} onBack={onMap} low>
      <i className="sheet-grip" aria-hidden="true" />
      <div className="ribbon">
        {emphasisParts(win ? t('res_win', 'Well *done!*') : t('res_retry', 'Let’s *try again!*')).map((p, i) => (p.em ? <em key={i}>{p.text}</em> : <span key={i}>{p.text}</span>))}
      </div>
      {win && (
        <div className="star-burst">
          <i className="burst" aria-hidden="true" />
          <StarsRow value={result.stars} label={t('j_world_stars', undefined, { n: result.stars, total: 3 })} size={58} />
        </div>
      )}
      <p>
        {win
          ? t(`complete_msg_${Math.max(1, result.stars)}`, 'Look how far you’ve come!')
          : t('failed_msg', 'Every try helps you learn.')}
      </p>
      <div className="result-stats">
        <div>
          <Sprite name="trophy" size={34} />
          <span>
            <small>{t('score', 'Score')}</small>
            <b>{score.toLocaleString()}</b>
          </span>
        </div>
        <div>
          <Sprite name="coin" size={32} />
          <span>
            <small>{t('coins', 'Coins')}</small>
            <b>+{coins}</b>
          </span>
        </div>
      </div>
      {result.review.length > 0 && (
        <details className="review">
          <summary>{t('res_learn', 'Let’s learn together · {n}', { n: result.review.length })}</summary>
          <ul>
            {result.review.map((r, i) => (
              <li key={i}>
                {r.prompt} <b>{r.answer}</b>
              </li>
            ))}
          </ul>
        </details>
      )}
      {win ? (
        <GameButton className="wide" icon={<ArrowRightIcon size={24} />} onClick={onNext}>
          {isLastLevel ? t('res_complete', 'Adventure complete!') : t('next_level', 'Next Level')}
        </GameButton>
      ) : (
        <GameButton className="wide" tone="coral" icon={<ReplayIcon size={24} />} onClick={onRetry}>
          {t('try_again', 'Try Again')}
        </GameButton>
      )}
      <div className="btn-row">
        <GameButton className="small" tone="gold" icon={<MapIcon size={20} />} onClick={onMap}>
          {t('back_to_map', 'Level Map')}
        </GameButton>
        {win && (
          <GameButton className="small" tone="cream" icon={<ReplayIcon size={20} />} onClick={onRetry}>
            {t('replay', 'Replay')}
          </GameButton>
        )}
      </div>
    </Modal>
  );
}

const MotionIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M3 12h4l2-5 4 10 2-5h6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const AssistIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3a9 9 0 0 0 0 18Z" fill="#4aa8ff" />
    <path d="M12 3a9 9 0 0 1 0 18Z" fill="#ff9f1a" />
  </svg>
);

export function Settings({
  t,
  progress,
  onChange,
  onClose,
}: {
  t: Translate;
  progress: Progress;
  onChange: (patch: Partial<Progress>) => void;
  onClose: () => void;
}) {
  const row = (icon: ReactNode, label: string, on: boolean, key: 'sound' | 'music' | 'haptics' | 'reduceMotion' | 'colorAssist', hint?: string) => (
    <button className="setting-row" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange({ [key]: !on })}>
      {icon}
      <span className="label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <Toggle on={on} />
    </button>
  );
  const graphics: Array<[GraphicsPreference, string, string]> = [
    ['auto', t('gfx_auto', 'Auto'), t('gfx_auto_hint', 'Best for this phone')],
    ['battery', t('gfx_battery', 'Battery saver'), t('gfx_battery_hint', 'Longest play, 30 fps')],
    ['balanced', t('gfx_balanced', 'Balanced'), t('gfx_balanced_hint', 'Smooth and pretty')],
    ['beautiful', t('gfx_beautiful', 'Beautiful'), t('gfx_beautiful_hint', 'Glowing light, soft shadows')],
    ['ultra', t('gfx_ultra', 'Ultra'), t('gfx_ultra_hint', 'Everything on')],
  ];
  const helpers: Array<[AnswerHelper, string, string]> = [
    ['auto', t('helper_auto', 'Auto'), t('helper_auto_hint', 'Levels 1-20')],
    ['on', t('helper_on', 'On'), t('helper_on_hint', 'Always')],
    ['off', t('helper_off', 'Off'), t('helper_off_hint', 'Never')],
  ];
  return (
    <Modal className="settings" label={t('settings_btn', 'Settings')} onClose={onClose}>
      <div className="settings-head">
        <GearIcon size={34} />
        <h2>{t('settings_btn', 'Settings')}</h2>
      </div>
      <div className="settings-body">
        {row(<SoundIcon size={24} />, t('sound_fx', 'Sound'), progress.sound, 'sound')}
        {row(<MusicIcon size={24} />, t('music', 'Music'), progress.music, 'music')}
        {row(<VibrateIcon size={24} />, t('vibration', 'Vibration'), progress.haptics, 'haptics')}
        <h3>
          <GlobeIcon size={20} /> {t('language', 'Language')}
        </h3>
        <div className="choice-row">
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              className={`choice ${progress.language === l.code ? 'active' : ''}`}
              aria-pressed={progress.language === l.code}
              onClick={() => onChange({ language: l.code as Language })}
            >
              {l.label}
            </button>
          ))}
        </div>
        <h3>{t('your_pace', 'Your pace')}</h3>
        <div className="choice-row two">
          <button
            className={`choice ${progress.pace === 'explorer' ? 'active' : ''}`}
            aria-pressed={progress.pace === 'explorer'}
            aria-label={`${t('pace_explorer', 'Explorer')}: ${t('pace_explorer_hint', 'A little more thinking time')}`}
            onClick={() => onChange({ pace: 'explorer' })}
          >
            {t('pace_explorer', 'Explorer')}
            <small>{t('pace_explorer_hint', 'A little more thinking time')}</small>
          </button>
          <button
            className={`choice ${progress.pace === 'runner' ? 'active' : ''}`}
            aria-pressed={progress.pace === 'runner'}
            aria-label={`${t('pace_runner', 'Runner')}: ${t('pace_runner_hint', 'Ready for a faster adventure')}`}
            onClick={() => onChange({ pace: 'runner' })}
          >
            {t('pace_runner', 'Runner')}
            <small>{t('pace_runner_hint', 'Ready for a faster adventure')}</small>
          </button>
        </div>
        <h3>
          <Sprite name="star" size={20} /> {t('graphics', 'Graphics')}
        </h3>
        <div className="choice-grid" role="radiogroup" aria-label={t('graphics', 'Graphics')}>
          {graphics.map(([id, label, hint]) => (
            <button
              key={id}
              role="radio"
              aria-checked={progress.graphics === id}
              aria-label={`${label}: ${hint}`}
              className={`choice ${progress.graphics === id ? 'active' : ''}`}
              onClick={() => onChange({ graphics: id })}
            >
              {label}
              <small>{hint}</small>
            </button>
          ))}
        </div>
        <span className="note left">{t('gfx_note', 'A new choice starts with your next level.')}</span>
        {row(<MotionIcon />, t('reduce_motion', 'Reduce motion'), progress.reduceMotion, 'reduceMotion', t('reduce_motion_hint', 'No camera swoops or shakes'))}
        {row(<AssistIcon />, t('colour_assist', 'Colour assist'), progress.colorAssist, 'colorAssist', t('colour_assist_hint', 'Blue for right, orange for wrong'))}
        <h3>{t('answer_helper', 'Answer helper')}</h3>
        <div className="choice-row" role="radiogroup" aria-label={t('answer_helper', 'Answer helper')}>
          {helpers.map(([id, label, hint]) => (
            <button
              key={id}
              role="radio"
              aria-checked={progress.answerHelper === id}
              aria-label={`${t('answer_helper', 'Answer helper')} ${label}: ${hint}`}
              className={`choice ${progress.answerHelper === id ? 'active' : ''}`}
              onClick={() => onChange({ answerHelper: id })}
            >
              {label}
              <small>{hint}</small>
            </button>
          ))}
        </div>
        <details className="credits">
          <summary>{t('credits', 'Credits')}</summary>
          <ul>
            <li>
              {t('credit_textures', 'Textures, skies and plants:')} <b>Poly Haven</b> &amp; <b>ambientCG</b> (CC0)
            </li>
            <li>
              {t('credit_font', 'Font:')} <b>Fredoka</b> (SIL Open Font License)
            </li>
            <li>
              {(() => {
                const [before, after = ''] = t('credit_hair', 'Navi’s hair is adapted from “Cartoon boy” by {who}, Sketchfab, CC Attribution').split('{who}');
                return (
                  <>
                    {before}
                    <b>Kien Hoang (@kienhh)</b>
                    {after}
                  </>
                );
              })()}
            </li>
          </ul>
        </details>
        <span className="note">{t('progress_note', 'Progress stays on this device.')}</span>
        <GameButton tone="navy" className="wide" icon={<BackIcon size={22} />} onClick={onClose}>
          {t('back_btn', 'Back')}
        </GameButton>
      </div>
    </Modal>
  );
}
