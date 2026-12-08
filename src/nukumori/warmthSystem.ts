import * as THREE from 'three';
import { NukumoriAudioEngine } from './audioEngine';
import {
  BENCH_SPOTS,
  NUKUMORI_TRACKS,
  WARMTH_ORDERS,
} from './config';
import { NukumoriActor } from './nukumoriActor';
import { NukumoriStateManager } from './state';
import {
  NukumoriRunStats,
  WarmthOrderDef,
} from './types';
import { VendingScene } from './vendingScene';

export interface WarmthSystemCallbacks {
  onFloatingText: (label: string, sx: number, sy: number, color: string, sub?: string) => void;
  onComboChange: (combo: number, mult: number) => void;
  onStateDirty: () => void;
  onOrderChange: (order: WarmthOrderDef, filled: boolean[]) => void;
  onOrderCompleted: (title: string, message: string, bottlesEarned: number) => void;
  onFeverChange: (active: boolean, pct: number, remainingSec: number) => void;
  onShieldChange: (shields: number) => void;
  onWaveCooldownChange: (pct: number, ready: boolean) => void;
}

interface BenchGaugeState {
  id: number;
  shortName: string;
  visitorLine: string;
  worldX: number;
  worldZ: number;
  temp: number; // 0..100
  comfortGauge: number; // 0..100
  frostTimer: number;
  frostWarning: number;
  overheatTimer: number;
  visitorTimer: number;
  heating: boolean;
  venting: boolean;
}

interface SteamParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export class WarmthSystem {
  private vendingScene: VendingScene;
  private actor: NukumoriActor;
  private audio: NukumoriAudioEngine;
  private gsm: NukumoriStateManager;
  private fxCanvas: HTMLCanvasElement;
  private fxCtx: CanvasRenderingContext2D;
  private callbacks: WarmthSystemCallbacks;

  private fxWidth = 960;
  private fxHeight = 540;

  private benches: BenchGaugeState[] = [];
  private activePointerBench: { id: number; mode: 'heat' | 'vent' } | null = null;
  private gustSpawnTimer = 2.4;

  public combo = 0;
  public feverGauge = 0;
  public isFever = false;
  public feverRemaining = 0;
  public shieldsRemaining = 0;
  private waveCooldown = 0;

  private activeOrderIndex = 0;
  private activeOrder: WarmthOrderDef = WARMTH_ORDERS[0];
  private orderFilled: boolean[] = [];
  private particles: SteamParticle[] = [];

  public sessionStats: NukumoriRunStats = this.createEmptyStats();

  constructor(
    vendingScene: VendingScene,
    actor: NukumoriActor,
    audio: NukumoriAudioEngine,
    gsm: NukumoriStateManager,
    fxCanvas: HTMLCanvasElement,
    callbacks: WarmthSystemCallbacks
  ) {
    this.vendingScene = vendingScene;
    this.actor = actor;
    this.audio = audio;
    this.gsm = gsm;
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d')!;
    this.callbacks = callbacks;

    this.initBenches();
    this.selectOrder(0);
    this.actor.setMotion(0, 0.25, 0, 0, 1, { x: 0, z: 2.5 });
  }

  private createEmptyStats(): NukumoriRunStats {
    return {
      benchesWarmed: 0,
      itemsCollected: 0,
      ordersCompleted: 0,
      frostsMelted: 0,
      maxCombo: 0,
      warmthEarned: 0,
      bottlesEarned: 0,
      score: 0,
    };
  }

  private initBenches(): void {
    this.benches = BENCH_SPOTS.map((spot, idx) => ({
      id: spot.id,
      shortName: spot.shortName,
      visitorLine: spot.visitorLine,
      worldX: spot.x,
      worldZ: spot.z,
      temp: 44 + (idx % 2) * 14,
      comfortGauge: 0,
      frostTimer: 0,
      frostWarning: 0,
      overheatTimer: 0,
      visitorTimer: 0,
      heating: false,
      venting: false,
    }));
  }

  public resizeFx(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.fxWidth = Math.max(1, width);
    this.fxHeight = Math.max(1, height);
    this.fxCanvas.width = Math.round(this.fxWidth * dpr);
    this.fxCanvas.height = Math.round(this.fxHeight * dpr);
    this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private projectBench(b: BenchGaugeState): { x: number; y: number; visible: boolean } {
    const p = new THREE.Vector3(b.worldX, 1.35, b.worldZ).project(this.vendingScene.camera);
    return {
      x: (p.x * 0.5 + 0.5) * this.fxWidth,
      y: (-p.y * 0.5 + 0.5) * this.fxHeight,
      visible: p.z < 1,
    };
  }

  public resetSession(_spawnInitial = true): void {
    this.initBenches();
    this.particles = [];
    this.activePointerBench = null;
    this.gustSpawnTimer = 2.4;

    this.combo = 0;
    this.feverGauge = 0;
    this.isFever = false;
    this.feverRemaining = 0;
    this.waveCooldown = 0;
    this.shieldsRemaining = this.gsm.getShieldCount();
    this.sessionStats = this.createEmptyStats();

    this.actor.setMotion(0, 0.25, 0, 0, 1, { x: 0, z: 2.5 });
    this.actor.setWarmingBench(false);

    this.selectOrder(Math.floor(Math.random() * WARMTH_ORDERS.length));

    this.callbacks.onComboChange(0, 1);
    this.callbacks.onFeverChange(false, 0, 0);
    this.callbacks.onShieldChange(this.shieldsRemaining);
    this.callbacks.onWaveCooldownChange(1, true);
    this.callbacks.onStateDirty();
  }

  public resetBeatCursors(_beatFloat: number): void {}
  public clearKeys(): void {
    this.activePointerBench = null;
    for (const b of this.benches) {
      b.heating = false;
      b.venting = false;
    }
  }
  public setKey(_dir: 'up' | 'down' | 'left' | 'right', _down: boolean): void {}
  public setBenchKey(benchIndex: number, mode: 'heat' | 'vent', down: boolean): void {
    const b = this.benches[benchIndex];
    if (!b) return;
    if (mode === 'heat') b.heating = down;
    else b.venting = down;
  }

  private findBenchAtScreen(vx: number, vy: number): { bench: BenchGaugeState; mode: 'heat' | 'vent'; sx: number; sy: number } | null {
    let best: { bench: BenchGaugeState; mode: 'heat' | 'vent'; sx: number; sy: number; d: number } | null = null;
    for (const b of this.benches) {
      const p = this.projectBench(b);
      if (!p.visible) continue;
      // Generous hit area around each 3D bench and its floating gauge
      const dx = Math.abs(vx - p.x);
      const dy = Math.abs(vy - p.y);
      if (dx <= 92 && dy <= 98) {
        const d = Math.hypot(dx, dy);
        if (!best || d < best.d) {
          best = {
            bench: b,
            mode: vy <= p.y ? 'heat' : 'vent',
            sx: p.x,
            sy: p.y,
            d,
          };
        }
      }
    }
    return best;
  }

  public onPointerDown(vx: number, vy: number): void {
    const hit = this.findBenchAtScreen(vx, vy);
    if (!hit) {
      this.activePointerBench = null;
      return;
    }
    this.activePointerBench = { id: hit.bench.id, mode: hit.mode };
    if (hit.mode === 'heat') {
      hit.bench.temp = Math.min(100, hit.bench.temp + 6.5);
      this.spawnSteam(hit.sx, hit.sy - 20, '#ffb668', 6);
    } else {
      hit.bench.temp = Math.max(0, hit.bench.temp - 6.5);
      this.spawnSteam(hit.sx, hit.sy + 20, '#bfe2ff', 6);
    }
    this.audio.playCollectSE(this.combo, false);
    this.actor.onCollect();
    this.actor.setMotion(this.actor.x, this.actor.z, 0, 0, 0.25, { x: hit.bench.worldX, z: hit.bench.worldZ });
  }

  public onPointerMove(vx: number, vy: number): void {
    if (!this.activePointerBench) return;
    const hit = this.findBenchAtScreen(vx, vy);
    if (hit) {
      this.activePointerBench = { id: hit.bench.id, mode: hit.mode };
    }
  }

  public onPointerUp(): void {
    this.activePointerBench = null;
  }

  public setPointerTarget(vx: number, vy: number): void {
    this.onPointerDown(vx, vy);
  }

  private getOptimalBand(): { min: number; max: number } {
    const bonus = this.gsm.state.upgrades.thermostat * 2.2;
    return {
      min: Math.max(30, 42 - bonus),
      max: Math.min(82, 72 + bonus),
    };
  }

  private selectOrder(index: number): void {
    this.activeOrderIndex = index % WARMTH_ORDERS.length;
    this.activeOrder = WARMTH_ORDERS[this.activeOrderIndex];
    this.orderFilled = this.activeOrder.items.map(() => false);
    this.callbacks.onOrderChange(this.activeOrder, [...this.orderFilled]);
  }

  public triggerSteamWave(): void {
    if (this.waveCooldown > 0) return;
    this.waveCooldown = this.gsm.getSteamWaveCooldownSec();

    let melted = 0;
    for (const b of this.benches) {
      if (b.frostTimer > 0 || b.frostWarning > 0) {
        b.frostTimer = 0;
        b.frostWarning = 0;
        melted += 1;
      }
      b.temp = 57;
      b.comfortGauge = Math.min(100, b.comfortGauge + 32);
      const p = this.projectBench(b);
      this.spawnSteam(p.x, p.y, '#ffe6a8', 12);
    }

    if (melted > 0) {
      this.sessionStats.frostsMelted += melted;
      const bonus = Math.round(melted * 28 * this.gsm.getWarmthMultiplier());
      this.gsm.state.warmth += bonus;
      this.gsm.state.totalWarmthEarned += bonus;
      this.sessionStats.warmthEarned += bonus;
    }

    this.audio.playSteamWaveSE(melted);
    this.actor.onSteamWave(this.gsm.getSteamWaveRadius());
    this.vendingScene.triggerShake(0.18, 0.22);

    this.callbacks.onFloatingText(
      '♨️ 湯気ウェーブ！ 全ベンチ適温57℃！',
      this.fxWidth * 0.5,
      this.fxHeight * 0.28,
      '#ffe49e',
      melted > 0 ? `北風 ${melted}件を白い息へ融解！` : 'ぽかぽかゲージ +32%'
    );
    this.callbacks.onWaveCooldownChange(0, false);
    this.callbacks.onStateDirty();
  }

  public deliverHotCanRack(): boolean {
    const cap = this.gsm.getCanRackCapacity();
    if (this.gsm.state.canRackFill < cap) return false;
    this.gsm.state.canRackFill = 0;
    const bottles = this.gsm.getBottlesPerDelivery();
    this.gsm.state.bottles += bottles;
    this.gsm.state.totalCanDeliveries += 1;
    this.sessionStats.bottlesEarned += bottles;

    this.audio.playOrderCompleteSE(false);
    this.actor.onCelebrate();
    this.callbacks.onFloatingText(
      `🥫 あったか〜い缶 差し入れ！ +${bottles} 白い息の小瓶`,
      this.fxWidth * 0.5,
      this.fxHeight * 0.34,
      '#ffb878'
    );
    this.callbacks.onStateDirty();
    return true;
  }

  public activateFever(): boolean {
    if (this.isFever || this.feverGauge < 100) return false;
    this.isFever = true;
    this.feverGauge = 100;
    this.feverRemaining = this.gsm.getFeverDurationSec();

    for (const b of this.benches) {
      b.frostTimer = 0;
      b.frostWarning = 0;
      b.temp = 57;
    }

    this.audio.playFeverStartSE();
    this.actor.onCelebrate();
    this.vendingScene.triggerShake(0.22, 0.24);
    this.callbacks.onFeverChange(true, 100, this.feverRemaining);
    return true;
  }

  private spawnSteam(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 32,
        y: y + (Math.random() - 0.5) * 20,
        vx: (Math.random() - 0.5) * 35,
        vy: -38 - Math.random() * 68,
        size: 3 + Math.random() * 4.5,
        color,
        life: 0,
        maxLife: 0.55 + Math.random() * 0.35,
      });
    }
  }

  private completeBenchWarm(b: BenchGaugeState): void {
    b.comfortGauge = 0;
    b.visitorTimer = 4.2;

    this.combo += 1;
    if (this.combo > this.sessionStats.maxCombo) this.sessionStats.maxCombo = this.combo;
    if (this.combo > this.gsm.state.bestCombo) this.gsm.state.bestCombo = this.combo;

    const mult = 1 + Math.min(2.0, this.combo * 0.06);
    const feverMult = this.isFever ? 2 : 1;
    const trackMult = NUKUMORI_TRACKS[this.audio.currentTrackId].valueMultiplier;
    const gain = Math.round(48 * mult * feverMult * trackMult * this.gsm.getWarmthMultiplier());

    this.gsm.state.warmth += gain;
    this.gsm.state.totalWarmthEarned += gain;
    this.gsm.state.totalBenchesWarmed += 1;
    this.gsm.state.canRackFill = Math.min(this.gsm.getCanRackCapacity(), this.gsm.state.canRackFill + 2);

    this.sessionStats.benchesWarmed += 1;
    this.sessionStats.itemsCollected += 1;
    this.sessionStats.warmthEarned += gain;
    this.sessionStats.score += gain * 10;
    if (this.sessionStats.score > this.gsm.state.bestScore) {
      this.gsm.state.bestScore = this.sessionStats.score;
    }

    if (!this.isFever) {
      this.feverGauge = Math.min(100, this.feverGauge + 14);
      this.callbacks.onFeverChange(false, this.feverGauge, 0);
    }

    this.audio.playBenchWarmedSE(this.combo >= 4);
    this.actor.onCelebrate();

    const p = this.projectBench(b);
    this.spawnSteam(p.x, p.y, '#ffe49e', 16);
    this.callbacks.onFloatingText(`♨️ ぽかぽか！ +${gain}`, p.x, p.y - 46, '#ffe49e', b.visitorLine);

    const nextSlot = this.orderFilled.findIndex((f) => !f);
    if (nextSlot >= 0) {
      this.orderFilled[nextSlot] = true;
      this.callbacks.onOrderChange(this.activeOrder, [...this.orderFilled]);
      if (this.orderFilled.every(Boolean)) {
        const bonusW = Math.round(this.activeOrder.bonusWarmth * this.gsm.getWarmthMultiplier());
        const bonusB = this.activeOrder.bonusBottles;
        this.gsm.state.warmth += bonusW;
        this.gsm.state.totalWarmthEarned += bonusW;
        this.gsm.state.bottles += bonusB;
        this.gsm.state.totalOrdersCompleted += 1;
        this.sessionStats.ordersCompleted += 1;
        this.sessionStats.warmthEarned += bonusW;
        this.sessionStats.bottlesEarned += bonusB;

        this.audio.playOrderCompleteSE(false);
        this.callbacks.onOrderCompleted(
          this.activeOrder.name,
          this.activeOrder.whisperMessage,
          bonusB
        );
        this.selectOrder(this.activeOrderIndex + 1);
      }
    }

    if (this.gsm.state.canRackFill >= this.gsm.getCanRackCapacity()) {
      this.deliverHotCanRack();
    }

    this.callbacks.onComboChange(this.combo, mult);
    this.callbacks.onStateDirty();
  }

  public update(elapsed: number, dt: number, _beatFloat: number, active: boolean): void {
    if (this.waveCooldown > 0) {
      this.waveCooldown = Math.max(0, this.waveCooldown - dt);
      const maxCd = this.gsm.getSteamWaveCooldownSec();
      this.callbacks.onWaveCooldownChange(
        Math.min(1, 1 - this.waveCooldown / maxCd),
        this.waveCooldown <= 0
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

    const band = this.getOptimalBand();
    let anyOptimal = false;
    let tempSum = 0;

    if (active) {
      if (!this.isFever) {
        this.gustSpawnTimer -= dt;
        if (this.gustSpawnTimer <= 0) {
          this.gustSpawnTimer = 3.6 + Math.random() * 2.2;
          const candidates = this.benches.filter((b) => b.frostTimer <= 0 && b.frostWarning <= 0);
          if (candidates.length > 0) {
            const pick = candidates[Math.floor(Math.random() * candidates.length)];
            pick.frostWarning = 1.6;
          }
        }
      }

      const valveRate = 38 + this.gsm.state.upgrades.thermostat * 4.5;

      for (const b of this.benches) {
        if (b.visitorTimer > 0) b.visitorTimer = Math.max(0, b.visitorTimer - dt);

        const isPtrHeat = this.activePointerBench?.id === b.id && this.activePointerBench.mode === 'heat';
        const isPtrVent = this.activePointerBench?.id === b.id && this.activePointerBench.mode === 'vent';
        const heating = b.heating || isPtrHeat;
        const venting = b.venting || isPtrVent;

        if (this.isFever) {
          b.temp += (57 - b.temp) * Math.min(1, dt * 5);
          b.frostWarning = 0;
          b.frostTimer = 0;
        } else {
          if (b.frostWarning > 0) {
            b.frostWarning = Math.max(0, b.frostWarning - dt);
            if (b.frostWarning <= 0) b.frostTimer = 3.2;
          }

          let delta = -4.2 + Math.sin(elapsed * 0.9 + b.id * 1.7) * 5.4;
          if (b.frostTimer > 0) {
            b.frostTimer = Math.max(0, b.frostTimer - dt);
            delta -= 14.5;
          }
          if (heating) delta += valveRate;
          if (venting) delta -= valveRate;
          b.temp = Math.max(0, Math.min(100, b.temp + delta * dt));
        }

        const inOptimal = b.temp >= band.min && b.temp <= band.max;
        if (inOptimal) {
          anyOptimal = true;
          const fillRate = (26 + this.gsm.state.upgrades.thermostat * 3) * (this.isFever ? 1.85 : 1);
          b.comfortGauge = Math.min(100, b.comfortGauge + fillRate * dt);
          if (b.comfortGauge >= 100) {
            this.completeBenchWarm(b);
          }
        } else if (b.temp < 18 || b.temp > 86) {
          b.comfortGauge = Math.max(0, b.comfortGauge - 12 * dt);
        }

        tempSum += b.temp;
        this.vendingScene.updateBenchVisual(b.id, b.temp, inOptimal || heating, b.visitorTimer, elapsed);
      }

      this.actor.setWarmingBench(anyOptimal);
      this.vendingScene.setAverageBenchTemp(tempSum / Math.max(1, this.benches.length));
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    this.renderFx(elapsed, active);
  }

  private renderFx(elapsed: number, active: boolean): void {
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.fxWidth, this.fxHeight);
    if (!active) return;

    const band = this.getOptimalBand();

    // Floating translucent thermometer widgets anchored directly above each of the 4 3D park benches!
    for (const b of this.benches) {
      const p = this.projectBench(b);
      if (!p.visible) continue;

      const inOptimal = b.temp >= band.min && b.temp <= band.max;
      const isHot = b.temp > band.max;

      const w = 112;
      const h = 128;
      const x = p.x - w / 2;
      const y = p.y - h / 2;

      ctx.save();
      ctx.fillStyle = b.frostTimer > 0
        ? 'rgba(26, 56, 102, 0.56)'
        : inOptimal
          ? 'rgba(64, 42, 18, 0.54)'
          : 'rgba(12, 18, 34, 0.52)';
      this.roundRect(ctx, x, y, w, h, 14);
      ctx.fill();

      ctx.strokeStyle = b.frostTimer > 0
        ? '#7ec8ff'
        : inOptimal
          ? '#ffd884'
          : isHot
            ? '#ff7e6e'
            : 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = inOptimal || b.frostTimer > 0 || isHot ? 2.2 : 1.2;
      this.roundRect(ctx, x, y, w, h, 14);
      ctx.stroke();

      // Bench title & alert
      ctx.fillStyle = '#fff5df';
      ctx.font = '700 11px "Zen Maru Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(b.shortName, p.x, y + 14);

      if (b.frostWarning > 0) {
        const blink = 0.5 + 0.5 * Math.sin(elapsed * 14);
        ctx.fillStyle = `rgba(140, 216, 255, ${blink.toFixed(2)})`;
        ctx.fillText('❄️ 北風まもなく!', p.x, y + 28);
      } else if (b.frostTimer > 0) {
        ctx.fillStyle = '#9ce0ff';
        ctx.fillText('❄️ 北風! 上タップ🔥', p.x, y + 28);
      } else if (isHot) {
        ctx.fillStyle = '#ff9280';
        ctx.fillText('♨️ 熱すぎ! 下タップ❄️', p.x, y + 28);
      } else if (inOptimal) {
        ctx.fillStyle = '#ffe494';
        ctx.fillText(`✨ 適温 ${Math.round(b.temp)}℃`, p.x, y + 28);
      } else {
        ctx.fillStyle = '#c4d8f2';
        ctx.fillText(`${Math.round(b.temp)}℃`, p.x, y + 28);
      }

      // Vertical mercury thermometer bar
      const tubeW = 20;
      const tubeH = 62;
      const tubeX = p.x - tubeW / 2;
      const tubeY = y + 36;

      ctx.fillStyle = 'rgba(6, 10, 22, 0.72)';
      this.roundRect(ctx, tubeX, tubeY, tubeW, tubeH, 10);
      ctx.fill();

      // Optimal band highlight
      const optTop = tubeY + tubeH * (1 - band.max / 100);
      const optBot = tubeY + tubeH * (1 - band.min / 100);
      ctx.fillStyle = 'rgba(132, 232, 168, 0.36)';
      ctx.fillRect(tubeX - 6, optTop, tubeW + 12, optBot - optTop);

      // Mercury fill
      const fillH = Math.max(4, tubeH * (b.temp / 100));
      const mercGrad = ctx.createLinearGradient(tubeX, tubeY + tubeH, tubeX, tubeY);
      mercGrad.addColorStop(0, '#5ea8ff');
      mercGrad.addColorStop(0.5, '#ffbe5e');
      mercGrad.addColorStop(1, '#ff5244');
      ctx.fillStyle = mercGrad;
      this.roundRect(ctx, tubeX + 3, tubeY + tubeH - fillH, tubeW - 6, fillH, 7);
      ctx.fill();

      // Side +/- touch cues
      ctx.fillStyle = '#ffcb80';
      ctx.font = '700 12px "Zen Maru Gothic", sans-serif';
      ctx.fillText('🔥+', x + w - 20, tubeY + 18);
      ctx.fillStyle = '#9cd8ff';
      ctx.fillText('❄️-', x + w - 20, tubeY + tubeH - 12);

      // Comfort completion bar
      const barX = x + 10;
      const barW = w - 20;
      const barY = y + h - 18;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      this.roundRect(ctx, barX, barY, barW, 8, 4);
      ctx.fill();

      ctx.fillStyle = inOptimal ? '#ffd878' : '#7aa2d4';
      this.roundRect(ctx, barX, barY, Math.max(4, barW * (b.comfortGauge / 100)), 8, 4);
      ctx.fill();

      ctx.restore();
    }

    // Steam particles
    for (const p of this.particles) {
      const alpha = 1 - p.life / p.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha * 0.85);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.6 + (1 - alpha) * 0.8), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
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
