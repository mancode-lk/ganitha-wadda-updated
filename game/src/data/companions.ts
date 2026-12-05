// The two companions a runner can take along (or none: "Travel solo"), for the menus and the HUD.
// The 3D side (models, clips, behaviour) lives in src/game/companions.
import type { CompanionId } from '../game/companions/Companion';

export interface CompanionInfo {
  id: CompanionId;
  name: string;
  detail: string;
  /** Chip and bubble accent. */
  color: string;
  /** What the companion says in the HUD after a wrong answer, while it points to the right lane. */
  help: string;
}

export const COMPANIONS: CompanionInfo[] = [
  { id: 'mithu', name: 'Mithu', detail: 'Your cheerful wingmate', color: '#62c23a', help: 'Mithu found it!' },
  { id: 'ali', name: 'Ali', detail: 'A gentle little elephant', color: '#7fa6cf', help: 'Ali is here to help!' },
];

export function isCompanionId(value: unknown): value is CompanionId {
  return COMPANIONS.some((c) => c.id === value);
}

export function companionInfo(id: CompanionId): CompanionInfo {
  return COMPANIONS.find((c) => c.id === id) ?? COMPANIONS[0];
}
