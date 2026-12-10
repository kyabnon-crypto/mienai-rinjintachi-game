import * as THREE from 'three';
import { TsumazukiAudioEngine } from './audioEngine';
import {
  DROPPED_ITEM_LIST,
  DROPPED_ITEM_MAP,
  STUMBLE_SPOTS,
  TSUMAZUKI_TRACKS,
  WATCH_ORDERS,
} from './config';
import { LandingScene } from './landingScene';
import { TsumazukiStateManager } from './state';
import { TsumazukiActor } from './tsumazukiActor';
import {
  DroppedItemDef,
  DroppedItemId,
  TsumazukiRunStats,
  WatchOrderDef,
} from './types';

export interface TimeSlowSystemCallbacks {
  onFloatingText: (label: string, sx: number, sy: number, color: string, sub?: string) => void;
  onComboChange: (combo: number, mult: number) => void;
  onStateDirty: () => void;
  onOrderChange: (order: WatchOrderDef, filled: boolean[]) => void;
  onOrderCompleted: (title: string, message: string, charmsEarned: number) => void;
  onFeverChange: (active: boolean, pct: number, remainingSec: number) => void;
  onShieldChange: (shields: number) => void;
  onTimeSlowCooldownChange: (pct: number, ready: boolean, slowing: boolean) => void;
}

interface Falling3DItem {
  id: number;
  def: DroppedItemDef;
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  badgeSprite: THREE.Sprite;
  halo: THREE.Sprite;
  shadowRing: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  caught: boolean;
  missed: boolean;
  isHazardStumble: boolean; // true = urgent red stumble warning!
  spotIndex: number;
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

function makeItemBadgeTexture(def: DroppedItemDef): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);

  g.beginPath();
  g.arc(64, 64, 52, 0, Math.PI * 2);
  g.fillStyle = 'rgba(14, 24, 38, 0.62)';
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

export class TimeSlowSystem {
  private landingScene: LandingScene;
  private actor: TsumazukiActor;
  private audio: TsumazukiAudioEngine;
  private gsm: TsumazukiStateManager;
  private fxCanvas: HTMLCanvasElement;
  private fxCtx: CanvasRenderingContext2D;
  private callbacks: TimeSlowSystemCallbacks;

  private fxWidth = 960;
  private fxHeight = 540;

  // 3D falling items living directly in the sunlit stair landing!
  private itemsRoot = new THREE.Group();
  private fallingItems: Falling3DItem[] = [];
  private itemTextures: Partial<Record<DroppedItemId, THREE.CanvasTexture>> = {};
  private nextId = 1;
  private spawnTimer = 0.4;

  // Bullet-time / Slow-motion state
  public isTimeSlowActive = false;
  public worldTimeScale = 1.0;
  private timeSlowRemaining = 0;
  private timeSlowCooldown = 0;
  private holdSlowActive = false;

  // Combo / Fever / Shield
  public combo = 0;
  public feverGauge = 0;
  public isFever = false;
  public feverRemaining = 0;
  public shieldsRemaining = 0;

  // Active Order
  private activeOrderIndex = 0;
  private activeOrder: WatchOrderDef = WATCH_ORDERS[0];
  private orderFilled: boolean[] = [];

  private sparks: Spark[] = [];
  private rings: FxRing[] = [];

  public sessionStats: TsumazukiRunStats = this.createEmptyStats();

  constructor(
    landingScene: LandingScene,
    actor: TsumazukiActor,
    audio: TsumazukiAudioEngine,
    gsm: TsumazukiStateManager,
    fxCanvas: HTMLCanvasElement,
    callbacks: TimeSlowSystemCallbacks
  ) {
    this.landingScene = landingScene;
    this.actor = actor;
    this.audio = audio;
    this.gsm = gsm;
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d')!;
    this.callbacks = callbacks;

    this.landingScene.worldGroup.add(this.itemsRoot);
    for (const def of DROPPED_ITEM_LIST) {
      this.itemTextures[def.id] = makeItemBadgeTexture(def);
    }

    this.selectOrder(0);
    this.actor.setMotion(0, 0.65, 0, 0, 1, { x: 0, z: 2.5 });
  }

  private createEmptyStats(): TsumazukiRunStats {
    return {
      score: 0,
      itemsCaught: 0,
      stumblesSaved: 0,
      ordersCompleted: 0,
      basketReturns: 0,
      rushesCalmed: 0,
      maxCombo: 0,
      dropsEarned: 0,
      charmsEarned: 0,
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

  private clearAllFalling(): void {
    for (const it of this.fallingItems) {
      this.itemsRoot.remove(it.group);
      this.itemsRoot.remove(it.shadowRing);
    }
    this.fallingItems = [];
  }

  public resetSession(spawnInitial = true): void {
    this.clearAllFalling();
    this.sparks = [];
    this.rings = [];
    this.spawnTimer = 0.35;

    this.isTimeSlowActive = false;
    this.worldTimeScale = 1.0;
    this.timeSlowRemaining = 0;
    this.timeSlowCooldown = 0;
    this.holdSlowActive = false;

    this.combo = 0;
    this.feverGauge = 0;
    this.isFever = false;
    this.feverRemaining = 0;
    this.shieldsRemaining = this.gsm.getShieldCount();
    this.sessionStats = this.createEmptyStats();

    this.actor.setMotion(0, 0.65, 0, 0, 1, { x: 0, z: 2.5 });
    this.actor.setSteadyingSpot(false);
    this.selectOrder(Math.floor(Math.random() * WATCH_ORDERS.length));

    this.callbacks.onComboChange(0, 1);
    this.callbacks.onFeverChange(false, 0, 0);
    this.callbacks.onShieldChange(this.shieldsRemaining);
    this.callbacks.onTimeSlowCooldownChange(1, true, false);
    this.callbacks.onStateDirty();

    if (spawnInitial) {
      this.spawnFallingItem();
    }
  }

  public resetBeatCursors(_beatFloat: number): void {}
  public clearKeys(): void {
    this.holdSlowActive = false;
  }
  public setKey(_dir: 'up' | 'down' | 'left' | 'right', _down: boolean): void {}
  public setPointerTarget(vx: number, vy: number): void {
    this.onPointerDown(vx, vy);
  }

  private selectOrder(index: number): void {
    this.activeOrderIndex = index % WATCH_ORDERS.length;
    this.activeOrder = WATCH_ORDERS[this.activeOrderIndex];
    this.orderFilled = this.activeOrder.items.map(() => false);
    this.callbacks.onOrderChange(this.activeOrder, [...this.orderFilled]);
  }

  private pickItemDef(): DroppedItemDef {
    if (this.isFever) return DROPPED_ITEM_MAP.watch;
    const needed: DroppedItemId[] = [];
    this.activeOrder.items.forEach((id, idx) => {
      if (!this.orderFilled[idx]) needed.push(id);
    });
    if (needed.length > 0 && Math.random() < 0.62) {
      return DROPPED_ITEM_MAP[needed[Math.floor(Math.random() * needed.length)]];
    }
    const totalW = DROPPED_ITEM_LIST.reduce((s, d) => s + d.weight, 0);
    let r = Math.random() * totalW;
    for (const d of DROPPED_ITEM_LIST) {
      r -= d.weight;
      if (r <= 0) return d;
    }
    return DROPPED_ITEM_LIST[0];
  }

  private spawnFallingItem(): void {
    if (this.fallingItems.length >= (this.isFever ? 7 : 5)) return;

    const def = this.pickItemDef();
    const spotIdx = Math.floor(Math.random() * STUMBLE_SPOTS.length);
    const spot = STUMBLE_SPOTS[spotIdx];

    // Spawn high in the sunlit stair landing and arc downward with real 3D gravity!
    const targetX = spot.x + (Math.random() - 0.5) * 1.6;
    const targetZ = spot.z + (Math.random() - 0.5) * 1.1;
    const startX = targetX * 0.65 + (Math.random() - 0.5) * 1.2;
    const startZ = targetZ - 0.8;
    const startY = 4.6 + Math.random() * 0.9;

    const group = new THREE.Group();
    group.position.set(startX, startY, startZ);

    const coreMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.32, 1),
      new THREE.MeshStandardMaterial({
        color: def.colorHex,
        emissive: def.emissiveHex,
        emissiveIntensity: 0.9,
        roughness: 0.25,
      })
    );
    group.add(coreMesh);

    const badgeSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.itemTextures[def.id],
        transparent: true,
        depthTest: false,
      })
    );
    badgeSprite.scale.set(0.95, 0.95, 1);
    group.add(badgeSprite);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.landingScene.glowTex,
        color: def.colorHex,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.scale.set(1.75, 1.75, 1);
    group.add(halo);

    // Ground landing shadow / just-catch target ring on the stair landing floor!
    const shadowRing = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.62, 28),
      new THREE.MeshBasicMaterial({
        color: 0xffe49e,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    shadowRing.rotation.x = -Math.PI / 2;
    shadowRing.position.set(targetX, 0.04, targetZ);

    this.itemsRoot.add(group);
    this.itemsRoot.add(shadowRing);

    const isHazardStumble = !this.isFever && Math.random() < 0.26;
    const flightTime = isHazardStumble ? 2.15 : 2.65;
    const vx = (targetX - startX) / flightTime;
    const vz = (targetZ - startZ) / flightTime;

    this.fallingItems.push({
      id: this.nextId++,
      def,
      group,
      coreMesh,
      badgeSprite,
      halo,
      shadowRing,
      pos: new THREE.Vector3(startX, startY, startZ),
      vel: new THREE.Vector3(vx, -0.35, vz),
      rotSpeed: new THREE.Vector3(2.2, 3.1, 1.8),
      caught: false,
      missed: false,
      isHazardStumble,
      spotIndex: spotIdx,
    });
  }

  public onPointerDown(vx: number, vy: number): void {
    const caughtAny = this.tryCatchAt(vx, vy);
    if (!caughtAny) {
      // Holding empty space gently activates bullet-time slow-mo if ready!
      this.holdSlowActive = true;
      if (this.timeSlowCooldown <= 0 && !this.isTimeSlowActive) {
        this.triggerTimeSlow();
      }
    }
  }

  public onPointerMove(vx: number, vy: number): void {
    this.tryCatchAt(vx, vy);
  }

  public onPointerUp(): void {
    this.holdSlowActive = false;
  }

  private tryCatchAt(vx: number, vy: number): boolean {
    const hitR = (this.isFever ? 92 : 76) + this.gsm.state.upgrades.hourglasses * 4;
    let caughtAny = false;

    for (let i = this.fallingItems.length - 1; i >= 0; i--) {
      const it = this.fallingItems[i];
      if (it.caught || it.missed) continue;
      const p = this.landingScene.projectToScreen(it.pos, this.fxWidth, this.fxHeight);
      if (Math.hypot(vx - p.x, vy - p.y) <= hitR) {
        this.catchItem(it, p.x, p.y);
        caughtAny = true;
      }
    }
    return caughtAny;
  }

  private catchItem(it: Falling3DItem, sx: number, sy: number): void {
    it.caught = true;
    const isJustSave = it.pos.y <= 1.65; // Caught right before hitting the floor!

    this.combo += isJustSave ? 2 : 1;
    if (this.combo > this.sessionStats.maxCombo) this.sessionStats.maxCombo = this.combo;
    if (this.combo > this.gsm.state.bestCombo) this.gsm.state.bestCombo = this.combo;

    const mult = 1 + Math.min(2.2, this.combo * 0.06);
    const justMult = isJustSave ? 1.5 : 1.0;
    const slowMult = this.isTimeSlowActive ? 1.25 : 1.0;
    const feverMult = this.isFever ? 2 : 1;
    const trackMult = TSUMAZUKI_TRACKS[this.audio.currentTrackId].valueMultiplier;

    const gain = Math.round(
      it.def.baseValue * 1.9 * mult * justMult * slowMult * feverMult * trackMult * this.gsm.getDropsMultiplier()
    );

    this.gsm.state.drops += gain;
    this.gsm.state.totalDropsEarned += gain;
    this.gsm.state.totalSaves += 1;
    this.gsm.state.basketFill = Math.min(this.gsm.getBasketCapacity(), this.gsm.state.basketFill + 1);

    this.sessionStats.itemsCaught += 1;
    this.sessionStats.stumblesSaved += 1;
    if (isJustSave || it.isHazardStumble) {
      this.sessionStats.rushesCalmed += 1;
    }
    this.sessionStats.dropsEarned += gain;
    this.sessionStats.score += gain * 10;
    if (this.sessionStats.score > this.gsm.state.bestScore) {
      this.gsm.state.bestScore = this.sessionStats.score;
    }

    if (!this.isFever) {
      this.feverGauge = Math.min(100, this.feverGauge + it.def.feverGain * (isJustSave ? 2.0 : 1.3));
      this.callbacks.onFeverChange(false, this.feverGauge, 0);
    }

    // Launch real 3D arc returning the caught item to the resident!
    this.landingScene.launchReturnedItemArc(it.pos.clone(), isJustSave ? 2 : 1);
    if (isJustSave || it.isHazardStumble) {
      this.audio.playResidentSavedSE();
      this.actor.triggerCelebrate();
    } else {
      this.audio.playCatchItemSE(this.combo, it.def.id === 'watch');
      this.actor.triggerPickupPop();
    }
    this.actor.setMotion(this.actor.x, this.actor.z, 0, 0, 0.25, { x: it.pos.x, z: it.pos.z });

    const label = isJustSave
      ? `⏳ ぎりぎりセーフ！ +${gain}`
      : `${it.def.icon} キャッチ！ +${gain}`;
    const col = isJustSave ? '#ffe68c' : it.def.cssColor;
    this.callbacks.onFloatingText(
      label,
      sx,
      sy - 20,
      col,
      isJustSave ? STUMBLE_SPOTS[it.spotIndex].savedLine : undefined
    );
    this.spawnSparks(sx, sy, col, isJustSave ? 20 : 12);
    this.rings.push({ x: sx, y: sy, radius: 14, maxRadius: isJustSave ? 96 : 64, color: col, alpha: 0.9 });

    // Check active watch order
    const matchIdx = this.activeOrder.items.findIndex(
      (id, idx) => !this.orderFilled[idx] && (id === it.def.id || it.def.id === 'watch')
    );
    if (matchIdx >= 0) {
      this.orderFilled[matchIdx] = true;
      this.callbacks.onOrderChange(this.activeOrder, [...this.orderFilled]);
      if (this.orderFilled.every(Boolean)) {
        const bonusDrops = Math.round(this.activeOrder.bonusDrops * this.gsm.getDropsMultiplier());
        const bonusCharms = this.activeOrder.bonusCharms;
        this.gsm.state.drops += bonusDrops;
        this.gsm.state.totalDropsEarned += bonusDrops;
        this.gsm.state.charms += bonusCharms;
        this.gsm.state.totalOrdersCompleted += 1;
        this.sessionStats.ordersCompleted += 1;
        this.sessionStats.dropsEarned += bonusDrops;
        this.sessionStats.charmsEarned += bonusCharms;

        this.audio.playOrderCompleteSE(false);
        this.landingScene.triggerMorningFlash();
        this.callbacks.onOrderCompleted(
          this.activeOrder.name,
          this.activeOrder.whisperMessage,
          bonusCharms
        );
        this.selectOrder(this.activeOrderIndex + 1);
      }
    }

    if (this.gsm.state.basketFill >= this.gsm.getBasketCapacity()) {
      this.returnBasket();
    }

    this.itemsRoot.remove(it.group);
    this.itemsRoot.remove(it.shadowRing);
    const idx = this.fallingItems.indexOf(it);
    if (idx >= 0) this.fallingItems.splice(idx, 1);

    this.callbacks.onComboChange(this.combo, mult);
    this.callbacks.onStateDirty();
  }

  /** "ほんのひと秒" TIME SLOW (⏳ / Space / hold): Slows falling 3D items & world clock to 0.22x! */
  public triggerTimeSlow(): void {
    if (this.timeSlowCooldown > 0 && !this.isTimeSlowActive) return;
    if (this.isTimeSlowActive) return;

    this.isTimeSlowActive = true;
    this.timeSlowRemaining = 2.2 + this.gsm.state.upgrades.hourglasses * 0.25;
    this.timeSlowCooldown = this.gsm.getTimeSlowCooldownSec() + this.timeSlowRemaining;
    this.audio.playTimeSlowSE();
    this.actor.triggerTimeSlowWave(this.gsm.getTimeSlowRadius());
    this.landingScene.triggerMorningFlash();

    this.callbacks.onFloatingText(
      '⏳ ほんのひとびょう… スロー！',
      this.fxWidth * 0.5,
      this.fxHeight * 0.28,
      '#9ef5e8',
      'いまのうちに おちかけをぜんぶキャッチ！'
    );
    this.callbacks.onTimeSlowCooldownChange(0, false, true);
  }

  public returnBasket(): boolean {
    const cap = this.gsm.getBasketCapacity();
    if (this.gsm.state.basketFill < cap) return false;
    this.gsm.state.basketFill = 0;
    const charms = this.gsm.getCharmsPerReturn();
    this.gsm.state.charms += charms;
    this.gsm.state.totalBasketReturns += 1;
    this.sessionStats.basketReturns += 1;
    this.sessionStats.charmsEarned += charms;

    this.audio.playOrderCompleteSE(false);
    this.actor.triggerCelebrate();
    this.landingScene.launchReturnedItemArc(new THREE.Vector3(0, 1.2, 0.5), 4);
    this.callbacks.onFloatingText(
      `🧺 おとしものおかえり！ +${charms} だいじょうぶの証`,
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
    this.landingScene.triggerMorningFlash();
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
        vy: Math.sin(a) * s - 28,
        size: 2.2 + Math.random() * 3.2,
        color,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.3,
      });
    }
  }

  public update(elapsed: number, dt: number, _beatFloat: number, active: boolean): void {
    // Update Time Slow state
    if (this.isTimeSlowActive) {
      this.timeSlowRemaining = Math.max(0, this.timeSlowRemaining - dt);
      if (this.timeSlowRemaining <= 0) {
        this.isTimeSlowActive = false;
      }
    }
    if (this.timeSlowCooldown > 0) {
      this.timeSlowCooldown = Math.max(0, this.timeSlowCooldown - dt);
      const maxCd = this.gsm.getTimeSlowCooldownSec();
      const pct = this.isTimeSlowActive ? 0 : Math.min(1, 1 - this.timeSlowCooldown / Math.max(0.5, maxCd));
      this.callbacks.onTimeSlowCooldownChange(pct, this.timeSlowCooldown <= 0 && !this.isTimeSlowActive, this.isTimeSlowActive);
    }

    const desiredScale = this.isTimeSlowActive || this.isFever ? 0.24 : 1.0;
    this.worldTimeScale += (desiredScale - this.worldTimeScale) * Math.min(1, dt * 10);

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

    if (active) {
      // Spawn new falling 3D items from above the staircase
      this.spawnTimer -= dt * (this.isTimeSlowActive ? 0.5 : 1);
      if (this.spawnTimer <= 0) {
        this.spawnTimer = this.isFever ? 0.58 : 1.08;
        this.spawnFallingItem();
      }

      const simDt = dt * this.worldTimeScale;
      const gravity = 1.65;

      for (let i = this.fallingItems.length - 1; i >= 0; i--) {
        const it = this.fallingItems[i];
        if (it.caught || it.missed) continue;

        it.vel.y -= gravity * simDt;
        it.pos.addScaledVector(it.vel, simDt);
        it.group.position.copy(it.pos);
        it.coreMesh.rotation.x += it.rotSpeed.x * simDt;
        it.coreMesh.rotation.y += it.rotSpeed.y * simDt;

        // Shadow ring shrinks & glows golden as item approaches the floor ("just-save" cue!)
        const heightNorm = Math.max(0, Math.min(1, it.pos.y / 4.8));
        it.shadowRing.position.set(it.pos.x, 0.04, it.pos.z);
        it.shadowRing.scale.setScalar(0.55 + heightNorm * 0.95);
        const sMat = it.shadowRing.material as THREE.MeshBasicMaterial;
        const inJustZone = it.pos.y <= 1.65;
        sMat.color.setHex(inJustZone ? 0xffe68c : it.isHazardStumble ? 0xff7b70 : 0x8be8dc);
        sMat.opacity = inJustZone ? 0.92 : 0.45;

        // Hit floor!
        if (it.pos.y <= 0.25) {
          if (this.shieldsRemaining > 0) {
            // Teal cloak shield gently catches it automatically!
            this.shieldsRemaining -= 1;
            this.callbacks.onShieldChange(this.shieldsRemaining);
            const p = this.landingScene.projectToScreen(it.pos, this.fxWidth, this.fxHeight);
            this.catchItem(it, p.x, p.y);
            this.callbacks.onFloatingText('🛡️ マントがふわっとうけとめた！', p.x, p.y - 44, '#9ef5e8');
          } else {
            it.missed = true;
            this.combo = 0;
            this.audio.playRushBumpSE(false);
            this.actor.triggerHitFlash();
            this.callbacks.onComboChange(0, 1);
            const p = this.landingScene.projectToScreen(it.pos, this.fxWidth, this.fxHeight);
            this.callbacks.onFloatingText('あわわ… コツン', p.x, p.y - 16, '#ffb2a8');
            this.itemsRoot.remove(it.group);
            this.itemsRoot.remove(it.shadowRing);
            this.fallingItems.splice(i, 1);
          }
        }
      }

      // Gently illuminate 4 stair landing spots
      for (let i = 0; i < STUMBLE_SPOTS.length; i++) {
        const hasThreat = this.fallingItems.some((f) => f.spotIndex === i && f.pos.y < 2.2);
        this.landingScene.updateSpotVisual(i, hasThreat ? 75 : 30, hasThreat, 0, elapsed, this.worldTimeScale);
      }
    }

    // FX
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
      r.radius += (r.maxRadius - r.radius) * Math.min(1, dt * 8);
      r.alpha -= dt * 1.8;
      if (r.alpha <= 0.02) this.rings.splice(i, 1);
    }

    this.renderFx(elapsed, active);
  }

  private renderFx(elapsed: number, active: boolean): void {
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.fxWidth, this.fxHeight);
    if (!active) return;

    // Subtle full-screen cyan-gold vignette during bullet-time TIME SLOW!
    if (this.isTimeSlowActive) {
      const vg = ctx.createRadialGradient(
        this.fxWidth * 0.5,
        this.fxHeight * 0.5,
        this.fxHeight * 0.25,
        this.fxWidth * 0.5,
        this.fxHeight * 0.5,
        this.fxWidth * 0.65
      );
      vg.addColorStop(0, 'rgba(130, 240, 230, 0)');
      vg.addColorStop(1, 'rgba(72, 185, 200, 0.26)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, this.fxWidth, this.fxHeight);
    }

    // Draw just-catch golden cue rings directly over falling 3D items (no 2D box!)
    for (const it of this.fallingItems) {
      if (it.caught || it.missed) continue;
      const p = this.landingScene.projectToScreen(it.pos, this.fxWidth, this.fxHeight);
      const inJustZone = it.pos.y <= 1.65;
      if (inJustZone || it.isHazardStumble) {
        ctx.save();
        const pulse = 1 + 0.14 * Math.sin(elapsed * 12);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 40 * pulse, 0, Math.PI * 2);
        ctx.strokeStyle = inJustZone ? '#ffe68c' : '#ff8c7e';
        ctx.lineWidth = 3;
        ctx.stroke();

        const label = inJustZone ? 'いまタップ！' : 'あぶない！';
        ctx.font = '700 13px "Zen Maru Gothic", sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(12, 18, 30, 0.88)';
        ctx.strokeText(label, p.x, p.y - 44);
        ctx.fillStyle = inJustZone ? '#fff2b2' : '#ffb8ae';
        ctx.fillText(label, p.x, p.y - 44);
        ctx.restore();
      }
    }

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

void (function keepHold() {
  return 0;
});
