// The answer chips inside the question card (DESIGN §13.4): the four answers in lane order, left to
// right, as dark plates with white digits like the 3D gate cards; the runner's lane is underlined in
// cyan by one bar that slides (one animated node). They never show which answer is right.
// `visible` is HudState.chipsVisible (the Answer helper setting and the row distance); when it turns
// false the row fades out over 0.3 s but keeps its height, so the card does not jump.
import { memo } from 'react';
import type { Translate } from '../data/i18n';

export const AnswerChips = memo(function AnswerChips({
  options,
  lane,
  visible,
  t,
  dimLanes = null,
}: {
  options: readonly string[];
  lane: number;
  visible: boolean;
  t: Translate;
  /** FEATURES: the Maths Book's hint dims these two wrong answers (like their gates); the rest stay as they are. */
  dimLanes?: readonly number[] | null;
}) {
  const n = Math.max(1, options.length);
  const at = Math.max(0, Math.min(n - 1, lane));
  return (
    <div className={`answer-chips lane-chips ${visible ? '' : 'faded'} ${dimLanes ? 'hinted' : ''}`} role="list" aria-label={t('a11y_lanes')} style={{ ['--n' as string]: n }}>
      {options.map((o, i) => (
        <span key={i} role="listitem" className={`answer-chip lane-chip ${i === at ? 'here' : ''} ${dimLanes?.includes(i) ? 'dimmed' : ''}`} aria-current={i === at ? 'location' : undefined} aria-label={t('a11y_lane_answer', undefined, { n: i + 1, answer: o })}>
          {o}
        </span>
      ))}
      <i className="lane-underline" aria-hidden="true" style={{ transform: `translateX(calc(${at} * (100% + var(--chip-gap))))` }} />
    </div>
  );
});
