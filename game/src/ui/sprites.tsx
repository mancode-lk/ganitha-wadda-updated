// Blender-rendered UI sprites (scripts/blender/ui_renders.py -> public/ui/*.webp, 144 px = 48 CSS px
// at 3x), each with a vector fallback drawn in the same colours, used if the WebP fails to load.
import { memo, useState, type ReactNode } from 'react';

export type SpriteName = 'heart' | 'heart-empty' | 'coin' | 'star' | 'star-empty' | 'trophy' | 'medallion';

const FALLBACK: Record<SpriteName, ReactNode> = {
  heart: (
    <path d="M12 20.5s-7.8-4.6-9-10A4.9 4.9 0 0 1 12 6.3a4.9 4.9 0 0 1 9 4.2c-1.2 5.4-9 10-9 10Z" fill="#e8143c" stroke="#ff8aa0" strokeWidth="1.2" />
  ),
  'heart-empty': (
    <path d="M12 20.5s-7.8-4.6-9-10A4.9 4.9 0 0 1 12 6.3a4.9 4.9 0 0 1 9 4.2c-1.2 5.4-9 10-9 10Z" fill="#2a3b55" stroke="#5a7090" strokeWidth="1.2" />
  ),
  coin: (
    <>
      <circle cx="12" cy="12" r="10" fill="#ffc94a" stroke="#c98a12" strokeWidth="1.4" />
      <circle cx="12" cy="12" r="7" fill="#ffe7a3" stroke="#e7a512" strokeWidth="1" />
    </>
  ),
  star: <path d="M12 2.8l2.75 5.6 6.15.9-4.45 4.35 1.05 6.13L12 16.9l-5.5 2.88 1.05-6.13L3.1 9.3l6.15-.9L12 2.8Z" fill="#ffc94a" stroke="#c98a12" strokeWidth="1.2" />,
  'star-empty': <path d="M12 2.8l2.75 5.6 6.15.9-4.45 4.35 1.05 6.13L12 16.9l-5.5 2.88 1.05-6.13L3.1 9.3l6.15-.9L12 2.8Z" fill="#2a3b55" stroke="#5a7090" strokeWidth="1.2" />,
  trophy: <path d="M7 4h10v4a5 5 0 0 1-10 0V4Zm5 9v4m-4 3h8" fill="#ffc94a" stroke="#c98a12" strokeWidth="1.6" strokeLinecap="round" />,
  medallion: (
    <>
      <circle cx="12" cy="12" r="10.5" fill="#ffc94a" />
      <circle cx="12" cy="12" r="8" fill="#0fa3b8" />
    </>
  ),
};

/** One sprite at `size` CSS px (decorative: aria-hidden). */
export const Sprite = memo(function Sprite({ name, size, className = '' }: { name: SpriteName; size: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <svg className={`sprite ${className}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        {FALLBACK[name]}
      </svg>
    );
  }
  return (
    <img
      className={`sprite ${className}`}
      src={`./ui/${name}.webp`}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
});
