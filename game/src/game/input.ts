// Turns swipes, taps and keys into the three runner actions.
// A swipe is decided as soon as the finger has travelled far enough, not when it lifts,
// so lane changes feel instant on a phone.

export type RunnerAction = 'left' | 'right' | 'jump';

export interface InputOptions {
  /** Minimum finger travel in CSS pixels before a swipe counts. */
  swipeDistance: number;
  /** Ignore swipes slower than this (ms from touch start). */
  maxSwipeTime: number;
}

const DEFAULTS: InputOptions = { swipeDistance: 28, maxSwipeTime: 600 };

export function attachRunnerInput(
  element: HTMLElement,
  onAction: (action: RunnerAction) => void,
  options: Partial<InputOptions> = {},
): () => void {
  const { swipeDistance, maxSwipeTime } = { ...DEFAULTS, ...options };
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let pointerId: number | null = null;
  let decided = false;

  const onDown = (e: PointerEvent): void => {
    if (pointerId !== null) return;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    startTime = performance.now();
    decided = false;
  };

  const onMove = (e: PointerEvent): void => {
    if (e.pointerId !== pointerId || decided) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < swipeDistance) return;
    if (performance.now() - startTime > maxSwipeTime) {
      // Slow drag: restart the gesture from here so a late flick still works.
      startX = e.clientX;
      startY = e.clientY;
      startTime = performance.now();
      return;
    }
    decided = true;
    if (Math.abs(dx) > Math.abs(dy)) onAction(dx < 0 ? 'left' : 'right');
    else if (dy < 0) onAction('jump');
  };

  const onUp = (e: PointerEvent): void => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    switch (e.code) {
      case 'ArrowLeft':
      case 'KeyA':
        onAction('left');
        break;
      case 'ArrowRight':
      case 'KeyD':
        onAction('right');
        break;
      case 'ArrowUp':
      case 'KeyW':
      case 'Space':
        onAction('jump');
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  element.addEventListener('pointerdown', onDown);
  element.addEventListener('pointermove', onMove);
  element.addEventListener('pointerup', onUp);
  element.addEventListener('pointercancel', onUp);
  window.addEventListener('keydown', onKey);
  return () => {
    element.removeEventListener('pointerdown', onDown);
    element.removeEventListener('pointermove', onMove);
    element.removeEventListener('pointerup', onUp);
    element.removeEventListener('pointercancel', onUp);
    window.removeEventListener('keydown', onKey);
  };
}
