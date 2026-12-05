// Glass & Gold panel (DESIGN §17.1, §17.4): the frosted look is faked with two gradients, a 1 px
// inner highlight and a static noise PNG (no backdrop-filter, no CSS filter), radius 20-28 px.
import type { CSSProperties, ReactNode } from 'react';

export function GlassPanel({
  children,
  className = '',
  deep,
  as: Tag = 'div',
  style,
  label,
}: {
  children: ReactNode;
  className?: string;
  /** --glass-deep (the question card's ≥ 7:1 backing) instead of --glass. */
  deep?: boolean;
  as?: 'div' | 'section' | 'header' | 'footer' | 'nav';
  style?: CSSProperties;
  label?: string;
}) {
  return (
    <Tag className={`glass ${deep ? 'deep' : ''} ${className}`} style={style} aria-label={label}>
      {children}
    </Tag>
  );
}
