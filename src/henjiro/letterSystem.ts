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

type LetterState = 'crumpled' | 'ready_seal' | 'sealed';

interface Floating3DLetter {
  id: number;
  word: LetterWordDef;
  replyLine: string;
  state: LetterState;
  group: THREE.Group;
  paperMesh: THREE.Mesh;
  waxMesh: THREE.Mesh;
  halo: THREE.Sprite;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  phase: number;
  age: number;
  maxAge: number;
  smoothAnim: number; // 0 = crumpled, 1 = flat bright letter
  linkSelected: boolean;
}

interface SwipePoint {
  x: number;
  y: number;
  age: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

interface FxRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
}

const REPLY_LINES: Record<LetterWordId, string[]> = {
  gomen: ['ちゃんと届いているよ', 'もう大丈夫だよ', 'やさしい夜になりますように'],
  arigato: ['こちらこそ、ありがとう', 'あたたかい気持ち受け取ったよ', 'あなたの笑顔がすきだよ'],
  suki: ['その想い、たいせつにするね', '心の奥にそっとしまったよ', 'ずっと覚えているよ'],
  matane: ['また、どこかで会おうね', '同じ月を見上げているよ', 'つぎの季節も元気でね'],
  daijoubu: ['だいじょうぶ、ひとりじゃないよ', '明日はきっと晴れるからね', 'そのままで、いいんだよ'],
};

function makeLetterBadgeTexture(word: LetterWordDef): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const g = canvas.getContext('2d')!;

  // Warm parchment paper
  const grad = g.createLinearGradient(0, 0, 256, 192);
  grad.addColorStop(0, '#fffaf0');
  grad.addColorStop(1, '#f0d8b2');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 192);

  // Colored border
  g.strokeStyle = word.cssColor;
  g.lineWidth = 10;
  g.strokeRect(10, 10, 236, 172);

  // Subtle ruled lines
  g.strokeStyle = 'rgba(130, 92, 58, 0.2)';
  g.lineWidth = 2;
  for (let y = 64; y <= 154; y += 30) {
    g.beginPath();
    g.moveTo(28, y);
    g.lineTo(228, y);
    g.stroke();
  }

  // Icon & Word
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '46px sans-serif';
  g.fillText(word.icon, 128, 72);

  g.fillStyle = '#4e2f1d';
  g.font = '700 30px "Zen Maru Gothic", sans-serif';
  g.fillText(word.shortName, 128, 138);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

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

  // 3D Letter pool living directly inside the PostStudyScene!
  private letterRoot = new THREE.Group();
  private letters: Floating3DLetter[] = [];
  private letterTextures: Partial<Record<LetterWordId, THREE.CanvasTexture>> = {};
  private nextId = 1;
  private spawnTimer = 0;

  // Full-screen swipe / link state
  private pointerDown = false;
  private swipeTrail: SwipePoint[] = [];
  private linkedIds: number[] = [];

  // FX
  private sparks: Spark[] = [];
  private rings: FxRing[] = [];

  // Combo / Fever / Flourish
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

    this.studyScene.worldGroup.add(this.letterRoot);
    for (const w of LETTER_WORD_LIST) {
      this.letterTextures[w.id] = makeLetterBadgeTexture(w);
    }

    this.selectOrder(0);
    this.actor.setMotion(0, 0.75, 0, 0, 1, { x: 0, z: 2.5 });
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

  private clearAll3DLetters(): void {
    for (const l of this.letters) {
      this.letterRoot.remove(l.group);
    }
    this.letters = [];
  }

  public resetSession(spawnInitial = true): void {
    this.clearAll3DLetters();
    this.swipeTrail = [];
    this.linkedIds = [];
    this.sparks = [];
    this.rings = [];
    this.pointerDown = false;
    this.spawnTimer = 0.25;

    this.combo = 0;
    this.feverGauge = 0;
    this.isFever = false;
    this.feverRemaining = 0;
    this.flourishCooldown = 0;
    this.shieldsRemaining = this.gsm.getShieldCount();
    this.sessionStats = this.createEmptyStats();

    this.actor.setMotion(0, 0.75, 0, 0, 1, { x: 0, z: 2.5 });
    this.actor.setWritingSpot(false);
    this.selectOrder(Math.floor(Math.random() * REPLY_ORDERS.length));

    this.callbacks.onComboChange(0, 1);
    this.callbacks.onFeverChange(false, 0, 0);
    this.callbacks.onShieldChange(this.shieldsRemaining);
    this.callbacks.onFlourishCooldownChange(1, true);
    this.callbacks.onStateDirty();

    if (spawnInitial) {
      for (let i = 0; i < 4; i++) {
        this.spawnFloatingLetter(i);
      }
    }
  }

  public resetBeatCursors(_beatFloat: number): void {
    // Continuous 3D airborne letter flow
  }

  public clearKeys(): void {
    this.pointerDown = false;
    this.linkedIds = [];
  }

  public setKey(_dir: 'up' | 'down' | 'left' | 'right', _down: boolean): void {}
  public setPointerTarget(_vx: number, _vy: number): void {}
  public onSealKeyDown(): void {
    // Seal any ready letter with Enter key
    const ready = this.letters.find((l) => l.state === 'ready_seal');
    if (ready) {
      this.sealAndSendLetter(ready, 1);
    }
  }
  public onSealKeyUp(): void {}

  private selectOrder(index: number): void {
    this.activeOrderIndex = index % REPLY_ORDERS.length;
    this.activeOrder = REPLY_ORDERS[this.activeOrderIndex];
    this.orderFilled = this.activeOrder.words.map(() => false);
    this.callbacks.onOrderChange(this.activeOrder, [...this.orderFilled]);
  }

  private pickNextWord(): LetterWordDef {
    const needed: LetterWordId[] = [];
    this.activeOrder.words.forEach((wid, idx) => {
      if (!this.orderFilled[idx]) needed.push(wid);
    });
    if (needed.length > 0 && Math.random() < 0.65) {
      return LETTER_WORD_MAP[needed[Math.floor(Math.random() * needed.length)]];
    }
    if (this.isFever && Math.random() < 0.45) {
      return LETTER_WORD_MAP.daijoubu;
    }
    const totalW = LETTER_WORD_LIST.reduce((s, w) => s + w.weight, 0);
    let r = Math.random() * totalW;
    for (const w of LETTER_WORD_LIST) {
      r -= w.weight;
      if (r <= 0) return w;
    }
    return LETTER_WORD_LIST[0];
  }

  private spawnFloatingLetter(slotHint?: number): void {
    if (this.letters.length >= (this.isFever ? 8 : 6)) return;

    const word = this.pickNextWord();
    const lines = REPLY_LINES[word.id];
    const replyLine = lines[this.nextId % lines.length];

    // Spread letters nicely across the entire 3D red-post study volume!
    const zones = [
      { x: -3.2, y: 2.25, z: -0.4 },
      { x: -1.1, y: 2.65, z: -0.9 },
      { x: 1.2, y: 2.65, z: -0.9 },
      { x: 3.2, y: 2.25, z: -0.4 },
      { x: -2.4, y: 1.55, z: 1.35 },
      { x: 2.4, y: 1.55, z: 1.35 },
      { x: 0.0, y: 1.85, z: 1.65 },
    ];

    // Pick a zone farthest from existing letters so they never overlap
    let bestZone = zones[slotHint !== undefined ? slotHint % zones.length : 0];
    if (slotHint === undefined) {
      let bestMinDist = -1;
      for (const z of zones) {
        let minDist = 999;
        for (const l of this.letters) {
          const d = Math.hypot(l.targetPos.x - z.x, l.targetPos.y - z.y, l.targetPos.z - z.z);
          if (d < minDist) minDist = d;
        }
        if (minDist > bestMinDist) {
          bestMinDist = minDist;
          bestZone = z;
        }
      }
    }

    const targetPos = new THREE.Vector3(
      bestZone.x + (Math.random() - 0.5) * 0.65,
      bestZone.y + (Math.random() - 0.5) * 0.35,
      bestZone.z + (Math.random() - 0.5) * 0.45
    );
    // Enter fluttering down from the ceiling mail-slot moonlight shaft!
    const startPos = new THREE.Vector3(
      (Math.random() - 0.5) * 1.6,
      5.4,
      -0.2 + (Math.random() - 0.5) * 0.8
    );

    const group = new THREE.Group();
    group.position.copy(startPos);

    // Big, crisp 3D parchment letter mesh
    const paperGeo = new THREE.BoxGeometry(1.18, 0.86, 0.04);
    const paperMat = new THREE.MeshStandardMaterial({
      map: this.letterTextures[word.id],
      emissive: new THREE.Color(word.emissiveHex),
      emissiveIntensity: 0.22,
      roughness: 0.65,
    });
    const paperMesh = new THREE.Mesh(paperGeo, paperMat);
    group.add(paperMesh);

    // Red wax seal disc (pops onto center once smoothed!)
    const waxMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.2, 0.06, 20),
      new THREE.MeshStandardMaterial({
        color: 0xd93832,
        emissive: 0x9c1b18,
        emissiveIntensity: 0.45,
        roughness: 0.35,
      })
    );
    waxMesh.rotation.x = Math.PI / 2;
    waxMesh.position.set(0, -0.02, 0.04);
    waxMesh.scale.setScalar(0.01);
    waxMesh.visible = false;
    group.add(waxMesh);

    // Glowing halo sprite behind letter
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.studyScene.glowTex,
        color: word.colorHex,
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.scale.set(2.3, 2.1, 1);
    halo.position.z = -0.08;
    group.add(halo);

    this.letterRoot.add(group);

    this.letters.push({
      id: this.nextId++,
      word,
      replyLine,
      state: 'crumpled',
      group,
      paperMesh,
      waxMesh,
      halo,
      pos: startPos,
      targetPos,
      phase: Math.random() * Math.PI * 2,
      age: 0,
      maxAge: 16,
      smoothAnim: 0,
      linkSelected: false,
    });
  }

  public onPointerDown(vx: number, vy: number): void {
    this.pointerDown = true;
    this.linkedIds = [];
    this.swipeTrail.push({ x: vx, y: vy, age: 0 });
    this.hitTestAt(vx, vy, true);
  }

  public onPointerMove(vx: number, vy: number): void {
    if (!this.pointerDown) return;
    const last = this.swipeTrail[this.swipeTrail.length - 1];
    if (!last || Math.hypot(vx - last.x, vy - last.y) >= 6) {
      this.swipeTrail.push({ x: vx, y: vy, age: 0 });
      if (this.swipeTrail.length > 42) this.swipeTrail.shift();
    }
    this.hitTestAt(vx, vy, false);
  }

  public onPointerUp(): void {
    if (!this.pointerDown) return;
    this.pointerDown = false;

    // If the player chained 2+ letters in one golden quill sweep, auto-seal & launch all of them to the round window!
    if (this.linkedIds.length >= 2) {
      const chainBonus = this.linkedIds.length;
      const toSend = this.letters.filter(
        (l) => this.linkedIds.includes(l.id) && l.state === 'ready_seal'
      );
      toSend.forEach((l) => {
        this.sealAndSendLetter(l, chainBonus);
      });
    }

    for (const l of this.letters) l.linkSelected = false;
    this.linkedIds = [];
    this.actor.setWritingSpot(false);
  }

  private hitTestAt(vx: number, vy: number, isInitialTap: boolean): void {
    const hitRadius = 68 + this.gsm.state.upgrades.quillDesk * 5;

    for (let i = this.letters.length - 1; i >= 0; i--) {
      const l = this.letters[i];
      if (l.state === 'sealed') continue;

      const proj = this.studyScene.projectToScreen(l.pos, this.fxWidth, this.fxHeight);
      if (!proj.visible) continue;
      const d = Math.hypot(vx - proj.x, vy - proj.y);
      if (d > hitRadius) continue;

      if (l.state === 'crumpled') {
        // Smooth & write reply in one crisp golden quill sweep!
        l.state = 'ready_seal';
        l.linkSelected = true;
        if (!this.linkedIds.includes(l.id)) {
          this.linkedIds.push(l.id);
        }
        this.sessionStats.lettersSmoothed += 1;
        this.audio.playLetterSmoothSE(this.combo + this.linkedIds.length, l.word.id === 'daijoubu');
        this.actor.setWritingSpot(true);
        this.actor.triggerPickupPop();
        this.actor.setMotion(this.actor.x, this.actor.z, 0, 0, 0.25, { x: l.pos.x, z: l.pos.z });

        this.spawnSparks(proj.x, proj.y, l.word.cssColor, 12);
        this.rings.push({
          x: proj.x,
          y: proj.y,
          radius: 14,
          maxRadius: 68,
          color: l.word.cssColor,
          alpha: 0.85,
        });

        // In fever mode, smoothing immediately seals and shoots to the window!
        if (this.isFever) {
          this.sealAndSendLetter(l, Math.max(2, this.linkedIds.length));
        } else if (this.linkedIds.length >= 2) {
          this.callbacks.onFloatingText(
            `🪶 ${this.linkedIds.length}つ つないだよ！`,
            proj.x,
            proj.y - 24,
            '#ffe694'
          );
        } else {
          this.callbacks.onFloatingText(
            'ぴんっとのびた！',
            proj.x,
            proj.y - 22,
            '#ffe8aa',
            'タップでとどける！ つづけてなぞってもOK'
          );
        }
      } else if (l.state === 'ready_seal' && isInitialTap && !this.linkedIds.includes(l.id)) {
        // Tap a smoothed glowing letter to stamp the red wax seal & launch it out the round window!
        this.sealAndSendLetter(l, 1);
      }
    }
  }

  private sealAndSendLetter(l: Floating3DLetter, chainCount: number): void {
    if (l.state === 'sealed') return;
    l.state = 'sealed';

    const proj = this.studyScene.projectToScreen(l.pos, this.fxWidth, this.fxHeight);

    this.combo += chainCount >= 2 ? 2 : 1;
    if (this.combo > this.sessionStats.maxCombo) this.sessionStats.maxCombo = this.combo;
    if (this.combo > this.gsm.state.bestCombo) this.gsm.state.bestCombo = this.combo;

    const comboMult = 1 + Math.min(2.2, this.combo * 0.06);
    const chainMult = chainCount >= 2 ? 1 + chainCount * 0.22 : 1;
    const feverMult = this.isFever ? 2 : 1;
    const gain = Math.round(
      l.word.baseValue * 1.9 * comboMult * chainMult * feverMult * this.gsm.getLightMultiplier()
    );

    this.gsm.state.light += gain;
    this.gsm.state.totalLightEarned += gain;
    this.gsm.state.totalRepliesSent += 1;
    this.gsm.state.trayFill = Math.min(this.gsm.getTrayCapacity(), this.gsm.state.trayFill + 1);

    this.sessionStats.repliesFinished += 1;
    this.sessionStats.lightEarned += gain;
    this.sessionStats.score += gain * 10;
    if (chainCount >= 2 || this.isFever) {
      this.sessionStats.blotsCleared += 1; // Count PERFECT / Chain seals
    }
    if (this.sessionStats.score > this.gsm.state.bestScore) {
      this.gsm.state.bestScore = this.sessionStats.score;
    }

    if (!this.isFever) {
      this.feverGauge = Math.min(100, this.feverGauge + l.word.feverGain * (chainCount >= 2 ? 1.8 : 1.25));
      this.callbacks.onFeverChange(false, this.feverGauge, 0);
    }

    // Launch real 3D sealed letter toward the round porthole window!
    this.studyScene.spawnFlyingReplyLetter(l.pos.clone(), true);
    this.audio.playReplyFinishSE();
    this.actor.triggerCelebrate();

    this.spawnSparks(proj.x, proj.y, '#ff9e94', 18);
    this.rings.push({
      x: proj.x,
      y: proj.y,
      radius: 16,
      maxRadius: 96,
      color: '#ffe494',
      alpha: 0.9,
    });
    this.callbacks.onFloatingText(
      chainCount >= 2 ? `✨ ${chainCount}つまとめてとどけた！ +${gain}` : `💌 とどけたよ！ +${gain}`,
      proj.x,
      proj.y - 20,
      chainCount >= 2 ? '#ffe68c' : '#ff9e94',
      l.replyLine
    );

    // Check active reply order
    const matchIdx = this.activeOrder.words.findIndex(
      (wid, idx) => !this.orderFilled[idx] && (wid === l.word.id || l.word.id === 'daijoubu')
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
        this.studyScene.triggerWaxDispatchBurst(new THREE.Vector3(0, 1.4, 0));
        this.callbacks.onOrderCompleted(
          this.activeOrder.name,
          this.activeOrder.whisperMessage,
          bonusSeals
        );
        this.selectOrder(this.activeOrderIndex + 1);
      }
    }

    if (this.gsm.state.trayFill >= this.gsm.getTrayCapacity()) {
      this.dispatchWaxTray();
    }

    // Remove 3D floating letter
    this.letterRoot.remove(l.group);
    const idx = this.letters.indexOf(l);
    if (idx >= 0) this.letters.splice(idx, 1);

    this.callbacks.onComboChange(this.combo, comboMult);
    this.callbacks.onStateDirty();
  }

  /** Quill Flourish (Space / right button): Smooths & seals ALL airborne letters in the room at once! */
  public triggerQuillFlourish(): void {
    if (this.flourishCooldown > 0) return;
    this.flourishCooldown = this.gsm.getFlourishCooldownSec();
    this.actor.triggerQuillFlourish(this.gsm.getFlourishRadius());
    this.audio.playFlourishSE(this.letters.length);
    this.studyScene.triggerShake(0.2, 0.14);

    const snapshot = [...this.letters];
    const count = Math.max(1, snapshot.length);
    snapshot.forEach((l) => {
      if (l.state === 'crumpled') this.sessionStats.lettersSmoothed += 1;
      this.sealAndSendLetter(l, count);
    });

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
    this.studyScene.triggerWaxDispatchBurst(new THREE.Vector3(0, 1.5, 0.4));
    this.callbacks.onFloatingText(
      `📮 ポスト便お届け！ +${seals} 心の手紙`,
      this.fxWidth * 0.5,
      this.fxHeight * 0.34,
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
      const a = Math.random() * Math.PI * 2;
      const s = 45 + Math.random() * 145;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 24,
        size: 2.2 + Math.random() * 3.2,
        color,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.3,
      });
    }
  }

  public update(elapsed: number, dt: number, _beatFloat: number, active: boolean): void {
    if (this.flourishCooldown > 0) {
      this.flourishCooldown = Math.max(0, this.flourishCooldown - dt);
      const maxCd = this.gsm.getFlourishCooldownSec();
      this.callbacks.onFlourishCooldownChange(
        Math.min(1, 1 - this.flourishCooldown / maxCd),
        this.flourishCooldown <= 0
      );
    }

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

    if (active) {
      // Spawn new 3D letters fluttering down from the post slot
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = this.isFever ? 0.52 : 1.05;
        this.spawnFloatingLetter();
      }

      // Animate all 3D letters floating gently in the study room
      for (let i = this.letters.length - 1; i >= 0; i--) {
        const l = this.letters[i];
        l.age += dt;
        l.pos.lerp(l.targetPos, 1 - Math.exp(-3.2 * dt));
        const bobY = Math.sin(elapsed * 2.1 + l.phase) * 0.14;
        const swayX = Math.cos(elapsed * 1.4 + l.phase) * 0.08;
        l.group.position.set(l.pos.x + swayX, l.pos.y + bobY, l.pos.z);

        // Billboard gently toward camera so icons & words are always super readable!
        l.group.lookAt(this.studyScene.camera.position);

        if (l.state === 'crumpled') {
          // Crumpled flutter tilt
          l.paperMesh.rotation.z = Math.sin(elapsed * 4.5 + l.phase) * 0.14;
          l.paperMesh.scale.set(0.86, 0.78, 1);
          l.waxMesh.visible = false;
        } else {
          // Smooth flat bright parchment + pulsing red wax seal target!
          l.smoothAnim = Math.min(1, l.smoothAnim + dt * 6);
          const s = 1.0 + l.smoothAnim * 0.16 + Math.sin(elapsed * 7 + l.phase) * 0.04;
          l.paperMesh.rotation.z = 0;
          l.paperMesh.scale.set(s, s, 1);
          l.waxMesh.visible = true;
          const ws = 0.9 + 0.18 * Math.sin(elapsed * 8 + l.phase);
          l.waxMesh.scale.setScalar(ws);
          (l.halo.material as THREE.SpriteMaterial).opacity = 0.88;
        }
      }
    }

    // Decay swipe trail
    for (let i = this.swipeTrail.length - 1; i >= 0; i--) {
      this.swipeTrail[i].age += dt;
      if (this.swipeTrail[i].age > 0.28) this.swipeTrail.splice(i, 1);
    }

    // Update FX
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.sparks.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.radius += (r.maxRadius - r.radius) * Math.min(1, dt * 8.5);
      r.alpha -= dt * 1.8;
      if (r.alpha <= 0.02) this.rings.splice(i, 1);
    }

    this.renderFx(elapsed, active);
  }

  private renderFx(elapsed: number, active: boolean): void {
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.fxWidth, this.fxHeight);
    if (!active) return;

    // Draw golden quill link lines between chained 3D letters!
    if (this.linkedIds.length >= 2) {
      ctx.save();
      ctx.strokeStyle = '#ffe28a';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = '#ffd264';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      let started = false;
      for (const id of this.linkedIds) {
        const l = this.letters.find((x) => x.id === id);
        if (!l) continue;
        const p = this.studyScene.projectToScreen(l.pos, this.fxWidth, this.fxHeight);
        if (!p.visible) continue;
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // Subtle floating prompt badge above ready_seal 3D letters (no 2D box!)
    for (const l of this.letters) {
      if (l.state !== 'ready_seal') continue;
      const p = this.studyScene.projectToScreen(l.pos, this.fxWidth, this.fxHeight);
      if (!p.visible) continue;
      const pulse = 1 + 0.12 * Math.sin(elapsed * 8 + l.phase);
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 44 * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 132, 120, 0.82)';
      ctx.lineWidth = 2.6;
      ctx.setLineDash([6, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '700 13.5px "Zen Maru Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(18, 12, 24, 0.85)';
      ctx.strokeText('タップでとどける！', p.x, p.y - 48);
      ctx.fillStyle = '#fff5de';
      ctx.fillText('タップでとどける！', p.x, p.y - 48);
      ctx.restore();
    }

    // Golden quill swipe ribbon across the full 3D screen
    if (this.swipeTrail.length >= 2) {
      ctx.save();
      for (let i = 1; i < this.swipeTrail.length; i++) {
        const a = this.swipeTrail[i - 1];
        const b = this.swipeTrail[i];
        const alpha = Math.max(0, 1 - b.age / 0.28);
        ctx.strokeStyle = `rgba(255, 228, 146, ${(alpha * 0.9).toFixed(2)})`;
        ctx.lineWidth = 2 + alpha * 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Rings & Sparks
    for (const r of this.rings) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = Math.max(0, r.alpha);
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    for (const p of this.sparks) {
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
}
