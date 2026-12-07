import './style.css';
import { LandscapeViewport } from '../game/viewport';
import { YumeatsumeAudioEngine } from './audioEngine';
import { YUMEATSUME_STORIES, YUMEATSUME_TRACKS } from './config';
import { DreamGreenhouseScene } from './dreamGreenhouseScene';
import { DreamVaultSystem } from './dreamVaultSystem';
import { YumeatsumeStateManager } from './state';
import { YumeatsumeTrackId, YumeatsumeUpgradeId } from './types';
import { YumeatsumeUIController } from './uiController';
import { YumeatsumeActor } from './yumeatsumeActor';

async function bootstrap(): Promise<void> {
  const appEl = document.getElementById('app') as HTMLElement;
  const gameCanvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const fxCanvas = document.getElementById('fx-canvas') as HTMLCanvasElement;

  const viewport = new LandscapeViewport(appEl);
  const gsm = new YumeatsumeStateManager();
  const audio = new YumeatsumeAudioEngine();
  audio.bgmVolume = gsm.state.settings.bgmVolume;
  audio.seVolume = gsm.state.settings.seVolume;
  audio.timingOffsetMs = gsm.state.settings.timingOffsetMs;

  const vaultScene = new DreamGreenhouseScene(gameCanvas);
  vaultScene.syncUpgrades(gsm.state);

  const actor = new YumeatsumeActor(vaultScene.worldGroup, vaultScene.glowTex);

  let started = false;
  let paused = false;
  let overlayPaused = false;
  let roundComplete = false;
  let lastStageCleared = false;
  let autoSaveTimer = 0;
  let shownOfflineToast = false;
  let prevUnlockedStories = gsm.getUnlockedStoriesCount();
  let activePointerId: number | null = null;

  const isGameFrozen = () => paused || overlayPaused;

  const applyViewportResize = () => {
    viewport.sync();
    const { width, height } = viewport.getSize();
    vaultScene.resize(width, height);
    system.resizeFx(width, height);
  };

  const checkStoryUnlock = () => {
    const nowCount = gsm.getUnlockedStoriesCount();
    if (nowCount > prevUnlockedStories) {
      const ep = YUMEATSUME_STORIES[nowCount - 1];
      prevUnlockedStories = nowCount;
      ui.showToast(`📖 受け取りのノート解放：第${ep.chapter}章`, `『${ep.title}』が読めるようになりました`, 'gold');
    }
  };

  const startStage = (trackId: YumeatsumeTrackId, advanceStage = false) => {
    roundComplete = false;
    paused = false;
    overlayPaused = false;
    activePointerId = null;
    vaultScene.setCameraMode('play');
    system.resetSession(true, advanceStage);
    ui.showResultModal(false);
    ui.showPauseModal(false);

    audio.init(trackId, true);
    ui.updateHUD(trackId);
  };

  const pauseGame = () => {
    if (!started || paused || roundComplete) return;
    paused = true;
    activePointerId = null;
    system.clearKeys();
    audio.pause();
    gsm.save();
    ui.showPauseModal(true, system.combo);
  };

  const resumeGame = () => {
    if (!started || !paused) return;
    paused = false;
    ui.showPauseModal(false);
    if (!overlayPaused) {
      audio.resume();
    }
    void viewport.enterLandscape().then(applyViewportResize);
  };

  const finishStage = (stageNum: number, cleared: boolean) => {
    if (roundComplete) return;
    roundComplete = true;
    lastStageCleared = cleared;
    activePointerId = null;
    system.clearKeys();
    if (gsm.state.satchelFill >= gsm.getSatchelCapacity()) {
      system.storeDreamSatchel();
    }
    gsm.save();
    const trackTitle = YUMEATSUME_TRACKS[gsm.state.selectedTrack].title;
    ui.showResultModal(true, trackTitle, { ...system.sessionStats }, { stageNum, cleared });
  };

  const returnToLobby = () => {
    if (!started) return;
    started = false;
    paused = false;
    overlayPaused = false;
    roundComplete = false;
    lastStageCleared = false;
    activePointerId = null;
    system.clearKeys();
    gsm.save();
    audio.stopAll();
    system.resetSession(false, false);
    vaultScene.setCameraMode('lobby');
    ui.returnToLobby();
    void viewport.exitLandscape().then(applyViewportResize);
  };

  const doLidOpen = () => {
    if (!started || isGameFrozen() || roundComplete) return;
    audio.unlockOnGesture();
    system.triggerLidOpen();
  };

  const ui = new YumeatsumeUIController(gsm, {
    onStart: () => {
      if (started) return;
      started = true;
      void viewport.enterLandscape().then(applyViewportResize);
      applyViewportResize();

      ui.enterGame();
      startStage(gsm.state.selectedTrack, false);

      if (gsm.offlineEarnedDrops > 0 && !shownOfflineToast) {
        shownOfflineToast = true;
        ui.showToast(
          '夢の保管庫に夢のしずくが集まりました',
          `不在中に +${gsm.offlineEarnedDrops.toLocaleString('ja-JP')} 夢のしずく`,
          'gold'
        );
      } else {
        ui.showToast(
          '夢ガラス瓶パズル — 夢の保管庫へようこそ',
          '同じ夢の瓶を3つ以上並べて「おかえり」とふたを開けよう！4つ揃えると綿菓子スペシャル瓶が誕生！',
          'conservatory'
        );
      }
    },

    onRetry: () => {
      if (!started) return;
      startStage(gsm.state.selectedTrack, lastStageCleared);
    },

    onPause: () => pauseGame(),
    onResume: () => resumeGame(),
    onReturnToLobby: () => returnToLobby(),

    onOverlayVisibilityChange: (open: boolean) => {
      overlayPaused = open;
      if (!started) return;
      if (roundComplete) {
        if (!open) {
          const trackTitle = YUMEATSUME_TRACKS[gsm.state.selectedTrack].title;
          ui.showResultModal(
            true,
            trackTitle,
            { ...system.sessionStats },
            { stageNum: system.stageNum, cleared: lastStageCleared }
          );
        }
        return;
      }
      if (open) {
        activePointerId = null;
        system.clearKeys();
        audio.pauseBgm();
      } else if (!paused) {
        audio.resume();
      }
    },

    onSelectTrack: async (trackId: YumeatsumeTrackId) => {
      if (isGameFrozen()) return;
      if (!gsm.isTrackUnlocked(trackId)) {
        const req = YUMEATSUME_TRACKS[trackId].unlockDomeLevel;
        ui.showToast(
          `${YUMEATSUME_TRACKS[trackId].shortLabel} は未解放です`,
          `「ガラス温室の天蓋と夢の光オーブ」を Lv.${req} にすると切替できます`,
          'conservatory'
        );
        return;
      }
      gsm.state.selectedTrack = trackId;
      gsm.save();
      await audio.switchTrack(trackId, 0, 0.5, true);
      ui.updateHUD(trackId);
      ui.showToast('楽曲を切り替えました', YUMEATSUME_TRACKS[trackId].title, 'conservatory');
    },

    onBuyUpgrade: (id: YumeatsumeUpgradeId) => {
      if (!gsm.buyUpgrade(id)) return;
      audio.playUpgradeSE();
      vaultScene.syncUpgrades(gsm.state);
      ui.updateHUD(audio.currentTrackId);

      if (id === 'glassDome' && gsm.state.upgrades.glassDome === 1) {
        ui.showToast('🎸 Melodic Core Ver. 解放！', '右上の楽曲ボタンからいつでも切替できます', 'gold');
      } else if (id === 'glassDome' && gsm.state.upgrades.glassDome === 2) {
        ui.showToast('🎹 Instrumental バージョン解放！', '全3バージョンの楽曲で夢の保管庫を楽しめます', 'gold');
      } else {
        checkStoryUnlock();
      }
    },

    onClickStoreSatchel: () => {
      if (!started || isGameFrozen() || roundComplete) return;
      audio.unlockOnGesture();
      system.storeDreamSatchel();
    },

    onClickFever: () => {
      if (!started || isGameFrozen() || roundComplete) return;
      audio.unlockOnGesture();
      if (system.activateFever()) {
        ui.showToast(
          '✨ NO EXPIRATION — 賞味期限のない夜！',
          '5手分のあいだ手数消費ゼロ＆しずく2倍＆綿菓子スペシャル瓶が降り注ぎます！',
          'gold'
        );
      }
    },

    onClickLidOpen: doLidOpen,

    onChangeBgmVol: (val) => {
      gsm.state.settings.bgmVolume = val;
      audio.setBgmVolume(val);
      gsm.save();
    },

    onChangeSeVol: (val) => {
      gsm.state.settings.seVolume = val;
      audio.setSeVolume(val);
      gsm.save();
    },

    onChangeOffset: (ms) => {
      gsm.state.settings.timingOffsetMs = ms;
      audio.setTimingOffsetMs(ms);
      gsm.save();
    },

    onResetSave: () => {
      gsm.reset();
      vaultScene.syncUpgrades(gsm.state);
      system.resetSession(false, false);
      prevUnlockedStories = 0;
      ui.updateHUD(audio.currentTrackId);
      ui.showToast('セーブデータを初期化しました', '新しい夜の夢集めがはじまります', 'conservatory');
    },
  });

  const system = new DreamVaultSystem(vaultScene, actor, audio, gsm, fxCanvas, {
    onFloatingText: (label, sx, sy, color, sub) => ui.spawnFloatingText(label, sx, sy, color, sub),
    onComboChange: (combo, mult) => ui.updateCombo(combo, mult),
    onStateDirty: () => {
      ui.updateHUD(audio.currentTrackId);
      checkStoryUnlock();
    },
    onOrderChange: (order, filled) => ui.updateOrder(order, filled),
    onOrderCompleted: (title, message, jarsEarned) => {
      ui.showToast(`✨ ${title} +${jarsEarned} おかえりの瓶`, message, 'gold');
      checkStoryUnlock();
    },
    onFeverChange: (active, pct, rem) => {
      ui.updateFever(active, pct, rem);
      if (!active) ui.updateHUD(audio.currentTrackId);
    },
    onShieldChange: (shields) => ui.updateShields(shields),
    onLidCooldownChange: (pct, ready, opening) => ui.updateLidCooldown(pct, ready, opening),
    onStageProgress: (stageNum, movesLeft, quotaRatio, feverMovesLeft) =>
      ui.updateStageProgress(stageNum, movesLeft, quotaRatio, feverMovesLeft),
    onStageComplete: (stageNum, cleared) => finishStage(stageNum, cleared),
  });

  applyViewportResize();

  actor
    .load('./assets/models/yumeatsume.glb')
    .then(() => ui.setModelReady(true))
    .catch((err) => {
      console.error('Failed to load yumeatsume.glb:', err);
      ui.setModelReady(true, '夢の保管庫の準備が整いました（軽量モード）');
    });

  // Pointer tap & swipe to swap glass dream jars
  gameCanvas.addEventListener('pointerdown', (e: PointerEvent) => {
    if (!started || isGameFrozen() || roundComplete) return;
    audio.unlockOnGesture();
    activePointerId = e.pointerId;
    gameCanvas.setPointerCapture(e.pointerId);
    const pt = viewport.clientToVirtual(e.clientX, e.clientY);
    system.onPointerDown(pt.x, pt.y);
  });

  gameCanvas.addEventListener('pointermove', (e: PointerEvent) => {
    if (activePointerId !== e.pointerId || !started || isGameFrozen() || roundComplete) return;
    const pt = viewport.clientToVirtual(e.clientX, e.clientY);
    system.onPointerMove(pt.x, pt.y);
  });

  const releasePointer = (e: PointerEvent) => {
    if (activePointerId === e.pointerId) {
      activePointerId = null;
      system.onPointerUp();
      try {
        gameCanvas.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
  };
  gameCanvas.addEventListener('pointerup', releasePointer);
  gameCanvas.addEventListener('pointercancel', releasePointer);

  window.addEventListener('keydown', (e) => {
    if (!started) return;
    if (!e.repeat && (e.code === 'Escape' || e.code === 'KeyP')) {
      if (roundComplete || overlayPaused) return;
      e.preventDefault();
      if (paused) resumeGame();
      else pauseGame();
      return;
    }
    if (isGameFrozen() || roundComplete) return;

    if (!e.repeat && (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight')) {
      e.preventDefault();
      doLidOpen();
    } else if (!e.repeat && (e.code === 'KeyE' || e.code === 'Enter')) {
      e.preventDefault();
      audio.unlockOnGesture();
      system.storeDreamSatchel();
    } else if (!e.repeat && e.code === 'KeyF') {
      e.preventDefault();
      audio.unlockOnGesture();
      if (system.activateFever()) {
        ui.showToast(
          '✨ NO EXPIRATION — 賞味期限のない夜！',
          '5手分のあいだ手数消費ゼロ＆しずく2倍＆綿菓子スペシャル瓶が降り注ぎます！',
          'gold'
        );
      }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && started && !paused && !roundComplete) {
      pauseGame();
    }
  });

  window.addEventListener('resize', applyViewportResize);
  window.addEventListener('orientationchange', () => setTimeout(applyViewportResize, 120));
  document.addEventListener('fullscreenchange', () => setTimeout(applyViewportResize, 80));

  let prevTime = performance.now();
  let elapsed = 0;

  function loop(now: number): void {
    requestAnimationFrame(loop);
    const dt = Math.max(0, Math.min(0.05, (now - prevTime) / 1000));
    prevTime = now;

    if (isGameFrozen()) {
      vaultScene.renderer.render(vaultScene.scene, vaultScene.camera);
      return;
    }

    elapsed += dt;
    const beatInfo = audio.update(dt, roundComplete || !started);

    const active = started && !roundComplete;
    if (active) {
      ui.updateBeatDots(beatInfo.beatIndex);

      autoSaveTimer += dt;
      if (autoSaveTimer >= 12) {
        autoSaveTimer = 0;
        gsm.save();
      }
    }

    system.update(elapsed, dt, beatInfo.beatFloat, active);
    const satchelRatio = gsm.state.satchelFill / Math.max(1, gsm.getSatchelCapacity());
    actor.update(
      elapsed,
      dt,
      active,
      beatInfo.beatPhase,
      system.isFever,
      system.isLidOpening,
      gsm.getReachRadius(),
      satchelRatio,
      system.shieldsRemaining
    );
    vaultScene.update(
      elapsed,
      dt,
      beatInfo.beatPhase,
      beatInfo.energy,
      system.isFever,
      system.isLidOpening
    );
  }

  requestAnimationFrame(loop);
}

void bootstrap();
