// Heart gems (DESIGN §17.3): Blender-rendered ruby hearts on empty glass slots; a half heart is the
// full gem clipped to its left half over an empty slot (the clip the old SVG hearts used).
import { memo } from 'react';
import { Sprite } from '../sprites';

export const HeartGems = memo(function HeartGems({ value, label, size = 28 }: { value: number; label: string; size?: number }) {
  return (
    <span className="heart-gems hearts" role="img" aria-label={label}>
      {[1, 2, 3].map((i) => {
        const fill = Math.max(0, Math.min(1, value - i + 1));
        if (fill >= 1) return <Sprite key={i} name="heart" size={size} className="gem" />;
        if (fill <= 0) return <Sprite key={i} name="heart-empty" size={size} className="gem" />;
        return (
          <span key={i} className="gem-half" style={{ width: size, height: size }}>
            <Sprite name="heart-empty" size={size} />
            <span className="gem-clip" style={{ clipPath: `inset(0 ${100 - fill * 100}% 0 0)` }}>
              <Sprite name="heart" size={size} />
            </span>
          </span>
        );
      })}
    </span>
  );
});
