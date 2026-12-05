// Tiny flat portraits of the companions for the crew chips and the HUD help bubble (inline SVG).
import type { CompanionId } from '../game/companions/Companion';

export function CompanionFace({ id, size = 24 }: { id: CompanionId; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {id === 'mithu' ? (
        <>
          {/* Mithu: green parrot, swept crest, yellow cheeks, big brown eyes, hooked orange beak. */}
          <path d="M11 4.6c-.6-1.9.2-3.3 1.4-3.6-.1 1.3.4 2.4 1.2 3.2-.1-1.2.5-2.2 1.6-2.5-.2 1.4-.1 2.6.5 3.6Z" fill="#4fae2f" />
          <circle cx="12" cy="13" r="8.6" fill="#62c23a" />
          <ellipse cx="12" cy="17" rx="6.2" ry="4.2" fill="#f3d937" />
          <circle cx="8.6" cy="11.6" r="2.4" fill="#fffdf4" />
          <circle cx="15.4" cy="11.6" r="2.4" fill="#fffdf4" />
          <circle cx="8.9" cy="11.9" r="1.45" fill="#5a2e14" />
          <circle cx="15.1" cy="11.9" r="1.45" fill="#5a2e14" />
          <circle cx="9.3" cy="11.4" r="0.45" fill="#fff" />
          <circle cx="15.5" cy="11.4" r="0.45" fill="#fff" />
          <path d="M9.8 13.6c1.3-1.3 3.1-1.3 4.4 0-.1 2.2-1 3.7-2.2 4.4-1.2-.7-2.1-2.2-2.2-4.4Z" fill="#f28b24" />
          <path d="M12 18c-.5-.4-.9-1-1.1-1.6h2.2c-.2.6-.6 1.2-1.1 1.6Z" fill="#d9532b" />
        </>
      ) : (
        <>
          {/* Ali: blue-grey baby elephant, pink-lined ears, curled trunk, rosy cheeks. */}
          <circle cx="4.6" cy="11.6" r="4.4" fill="#7fa6cf" />
          <circle cx="19.4" cy="11.6" r="4.4" fill="#7fa6cf" />
          <circle cx="4.9" cy="11.8" r="2.9" fill="#f2a9b3" />
          <circle cx="19.1" cy="11.8" r="2.9" fill="#f2a9b3" />
          <circle cx="12" cy="11.6" r="7.4" fill="#8fb3d9" />
          <circle cx="7.9" cy="14.2" r="1.3" fill="#f2a9c4" opacity="0.8" />
          <circle cx="16.1" cy="14.2" r="1.3" fill="#f2a9c4" opacity="0.8" />
          <circle cx="9.4" cy="10.4" r="1.9" fill="#fffdf4" />
          <circle cx="14.6" cy="10.4" r="1.9" fill="#fffdf4" />
          <circle cx="9.6" cy="10.7" r="1.15" fill="#5a2e14" />
          <circle cx="14.4" cy="10.7" r="1.15" fill="#5a2e14" />
          <path d="M12 12.6c-.3 3.4.2 6.4 2.6 7.6 1.4.7 2.7.1 2.6-1.2" fill="none" stroke="#7a9fc6" strokeWidth="2.8" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}
