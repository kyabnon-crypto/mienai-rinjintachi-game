import * as THREE from 'three';
import { KazoeruAudioEngine } from './audioEngine';
import {
  KAZOERU_TRACKS,
  MEMORY_TOKEN_LIST,
  MEMORY_TOKEN_MAP,
  TALLY_ORDERS,
  TALLY_SPOTS,
} from './config';
import { KazoeruActor } from './kazoeruActor';
import { ParkStudyScene } from './parkStudyScene';
import { KazoeruStateManager } from './state';
import {
  KazoeruRunStats,
  MemoryTokenDef,
  MemoryTokenId,
  TallyOrderDef,
} from './types';

export interface CountingSystemCallbacks {
  onFloatingText: (label: string, sx: number, sy: number, color: string, sub?: string) => void;
  onComboChange: (combo: number, mult: number) => void;
  onStateDirty: () => void;
  onOrderChange: (order: TallyOrderDef, filled: boolean[]) => void;
  onOrderCompleted: (title: string, message: string, starsEarned: number) => void;
  onFeverChange: (active: boolean, pct: number, remainingSec: number) => void;
  onShieldChange: (shields: number) => void;
  onSwingTallyCooldownChange: (pct: number, ready: boolean, boosting: boolean) => void;
}

interface Sky3DMemory {
  id: number;
  def: MemoryTokenDef;
  group: THREE.Group;
  orbMesh: THREE.Mesh;
  badgeSprite: THREE.Sprite;
  halo: THREE.Sprite;
  pos: THREE.Vector3;
  vx: number;
  baseY: number;
  phase: number;
  counted: boolean;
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

function makeMemoryBadgeTexture(def: MemoryTokenDef): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);

  g.beginPath();
  g.arc(64, 64, 52, 0, Math.PI * 2);
  g.fillStyle = 'rgba(12, 18, 36, 0.64)';
  g.fill();
  g.strokeStyle = def.cssColor;
  g.lineWidth = 6;
  g.stroke();

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '56px sans-serif';
  g.fillText(def.icon, 64, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class CountingSystem {
  private parkScene: ParkStudyScene;
  private actor: KazoeruActor;
  private audio: KazoeruAudioEngine;
  private gsm: KazoeruStateManager;
  private fxCanvas: HTMLCanvasElement;
  private fxCtx: CanvasRenderingContext2D;
  private callbacks: CountingSystemCallbacks;

  private fxWidth = 960;
  private fxHeight = 540;

  // 3D floating memory lights drifting across the moonlit park sky!
  private skyRoot = new THREE.Group();
  private skyMemories: Sky3DMemory[] = [];
  private tokenTextures: Partial<Record<MemoryTokenId, THREE.CanvasTexture>> = {};
  private nextId = 1;
  private spawnTimer = 0.25;

  // Live "正" 5-stroke tally counter & Swing Pendulum Rhythm
  private currentStrokes = 0; // 0..4, completes a "正" at 5!
  private swingPhase = 0; // sin(swingPhase) = -1..1 pendulum position
  private swingBoostTimer = 0;
  public isSwingBoostActive = false;
  private swingCooldown = 0;

  // Combo / Fever / Shield
  public combo = 0;
  public feverGauge = 0;
  public isFever = false;
  public feverRemaining = 0;
  public shieldsRemaining = 0;

  // Active Order
  private activeOrderIndex = 0;
  private activeOrder: TallyOrderDef = TALLY_ORDERS[0];
  private orderFilled: boolean[] = [];

  private sparks: Spark[] = [];
  private rings: FxRing[] = [];

  public sessionStats: KazoeruRunStats = this.createEmptyStats();

  constructor(
    parkScene: ParkStudyScene,
    actor: KazoeruActor,
    audio: KazoeruAudioEngine,
    gsm: KazoeruStateManager,
    fxCanvas: HTMLCanvasElement,
    callbacks: CountingSystemCallbacks
  ) {
    this.parkScene = parkScene;
    this.actor = actor;
    this.audio = audio;
    this.gsm = gsm;
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d')!;
    this.callbacks = callbacks;

    this.parkScene.worldGroup.add(this.skyRoot);
    for (const def of MEMORY_TOKEN_LIST) {
      this.tokenTextures[def.id] = makeMemoryBadgeTexture(def);
    }

    this.selectOrder(0);
    this.actor.setMotion(0, 0.85, 0, 0, 1, { x: 0, z: 2.5 });
  }

  private createEmptyStats(): KazoeruRunStats {
    return {
      score: 0,
      tokensGathered: 0,
      talliesCompleted: 0,
      ordersCompleted: 0,
      scrollsArchived: 0,
      gustsCalmed: 0,
      maxCombo: 0,
      marksEarned: 0,
      starsEarned: 0,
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

  private clearAllSky(): void {
    for (const m of this.skyMemories) this.skyRoot.remove(m.group);
    this.skyMemories = [];
  }

  public resetSession(spawnInitial = true): void {
    this.clearAllSky();
    this.sparks = [];
    this.rings = [];
    this.spawnTimer = 0.2;

    this.currentStrokes = 0;
    this.swingPhase = 0;
    this.swingBoostTimer = 0;
    this.isSwingBoostActive = false;
    this.swingCooldown = 0;

    this.combo = 0;
    this.feverGauge = 0;
    this.isFever = false;
    this.feverRemaining = 0;
    this.shieldsRemaining = this.gsm.getShieldCount();
    this.sessionStats = this.createEmptyStats();

    this.actor.setMotion(0, 0.85, 0, 0, 1, { x: 0, z: 2.5 });
    this.actor.setWritingTally(false);
    this.selectOrder(Math.floor(Math.random() * TALLY_ORDERS.length));

    this.callbacks.onComboChange(0, 1);
    this.callbacks.onFeverChange(false, 0, 0);
    this.callbacks.onShieldChange(this.shieldsRemaining);
    this.callbacks.onSwingTallyCooldownChange(1, true, false);
    this.callbacks.onStateDirty();

    if (spawnInitial) {
      for (let i = 0; i < 4; i++) this.spawnSkyMemory(true);
    }
  }

  public resetBeatCursors(_beatFloat: number): void {}
  public clearKeys(): void {}
  public setKey(_dir: 'up' | 'down' | 'left' | 'right', _down: boolean): void {}
  public setPointerTarget(vx: number, vy: number): void {
    this.onPointerDown(vx, vy);
  }

  private selectOrder(index: number): void {
    this.activeOrderIndex = index % TALLY_ORDERS.length;
    this.activeOrder = TALLY_ORDERS[this.activeOrderIndex];
    this.orderFilled = this.activeOrder.items.map(() => false);
    this.callbacks.onOrderChange(this.activeOrder, [...this.orderFilled]);
  }

  private pickTokenDef(): MemoryTokenDef {
    if (this.isFever && Math.random() < 0.5) return MEMORY_TOKEN_MAP.starTally;
    const needed: MemoryTokenId[] = [];
    this.activeOrder.items.forEach((id, idx) => {
      if (!this.orderFilled[idx]) needed.push(id);
    });
    if (needed.length > 0 && Math.random() < 0.6) {
      return MEMORY_TOKEN_MAP[needed[Math.floor(Math.random() * needed.length)]];
    }
    const totalW = MEMORY_TOKEN_LIST.reduce((s, d) => s + d.weight, 0);
    let r = Math.random() * totalW;
    for (const d of MEMORY_TOKEN_LIST) {
      r -= d.weight;
      if (r <= 0) return d;
    }
    return MEMORY_TOKEN_LIST[0];
  }

  private spawnSkyMemory(randomX = false): void {
    if (this.skyMemories.length >= (this.isFever ? 8 : 6)) return;
    const def = this.pickTokenDef();
    const fromLeft = Math.random() < 0.5;
    const x = randomX ? (Math.random() - 0.5) * 6.8 : fromLeft ? -4.8 : 4.8;
    const y = 1.35 + Math.random() * 1.95;
    const z = -1.3 + Math.random() * 2.8;
    const speed = (0.75 + Math.random() * 0.65) * (fromLeft ? 1 : -1);

    const group = new THREE.Group();
    group.position.set(x, y, z);

    const orbMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 14, 12),
      new THREE.MeshStandardMaterial({
        color: def.colorHex,
        emissive: def.emissiveHex,
        emissiveIntensity: 0.95,
        roughness: 0.25,
      })
    );
    group.add(orbMesh);

    const badgeSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.tokenTextures[def.id],
        transparent: true,
        depthTest: false,
      })
    );
    badgeSprite.scale.set(0.96, 0.96, 1);
    group.add(badgeSprite);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.parkScene.glowTex,
        color: def.colorHex,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.scale.set(1.8, 1.8, 1);
    group.add(halo);

    this.skyRoot.add(group);

    this.skyMemories.push({
      id: this.nextId++,
      def,
      group,
      orbMesh,
      badgeSprite,
      halo,
      pos: new THREE.Vector3(x, y, z),
      vx: speed,
      baseY: y,
      phase: Math.random() * Math.PI * 2,
      counted: false,
    });
  }

  public onPointerDown(vx: number, vy: number): void {
    // 1. Check if tapping a drifting 3D memory light in the park!
    const hitR = 72 + this.gsm.state.upgrades.tallyNotebook * 4;
    let hitMem: Sky3DMemory | null = null;
    let bestD = hitR;
    for (const m of this.skyMemories) {
      if (m.counted) continue;
      const p = this.parkScene.projectToScreen(m.pos, this.fxWidth, this.fxHeight);
      const d = Math.hypot(vx - p.x, vy - p.y);
      if (d < bestD) {
        bestD = d;
        hitMem = m;
      }
    }

    if (hitMem) {
      const p = this.parkScene.projectToScreen(hitMem.pos, this.fxWidth, this.fxHeight);
      this.countSkyMemory(hitMem, p.x, p.y);
      return;
    }

    // 2. Tapping empty sky/park checks Swing Pendulum Rhythm peak!
    this.trySwingRhythmPump(vx, vy);
  }

  private trySwingRhythmPump(sx: number, sy: number): void {
    const swingVal = Math.abs(Math.sin(this.swingPhase));
    if (swingVal >= 0.72) {
      // Hit at the pendulum apex! Boost the 3D park swing & add a tally stroke!
      this.parkScene.triggerSwingBoost(0.75);
      this.audio.playStrokeTickSE(this.currentStrokes);
      this.actor.triggerPickupPop();
      this.addTallyStroke(1, sx, sy, '#ffe694', '🌙 ぴったりゆれた！ +1かく');
      this.rings.push({ x: sx, y: sy, radius: 14, maxRadius: 72, color: '#ffe694', alpha: 0.85 });
    } else {
      this.parkScene.triggerSwingBoost(0.28);
    }
  }

  private countSkyMemory(m: Sky3DMemory, sx: number, sy: number): void {
    m.counted = true;
    this.skyRoot.remove(m.group);
    const idx = this.skyMemories.indexOf(m);
    if (idx >= 0) this.skyMemories.splice(idx, 1);

    this.combo += 1;
    if (this.combo > this.sessionStats.maxCombo) this.sessionStats.maxCombo = this.combo;
    if (this.combo > this.gsm.state.bestCombo) this.gsm.state.bestCombo = this.combo;

    const mult = 1 + Math.min(2.2, this.combo * 0.06);
    const feverMult = this.isFever ? 2 : 1;
    const trackMult = KAZOERU_TRACKS[this.audio.currentTrackId].valueMultiplier;
    const gain = Math.round(m.def.baseValue * 1.6 * mult * feverMult * trackMult * this.gsm.getMarksMultiplier());

    this.gsm.state.marks += gain;
    this.gsm.state.totalMarksEarned += gain;
    this.gsm.state.notebookFill = Math.min(this.gsm.getNotebookCapacity(), this.gsm.state.notebookFill + 1);

    if (m.def.id === 'smile') this.gsm.state.totalSmilesCounted += 1;
    else if (m.def.id === 'tear') this.gsm.state.totalTearsCounted += 1;
    else if (m.def.id === 'effort') this.gsm.state.totalEffortsCounted += 1;

    this.sessionStats.tokensGathered += 1;
    this.sessionStats.marksEarned += gain;
    this.sessionStats.score += gain * 10;

    if (!this.isFever) {
      this.feverGauge = Math.min(100, this.feverGauge + m.def.feverGain * 1.45);
      this.callbacks.onFeverChange(false, this.feverGauge, 0);
    }

    this.audio.playGatherTokenSE(this.combo, m.def.id === 'starTally');
    this.actor.triggerPickupPop();
    this.actor.setMotion(this.actor.x, this.actor.z, 0, 0, 0.25, { x: m.pos.x, z: m.pos.z });
    this.spawnSparks(sx, sy, m.def.cssColor, 12);
    this.rings.push({ x: sx, y: sy, radius: 12, maxRadius: 62, color: m.def.cssColor, alpha: 0.85 });

    // Add 1 stroke (or 2 during fever!) to the live "正" tally!
    const strokesToAdd = this.isFever ? 2 : 1;
    this.addTallyStroke(strokesToAdd, sx, sy, m.def.cssColor, `${m.def.icon} カチッ！ +${gain}`);

    // Check active order
    const matchIdx = this.activeOrder.items.findIndex(
      (id, i) => !this.orderFilled[i] && (id === m.def.id || m.def.id === 'starTally')
    );
    if (matchIdx >= 0) {
      this.orderFilled[matchIdx] = true;
      this.callbacks.onOrderChange(this.activeOrder, [...this.orderFilled]);
      if (this.orderFilled.every(Boolean)) {
        const bonusMarks = Math.round(this.activeOrder.bonusMarks * this.gsm.getMarksMultiplier());
        const bonusStars = this.activeOrder.bonusStars;
        this.gsm.state.marks += bonusMarks;
        this.gsm.state.totalMarksEarned += bonusMarks;
        this.gsm.state.stars += bonusStars;
        this.gsm.state.totalOrdersCompleted += 1;
        this.sessionStats.ordersCompleted += 1;
        this.sessionStats.marksEarned += bonusMarks;
        this.sessionStats.starsEarned += bonusStars;

        this.audio.playOrderCompleteSE(false);
        this.parkScene.triggerSwingBoost(0.85);
        this.callbacks.onOrderCompleted(
          this.activeOrder.name,
          this.activeOrder.whisperMessage,
          bonusStars
        );
        this.selectOrder(this.activeOrderIndex + 1);
      }
    }

    if (this.gsm.state.notebookFill >= this.gsm.getNotebookCapacity()) {
      this.archiveScroll();
    }

    this.parkScene.syncCounts(
      this.gsm.state.totalSmilesCounted,
      this.gsm.state.totalTearsCounted,
      this.gsm.state.totalEffortsCounted,
      this.gsm.state.totalTallies
    );
    this.callbacks.onComboChange(this.combo, mult);
    this.callbacks.onStateDirty();
  }

  private addTallyStroke(
    strokes: number,
    sx: number,
    sy: number,
    color: string,
    defaultLabel: string
  ): void {
    this.currentStrokes += strokes;
    if (this.currentStrokes >= 5) {
      this.currentStrokes -= 5;
      this.gsm.state.totalTallies += 1;
      this.sessionStats.talliesCompleted += 1;

      const bonusMarks = Math.round(64 * (this.isFever ? 2 : 1) * this.gsm.getMarksMultiplier());
      this.gsm.state.marks += bonusMarks;
      this.gsm.state.totalMarksEarned += bonusMarks;
      this.sessionStats.marksEarned += bonusMarks;
      this.sessionStats.score += bonusMarks * 10;

      this.audio.playTallyCompleteSE();
      this.actor.triggerCelebrate();
      this.parkScene.triggerSwingBoost(0.95);
      this.parkScene.updateMechanicalCounter(this.gsm.state.totalTallies);

      this.callbacks.onFloatingText(
        `⭐「正」かんせい！ +${bonusMarks}`,
        sx,
        sy - 24,
        '#ffe68c',
        'ブランコが大きくゆれたよ！'
      );
      this.spawnSparks(sx, sy, '#ffe68c', 20);
    } else {
      this.callbacks.onFloatingText(defaultLabel, sx, sy - 18, color);
    }
  }

  /** Swing Tally skill (🌙 / Space): Big 3D swing boost & counts ALL visible sky memories at once! */
  public triggerSwingTally(): void {
    if (this.swingCooldown > 0) return;
    this.swingCooldown = this.gsm.getSwingTallyCooldownSec();
    this.isSwingBoostActive = true;
    this.swingBoostTimer = 1.4;

    this.audio.playSwingTallySE();
    this.actor.triggerSwingWave(this.gsm.getSwingTallyRadius());
    this.parkScene.triggerSwingBoost(1.1);
    this.parkScene.triggerShake(0.18, 0.22);

    const snapshot = [...this.skyMemories];
    snapshot.forEach((m) => {
      const p = this.parkScene.projectToScreen(m.pos, this.fxWidth, this.fxHeight);
      this.countSkyMemory(m, p.x, p.y);
    });
    if (snapshot.length === 0) {
      this.addTallyStroke(2, this.fxWidth * 0.5, this.fxHeight * 0.4, '#ffe694', '🌙 ブランコゆらし！ +2かく');
    }

    this.callbacks.onSwingTallyCooldownChange(0, false, true);
  }

  public archiveScroll(): boolean {
    const cap = this.gsm.getNotebookCapacity();
    if (this.gsm.state.notebookFill < cap) return false;
    this.gsm.state.notebookFill = 0;
    const stars = this.gsm.getStarsPerScroll();
    this.gsm.state.stars += stars;
    this.gsm.state.totalScrollsArchived += 1;
    this.sessionStats.scrollsArchived += 1;
    this.sessionStats.starsEarned += stars;

    this.audio.playOrderCompleteSE(false);
    this.actor.triggerCelebrate();
    this.parkScene.spawnScrollArchiveArc(0, 0.5);
    this.callbacks.onFloatingText(
      `📜 まきものほぞん！ +${stars} えらかったねの星`,
      this.fxWidth * 0.5,
      this.fxHeight * 0.34,
      '#ffe49e'
    );
    this.callbacks.onStateDirty();
    return true;
  }

  public activateFever(): boolean {
    if (this.isFever || this.feverGauge < 100) return false;
    this.isFever = true;
    this.feverGauge = 100;
    this.feverRemaining = this.gsm.getFeverDurationSec();
    this.audio.playFeverStartSE();
    this.actor.triggerCelebrate();
    this.parkScene.triggerSwingBoost(1.0);
    this.callbacks.onFeverChange(true, 100, this.feverRemaining);
    return true;
  }

  private spawnSparks(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 40 + Math.random() * 135;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 22,
        size: 2.2 + Math.random() * 3.2,
        color,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.3,
      });
    }
  }

  public update(elapsed: number, dt: number, beatFloat: number, active: boolean): void {
    // Sync pendulum swing phase gently to the song beat!
    this.swingPhase = beatFloat * Math.PI * 0.5;

    if (this.swingBoostTimer > 0) {
      this.swingBoostTimer = Math.max(0, this.swingBoostTimer - dt);
      if (this.swingBoostTimer <= 0) this.isSwingBoostActive = false;
    }
    if (this.swingCooldown > 0) {
      this.swingCooldown = Math.max(0, this.swingCooldown - dt);
      const maxCd = this.gsm.getSwingTallyCooldownSec();
      this.callbacks.onSwingTallyCooldownChange(
        Math.min(1, 1 - this.swingCooldown / Math.max(0.5, maxCd)),
        this.swingCooldown <= 0,
        this.isSwingBoostActive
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
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = this.isFever ? 0.55 : 0.95;
        this.spawnSkyMemory(false);
      }

      for (let i = this.skyMemories.length - 1; i >= 0; i--) {
        const m = this.skyMemories[i];
        m.pos.x += m.vx * dt;
        m.pos.y = m.baseY + Math.sin(elapsed * 2.2 + m.phase) * 0.22;
        m.group.position.copy(m.pos);
        m.orbMesh.rotation.y = elapsed * 1.4 + m.phase;

        // Wrap around gently if it drifts off the park
        if (m.pos.x > 5.4 || m.pos.x < -5.4) {
          this.skyRoot.remove(m.group);
          this.skyMemories.splice(i, 1);
        }
      }

      // Update the 4 3D tally spots subtly to show live "正" progress
      for (let i = 0; i < TALLY_SPOTS.length; i++) {
        this.parkScene.updateSpotVisual(i, this.currentStrokes, false, this.isFever, elapsed);
      }
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.sparks.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.radius += (r.maxRadius - r.radius) * Math.min(1, dt * 8);
      r.alpha -= dt * 1.8;
      if (r.alpha <= 0.02) this.rings.splice(i, 1);
    }

    this.renderFx(elapsed, active);
  }

  private renderFx(_elapsed: number, active: boolean): void {
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.fxWidth, this.fxHeight);
    if (!active) return;

    // 1. Live "正" 5-stroke chalk glyph floating cleanly near top-left of open sky (no heavy panel!)
    const gx = this.fxWidth * 0.14;
    const gy = this.fxHeight * 0.34;
    this.drawTallyGlyph(ctx, gx, gy, 34, this.currentStrokes);

    ctx.save();
    ctx.font = '700 12px "Zen Maru Gothic", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(10, 14, 28, 0.88)';
    const tallyTxt = `あと ${5 - this.currentStrokes} かく`;
    ctx.strokeText(tallyTxt, gx, gy + 32);
    ctx.fillStyle = '#ffe8a8';
    ctx.fillText(tallyTxt, gx, gy + 32);
    ctx.restore();

    // 2. Subtle Pendulum Swing Rhythm Arc at bottom center (above HUD bar)
    const cx = this.fxWidth * 0.5;
    const cy = this.fxHeight * 0.78;
    const arcW = Math.min(200, this.fxWidth * 0.24);
    const swingVal = Math.sin(this.swingPhase); // -1..1
    const atApex = Math.abs(swingVal) >= 0.72;

    ctx.save();
    ctx.strokeStyle = 'rgba(200, 224, 255, 0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - arcW / 2, cy);
    ctx.quadraticCurveTo(cx, cy + 20, cx + arcW / 2, cy);
    ctx.stroke();

    // Apex sweet zones on left & right ends
    ctx.fillStyle = atApex ? 'rgba(255, 230, 140, 0.85)' : 'rgba(255, 230, 140, 0.32)';
    ctx.beginPath();
    ctx.arc(cx - arcW / 2, cy, 8, 0, Math.PI * 2);
    ctx.arc(cx + arcW / 2, cy, 8, 0, Math.PI * 2);
    ctx.fill();

    // Moving swing dot
    const px = cx + swingVal * (arcW / 2);
    const py = cy + (1 - swingVal * swingVal) * 10;
    ctx.beginPath();
    ctx.arc(px, py, atApex ? 11 : 8, 0, Math.PI * 2);
    ctx.fillStyle = atApex ? '#ffe894' : '#a8d4ff';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    if (atApex) {
      ctx.font = '700 12px "Zen Maru Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(10, 14, 28, 0.88)';
      ctx.strokeText('いまタップでブランコ！', cx, cy - 14);
      ctx.fillStyle = '#fff2b2';
      ctx.fillText('いまタップでブランコ！', cx, cy - 14);
    }
    ctx.restore();

    // Rings & sparks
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

  private drawTallyGlyph(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    strokes: number
  ): void {
    const hs = size * 0.5;
    const segs: [number, number, number, number][] = [
      [cx - hs, cy - hs, cx + hs, cy - hs], // 1: top horizontal
      [cx, cy - hs, cx, cy + hs],           // 2: center vertical
      [cx, cy, cx + hs * 0.85, cy],         // 3: middle right horizontal
      [cx - hs * 0.62, cy - hs * 0.12, cx - hs * 0.62, cy + hs], // 4: left vertical
      [cx - hs * 1.05, cy + hs, cx + hs * 1.05, cy + hs], // 5: bottom horizontal
    ];

    ctx.save();
    ctx.lineCap = 'round';
    // Faint chalk guide
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 5;
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    // Drawn golden strokes
    ctx.strokeStyle = '#ffe896';
    ctx.lineWidth = 6;
    ctx.shadowColor = '#ffd464';
    ctx.shadowBlur = 10;
    for (let i = 0; i < Math.min(5, strokes); i++) {
      const [x1, y1, x2, y2] = segs[i];
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
