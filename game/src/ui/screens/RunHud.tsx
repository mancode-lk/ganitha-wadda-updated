// The in-run overlay, HUD v2 "Glass & Gold" (DESIGN §17.3-17.4): heart gems and the level chip
// top-left, the rolling coin counter and the glass pause button top-right, the question card
// (kicker, equation, answer chips, timer bar; feedback reuses it) top-centre with the journey bar
// under it, a combo badge, huge countdown numerals with a light streak, a 2.39:1 letterbox during
// the intro shot, and the swipe hint. The bottom of the screen stays clear for swipes.
// Performance (§17.4): no backdrop-filter and no CSS filter anywhere in here, transform/opacity
// animations only, <= 80 DOM nodes and <= 12 animated, `contain: layout paint style` on the root,
// and memoised parts, so a HUD emit (<= 10/s for continuous values) re-renders only what changed.
// The whole screen receives swipes (wired by the parent through `surfaceRef`).
import { memo, type Ref } from 'react';
import type { Translate } from '../../data/i18n';
import type { Feedback, HudState, PowerFeedback } from '../../game/RunScene';
import { IconButton } from '../components';
import { CompanionFace } from '../companionFace';
import { PauseIcon } from '../icons';
import { CoinCounter } from '../hud/CoinCounter';
import { HeartGems } from '../hud/HeartGems';
import { JourneyBar } from '../hud/JourneyBar';
import { QuestionCard, type CardFeedback } from '../hud/QuestionCard';
import { ScreenImpact } from '../hud/ScreenImpact';
import { TurboWind } from '../hud/TurboFeedback';
import '../hud/cinematic.css';

/** The Shield power-up glyph (periwinkle heater shield with a white plus). */
export const ShieldGlyph = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 2.6 20 5.4c0 7.2-2.9 12.4-8 16-5.1-3.6-8-8.8-8-16L12 2.6Z" fill="#8ea2ff" stroke="#ffffff" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M12 8v7.4M8.3 11.7h7.4" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
);

/** The Maths Book power-up glyph (an open magenta book with + and -). */
export const BookGlyph = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M2.5 5.5c3.4-.9 6.6-.4 9.5 1.6v13c-2.9-2-6.1-2.5-9.5-1.6v-13Z" fill="#ff7ad1" stroke="#ffffff" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M21.5 5.5c-3.4-.9-6.6-.4-9.5 1.6v13c2.9-2 6.1-2.5 9.5-1.6v-13Z" fill="#ff7ad1" stroke="#ffffff" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M7.3 10v3.8M5.4 11.9h3.8M14.8 11.9h3.8" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

/** FEATURES: what the power-up pill shows (a shield carried, a book's hint on). */
const PowerPill = memo(function PowerPill({ t, shield, hint }: { t: Translate; shield: boolean; hint: boolean }) {
  if (!shield && !hint) return null;
  const label = [shield ? t('power_shield_ready', 'Shield ready') : null, hint ? t('power_book_on', 'Two answers are hiding') : null].filter(Boolean).join(' · ');
  return (
    <span className="power-pill" role="status" aria-label={label} title={label}>
      {shield && (
        <i className="power-icon shield" key="shield">
          <ShieldGlyph size={22} />
        </i>
      )}
      {hint && (
        <i className="power-icon book" key="book">
          <BookGlyph size={22} />
        </i>
      )}
    </span>
  );
});

const TopBar = memo(function TopBar({
  t,
  hearts,
  levelNumber,
  coins,
  onPause,
  dim,
  shield,
  hint,
}: {
  t: Translate;
  hearts: number;
  levelNumber: number;
  coins: number;
  onPause: () => void;
  dim: boolean;
  shield: boolean;
  hint: boolean;
}) {
  return (
    <div className={`hud-top ${dim ? 'dim' : ''}`}>
      <div className="hud-left">
        <HeartGems value={hearts} label={t('a11y_hearts', undefined, { n: hearts })} size={28} />
        <span className="level-chip pill navy" aria-label={`${t('level', 'Level')} ${levelNumber}`}>
          {t('level', 'Level')} {levelNumber}
        </span>
        <PowerPill t={t} shield={shield} hint={hint} />
      </div>
      <div className="hud-right">
        <CoinCounter value={coins} label={t('a11y_coins', undefined, { n: coins })} />
        <IconButton label={t('pause', 'Pause')} className="glass-btn" onClick={onPause}>
          <PauseIcon size={22} />
        </IconButton>
      </div>
    </div>
  );
});

const Countdown = memo(function Countdown({ t, value, go, runnerName }: { t: Translate; value: number; go: boolean; runnerName: string }) {
  return (
    <div className="countdown" aria-live="assertive">
      <strong key={go ? 'go' : value} className={go ? 'go' : ''}>
        {go ? t('go', 'GO!') : value}
        <i className="streak" aria-hidden="true" />
      </strong>
      {!go && <span>{t('ready_runner', 'Ready, {name}?', { name: runnerName })}</span>}
    </div>
  );
});

/** A power-up toast with a key that changes per event (App passes `seq`). */
export type PowerToast = PowerFeedback & { seq: number };

function powerToastText(t: Translate, p: PowerToast): string {
  if (p.kind === 'pickup') {
    if (p.power === 'shield') return t('toast_shield', 'Shield ready! One bump is on us.');
    return t('toast_book_next', 'Maths book! It will help with the next question.');
  }
  return p.cause === 'bump' ? t('toast_saved_bump', 'Your shield saved the day!') : t('toast_saved_wrong', 'Your shield kept your heart safe!');
}

export function RunHud({
  t,
  hud,
  feedback,
  levelNumber,
  runnerName,
  bankedCoins,
  runRecorded,
  showTutorial,
  helperOn,
  paused,
  surfaceRef,
  onPause,
  power = null,
}: {
  t: Translate;
  hud: HudState | null;
  feedback: Feedback | null;
  /** FEATURES: the latest power-up moment (picked up, or the shield used), shown as a toast. */
  power?: PowerToast | null;
  levelNumber: number;
  runnerName: string;
  bankedCoins: number;
  /** The completed run's reward is already included in bankedCoins. */
  runRecorded: boolean;
  showTutorial: boolean;
  /** Settings -> Answer helper allows the chips on this level and pace (answerHelperOn). */
  helperOn: boolean;
  /** The pause menu is up: the timer bar stops. */
  paused: boolean;
  surfaceRef: Ref<HTMLElement>;
  onPause: () => void;
}) {
  const answered = hud?.answered ?? 0;
  const total = hud?.questionTotal ?? 10;
  const phase = hud?.phase ?? 'loading';
  const intro = hud?.cinematic === 'intro';
  const counting = phase === 'countdown' || !!hud?.go;

  const cardFeedback: CardFeedback =
    feedback?.kind === 'correct'
      ? { kind: 'correct', points: feedback.points }
      : feedback?.kind === 'wrong'
        ? { kind: 'wrong', equation: feedback.equation, answer: feedback.answer }
        : null;
  const asking = !!hud?.question && phase !== 'countdown' && phase !== 'loading';
  const showCard = asking || !!cardFeedback;
  const hitScreen = !hud?.reduceMotion && (hud?.recoveryTime ?? -1) >= .38 && (hud?.recoveryTime ?? -1) < 1.5;

  return (
    <section className={`screen hud ${intro ? 'cine' : ''} ${phase === 'done' ? 'done' : ''} ${hitScreen ? 'screen-hit' : ''} ${hud?.reduceMotion ? 'reduce-motion' : ''}`} ref={surfaceRef}>
      <ScreenImpact time={asking?-1:hud?.recoveryTime ?? -1} reduce={hud?.reduceMotion ?? false} contactX={hud?.impactX ?? 50} contactY={hud?.impactY ?? 55} seed={answered}/>
      <TurboWind time={hud?.runTime ?? 0} weight={hud?.turbo ?? 0} reduce={hud?.reduceMotion ?? false}/>
      <TopBar
        t={t}
        hearts={hud?.hearts ?? 3}
        levelNumber={levelNumber}
        coins={bankedCoins + (runRecorded ? 0 : (hud?.coins ?? 0))}
        onPause={onPause}
        dim={intro}
        shield={!!hud?.shield && phase !== 'done'}
        hint={!!hud?.hintLanes}
      />

      <div className="question-area" role="status" aria-live="polite">
        {showCard ? (
          <QuestionCard
            index={Math.min(total, answered + (cardFeedback ? 0 : 1))}
            total={total}
            question={hud?.question ?? null}
            options={hud?.options ?? null}
            lane={hud?.lane ?? 0}
            chipsVisible={!!hud?.chipsVisible}
            helperOn={helperOn}
            duration={hud?.questionDuration ?? 0}
            timeLeft={hud?.timeLeft ?? null}
            timed={(hud?.timeLimit ?? 0) > 0}
            running={phase === 'running' && !paused}
            feedback={cardFeedback}
            t={t}
            hintLanes={hud?.hintLanes ?? null}
          />
        ) : (
          counting && (
            // Built once, invisibly, behind the countdown: the compositor's first-card cost lands here.
            <QuestionCard index={1} total={total} question="0 + 0 = ?" options={['0', '0', '0', '0']} lane={0} chipsVisible helperOn={helperOn} duration={0} timeLeft={null} timed={false} running={false} feedback={null} prewarm t={t} />
          )
        )}
        {phase !== 'loading' && <JourneyBar label={t('j_answered')} answered={answered} total={total} />}
        {feedback?.kind === 'wrong' && feedback.companion && (
          <div className="helper-bubble" key={`help-${answered}`}>
            <CompanionFace id={feedback.companion} size={24} />
            {t(`help_${feedback.companion}`)}
          </div>
        )}
        {feedback?.kind === 'wrong' && !feedback.companion && !feedback.finalHeart && (
          // Travelling solo: the recovery moment's glowing track speaks for itself, with this cue.
          <div className="helper-bubble glow-cue" key={`glow-${answered}`}>
            <i className="glow-dot" aria-hidden="true" />
            {t('recovery_follow', 'Follow the glowing track!')}
          </div>
        )}
        {(hud?.turbo ?? 0) > .01 && phase === 'running' && (!cardFeedback || cardFeedback.kind==='correct') && (
          <span className="turbo-badge" aria-label={`${t('turbo','Turbo')}, ${hud?.combo ?? 0} ${t('streak','in a row')}`}>
            {t('turbo','TURBO')} <strong>×{hud?.combo ?? 0}</strong>
            {(hud?.turboLeft ?? 0)>3.2 && <span className="perfect">{t('perfect','Perfect!')}</span>}
          </span>
        )}
        {asking && (hud?.combo ?? 0) > 1 && (hud?.turbo ?? 0)<=.01 && !cardFeedback && (
          <span className="combo" key={`combo-${hud?.combo}`}>
            {t('combo', '{n} in a row!', { n: hud?.combo ?? 0 })}
          </span>
        )}
      </div>

      {feedback?.kind === 'obstacle' && (
        <div className="toast" key={`bump-${hud?.hearts}`}>
          {feedback.finalHeart ? t('bump_final', 'Let’s try the journey again!') : t('bump_toast', 'Ouch! Hop over barriers or change lanes!')}
        </div>
      )}

      {power && (
        <div className={`power-toast ${power.kind === 'pickup' ? power.power : 'shield'}`} key={`power-${power.seq}`} role="status">
          {power.kind === 'pickup' && power.power === 'book' ? <BookGlyph size={24} /> : <ShieldGlyph size={24} />}
          <span>{powerToastText(t, power)}</span>
        </div>
      )}

      {counting && (
        <>
          <i className={`letterbox top ${intro ? 'on' : ''}`} aria-hidden="true" />
          <i className={`letterbox bottom ${intro ? 'on' : ''}`} aria-hidden="true" />
          <Countdown t={t} value={hud?.countdown ?? 0} go={!!hud?.go} runnerName={runnerName} />
        </>
      )}

      {showTutorial && hud && (phase === 'countdown' || (phase === 'running' && answered === 0)) && (
        <div className="swipe-hint">
          <span>{t('swipe_lanes', '← → swipe to switch lanes')}</span>
          <span>{t('swipe_jump', '↑ swipe to jump')}</span>
        </div>
      )}
    </section>
  );
}
