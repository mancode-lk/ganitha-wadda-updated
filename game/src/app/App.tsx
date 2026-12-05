// Top-level app: loads data and progress, owns the single 3D stage, and switches screens.
// The menus share one MenuScene (home diorama of the next level's world, crew studio); a run gets
// its own RunScene through the same Stage API. Saved settings flow into src/game/settings.ts
// (Reduce motion, Colour assist, Answer helper) and the render host (Graphics, next level load).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Stage } from '../game/Stage';
import { MenuScene } from '../game/MenuScene';
import { RunScene, type Feedback, type HudState, type RunResult } from '../game/RunScene';
import { devOverridesAllowed } from '../game/gfx/TierDetect';
import { Journey } from '../ui/screens/Journey';
import type { PowerToast } from '../ui/screens/RunHud';
import type { Zone } from '../data/levels';
import { answerHelperOn, settings } from '../game/settings';
import { skySlotForLevel } from '../game/materials/skyData';
import { zoneId } from '../game/world/pack/decoders';
import { attachRunnerInput } from '../game/input';
import { audio } from '../game/audio';
import { preloadRunner, type RunnerId } from '../game/characters';
import type { CompanionId } from '../game/companions/Companion';
import { fetchLevels, type Level } from '../data/levels';
import { fetchTranslations, makeTranslator, type Translations } from '../data/i18n';
import { loadProgress, recordRun, saveProgress, type Progress } from '../data/progress';
import { runnerInfo } from '../data/runners';
import { hideSplash, initNative, onAppPause, setHapticsEnabled } from '../platform/native';
import { embeddedHost, isEmbeddedGame } from '../platform/hostBridge';
import { GameButton, useBackButton } from '../ui/components';
import { Home } from '../ui/screens/Home';
import { Crew } from '../ui/screens/Crew';
import { MapScreen } from '../ui/screens/MapScreen';
import { RunHud } from '../ui/screens/RunHud';
import { LevelIntro, PauseMenu, Results, Settings } from '../ui/screens/Overlays';

type Screen = 'home' | 'crew' | 'map' | 'run' | 'journey';
type Overlay = null | 'intro' | 'settings' | 'pause' | 'result';

const ZONE_BY_ID: Record<string, Zone> = { jungle: 'Jungle', beach: 'Beach', city: 'City', 'tea-hills': 'Tea Hills', space: 'Space' };

/** G27: the ?zone= dev override (dev and play-test builds), for the level intro card. */
function devZone(): Zone | null {
  if (typeof location === 'undefined' || !devOverridesAllowed()) return null;
  return ZONE_BY_ID[new URLSearchParams(location.search).get('zone') ?? ''] ?? null;
}

/** §17.4: real backdrop blur only on static menus, and only on High/Ultra or iOS. */
function richGlassAllowed(stage: Stage | null): boolean {
  const tier = stage?.gfx.tier;
  const ios = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent);
  return tier === 'high' || tier === 'ultra' || ios;
}

/** The first level without stars is the one to play next; everything after it is locked. */
function currentLevelOf(levels: Level[], progress: Progress): number {
  const next = levels.find((l) => !(progress.stars[l.number] > 0));
  return next ? next.number : (levels[levels.length - 1]?.number ?? 1);
}

export function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const showcaseRef = useRef<MenuScene | null>(null);
  const runRef = useRef<RunScene | null>(null);
  const hudSurfaceRef = useRef<HTMLElement | null>(null);
  const feedbackTimer = useRef<number | null>(null);
  const lastQuestion = useRef<string | null>(null);

  const [levels, setLevels] = useState<Level[] | null>(null);
  const [translations, setTranslations] = useState<Translations | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>('home');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [selectedLevel, setSelectedLevel] = useState<Level | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [runLoading, setRunLoading] = useState(false);
  const [power, setPower] = useState<PowerToast | null>(null);
  const powerTimer = useRef<number | null>(null);
  const powerSeq = useRef(0);

  const t = useMemo(() => makeTranslator(translations, progress?.language ?? 'en'), [translations, progress?.language]);

  // ---- boot ------------------------------------------------------------------
  useEffect(() => {
    let active = true;
    void initNative();
    const stage = new Stage(hostRef.current!);
    stageRef.current = stage;
    const showcase = new MenuScene();
    showcaseRef.current = showcase;
    stage.setController(showcase);
    stage.start();

    Promise.all([fetchLevels(), fetchTranslations().catch(() => null), loadProgress()])
      .then(async ([lv, tr, pr]) => {
        if (!active) return;
        if (!lv.length) throw new Error('no levels');
        setLevels(lv);
        setTranslations(tr);
        setProgress(pr);
        if (!pr.runnerChosen) setScreen('home');
        void showcase.setCompanion(pr.companion); // pops in beside the runner when loaded
        await showcase.setRunner(pr.runner).catch(() => undefined);
        if (!active) return;
        hideSplash();
      })
      .catch(() => {
        if (!active) return;
        setError('err_load');
        hideSplash();
      });
    return () => {
      active = false;
      runRef.current?.dispose();
      showcase.dispose();
      stage.dispose();
      audio.stopMusic();
      audio.suspend();
    };
  }, []);

  // Keep audio, haptics and the document language in step with the saved settings.
  useEffect(() => {
    if (!progress) return;
    audio.soundOn = progress.sound;
    audio.setMusic(progress.music);
    setHapticsEnabled(progress.haptics);
    document.documentElement.lang = progress.language;
    // Visual settings: the game reads them from settings.ts; the UI from root classes.
    settings.set({ reduceMotion: progress.reduceMotion, colorAssist: progress.colorAssist, answerHelper: progress.answerHelper });
    document.documentElement.classList.toggle('assist', progress.colorAssist);
    document.documentElement.classList.toggle('reduce-motion', progress.reduceMotion);
    // Settings -> Graphics: the host applies it at the next level load (§4.5).
    stageRef.current?.setGraphicsPreference(progress.graphics);
  }, [progress]);

  const update = useCallback((patch: Partial<Progress>) => {
    setProgress((p) => {
      if (!p) return p;
      const next = { ...p, ...patch };
      void saveProgress(next);
      return next;
    });
  }, []);

  const currentLevel = levels && progress ? currentLevelOf(levels, progress) : 1;

  // The free bands of the home screen (chips row to Play button) and the crew screen (title to
  // cards): the menu camera fits the runner inside them.
  const reportBand = useCallback((framing: 'home' | 'crew', band: DOMRect | null) => {
    const host = hostRef.current;
    const showcase = showcaseRef.current;
    if (!showcase) return;
    if (!band || !host) {
      showcase.setBand(null, framing);
      return;
    }
    const h = host.getBoundingClientRect();
    showcase.setBand({ top: band.top - h.top, bottom: band.bottom - h.top, height: h.height }, framing);
  }, []);
  const reportHomeBand = useCallback((band: DOMRect | null) => reportBand('home', band), [reportBand]);
  const reportCrewBand = useCallback((band: DOMRect | null) => reportBand('crew', band), [reportBand]);

  // The home diorama shows the world (and the sky slot) of the level to play next.
  const nextNumber = levels && progress ? currentLevelOf(levels, progress) : 1;
  const overrideZone = devZone();
  const nextZone = overrideZone ?? levels?.find((l) => l.number === nextNumber)?.zone ?? 'Jungle';
  useEffect(() => {
    showcaseRef.current?.setWorld(zoneId(nextZone), skySlotForLevel(nextNumber));
  }, [nextZone, nextNumber]);

  // ---- which 3D scene the stage shows for each screen ---------------------------------
  useEffect(() => {
    const stage = stageRef.current;
    const showcase = showcaseRef.current;
    if (!stage || !showcase) return;
    if (screen === 'run') return; // the run scene is attached by startRun
    if (screen === 'map' || screen === 'journey') {
      stage.setController(null);
      stage.stop(); // nothing 3D on the map: save battery
      return;
    }
    showcase.setFraming(screen === 'crew' ? 'crew' : 'home');
    showcase.setPose('idle');
    stage.setController(showcase);
    stage.start();
  }, [screen]);

  // ---- run lifecycle -----------------------------------------------------------
  const disposeRun = useCallback(() => {
    if (feedbackTimer.current) window.clearTimeout(feedbackTimer.current);
    if (powerTimer.current) window.clearTimeout(powerTimer.current);
    setPower(null);
    runRef.current?.dispose();
    runRef.current = null;
    lastQuestion.current = null;
  }, []);

  const showFeedback = useCallback((f: Feedback | null) => {
    if (feedbackTimer.current) window.clearTimeout(feedbackTimer.current);
    setFeedback(f);
    // Wrong-answer feedback ends with the recovery timeline, including after a pause.
    if (f && f.kind !== 'wrong') {
      const ms = f.kind === 'correct' ? 1200 : 1700;
      feedbackTimer.current = window.setTimeout(() => setFeedback(null), ms);
    }
  }, []);

  const startRun = useCallback(
    async (level: Level) => {
      const stage = stageRef.current;
      if (!stage || !progress || !levels) return;
      const bridge = embeddedHost();
      const hostRunId = bridge?.nextRunId();
      audio.unlock();
      audio.startMusic();
      disposeRun();
      // G5: the menu lets go of its sky, diorama, runner and companion before the level loads its own.
      stage.setController(null);
      showcaseRef.current?.suspend();
      setOverlay(null);
      setResult(null);
      setFeedback(null);
      setHud(null);
      setSelectedLevel(level);
      setScreen('run');
      setRunLoading(true);
      const run = new RunScene(
        level,
        progress.runner,
        progress.pace,
        {
          hud: (h) => {
            // A new question clears the previous answer's banner.
            if (h.question && h.question !== lastQuestion.current) {
              lastQuestion.current = h.question;
              showFeedback(null);
            }
            setHud(h);
          },
          feedback: showFeedback,
          // FEATURES: power-up toasts (picked up, shield used), 2.2 s each.
          power: (f) => {
            if (powerTimer.current) window.clearTimeout(powerTimer.current);
            setPower({ ...f, seq: ++powerSeq.current });
            powerTimer.current = window.setTimeout(() => setPower(null), 2200);
          },
          finish: (r) => {
            setResult(r);
            setOverlay('result');
            setProgress((p) => {
              if (!p) return p;
              const next = recordRun(p, level.number, r, levels.length);
              void saveProgress(next);
              if (hostRunId) bridge?.result(hostRunId, level.number, r, next);
              return next;
            });
          },
        },
        stage.quality.shadows,
        progress.companion,
      );
      runRef.current = run;
      try {
        await run.load();
      } catch {
        run.dispose();
        if (runRef.current !== run) return;
        runRef.current = null;
        setError('err_level');
        setRunLoading(false);
        return;
      }
      if (runRef.current !== run) return;
      stage.setController(run);
      if (bridge?.paused) {
        run.setPaused(true);
        setOverlay('pause');
        stage.stop();
      } else stage.start();
      setRunLoading(false);
    },
    [progress, levels, disposeRun, showFeedback],
  );

  const pause = useCallback(() => {
    const run = runRef.current;
    if (!run || run.phase === 'done' || run.phase === 'loading' || overlay) return;
    run.setPaused(true);
    setOverlay('pause');
  }, [overlay]);

  const resume = useCallback(() => {
    setOverlay(null);
    audio.unlock();
    runRef.current?.resumeWithCountdown();
  }, []);

  const leaveRunTo = useCallback(
    (target: Screen) => {
      disposeRun();
      // A paused run suspended WebAudio; restore menu audio without waking a background app.
      if (document.visibilityState === 'visible') audio.resume();
      setOverlay(null);
      setHud(null);
      setFeedback(null);
      setScreen(target);
    },
    [disposeRun],
  );

  // The Expo host owns navigation and app focus. Returning to a suspended run shows its Pause
  // menu; gameplay resumes only after the child taps Resume and sees the normal countdown.
  useEffect(() => {
    let bridge;
    try { bridge = embeddedHost(); } catch { return; } // Boot presents a load error for invalid hosts.
    return bridge?.onCommand(command => {
      if (command === 'resume') {
        if (screen !== 'map' && screen !== 'journey') stageRef.current?.start();
        if (overlay !== 'pause') audio.resume();
        return;
      }
      pause();
      stageRef.current?.stop();
      audio.suspend();
      if (command === 'exit') bridge.exit();
    });
  }, [pause, screen, overlay]);

  const exitToHost = useCallback(() => {
    audio.stopMusic(); audio.suspend(); stageRef.current?.stop();
    embeddedHost()?.exit();
  }, []);

  // Development-only hook for the automated play-test (scripts/playtest.cjs).
  useEffect(() => {
    if (!import.meta.env.DEV && import.meta.env.VITE_PLAYTEST !== '1') return;
    (window as unknown as { __ganitha: unknown }).__ganitha = {
      state: () => runRef.current?.debugState() ?? null,
      act: (a: 'left' | 'right' | 'jump') => runRef.current?.handle(a),
      quality: () => stageRef.current?.quality,
      perf: () => stageRef.current?.perf() ?? null,
      showcase: () => {
        const host = hostRef.current;
        return host ? (showcaseRef.current?.debugFraming(host.clientWidth, host.clientHeight) ?? null) : null;
      },
    };
  }, []);

  // Swipes and keys drive the runner while the run screen is up.
  useEffect(() => {
    if (screen !== 'run' || runLoading || !hudSurfaceRef.current) return;
    return attachRunnerInput(hudSurfaceRef.current, (action) => runRef.current?.handle(action));
  }, [screen, runLoading]);

  // Pause automatically when the app goes to the background.
  useEffect(
    () =>
      onAppPause(() => {
        if (screen === 'run') pause();
        audio.suspend();
      }),
    [screen, pause],
  );
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !embeddedHost()?.paused) audio.resume();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  useBackButton(screen === 'run' && !overlay ? pause : null);

  // ---- screen actions ------------------------------------------------------------
  const click = () => {
    audio.unlock();
    audio.play('click');
  };

  const selectRunner = (id: RunnerId) => {
    click();
    update({ runner: id });
    void showcaseRef.current?.setRunner(id);
    for (const r of ['navi', 'tharu', 'kavi'] as RunnerId[]) if (r !== id) void preloadRunner(r).catch(() => undefined);
  };

  // Saved straight away; the island shows the new companion, who says hello once it has popped in.
  const selectCompanion = (id: CompanionId | null) => {
    click();
    update({ companion: id });
    const showcase = showcaseRef.current;
    void showcase?.setCompanion(id);
    if (id) showcase?.greetCompanion();
  };

  const openLevel = (level: Level) => {
    click();
    setSelectedLevel(level);
    setOverlay('intro');
  };

  if (error) {
    return (
      <div className="app">
        <div className="loading">
          <div className="error-box">
            <p>{t(error, error === 'err_level' ? 'This level could not start. Please try again.' : 'The adventure could not load. Please try again.')}</p>
            <GameButton onClick={() => window.location.reload()}>{t('try_again', 'Try again')}</GameButton>
          </div>
        </div>
      </div>
    );
  }

  const ready = !!(levels && progress);
  const runner = runnerInfo(progress?.runner ?? 'navi');
  const nextLevel = levels?.find((l) => l.number === (selectedLevel?.number ?? 0) + 1) ?? null;

  return (
    <div className={`app bg-${screen} ${screen !== 'run' && richGlassAllowed(stageRef.current) ? 'rich-glass' : ''}`}>
      <div className="stage-host" ref={hostRef} />

      {ready && screen === 'home' && (
        <Home
          t={t}
          ready={ready}
          hasProgress={Object.keys(progress.stars).length > 0}
          nextLevel={currentLevel}
          onPlay={() => {
            click();
            audio.startMusic();
            setScreen(progress.runnerChosen ? 'map' : 'crew');
          }}
          onCrew={() => {
            click();
            setScreen('crew');
          }}
          onSettings={() => setOverlay('settings')}
          onJourney={() => {
            click();
            setScreen('journey');
          }}
          onBand={reportHomeBand}
          onExit={isEmbeddedGame() ? exitToHost : undefined}
        />
      )}

      {ready && screen === 'journey' && <Journey t={t} levels={levels} progress={progress} onBack={() => setScreen('home')} />}

      {ready && screen === 'crew' && (
        <Crew
          t={t}
          selected={progress.runner}
          onSelect={selectRunner}
          companion={progress.companion}
          onCompanion={selectCompanion}
          onConfirm={() => {
            click();
            update({ runnerChosen: true });
            setScreen('map');
          }}
          onBack={() => setScreen(progress.runnerChosen ? 'map' : 'home')}
          onSettings={() => setOverlay('settings')}
          onBand={reportCrewBand}
        />
      )}

      {ready && screen === 'map' && (
        <MapScreen
          t={t}
          levels={levels}
          progress={progress}
          currentLevel={currentLevel}
          onHome={() => setScreen('home')}
          onCrew={() => setScreen('crew')}
          onSettings={() => setOverlay('settings')}
          onOpenLevel={openLevel}
        />
      )}

      {ready && screen === 'run' && selectedLevel && (
        <RunHud
          t={t}
          hud={hud}
          feedback={feedback}
          levelNumber={selectedLevel.number}
          runnerName={runner.name}
          bankedCoins={progress.coins}
          runRecorded={result !== null}
          showTutorial={!progress.seenTutorial}
          helperOn={answerHelperOn(progress.answerHelper, selectedLevel.number, progress.pace === 'explorer')}
          paused={overlay === 'pause'}
          surfaceRef={hudSurfaceRef}
          onPause={pause}
          power={power}
        />
      )}

      {ready && overlay === 'intro' && selectedLevel && (
        <LevelIntro
          t={t}
          level={overrideZone ? { ...selectedLevel, zone: overrideZone } : selectedLevel}
          bestStars={progress.stars[selectedLevel.number] ?? 0}
          onStart={() => void startRun(selectedLevel)}
          onClose={() => setOverlay(null)}
        />
      )}

      {ready && overlay === 'pause' && selectedLevel && (
        <PauseMenu t={t} onResume={resume} onRestart={() => void startRun(selectedLevel)} onMap={() => leaveRunTo('map')} />
      )}

      {ready && overlay === 'result' && result && selectedLevel && (
        <Results
          t={t}
          result={result}
          reduceMotion={progress.reduceMotion}
          isLastLevel={!nextLevel}
          onNext={() => {
            leaveRunTo('map');
            if (nextLevel) {
              setSelectedLevel(nextLevel);
              setOverlay('intro');
            }
          }}
          onRetry={() => void startRun(selectedLevel)}
          onMap={() => leaveRunTo('map')}
        />
      )}

      {ready && overlay === 'settings' && (
        <Settings
          t={t}
          progress={progress}
          onChange={(patch) => {
            if (patch.sound || patch.music) audio.unlock();
            update(patch);
            if (patch.sound) audio.play('click');
          }}
          onClose={() => setOverlay(null)}
        />
      )}

      {(!ready || runLoading) && (
        <div className="loading">
          <div>
            <div className="spinner" />
            {runLoading ? t('getting_ready', 'Getting ready…') : t('loading_adventure', 'Loading adventure…')}
          </div>
        </div>
      )}
    </div>
  );
}
