// Crew (DESIGN §17.5): the runner turns slowly on the MenuScene's dark studio stage (gradient
// cyclorama, three-point light, shadow catcher) in the free band between the title and the cards;
// glass runner cards, the companion row (Mithu, Ali or travel solo, saved on tap) and the gold go pill.
import { useEffect, useRef } from 'react';
import type { RunnerId } from '../../game/characters';
import type { CompanionId } from '../../game/companions/Companion';
import type { Translate } from '../../data/i18n';
import { RUNNERS } from '../../data/runners';
import { COMPANIONS } from '../../data/companions';
import { GameButton, IconButton, useBackButton } from '../components';
import { CompanionFace } from '../companionFace';
import { BackIcon, CheckIcon, GearIcon, PlayIcon } from '../icons';

export function Crew({
  t,
  selected,
  onSelect,
  companion,
  onCompanion,
  onConfirm,
  onBack,
  onSettings,
  onBand,
}: {
  t: Translate;
  /** The free band for the runner (viewport rect of the stage gap), for the studio framing; null on unmount. */
  onBand?: (band: DOMRect | null) => void;
  selected: RunnerId;
  onSelect: (id: RunnerId) => void;
  /** The chosen companion, or null to travel solo; a tap saves the choice straight away. */
  companion: CompanionId | null;
  onCompanion: (id: CompanionId | null) => void;
  onConfirm: () => void;
  onBack: () => void;
  onSettings: () => void;
}) {
  const companionChip = (id: CompanionId | null, label: string, detail: string) => (
    <button
      key={id ?? 'solo'}
      type="button"
      role="radio"
      aria-checked={companion === id}
      aria-label={`${label}: ${detail}`}
      className={`companion-chip ${companion === id ? 'selected' : ''} ${id ? '' : 'solo'}`}
      onClick={() => onCompanion(id)}
    >
      <span className="face" aria-hidden="true">
        {id ? <CompanionFace id={id} size={26} /> : <span className="solo-ring" />}
      </span>
      {label}
      {companion === id && (
        <span className="tick" aria-hidden="true">
          <CheckIcon size={11} />
        </span>
      )}
    </button>
  );
  useBackButton(onBack);
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stageRef.current;
    if (!onBand || !el) return;
    const report = (): void => onBand(el.getBoundingClientRect());
    report();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(report) : null;
    observer?.observe(el);
    window.addEventListener('resize', report);
    void document.fonts?.ready.then(report);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', report);
      onBand(null);
    };
  }, [onBand]);
  return (
    <section className="screen crew">
      <div className="topbar">
        <IconButton label={t('back_btn', 'Back')} onClick={onBack}>
          <BackIcon size={22} />
        </IconButton>
        <span className="tiny-label">{t('crew_label', 'The adventure crew')}</span>
        <IconButton label={t('settings_btn', 'Settings')} onClick={onSettings}>
          <GearIcon size={22} />
        </IconButton>
      </div>
      <div className="crew-head">
        <h2>{t('choose_runner_title', 'Choose your runner')}</h2>
        <p>{t('crew_sub', 'Every great adventure starts with a friend.')}</p>
      </div>
      {/* The 3D runner shows through this gap (rendered by the stage behind). */}
      <div className="crew-stage" ref={stageRef} />
      <div className="crew-cards" role="group" aria-label={t('choose_runner_title', 'Choose your runner')}>
        {RUNNERS.map((r) => (
          <button
            key={r.id}
            className={`runner-card ${selected === r.id ? 'selected' : ''}`}
            aria-pressed={selected === r.id}
            onClick={() => onSelect(r.id)}
          >
            <span className="name" style={{ background: r.color }}>
              {r.name}
            </span>
            <small>{t(`runner_${r.id}_detail`, r.detail)}</small>
            <span className="check">{selected === r.id && <CheckIcon size={18} />}</span>
          </button>
        ))}
      </div>
      <div className="companion-row">
        <span className="companion-label">{t('choose_companion', 'Choose a companion')}</span>
        <div className="companion-chips" role="radiogroup" aria-label={t('choose_companion', 'Choose a companion')}>
          {COMPANIONS.map((c) => companionChip(c.id, c.name, t(`companion_${c.id}_detail`, c.detail)))}
          {companionChip(null, t('travel_solo', 'Travel solo'), t('no_companion', 'No companion'))}
        </div>
      </div>
      <div className="crew-go">
        <GameButton tone="gold" icon={<PlayIcon size={24} />} onClick={onConfirm}>
          {t('lets_run_btn', "Let's run!")}
        </GameButton>
      </div>
    </section>
  );
}
