// The journey bar under the question card (DESIGN §17.3): one node per question (10 in a level),
// a gold fill that grows with a transform, and stars at 33, 66 and 100 %.
import { memo } from 'react';
import { Sprite } from '../sprites';

const STARS = [1 / 3, 2 / 3, 1];

export const JourneyBar = memo(function JourneyBar({ answered, total, label }: { answered: number; total: number; label: string }) {
  const n = Math.max(1, Math.min(12, total));
  const frac = Math.max(0, Math.min(1, answered / Math.max(1, total)));
  return (
    <div className="journey progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={answered}>
      <span className="journey-track" aria-hidden="true">
        <span className="journey-fill" style={{ transform: `scaleX(${frac})` }} />
      </span>
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={`journey-node ${i < answered ? 'done' : ''}`} style={{ left: `${((i + 1) / n) * 100}%` }} aria-hidden="true" />
      ))}
      {STARS.map((s, k) => (
        <span key={k} className="journey-star" style={{ left: `${s * 100}%` }} aria-hidden="true">
          <Sprite name={frac >= s - 1e-6 ? 'star' : 'star-empty'} size={18} />
        </span>
      ))}
    </div>
  );
});
