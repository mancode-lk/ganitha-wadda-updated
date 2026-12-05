// The question card (DESIGN §17.3, R1): kicker, equation and answer chips on --glass-deep, in the DOM
// at native resolution (no 3D post touches it). The equation's visible digit ink is >=40 CSS px on
// --glass-deep (>= 7:1 even over a white sky). Timed levels add a thin bar run by a CSS animation
// (animation-duration = the question's duration, paused with the run; no per-frame JS). A gold edge
// light sweeps across when a question appears. Feedback reuses the card: mint "Great job! +100" or
// coral "Good try! 3 + 4 = 7", each with its ✓ / ✗ (colour is never the only cue).
// The card's bottom edge stays above 30 % of the viewport: if the chips would push it past, they are
// left out (re-checked on resize). The playtest selectors .qpill, .qpill.correct, .qpill.wrong stay.
import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { makeTranslator, type Translate } from '../../data/i18n';
import { AnswerChips } from '../AnswerChips';

/** English when no translator is passed (tests, the prewarm copy). */
const plain = makeTranslator(null, 'en');

export type CardFeedback = { kind: 'correct'; points: number } | { kind: 'wrong'; equation: string; answer: string } | null;

/** Max share of the viewport height the card's bottom edge may reach (DESIGN §17.3). */
export const CARD_MAX_BOTTOM = 0.3;

function Equation({ text }: { text: string }): ReactNode {
  // "3 + 4 = ?" -> the "?" sits in a gold answer slot.
  const q = text.lastIndexOf('?');
  if (q < 0) return text;
  return (
    <>
      {text.slice(0, q)}
      <span className="slot">?</span>
      {text.slice(q + 1)}
    </>
  );
}

export const QuestionCard = memo(function QuestionCard({
  index,
  total,
  question,
  options,
  lane,
  chipsVisible,
  helperOn,
  duration,
  timeLeft,
  timed,
  running,
  feedback,
  prewarm,
  t = plain,
  hintLanes = null,
}: {
  t?: Translate;
  /** FEATURES: the Maths Book's hint: these (wrong) lanes' chips dim. */
  hintLanes?: readonly number[] | null;
  /** 1-based number of the question shown. */
  index: number;
  total: number;
  question: string | null;
  options: readonly string[] | null;
  lane: number;
  chipsVisible: boolean;
  /** The Answer helper allows chips for this level at all (keeps the card height steady when off). */
  helperOn: boolean;
  duration: number;
  timeLeft: number | null;
  timed: boolean;
  /** The run is moving (not paused, not in a resume countdown): the timer bar runs. */
  running: boolean;
  feedback: CardFeedback;
  /** Invisible copy during the countdown, so the compositor has built the card before question 1. */
  prewarm?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [chipsFit, setChipsFit] = useState(true);
  const showChips = helperOn && chipsFit && !feedback && !!options?.length;

  // The 30 % rule: measured with the chips in, re-tested when the viewport changes.
  useLayoutEffect(() => {
    const check = (): void => {
      const el = ref.current;
      if (!el || typeof window === 'undefined') return;
      // Layout box, not the animated one (the card pops in with a transform).
      const parentTop = (el.offsetParent as HTMLElement | null)?.getBoundingClientRect().top ?? 0;
      const bottom = parentTop + el.offsetTop + el.offsetHeight;
      const limit = window.innerHeight * CARD_MAX_BOTTOM;
      if (showChips && bottom > limit) setChipsFit(false);
    };
    check();
    const onResize = (): void => setChipsFit(true); // try again with chips; the effect re-measures
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [showChips, chipsFit]);

  // Arrival progress comes from the simulation; a stumble or pause must not exhaust a CSS timer.
  const remaining = duration > 0 && timeLeft !== null ? Math.max(0, Math.min(1, timeLeft / duration)) : 1;

  let kicker: ReactNode;
  let body: ReactNode;
  let tone = '';
  if (feedback?.kind === 'correct') {
    tone = 'correct';
    kicker = (
      <>
        <svg className="mark" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m4.5 12.5 5 5L19.5 7" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {t('fb_correct', 'Correct!')}
      </>
    );
    body = (
      <span className="qtext feedback-text">
        {t('fb_great_job', 'Great job!')} <span className="reward">+{feedback.points}</span>
      </span>
    );
  } else if (feedback?.kind === 'wrong') {
    tone = 'wrong';
    const prefix = feedback.equation.slice(0, feedback.equation.length - feedback.answer.length);
    kicker = (
      <>
        <svg className="mark" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
        </svg>
        <span className="good-try">{t('fb_good_try', 'Good try!')}</span>
      </>
    );
    body = (
      <span className="qtext">
        {prefix}
        <em>{feedback.answer}</em>
      </span>
    );
  } else {
    kicker = (
      <>
        {t('question_progress', 'Question')} {index} <span className="of">{t('q_of', 'of {total}', { total })}</span>
      </>
    );
    body = <span className="qtext equation">{question ? <Equation text={question} /> : null}</span>;
  }

  return (
    <div
      ref={ref}
      className={`qcard qpill ${tone} ${prewarm ? 'prewarm' : ''}`}
      key={feedback ? `${tone}-${index}` : `q-${index}-${question}`}
      aria-hidden={prewarm || undefined}
    >
      <span className="kicker">{kicker}</span>
      {body}
      {helperOn && !feedback && options && options.length > 0 && chipsFit && <AnswerChips t={t} options={options} lane={lane} visible={chipsVisible} dimLanes={hintLanes} />}
      {timed && !feedback && duration > 0 && (
        <span className="qtimer" aria-hidden="true">
          <i style={{ animation: 'none', transform: `scaleX(${remaining})`, transition: running ? 'transform 100ms linear' : 'none' }}>
            <b style={{ animation: 'none', opacity: remaining < 0.25 ? 1 : 0 }} />
          </i>
        </span>
      )}
    </div>
  );
});
