// Rolling coin counter (DESIGN §17.3): tabular digits in fixed-width boxes, each a 0-9 strip that
// slides (transform only) when its digit changes, beside the Blender-rendered coin sprite.
import { memo } from 'react';
import { Sprite } from '../sprites';

const STRIP = '0\n1\n2\n3\n4\n5\n6\n7\n8\n9';

export const CoinCounter = memo(function CoinCounter({ value, label, className = '' }: { value: number; label: string; className?: string }) {
  const digits = String(Math.max(0, Math.floor(value))).split('');
  return (
    <span className={`coin-counter pill coins ${className}`} role="img" aria-label={label}>
      <Sprite name="coin" size={26} />
      <span className="roll" aria-hidden="true">
        {digits.map((d, i) => (
          // Keyed from the right, so the ones column stays the same element as the number grows.
          <span key={digits.length - i} className="dg">
            <span className="strip" style={{ transform: `translateY(${-Number(d)}em)` }}>
              {STRIP}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
});
