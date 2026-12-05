import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { CoinShape, HeartShape, StarShape } from './icons';
import { pushBackHandler } from '../platform/native';

type Tone = 'teal' | 'gold' | 'cream' | 'navy' | 'coral';

export function GameButton({
  tone = 'teal',
  icon,
  children,
  onClick,
  className = '',
  disabled,
  label,
}: {
  tone?: Tone;
  icon?: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  className?: string;
  disabled?: boolean;
  /** Accessible name when the visible text is not enough (TalkBack / VoiceOver). */
  label?: string;
}) {
  return (
    <button className={`btn ${tone} ${className}`} onClick={onClick} disabled={disabled} aria-label={label ?? (typeof children === 'string' ? children : undefined)}>
      {icon}
      <span>{children}</span>
    </button>
  );
}

export function IconButton({
  label,
  children,
  onClick,
  tone,
  small,
  className = '',
}: {
  label: string;
  children: ReactNode;
  onClick?: () => void;
  tone?: 'teal' | 'coral';
  small?: boolean;
  className?: string;
}) {
  return (
    <button className={`icon-btn ${tone ?? ''} ${small ? 'sm' : ''} ${className}`} aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

export function CoinPill({ value }: { value: number }) {
  return (
    <span className="pill coins">
      <CoinShape size={28} />
      {value.toLocaleString()}
    </span>
  );
}

export function StarsRow({ value, label, size = 32 }: { value: number; label: string; size?: number }) {
  return (
    <span className="stars" role="img" aria-label={label}>
      {[1, 2, 3].map((i) => (
        <StarShape key={i} filled={i <= value} size={size} />
      ))}
    </span>
  );
}

/** Three hearts; a half heart fills from the left. */
export function Hearts({ value, size = 30 }: { value: number; size?: number }) {
  return (
    <span className="hearts" role="img" aria-label={`${value} hearts remaining`}>
      {[1, 2, 3].map((i) => {
        const fill = Math.max(0, Math.min(1, value - i + 1));
        if (fill === 1 || fill === 0) return <HeartShape key={i} filled={fill === 1} size={size} />;
        return (
          <span key={i} style={{ position: 'relative', width: size, height: size, display: 'inline-block' }}>
            <span style={{ position: 'absolute', inset: 0 }}>
              <HeartShape filled={false} size={size} />
            </span>
            <span style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${100 - fill * 100}% 0 0)` }}>
              <HeartShape filled size={size} />
            </span>
          </span>
        );
      })}
    </span>
  );
}

export function Toggle({ on }: { on: boolean }) {
  return <span className={`toggle ${on ? 'on' : ''}`} aria-hidden="true" />;
}

/** Modal dialog. `onClose` adds the corner close button and handles the Android back button. */
export function Modal({
  children,
  className = '',
  onClose,
  onBack,
  label,
  low,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onClose?: () => void;
  /** Android back button when there is no close button (e.g. pause = resume). */
  onBack?: () => void;
  label: string;
  /** Sit low on the screen over a lighter backdrop, so the 3D scene above stays visible. */
  low?: boolean;
}) {
  useEffect(() => {
    const handler = onClose ?? onBack;
    return handler ? pushBackHandler(handler) : undefined;
  }, [onClose, onBack]);
  return (
    <div className={`backdrop ${low ? 'low' : ''}`}>
      <div className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={label} style={style}>
        {onClose && (
          <IconButton label="Close" tone="coral" small className="modal-close" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
            </svg>
          </IconButton>
        )}
        {children}
      </div>
    </div>
  );
}

/** Registers an Android back-button handler while the component is mounted. */
export function useBackButton(handler: (() => void) | null): void {
  useEffect(() => (handler ? pushBackHandler(handler) : undefined), [handler]);
}
