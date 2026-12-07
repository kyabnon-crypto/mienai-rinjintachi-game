import * as THREE from 'three';
import { HenjiroAudioEngine } from './audioEngine';
import {
  LETTER_WORD_LIST,
  LETTER_WORD_MAP,
  REPLY_ORDERS,
} from './config';
import { HenjiroActor } from './henjiroActor';
import { PostStudyScene } from './postStudyScene';
import { HenjiroStateManager } from './state';
import {
  HenjiroRunStats,
  LetterWordDef,
  LetterWordId,
  ReplyOrderDef,
} from './types';

export interface LetterSystemCallbacks {
  onFloatingText: (label: string, sx: number, sy: number, color: string, sub?: string) => void;
  onComboChange: (combo: number, mult: number) => void;
  onStateDirty: () => void;
  onOrderChange: (order: ReplyOrderDef, filled: boolean[]) => void;
  onOrderCompleted: (title: string, message: string, sealsEarned: number) => void;
  onFeverChange: (active: boolean, pct: number, remainingSec: number) => void;
  onShieldChange: (shields: number) => void;
  onFlourishCooldownChange: (pct: number, ready: boolean) => void;
}

type CraftStage = 'smooth' | 'trace' | 'seal' | 'flyout';

interface CreaseLine {
  x1: number; // normalized inside paper [-0.44..0.44]
  y1: number;
  x2: number;
  y2: number;
  progress: number; // 0..1
  done: boolean;
}

interface TracePoint {
  nx: number; // normalized inside paper [-0.38..0.38]
  ny: number;
}

interface ActiveLetterCraft {
  word: LetterWordDef;
  replyLine: string;
  stage: CraftStage;
  enterAnim: number; // 0..1
  stageTimer: number;
  // Step 1: Smooth creases
  creases: CreaseLine[];
  // Step 2: One-stroke quill trace
  tracePoints: TracePoint[];
  traceIndex: number; // next checkpoint to reach (0..len-1)
  inkTrail: { x: number; y: number }[];
  // Step 3: Wax seal hold & release
  sealHolding: boolean;
  sealSize: number; // 0..1.35
  sealGrowSpeed: number;
  sealQuality: 'perfect' | 'good' | 'nice' | null;
  // Flyout animation
  flyProgress: number;
}

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

interface FxRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
  lineWidth: number;
}

const REPLY_LINES: Record<LetterWordId, string[]> = {
  gomen: ['ちゃんと届いているよ', 'もう気にしなくていいよ', 'やさしい夜になりますように'],
  arigato: ['こちらこそ、ありがとう', 'あたたかい気持ち、受け取ったよ', 'あなたの笑顔がすきだよ'],
  suki: ['その想い、たいせつにするね', 'ずっと覚えていてくれて嬉しい', '心の奥にそっとしまったよ'],
  matane: ['また、どこかで会おうね', 'つぎの季節も元気でね', '同じ月を見上げているよ'],
  daijoubu: ['だいじょうぶ、ひとりじゃないよ', '明日はきっと晴れるからね', 'そのままで、いいんだよ'],
};

const TRACE_PATTERNS: TracePoint[][] = [
  // Gentle wave
  [
    { nx: -0.34, ny: 0.04 },
    { nx: -0.17, ny: -0.14 },
    { nx: 0.0, ny: 0.06 },
    { nx: 0.17, ny: -0.14 },
    { nx: 0.34, ny: 0.04 },
  ],
  // Warm heart arc
  [
    { nx: 0.0, ny: -0.06 },
    { nx: -0.22, ny: -0.2 },
    { nx: -0.28, ny: 0.06 },
    { nx: 0.0, ny: 0.24 },
    { nx: 0.28, ny: 0.06 },
    { nx: 0.22, ny: -0.2 },
  ],
  // Crescent moon curve
  [
    { nx: -0.24, ny: -0.22 },
    { nx: -0.32, ny: 0.0 },
    { nx: -0.18, ny: 0.2 },
    { nx: 0.08, ny: 0.22 },
    { nx: 0.28, ny: 0.08 },
  ],
  // Shooting star Z-ribbon
  [
    { nx: -0.32, ny: -0.18 },
    { nx: 0.28, ny: -0.16 },
    { nx: -0.24, ny: 0.14 },
    { nx: 0.32, ny: 0.18 },
  ],
  // Star arch
  [
    { nx: -0.32, ny: 0.16 },
    { nx: -0.14, ny: -0.18 },
    { nx: 0.0, ny: 0.08 },
    { nx: 0.14, ny: -0.18 },
    { nx: 0.32, ny: 0.16 },
  ],
];

const FEVER_TRACE_PATTERNS: TracePoint[][] = [
  [
    { nx: -0.3, ny: 0.04 },
    { nx: 0.0, ny: -0.12 },
    { nx: 0.3, ny: 0.04 },
  ],
  [
    { nx: -0.28, ny: -0.12 },
    { nx: 0.0, ny: 0.14 },
    { nx: 0.28, ny: -0.12 },
  ],
];

export class LetterSystem {
  private studyScene: PostStudyScene;
  private actor: HenjiroActor;
  private audio: HenjiroAudioEngine;
  private gsm: HenjiroStateManager;
  private fxCanvas: HTMLCanvasElement;
  private fxCtx: CanvasRenderingContext2D;
  private callbacks: LetterSystemCallbacks;

  private fxWidth = 960;
  private fxHeight = 540;

  // Current letter being crafted on the desk
  private currentLetter: ActiveLetterCraft | null = null;
  private letterCount = 0;

  // Pointer state
  private pointerDown = false;
  private pointerX = 0;
  private pointerY = 0;
  private prevPointerX = 0;
  private prevPointerY = 0;

  // FX particles & ripples
  private particles: SparkParticle[] = [];
  private ripples: FxRipple[] = [];

  // Combo & Fever & Flourish
  public combo = 0;
  public feverGauge = 0;
  public isFever = false;
  public feverRemaining = 0;
  public shieldsRemaining = 0;
  private flourishCooldown = 0;

  // Active Reply Order
  private activeOrderIndex = 0;
  private activeOrder: ReplyOrderDef = REPLY_ORDERS[0];
  private orderFilled: boolean[] = [];

  public sessionStats: HenjiroRunStats = this.createEmptyStats();

  constructor(
    studyScene: PostStudyScene,
    actor: HenjiroActor,
    audio: HenjiroAudioEngine,
    gsm: HenjiroStateManager,
    fxCanvas: HTMLCanvasElement,
    callbacks: LetterSystemCallbacks
  ) {
    this.studyScene = studyScene;
    this.actor = actor;
    this.audio = audio;
    this.gsm = gsm;
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d')!;
    this.callbacks = callbacks;

    this.selectOrder(0);
    // Position Henjiro nicely on the left side of the desk so he is clearly visible next to the letter
    this.actor.setMotion(-2.35, 0.65, 0, 0, 1, { x: 0.4, z: 0.2 });
  }

  private createEmptyStats(): HenjiroRunStats {
    return {
      score: 0,
      lettersSmoothed: 0,
      repliesFinished: 0,
      ordersCompleted: 0,
      waxDispatches: 0,
      blotsCleared: 0,
      maxCombo: 0,
      lightEarned: 0,
      sealsEarned: 0,
    };
  }

  public resizeFx(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.fxWidth = Math.max(1, width);
    this.fxHeight = Math.max(1, height);
    this.fxCanvas.width = Math.round(this.fxWidth * dpr);
    this.fxCanvas.height = Math.round(this.fxHeight * dpr);
    this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public resetSession(spawnInitial = true): void {
    this.particles = [];
    this.ripples = [];
    this.currentLetter = null;
    this.letterCount = 0;
    this.pointerDown = false;

    this.combo = 0;
    this.feverGauge = 0;
    this.isFever = false;
    this.feverRemaining = 0;
    this.flourishCooldown = 0;
    this.shieldsRemaining = this.gsm.getShieldCount();
    this.sessionStats = this.createEmptyStats();

    this.actor.setMotion(-2.35, 0.65, 0, 0, 1, { x: 0.4, z: 0.2 });
    this.actor.setWritingSpot(false);

    this.selectOrder(Math.floor(Math.random() * REPLY_ORDERS.length));

    this.callbacks.onComboChange(0, 1);
    this.callbacks.onFeverChange(false, 0, 0);
    this.callbacks.onShieldChange(this.shieldsRemaining);
    this.callbacks.onFlourishCooldownChange(1, true);
    this.callbacks.onStateDirty();

    if (spawnInitial) {
      this.spawnNextLetter();
    }
  }

  public resetBeatCursors(_beatFloat: number): void {
    // Beat cursors are not needed for the hands-on letter crafting loop
  }

  public clearKeys(): void {
    this.pointerDown = false;
    if (this.currentLetter && this.currentLetter.stage === 'seal' && this.currentLetter.sealHolding) {
      this.releaseWaxSeal();
    }
  }

  public setKey(_dir: 'up' | 'down' | 'left' | 'right', _down: boolean): void {
    // Kept for API compatibility; movement is replaced by hands-on desk crafting
  }

  public setPointerTarget(_virtualX: number, _virtualY: number): void {
    // Legacy compatibility shim
  }

  private getPaperRect(): { cx: number; cy: number; w: number; h: number } {
    const w = Math.min(410, Math.max(255, this.fxWidth * 0.43));
    const h = Math.min(278, Math.max(178, this.fxHeight * 0.51));
    const cx = this.fxWidth * 0.52;
    const cy = this.fxHeight * 0.515;
    return { cx, cy, w, h };
  }

  private selectOrder(index: number): void {
    this.activeOrderIndex = index % REPLY_ORDERS.length;
    this.activeOrder = REPLY_ORDERS[this.activeOrderIndex];
    this.orderFilled = this.activeOrder.words.map(() => false);
    this.callbacks.onOrderChange(this.activeOrder, [...this.orderFilled]);
  }

  private pickNextWord(): LetterWordDef {
    // Prioritize words needed for the active order so players make satisfying progress
    const needed: LetterWordId[] = [];
    this.activeOrder.words.forEach((wid, idx) => {
      if (!this.orderFilled[idx]) needed.push(wid);
    });
    if (needed.length > 0 && Math.random() < 0.72) {
      const id = needed[Math.floor(Math.random() * needed.length)];
      return LETTER_WORD_MAP[id];
    }
    if (this.isFever && Math.random() < 0.45) {
      return LETTER_WORD_MAP.daijoubu;
    }
    const totalWeight = LETTER_WORD_LIST.reduce((s, w) => s + w.weight, 0);
    let r = Math.random() * totalWeight;
    for (const w of LETTER_WORD_LIST) {
      r -= w.weight;
      if (r <= 0) return w;
    }
    return LETTER_WORD_LIST[0];
  }

  private spawnNextLetter(): void {
    const word = this.pickNextWord();
    const lines = REPLY_LINES[word.id];
    const replyLine = lines[this.letterCount % lines.length];
    this.letterCount += 1;

    // Step 1 creases (1 in fever, 2-3 normally)
    const creaseCount = this.isFever ? 1 : Math.min(3, 2 + (this.letterCount % 2));
    const creases: CreaseLine[] = [];
    for (let i = 0; i < creaseCount; i++) {
      const t = creaseCount === 1 ? 0 : (i / (creaseCount - 1) - 0.5) * 0.48;
      const tilt = (i % 2 === 0 ? 1 : -1) * 0.14;
      creases.push({
        x1: -0.36,
        y1: t - tilt,
        x2: 0.36,
        y2: t + tilt,
        progress: 0,
        done: false,
      });
    }

    const patternPool = this.isFever ? FEVER_TRACE_PATTERNS : TRACE_PATTERNS;
    const rawPattern = patternPool[this.letterCount % patternPool.length];
    const tracePoints = rawPattern.map((p) => ({ nx: p.nx, ny: p.ny }));

    this.currentLetter = {
      word,
      replyLine,
      stage: 'smooth',
      enterAnim: 0,
      stageTimer: 0,
      creases,
      tracePoints,
      traceIndex: 0,
      inkTrail: [],
      sealHolding: false,
      sealSize: 0.18,
      sealGrowSpeed: this.isFever ? 0.85 : 0.72,
      sealQuality: null,
      flyProgress: 0,
    };
    this.actor.setWritingSpot(false);
  }

  public onPointerDown(vx: number, vy: number): void {
    this.pointerDown = true;
    this.pointerX = vx;
    this.pointerY = vy;
    this.prevPointerX = vx;
    this.prevPointerY = vy;

    const letter = this.currentLetter;
    if (!letter || letter.stage === 'flyout') return;

    if (letter.stage === 'smooth') {
      this.applySmoothAt(vx, vy, true);
    } else if (letter.stage === 'trace') {
      this.applyTraceAt(vx, vy);
    } else if (letter.stage === 'seal') {
      if (this.isFever) {
        // Instant perfect seal during MOONLIGHT REPLY!
        this.finishWaxSeal('perfect');
      } else {
        letter.sealHolding = true;
        letter.sealSize = 0.2;
        this.audio.playQuillTickSE(0.2);
      }
    }
  }

  public onPointerMove(vx: number, vy: number): void {
    this.prevPointerX = this.pointerX;
    this.prevPointerY = this.pointerY;
    this.pointerX = vx;
    this.pointerY = vy;

    if (!this.pointerDown) return;
    const letter = this.currentLetter;
    if (!letter || letter.stage === 'flyout') return;

    if (letter.stage === 'smooth') {
      this.applySmoothAt(vx, vy, false);
    } else if (letter.stage === 'trace') {
      this.applyTraceAt(vx, vy);
    }
  }

  public onPointerUp(): void {
    if (!this.pointerDown) return;
    this.pointerDown = false;
    const letter = this.currentLetter;
    if (letter && letter.stage === 'seal' && letter.sealHolding) {
      this.releaseWaxSeal();
    }
  }

  public onSealKeyDown(): void {
    const letter = this.currentLetter;
    if (!letter || letter.stage !== 'seal') return;
    if (this.isFever) {
      this.finishWaxSeal('perfect');
    } else if (!letter.sealHolding) {
      letter.sealHolding = true;
      letter.sealSize = 0.2;
      this.audio.playQuillTickSE(0.2);
    }
  }

  public onSealKeyUp(): void {
    const letter = this.currentLetter;
    if (letter && letter.stage === 'seal' && letter.sealHolding) {
      this.releaseWaxSeal();
    }
  }

  private distPointToSegment(
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number
  ): number {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 0.0001) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  private applySmoothAt(vx: number, vy: number, isTap: boolean): void {
    const letter = this.currentLetter;
    if (!letter || letter.stage !== 'smooth') return;
    const rect = this.getPaperRect();
    const moveDist = isTap ? 28 : Math.hypot(vx - this.prevPointerX, vy - this.prevPointerY);
    if (!isTap && moveDist < 2) return;

    const smoothBoost = 1 + this.gsm.state.upgrades.glassesChair * 0.18 + (this.isFever ? 1.5 : 0);
    let anyTouched = false;

    for (const c of letter.creases) {
      if (c.done) continue;
      const x1 = rect.cx + c.x1 * rect.w;
      const y1 = rect.cy + c.y1 * rect.h;
      const x2 = rect.cx + c.x2 * rect.w;
      const y2 = rect.cy + c.y2 * rect.h;
      const d = this.distPointToSegment(vx, vy, x1, y1, x2, y2);
      if (d <= 44) {
        anyTouched = true;
        const delta = (isTap ? 0.55 : Math.min(0.45, moveDist / 95)) * smoothBoost;
        c.progress = Math.min(1, c.progress + delta);
        if (c.progress >= 1) {
          c.done = true;
          this.sessionStats.lettersSmoothed += 1;
          this.audio.playLetterSmoothSE(this.combo, letter.word.id === 'daijoubu');
          this.spawnSparks((x1 + x2) * 0.5, (y1 + y2) * 0.5, letter.word.cssColor, 10);
          this.ripples.push({
            x: (x1 + x2) * 0.5,
            y: (y1 + y2) * 0.5,
            radius: 12,
            maxRadius: 56,
            color: letter.word.cssColor,
            alpha: 0.78,
            lineWidth: 2.5,
          });
          this.actor.triggerPickupPop();
        }
      }
    }

    if (anyTouched && !isTap && Math.random() < 0.35) {
      this.spawnSparks(vx, vy, '#fff2cf', 2);
    }

    if (letter.creases.every((c) => c.done)) {
      this.advanceToTrace();
    }
  }

  private advanceToTrace(): void {
    const letter = this.currentLetter;
    if (!letter) return;
    letter.stage = 'trace';
    letter.stageTimer = 0;
    letter.traceIndex = 0;
    letter.inkTrail = [];
    this.actor.setWritingSpot(true);
    const rect = this.getPaperRect();
    this.callbacks.onFloatingText('ぴんっと伸びた！', rect.cx, rect.cy - rect.h * 0.42, '#ffe8aa', '羽ペンでなぞろう');
  }

  private applyTraceAt(vx: number, vy: number): void {
    const letter = this.currentLetter;
    if (!letter || letter.stage !== 'trace') return;
    const rect = this.getPaperRect();

    // Add ink trail point if inside paper bounds
    if (
      Math.abs(vx - rect.cx) <= rect.w * 0.52 &&
      Math.abs(vy - rect.cy) <= rect.h * 0.52
    ) {
      const last = letter.inkTrail[letter.inkTrail.length - 1];
      if (!last || Math.hypot(vx - last.x, vy - last.y) >= 4) {
        letter.inkTrail.push({ x: vx, y: vy });
        if (letter.inkTrail.length > 160) letter.inkTrail.shift();
      }
    }

    // Generous hit radius for casual comfort, expanded by quillDesk upgrade
    const hitRadius = 38 + this.gsm.state.upgrades.quillDesk * 4 + (this.isFever ? 12 : 0);

    while (letter.traceIndex < letter.tracePoints.length) {
      const pt = letter.tracePoints[letter.traceIndex];
      const tx = rect.cx + pt.nx * rect.w;
      const ty = rect.cy + pt.ny * rect.h;
      const d = Math.hypot(vx - tx, vy - ty);
      if (d <= hitRadius) {
        letter.traceIndex += 1;
        const ratio = letter.traceIndex / letter.tracePoints.length;
        this.audio.playQuillTickSE(ratio);
        this.spawnSparks(tx, ty, '#ffe199', 8);
        this.ripples.push({
          x: tx,
          y: ty,
          radius: 8,
          maxRadius: 38,
          color: '#ffe199',
          alpha: 0.75,
          lineWidth: 2,
        });
        this.actor.triggerPickupPop();

        if (letter.traceIndex >= letter.tracePoints.length) {
          this.advanceToSeal();
          break;
        }
      } else {
        break;
      }
    }
  }

  private advanceToSeal(): void {
    const letter = this.currentLetter;
    if (!letter) return;
    letter.stage = 'seal';
    letter.stageTimer = 0;
    letter.sealHolding = false;
    letter.sealSize = 0.18;
    this.actor.setWritingSpot(false);
    const rect = this.getPaperRect();
    this.callbacks.onFloatingText(
      '返事が書けた！',
      rect.cx,
      rect.cy - rect.h * 0.42,
      '#ff9e94',
      this.isFever ? 'タップで即PERFECT封蝋！' : '赤い封蝋を長押しして離そう'
    );
  }

  private getPerfectBand(): { min: number; max: number } {
    const extra = this.gsm.state.upgrades.waxShelf * 0.028;
    return {
      min: Math.max(0.55, 0.72 - extra),
      max: Math.min(1.06, 0.92 + extra),
    };
  }

  private releaseWaxSeal(): void {
    const letter = this.currentLetter;
    if (!letter || letter.stage !== 'seal') return;
    letter.sealHolding = false;

    const band = this.getPerfectBand();
    const s = letter.sealSize;
    let quality: 'perfect' | 'good' | 'nice' = 'nice';
    if (s >= band.min && s <= band.max) {
      quality = 'perfect';
    } else if (s >= band.min - 0.16 && s <= band.max + 0.16) {
      quality = 'good';
    }
    this.finishWaxSeal(quality);
  }

  private finishWaxSeal(quality: 'perfect' | 'good' | 'nice'): void {
    const letter = this.currentLetter;
    if (!letter) return;

    letter.sealQuality = quality;
    letter.stage = 'flyout';
    letter.flyProgress = 0;
    letter.sealHolding = false;

    const rect = this.getPaperRect();
    const word = letter.word;

    const qualityMult = quality === 'perfect' ? 1.5 : quality === 'good' ? 1.2 : 1.0;
    const comboGain = quality === 'perfect' ? 2 : 1;
    this.combo += comboGain;
    if (this.combo > this.sessionStats.maxCombo) this.sessionStats.maxCombo = this.combo;
    if (this.combo > this.gsm.state.bestCombo) this.gsm.state.bestCombo = this.combo;

    const comboMult = 1 + Math.min(2.0, this.combo * 0.06);
    const feverMult = this.isFever ? 2 : 1;
    const lightGain = Math.round(
      word.baseValue * 2.4 * qualityMult * comboMult * feverMult * this.gsm.getLightMultiplier()
    );
    const scoreGain = Math.round(lightGain * 10);

    this.gsm.state.light += lightGain;
    this.gsm.state.totalLightEarned += lightGain;
    this.gsm.state.totalRepliesSent += 1;
    this.gsm.state.trayFill = Math.min(this.gsm.getTrayCapacity(), this.gsm.state.trayFill + 2);

    this.sessionStats.repliesFinished += 1;
    this.sessionStats.lightEarned += lightGain;
    this.sessionStats.score += scoreGain;
    if (quality === 'perfect') {
      this.sessionStats.blotsCleared += 1; // Track PERFECT seals in the 4th result metric
    }
    if (this.sessionStats.score > this.gsm.state.bestScore) {
      this.gsm.state.bestScore = this.sessionStats.score;
    }

    // Fever gauge charge
    if (!this.isFever) {
      this.feverGauge = Math.min(100, this.feverGauge + word.feverGain * (quality === 'perfect' ? 2.4 : 1.7));
      this.callbacks.onFeverChange(false, this.feverGauge, 0);
    }

    // Visual & Audio celebration
    this.audio.playReplyFinishSE();
    this.actor.triggerCelebrate();
    this.studyScene.spawnFlyingReplyLetter(new THREE.Vector3(-1.4, 1.35, 0.4), true);

    const sealLabel =
      quality === 'perfect'
        ? `✨ PERFECT SEAL! +${lightGain}`
        : quality === 'good'
          ? `💌 GOOD SEAL! +${lightGain}`
          : `✉️ NICE SEAL! +${lightGain}`;
    const sealColor =
      quality === 'perfect' ? '#ffe68c' : quality === 'good' ? '#ff9e94' : '#c8ddff';

    this.callbacks.onFloatingText(sealLabel, rect.cx, rect.cy - 24, sealColor, letter.replyLine);
    this.spawnSparks(rect.cx, rect.cy, sealColor, quality === 'perfect' ? 24 : 14);
    this.ripples.push({
      x: rect.cx,
      y: rect.cy,
      radius: 18,
      maxRadius: quality === 'perfect' ? 120 : 84,
      color: sealColor,
      alpha: 0.9,
      lineWidth: 3.5,
    });

    // Check active reply order match
    const matchIdx = this.activeOrder.words.findIndex(
      (wid, idx) => !this.orderFilled[idx] && (wid === word.id || word.id === 'daijoubu')
    );
    if (matchIdx >= 0) {
      this.orderFilled[matchIdx] = true;
      this.callbacks.onOrderChange(this.activeOrder, [...this.orderFilled]);

      if (this.orderFilled.every(Boolean)) {
        const bonusLight = Math.round(this.activeOrder.bonusLight * this.gsm.getLightMultiplier());
        const bonusSeals = this.activeOrder.bonusSeals;
        this.gsm.state.light += bonusLight;
        this.gsm.state.totalLightEarned += bonusLight;
        this.gsm.state.seals += bonusSeals;
        this.gsm.state.totalOrdersCompleted += 1;

        this.sessionStats.ordersCompleted += 1;
        this.sessionStats.lightEarned += bonusLight;
        this.sessionStats.sealsEarned += bonusSeals;

        this.audio.playOrderCompleteSE(false);
        this.studyScene.triggerWaxDispatchBurst(new THREE.Vector3(0, 1.2, 0));
        this.callbacks.onOrderCompleted(
          this.activeOrder.name,
          this.activeOrder.whisperMessage,
          bonusSeals
        );
        this.selectOrder(this.activeOrderIndex + 1);
      }
    }

    // Auto-dispatch tray when full for effortless casual flow
    if (this.gsm.state.trayFill >= this.gsm.getTrayCapacity()) {
      this.dispatchWaxTray();
    }

    this.callbacks.onComboChange(this.combo, comboMult);
    this.callbacks.onStateDirty();
  }

  /** Quill Flourish (Space / right button): Elegantly auto-completes the current step! */
  public triggerQuillFlourish(): void {
    if (this.flourishCooldown > 0) return;
    const letter = this.currentLetter;
    if (!letter || letter.stage === 'flyout') return;

    this.flourishCooldown = this.gsm.getFlourishCooldownSec();
    this.actor.triggerQuillFlourish(this.gsm.getFlourishRadius());
    this.audio.playFlourishSE(2);

    const rect = this.getPaperRect();
    this.spawnSparks(rect.cx, rect.cy, '#ffe89e', 18);
    this.ripples.push({
      x: rect.cx,
      y: rect.cy,
      radius: 20,
      maxRadius: 150,
      color: '#ffe89e',
      alpha: 0.85,
      lineWidth: 3.5,
    });

    if (letter.stage === 'smooth') {
      for (const c of letter.creases) {
        if (!c.done) {
          c.progress = 1;
          c.done = true;
          this.sessionStats.lettersSmoothed += 1;
        }
      }
      this.advanceToTrace();
    } else if (letter.stage === 'trace') {
      letter.traceIndex = letter.tracePoints.length;
      this.advanceToSeal();
    } else if (letter.stage === 'seal') {
      this.finishWaxSeal('perfect');
    }

    this.callbacks.onFlourishCooldownChange(0, false);
  }

  public dispatchWaxTray(): boolean {
    const cap = this.gsm.getTrayCapacity();
    if (this.gsm.state.trayFill < cap) return false;

    this.gsm.state.trayFill = 0;
    const seals = this.gsm.getSealsPerDispatch();
    this.gsm.state.seals += seals;
    this.gsm.state.totalWaxDispatches += 1;
    this.sessionStats.waxDispatches += 1;
    this.sessionStats.sealsEarned += seals;

    this.audio.playWaxDispatchSE();
    this.actor.triggerCelebrate();
    this.studyScene.triggerWaxDispatchBurst(new THREE.Vector3(-1.2, 1.3, 0.3));

    const rect = this.getPaperRect();
    this.callbacks.onFloatingText(
      `📮 ポスト便お届け！ +${seals} 心の手紙`,
      rect.cx,
      rect.cy - rect.h * 0.48,
      '#ffd88a'
    );
    this.callbacks.onStateDirty();
    return true;
  }

  public activateFever(): boolean {
    if (this.isFever || this.feverGauge < 100) return false;
    this.isFever = true;
    this.feverGauge = 100;
    this.feverRemaining = this.gsm.getFeverDurationSec();
    this.audio.playFeverSE();
    this.actor.triggerCelebrate();
    this.studyScene.triggerShake(0.28, 0.14);
    this.callbacks.onFeverChange(true, 100, this.feverRemaining);
    return true;
  }

  private spawnSparks(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 145;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 24,
        size: 2 + Math.random() * 3.2,
        color,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.32,
      });
    }
  }

  public update(elapsed: number, dt: number, _beatFloat: number, active: boolean): void {
    // Update cooldown
    if (this.flourishCooldown > 0) {
      this.flourishCooldown = Math.max(0, this.flourishCooldown - dt);
      const maxCd = this.gsm.getFlourishCooldownSec();
      const pct = Math.min(1, 1 - this.flourishCooldown / maxCd);
      this.callbacks.onFlourishCooldownChange(pct, this.flourishCooldown <= 0);
    }

    // Update fever timer
    if (this.isFever && active) {
      this.feverRemaining = Math.max(0, this.feverRemaining - dt);
      const pct = (this.feverRemaining / Math.max(1, this.gsm.getFeverDurationSec())) * 100;
      if (this.feverRemaining <= 0) {
        this.isFever = false;
        this.feverGauge = 0;
        this.callbacks.onFeverChange(false, 0, 0);
      } else {
        this.callbacks.onFeverChange(true, pct, this.feverRemaining);
      }
    }

    // Update active letter animation & seal growth
    if (active && this.currentLetter) {
      const letter = this.currentLetter;
      letter.enterAnim = Math.min(1, letter.enterAnim + dt * 4.2);
      letter.stageTimer += dt;

      if (letter.stage === 'seal' && letter.sealHolding) {
        letter.sealSize += letter.sealGrowSpeed * dt;
        if (letter.sealSize >= 1.24) {
          // Auto-release gently if held too long
          this.releaseWaxSeal();
        }
      } else if (letter.stage === 'flyout') {
        letter.flyProgress += dt * 2.5;
        if (letter.flyProgress >= 1) {
          this.spawnNextLetter();
        }
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
    }

    // Update ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.radius += (r.maxRadius - r.radius) * Math.min(1, dt * 8.5);
      r.alpha -= dt * 1.9;
      if (r.alpha <= 0.02) {
        this.ripples.splice(i, 1);
      }
    }

    this.renderFx(elapsed, active);
  }

  private renderFx(elapsed: number, active: boolean): void {
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.fxWidth, this.fxHeight);
    if (!active) return;

    const letter = this.currentLetter;
    if (letter) {
      this.drawLetterWorkspace(ctx, letter, elapsed);
    }

    // Draw ripples
    for (const r of this.ripples) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = Math.max(0, r.alpha);
      ctx.lineWidth = r.lineWidth;
      ctx.stroke();
      ctx.restore();
    }

    // Draw spark particles
    for (const p of this.particles) {
      const alpha = 1 - p.life / p.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + alpha * 0.6), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawLetterWorkspace(
    ctx: CanvasRenderingContext2D,
    letter: ActiveLetterCraft,
    elapsed: number
  ): void {
    const rect = this.getPaperRect();
    const enterEase = 1 - Math.pow(1 - letter.enterAnim, 3);

    let cx = rect.cx;
    let cy = rect.cy - (1 - enterEase) * 58;
    let scale = 0.88 + enterEase * 0.12;
    let rot = (1 - enterEase) * -0.06;
    let alpha = enterEase;

    if (letter.stage === 'flyout') {
      const u = letter.flyProgress;
      const ease = u * u;
      cx = rect.cx + ease * (this.fxWidth * 0.36);
      cy = rect.cy - ease * (this.fxHeight * 0.38) - Math.sin(u * Math.PI) * 35;
      scale = 1 - ease * 0.62;
      rot = ease * 0.42;
      alpha = Math.max(0, 1 - u * 1.15);
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(scale, scale);

    const w = rect.w;
    const h = rect.h;
    const hw = w / 2;
    const hh = h / 2;

    // Soft desk mat aura
    ctx.shadowColor = this.isFever ? 'rgba(255, 224, 138, 0.55)' : 'rgba(10, 14, 28, 0.65)';
    ctx.shadowBlur = this.isFever ? 28 : 22;
    ctx.shadowOffsetY = 10;

    // Paper or Folded Envelope body
    const isEnvelope = letter.stage === 'seal' || letter.stage === 'flyout';
    const paperGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
    if (isEnvelope) {
      paperGrad.addColorStop(0, '#fff7e6');
      paperGrad.addColorStop(1, '#efd9b8');
    } else {
      paperGrad.addColorStop(0, '#fffaf0');
      paperGrad.addColorStop(1, '#f4e3c5');
    }

    this.roundRect(ctx, -hw, -hh, w, h, 14);
    ctx.fillStyle = paperGrad;
    ctx.fill();

    // Reset shadow for crisp interior drawing
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Decorative gold border
    ctx.strokeStyle = this.isFever ? '#f5c249' : letter.word.cssColor;
    ctx.lineWidth = this.isFever ? 3 : 2;
    this.roundRect(ctx, -hw + 6, -hh + 6, w - 12, h - 12, 10);
    ctx.stroke();

    // Top step header bar inside paper
    const stepNum = letter.stage === 'smooth' ? 1 : letter.stage === 'trace' ? 2 : 3;
    const stepText =
      letter.stage === 'smooth'
        ? 'STEP 1/3  シワをスワイプで伸ばそう'
        : letter.stage === 'trace'
          ? 'STEP 2/3  光の点を一筆でなぞろう'
          : this.isFever
            ? 'STEP 3/3  タップで即PERFECT封蝋！'
            : 'STEP 3/3  封蝋を長押し→金の輪で離そう';

    ctx.fillStyle = 'rgba(72, 46, 32, 0.08)';
    this.roundRect(ctx, -hw + 14, -hh + 12, w - 28, 30, 8);
    ctx.fill();

    ctx.fillStyle = '#5c3b28';
    ctx.font = '700 13px "Zen Maru Gothic", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${letter.word.icon} 「${letter.word.wordText}」`, -hw + 22, -hh + 27);

    ctx.fillStyle = stepNum === 3 ? '#b53a32' : '#7b5136';
    ctx.font = '700 11.5px "Zen Maru Gothic", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(stepText, hw - 22, -hh + 27);

    // Subtle paper ruled lines for step 1 & 2
    if (!isEnvelope) {
      ctx.strokeStyle = 'rgba(138, 104, 72, 0.14)';
      ctx.lineWidth = 1;
      for (let row = -1; row <= 2; row++) {
        const ly = row * 34 + 10;
        ctx.beginPath();
        ctx.moveTo(-hw + 26, ly);
        ctx.lineTo(hw - 26, ly);
        ctx.stroke();
      }
    }

    // === STAGE 1: SMOOTH CREASES ===
    if (letter.stage === 'smooth') {
      // Subtle crumpled shadow overlay proportional to remaining creases
      const remaining = letter.creases.filter((c) => !c.done).length;
      if (remaining > 0) {
        ctx.fillStyle = `rgba(110, 78, 52, ${(remaining * 0.035).toFixed(3)})`;
        ctx.fillRect(-hw + 14, -hh + 46, w - 28, h - 60);
      }

      for (const c of letter.creases) {
        const x1 = c.x1 * w;
        const y1 = c.y1 * h + 14;
        const x2 = c.x2 * w;
        const y2 = c.y2 * h + 14;

        if (c.done) {
          ctx.strokeStyle = 'rgba(130, 196, 150, 0.35)';
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 6]);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          // Crumpled fold shadow
          ctx.strokeStyle = 'rgba(92, 62, 42, 0.45)';
          ctx.lineWidth = 7 * (1 - c.progress * 0.6);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x1, y1 + 3);
          ctx.lineTo(x2, y2 + 3);
          ctx.stroke();

          // Glowing swipe guide along crease
          const pulse = 0.65 + 0.35 * Math.sin(elapsed * 6);
          ctx.strokeStyle = `rgba(232, 134, 90, ${pulse.toFixed(2)})`;
          ctx.lineWidth = 3.5;
          ctx.setLineDash([10, 7]);
          ctx.lineDashOffset = -elapsed * 32;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.setLineDash([]);

          // Swipe arrow indicator
          const mx = (x1 + x2) * 0.5;
          const my = (y1 + y2) * 0.5;
          ctx.fillStyle = '#c85a3c';
          ctx.font = '700 12px "Zen Maru Gothic", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('⇄ こすって伸ばす', mx, my - 12);
        }
      }
    }

    // === STAGE 2: ONE-STROKE QUILL TRACE ===
    if (letter.stage === 'trace') {
      // Gentle reply whisper line at bottom of paper
      ctx.fillStyle = 'rgba(104, 72, 48, 0.72)';
      ctx.font = '500 14px "Shippori Mincho", serif';
      ctx.textAlign = 'center';
      ctx.fillText(`「${letter.replyLine}」`, 0, hh - 24);

      // Dashed guide path connecting trace points
      ctx.strokeStyle = 'rgba(182, 128, 72, 0.36)';
      ctx.lineWidth = 4;
      ctx.setLineDash([8, 8]);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      letter.tracePoints.forEach((pt, idx) => {
        const px = pt.nx * w;
        const py = pt.ny * h + 10;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.setLineDash([]);

      // Completed golden ink segments
      if (letter.traceIndex > 1) {
        ctx.strokeStyle = '#d98a2b';
        ctx.lineWidth = 5.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (let i = 0; i < letter.traceIndex; i++) {
          const pt = letter.tracePoints[i];
          const px = pt.nx * w;
          const py = pt.ny * h + 10;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Live player ink trail (converted to local coords)
      if (letter.inkTrail.length > 1) {
        ctx.strokeStyle = 'rgba(217, 138, 43, 0.72)';
        ctx.lineWidth = 4.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        letter.inkTrail.forEach((p, idx) => {
          const lx = p.x - cx;
          const ly = p.y - cy;
          if (idx === 0) ctx.moveTo(lx, ly);
          else ctx.lineTo(lx, ly);
        });
        ctx.stroke();
      }

      // Trace checkpoint nodes
      letter.tracePoints.forEach((pt, idx) => {
        const px = pt.nx * w;
        const py = pt.ny * h + 10;
        const reached = idx < letter.traceIndex;
        const isNext = idx === letter.traceIndex;

        if (isNext) {
          const pulse = 1 + 0.22 * Math.sin(elapsed * 7.5);
          ctx.beginPath();
          ctx.arc(px, py, 20 * pulse, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(235, 148, 52, 0.78)';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(px, py, isNext ? 13 : reached ? 9 : 10, 0, Math.PI * 2);
        ctx.fillStyle = reached ? '#f2b544' : isNext ? '#e06b4f' : '#ffffff';
        ctx.fill();
        ctx.strokeStyle = reached ? '#fff7dc' : '#b87642';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        ctx.fillStyle = reached || isNext ? '#ffffff' : '#8a5a38';
        ctx.font = '700 11px "Zen Maru Gothic", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(reached ? '✓' : String(idx + 1), px, py + 0.5);
      });
    }

    // === STAGE 3: RED WAX SEAL STAMP ===
    if (isEnvelope) {
      // Envelope diagonal flap lines
      ctx.strokeStyle = 'rgba(150, 112, 76, 0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-hw + 10, -hh + 48);
      ctx.lineTo(0, 18);
      ctx.lineTo(hw - 10, -hh + 48);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-hw + 10, hh - 10);
      ctx.lineTo(-22, 6);
      ctx.moveTo(hw - 10, hh - 10);
      ctx.lineTo(22, 6);
      ctx.stroke();

      const sealY = 16;
      const baseR = 54;
      const band = this.getPerfectBand();

      // Target PERFECT golden ring band
      if (letter.stage === 'seal') {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, sealY, baseR * ((band.min + band.max) * 0.5), 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(242, 181, 68, 0.42)';
        ctx.lineWidth = baseR * (band.max - band.min);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, sealY, baseR * band.min, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(242, 181, 68, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, sealY, baseR * band.max, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Growing red molten wax circle
      const waxR = Math.max(12, baseR * letter.sealSize);
      const inPerfect = letter.sealSize >= band.min && letter.sealSize <= band.max;
      const waxGrad = ctx.createRadialGradient(-waxR * 0.25, sealY - waxR * 0.25, 2, 0, sealY, waxR);
      waxGrad.addColorStop(0, inPerfect ? '#ff6f61' : '#e04842');
      waxGrad.addColorStop(1, inPerfect ? '#b82520' : '#8f1d1d');

      ctx.beginPath();
      ctx.arc(0, sealY, waxR, 0, Math.PI * 2);
      ctx.fillStyle = waxGrad;
      ctx.fill();
      ctx.strokeStyle = inPerfect ? '#ffe68c' : '#f5b7aa';
      ctx.lineWidth = inPerfect ? 3 : 2;
      ctx.stroke();

      // Inner embossed emblem
      ctx.fillStyle = '#fff3d6';
      ctx.font = `700 ${Math.round(Math.max(14, waxR * 0.52))}px "Zen Maru Gothic", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(letter.sealQuality === 'perfect' ? '★' : '♥', 0, sealY + 1);

      // Prompt text below wax
      if (letter.stage === 'seal') {
        ctx.fillStyle = letter.sealHolding && inPerfect ? '#c27b14' : '#6b422a';
        ctx.font = '700 13px "Zen Maru Gothic", sans-serif';
        const prompt = letter.sealHolding
          ? inPerfect
            ? '✨ いま離して！ PERFECT!'
            : 'ぐ〜っと長押し中…'
          : '赤い封蝋を長押し → 金の帯で離す';
        ctx.fillText(prompt, 0, hh - 22);
      }
    }

    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}
