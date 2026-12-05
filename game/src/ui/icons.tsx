// Rounded, chunky icons matching the UI kit. All inline SVG (no icon font to load).
import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 24, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

const stroke = { stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const PlayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" fill="currentColor" />
  </Svg>
);
export const PauseIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="5" width="4" height="14" rx="1.6" fill="currentColor" />
    <rect x="14" y="5" width="4" height="14" rx="1.6" fill="currentColor" />
  </Svg>
);
export const GearIcon = (p: IconProps) => (
  <Svg {...p}>
    <path
      fill="currentColor"
      fillRule="evenodd"
      d="M10.3 2.6a1.7 1.7 0 0 1 3.4 0l.2 1.3a7.6 7.6 0 0 1 1.9.8l1.1-.8a1.7 1.7 0 0 1 2.4 2.4l-.8 1.1c.35.6.6 1.24.8 1.9l1.3.2a1.7 1.7 0 0 1 0 3.4l-1.3.2a7.6 7.6 0 0 1-.8 1.9l.8 1.1a1.7 1.7 0 0 1-2.4 2.4l-1.1-.8a7.6 7.6 0 0 1-1.9.8l-.2 1.3a1.7 1.7 0 0 1-3.4 0l-.2-1.3a7.6 7.6 0 0 1-1.9-.8l-1.1.8a1.7 1.7 0 0 1-2.4-2.4l.8-1.1a7.6 7.6 0 0 1-.8-1.9l-1.3-.2a1.7 1.7 0 0 1 0-3.4l1.3-.2c.2-.66.45-1.3.8-1.9l-.8-1.1A1.7 1.7 0 0 1 7.1 3.9l1.1.8a7.6 7.6 0 0 1 1.9-.8l.2-1.3ZM12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"
    />
  </Svg>
);
export const HomeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 11.2 12 4l8.5 7.2V20a1 1 0 0 1-1 1h-5v-5.5h-5V21h-5a1 1 0 0 1-1-1v-8.8Z" fill="currentColor" />
  </Svg>
);
export const BackIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M19 12H6m5-6-6 6 6 6" {...stroke} strokeWidth={3} />
  </Svg>
);
export const MapIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 6.3 8.5 4l7 2.5 5-2.2v13.4l-5 2.3-7-2.5-5 2.2V6.3Z" fill="currentColor" />
    <path d="M8.5 4v13.5M15.5 6.5V20" stroke="rgba(0,0,0,.28)" strokeWidth="1.8" />
  </Svg>
);
export const ReplayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4.5H9" {...stroke} strokeWidth={3} />
  </Svg>
);
export const ArrowRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m9 5 7 7-7 7" {...stroke} strokeWidth={3.4} />
  </Svg>
);
export const LockIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="10.5" width="14" height="10" rx="2.6" fill="currentColor" />
    <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" {...stroke} strokeWidth={2.8} />
  </Svg>
);
export const SoundIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" {...stroke} />
  </Svg>
);
export const MusicIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 17.5V6l10-2v11.5" {...stroke} />
    <circle cx="6.5" cy="17.5" r="2.6" fill="currentColor" />
    <circle cx="16.5" cy="15.5" r="2.6" fill="currentColor" />
  </Svg>
);
export const VibrateIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="8" y="4" width="8" height="16" rx="2" fill="currentColor" />
    <path d="M4.5 8.5v7M19.5 8.5v7" {...stroke} />
  </Svg>
);
export const GlobeIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" {...stroke} strokeWidth={2.2} />
    <path d="M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5S9.5 6.1 12 3.5Z" {...stroke} strokeWidth={2} />
  </Svg>
);
export const CheckIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" {...stroke} strokeWidth={3.6} />
  </Svg>
);

export const StarShape = ({ filled = true, size = 24 }: { filled?: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M12 2.8l2.75 5.6 6.15.9-4.45 4.35 1.05 6.13L12 16.9l-5.5 2.88 1.05-6.13L3.1 9.3l6.15-.9L12 2.8Z"
      fill={filled ? 'url(#starFill)' : '#22324a'}
      stroke={filled ? '#c98a12' : '#5a7090'}
      strokeWidth="1.3"
      strokeLinejoin="round"
    />
    <defs>
      <linearGradient id="starFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ffe7a3" />
        <stop offset="0.5" stopColor="#ffc94a" />
        <stop offset="1" stopColor="#f2ab2a" />
      </linearGradient>
    </defs>
  </svg>
);

export const HeartShape = ({ filled = true, size = 24 }: { filled?: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M12 20.5s-7.8-4.6-9-10A4.9 4.9 0 0 1 12 6.3a4.9 4.9 0 0 1 9 4.2c-1.2 5.4-9 10-9 10Z"
      fill={filled ? '#f23b4a' : '#9aa1ad'}
      stroke={filled ? '#b51f2d' : '#7a808c'}
      strokeWidth="1.3"
    />
    {filled && <path d="M7.2 8.3c.9-.9 2.2-1 3-.4" stroke="#ff9aa3" strokeWidth="1.6" strokeLinecap="round" fill="none" />}
  </svg>
);

export const CoinShape = ({ size = 24 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10" fill="#ffc928" stroke="#d48a06" strokeWidth="1.6" />
    <circle cx="12" cy="12" r="7" fill="#ffd95a" stroke="#e7a512" strokeWidth="1.2" />
    <path d="M12 8.2v7.6M8.2 12h7.6" stroke="#d48a06" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
);
