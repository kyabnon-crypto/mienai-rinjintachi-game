import * as THREE from 'three';
import { WasuredamaAudioEngine } from './audioEngine';
import {
  LOST_ITEM_LIST,
  LOST_ITEM_MAP,
  PLAY_AREA_HALF_X,
  PLAY_AREA_MAX_Z,
  PLAY_AREA_MIN_Z,
  RECIPIENT_ORDERS,
} from './config';
import { WasuredamaStateManager } from './state';
import { StreetScene } from './streetScene';
import {
  LostItemDef,
  LostItemId,
  RecipientOrderDef,
  WasuredamaRunStats,
} from './types';
import { WasuredamaActor } from './wasuredamaActor';

export interface StreetSystemCallbacks {
  onFloatingText: (label: string, sx: number, sy: number, color: string, sub?: string) => void;
  onComboChange: (combo: number, mult: number) => void;
  onStateDirty: () => void;
  onOrderChange: (order: RecipientOrderDef, filled: boolean[], readyToDeliver: boolean) => void;
  onOrderCompleted: (title: string, message: string, sproutsEarned: number) => void;
  onFeverChange: (active: boolean, pct: number, remainingSec: number) => void;
  onShieldChange: (shields: number) => void;
  onPulseCooldownChange: (pct: number, ready: boolean) => void;
  onStageProgress: (stageNum: number, delivered: number, total: number, holdingCount: number) => void;
  onStageComplete: (stageNum: number) => void;
}

interface Hidden3DItem {
  id: number;
  def: LostItemDef;
  x: number;
  z: number;
  reveal: number;
  pickupProgress: number;
  collected: boolean;
  phase: number;
  group: THREE.Group;
  orbMesh: THREE.Mesh;
  halo: THREE.Sprite;
}

interface Night3DRecipient {
  id: number;
  label: string;
  wantedDef: LostItemDef;
  whisper: string;
  x: number;
  z: number;
  baseX: number;
  baseZ: number;
  patrolAmpX: number;
  patrolAmpZ: number;
  patrolSpeed: number;
  phase: number;
  facingAngle: number;
  turnSpeed: number;
  deliverProgress: number;
  delivered: boolean;
  alertCooldown: number;
  group: THREE.Group;
  coneMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
  halo: THREE.Sprite;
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

interface Ripple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
}

const RECIPIENT_LABELS = [
  '帰り道の会社員',
  '絵筆を置いた学生',
  '約束を待つ誰か',
  '星を見上げる少女',
  '古いノートを閉じた人',
];

export class StreetSystem {
  private street: StreetScene;
  private actor: WasuredamaActor;
  private audio: WasuredamaAudioEngine;
  private gsm: WasuredamaStateManager;
  private fxCanvas: HTMLCanvasElement;
  private fxCtx: CanvasRenderingContext2D;
  private callbacks: StreetSystemCallbacks;

  private fxWidth = 960;
  private fxHeight = 540;

  private raycaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private tmpNdc = new THREE.Vector2();
  private tmpHit = new THREE.Vector3();

  // 3D objects directly inside the full-screen 3D street plaza!
  private playRoot = new THREE.Group();
  private spotLightGroup = new THREE.Group();
  private spotFloorDisc: THREE.Mesh;
  private spotFloorRing: THREE.Mesh;
  private spotPointLight: THREE.PointLight;

  public stageNum = 1;
  private stageCleared = false;
  private items: Hidden3DItem[] = [];
  private recipients: Night3DRecipient[] = [];
  private holdingItems: LostItemId[] = [];
  private nextId = 1;

  // 3D Spotlight world coordinates on the cobblestones
  private spotX = 0;
  private spotZ = 2.6;
  private targetX = 0;
  private targetZ = 2.6;
  private keys = { up: false, down: false, left: false, right: false };

  public combo = 0;
  public feverGauge = 0;
  public isFever = false;
  public feverRemaining = 0;
  public shieldsRemaining = 0;
  private pulseCooldown = 0;
  private lampRevealTimer = 0;
  private stealthHideTimer = 0;

  private activeOrder: RecipientOrderDef = RECIPIENT_ORDERS[0];
  private sparks: Spark[] = [];
  private ripples: Ripple[] = [];

  public sessionStats: WasuredamaRunStats = this.createEmptyStats();

  constructor(
    street: StreetScene,
    actor: WasuredamaActor,
    audio: WasuredamaAudioEngine,
    gsm: WasuredamaStateManager,
    fxCanvas: HTMLCanvasElement,
    callbacks: StreetSystemCallbacks
  ) {
    this.street = street;
    this.actor = actor;
    this.audio = audio;
    this.gsm = gsm;
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d')!;
    this.callbacks = callbacks;

    this.street.worldGroup.add(this.playRoot);

    // 3D Streetlamp Spotlight Pool on the cobblestones
    this.spotFloorDisc = new THREE.Mesh(
      new THREE.CircleGeometry(1.0, 40),
      new THREE.MeshBasicMaterial({
        map: this.street.glowTex,
        color: 0xffe49e,
        transparent: true,
        opacity: 0.44,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.spotFloorDisc.rotation.x = -Math.PI / 2;
    this.spotFloorDisc.position.y = 0.04;
    this.spotLightGroup.add(this.spotFloorDisc);

    this.spotFloorRing = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1.0, 48),
      new THREE.MeshBasicMaterial({
        color: 0xfff0b8,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.spotFloorRing.rotation.x = -Math.PI / 2;
    this.spotFloorRing.position.y = 0.05;
    this.spotLightGroup.add(this.spotFloorRing);

    this.spotPointLight = new THREE.PointLight(0xffdd8e, 3.6, 7.5, 1.4);
    this.spotPointLight.position.set(0, 2.2, 0);
    this.spotLightGroup.add(this.spotPointLight);

    this.playRoot.add(this.spotLightGroup);
  }

  private createEmptyStats(): WasuredamaRunStats {
    return {
      pickedUp: 0,
      delivered: 0,
      ordersCompleted: 0,
      hazesCleared: 0,
      maxCombo: 0,
      lightsEarned: 0,
      sproutsEarned: 0,
      score: 0,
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

  private projectToScreen(pos: THREE.Vector3): { x: number; y: number; visible: boolean } {
    const p = pos.clone().project(this.street.camera);
    return {
      x: (p.x * 0.5 + 0.5) * this.fxWidth,
      y: (-p.y * 0.5 + 0.5) * this.fxHeight,
      visible: p.z < 1,
    };
  }

  private clearStage3D(): void {
    for (const it of this.items) this.playRoot.remove(it.group);
    for (const r of this.recipients) this.playRoot.remove(r.group);
    this.items = [];
    this.recipients = [];
  }

  public resetSession(spawnInitial = true, nextStage = false): void {
    if (nextStage) this.stageNum += 1;
    else if (!spawnInitial) this.stageNum = 1;

    this.clearStage3D();
    this.stageCleared = false;
    this.holdingItems = [];
    this.sparks = [];
    this.ripples = [];

    this.spotX = 0;
    this.spotZ = 2.6;
    this.targetX = 0;
    this.targetZ = 2.6;
    this.clearKeys();

    this.combo = 0;
    this.feverGauge = 0;
    this.isFever = false;
    this.feverRemaining = 0;
    this.pulseCooldown = 0;
    this.lampRevealTimer = 1.8;
    this.stealthHideTimer = 0;
    this.shieldsRemaining = this.gsm.getShieldCount();
    this.sessionStats = this.createEmptyStats();

    this.actor.setMotion(0, 2.6, 0, 0, 1);

    if (spawnInitial) {
      this.buildStage3D();
    }

    this.callbacks.onComboChange(0, 1);
    this.callbacks.onFeverChange(false, 0, 0);
    this.callbacks.onShieldChange(this.shieldsRemaining);
    this.callbacks.onPulseCooldownChange(1, true);
    this.emitStageProgress();
    this.callbacks.onStateDirty();
  }

  public resetBeatCursors(_beatFloat: number): void {}
  public clearKeys(): void {
    this.keys.up = false;
    this.keys.down = false;
    this.keys.left = false;
    this.keys.right = false;
  }
  public setKey(dir: 'up' | 'down' | 'left' | 'right', down: boolean): void {
    this.keys[dir] = down;
  }
  public releasePointer(): void {}

  public setPointerTarget(vx: number, vy: number): void {
    this.tmpNdc.set((vx / Math.max(1, this.fxWidth)) * 2 - 1, -(vy / Math.max(1, this.fxHeight)) * 2 + 1);
    this.raycaster.setFromCamera(this.tmpNdc, this.street.camera);
    if (this.raycaster.ray.intersectPlane(this.floorPlane, this.tmpHit)) {
      this.targetX = Math.max(-PLAY_AREA_HALF_X, Math.min(PLAY_AREA_HALF_X, this.tmpHit.x));
      this.targetZ = Math.max(PLAY_AREA_MIN_Z, Math.min(PLAY_AREA_MAX_Z, this.tmpHit.z));
    }
  }

  private buildStage3D(): void {
    const recipientCount = Math.min(4, 2 + Math.floor((this.stageNum - 1) / 2));
    this.activeOrder = RECIPIENT_ORDERS[(this.stageNum - 1) % RECIPIENT_ORDERS.length];

    const recPositions = [
      { x: -2.6, z: -1.1 },
      { x: 2.6, z: -1.0 },
      { x: 0.0, z: -1.65 },
      { x: -2.2, z: 1.45 },
    ];

    // Build 3D night recipients with real 3D ground vision cones!
    for (let i = 0; i < recipientCount; i++) {
      const pos = recPositions[i % recPositions.length];
      const def = LOST_ITEM_LIST[(this.stageNum + i) % 4];
      const orderDef = RECIPIENT_ORDERS[(this.stageNum + i) % RECIPIENT_ORDERS.length];

      const group = new THREE.Group();
      group.position.set(pos.x, 0, pos.z);

      // Gentle glowing silhouette figure
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.24, 0.72, 6, 12),
        new THREE.MeshStandardMaterial({
          color: 0x2a3b5c,
          emissive: 0x1a2c4d,
          emissiveIntensity: 0.55,
          roughness: 0.75,
        })
      );
      body.position.y = 0.62;
      group.add(body);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.2, 12, 10),
        new THREE.MeshStandardMaterial({
          color: 0x3b4f78,
          emissive: 0x263b64,
          emissiveIntensity: 0.6,
          roughness: 0.65,
        })
      );
      head.position.y = 1.24;
      group.add(head);

      // 3D Red Vision Cone sector on the cobblestones!
      const coneGeo = new THREE.CircleGeometry(2.35, 24, -0.44, 0.88);
      const coneMat = new THREE.MeshBasicMaterial({
        color: 0xff6e6e,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const coneMesh = new THREE.Mesh(coneGeo, coneMat);
      coneMesh.rotation.x = -Math.PI / 2;
      coneMesh.position.y = 0.032;
      group.add(coneMesh);

      // Delivery ring around feet
      const ringMesh = new THREE.Mesh(
        new THREE.RingGeometry(0.75, 0.88, 32),
        new THREE.MeshBasicMaterial({
          color: 0xffe296,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.y = 0.04;
      group.add(ringMesh);

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.street.glowTex,
          color: 0xffe094,
          transparent: true,
          opacity: 0.35,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      halo.scale.set(1.6, 1.6, 1);
      halo.position.y = 1.0;
      group.add(halo);

      this.playRoot.add(group);

      this.recipients.push({
        id: this.nextId++,
        label: RECIPIENT_LABELS[(this.stageNum + i) % RECIPIENT_LABELS.length],
        wantedDef: def,
        whisper: orderDef.whisperMessage,
        x: pos.x,
        z: pos.z,
        baseX: pos.x,
        baseZ: pos.z,
        patrolAmpX: 0.55 + (i % 2) * 0.35,
        patrolAmpZ: 0.25,
        patrolSpeed: 0.5 + Math.min(0.45, (this.stageNum - 1) * 0.08),
        phase: i * 1.8,
        facingAngle: i * 1.4,
        turnSpeed: (0.62 + Math.min(0.55, (this.stageNum - 1) * 0.08)) * (i % 2 === 0 ? 1 : -1),
        deliverProgress: 0,
        delivered: false,
        alertCooldown: 0,
        group,
        coneMesh,
        ringMesh,
        halo,
      });
    }

    // Spawn 3D hidden lost-item orbs scattered across the 3D plaza
    const itemAnchors = [
      { x: -3.5, z: 2.3 },
      { x: 3.5, z: 2.2 },
      { x: 0.0, z: 0.45 },
      { x: -3.6, z: 0.1 },
      { x: 3.6, z: 0.2 },
      { x: 1.5, z: 2.6 },
    ];

    const count = recipientCount + 2;
    for (let i = 0; i < count; i++) {
      const anchor = itemAnchors[i % itemAnchors.length];
      const def =
        i < recipientCount
          ? this.recipients[i].wantedDef
          : i === count - 1
            ? LOST_ITEM_MAP.starlight
            : LOST_ITEM_LIST[i % 4];

      const x = Math.max(-PLAY_AREA_HALF_X + 0.5, Math.min(PLAY_AREA_HALF_X - 0.5, anchor.x + (Math.random() - 0.5) * 0.7));
      const z = Math.max(PLAY_AREA_MIN_Z + 0.5, Math.min(PLAY_AREA_MAX_Z - 0.5, anchor.z + (Math.random() - 0.5) * 0.5));

      const group = new THREE.Group();
      group.position.set(x, 0.55, z);

      const orbMesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.32, 1),
        new THREE.MeshStandardMaterial({
          color: def.colorHex,
          emissive: def.emissiveHex,
          emissiveIntensity: 0.9,
          transparent: true,
          opacity: 0.12,
          roughness: 0.2,
        })
      );
      group.add(orbMesh);

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.street.glowTex,
          color: def.colorHex,
          transparent: true,
          opacity: 0.12,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      halo.scale.set(1.45, 1.45, 1);
      group.add(halo);

      this.playRoot.add(group);

      this.items.push({
        id: this.nextId++,
        def,
        x,
        z,
        reveal: 0,
        pickupProgress: 0,
        collected: false,
        phase: Math.random() * Math.PI * 2,
        group,
        orbMesh,
        halo,
      });
    }

    this.syncOrderCard();
  }

  private syncOrderCard(): void {
    const items: LostItemId[] = this.recipients.map((r) => r.wantedDef.id);
    const filled = this.recipients.map((r) => r.delivered);
    const remaining = this.recipients.filter((r) => !r.delivered).length;
    const readyToDeliver = this.holdingItems.length > 0 && remaining > 0;

    this.callbacks.onOrderChange(
      {
        ...this.activeOrder,
        name: `Stage ${this.stageNum} — 残り${remaining}人へそっとお届け（所持 ${this.holdingItems.length}個）`,
        recipientLabel: 'まだ必要な人',
        items,
      },
      filled,
      readyToDeliver
    );
  }

  private emitStageProgress(): void {
    const delivered = this.recipients.filter((r) => r.delivered).length;
    this.callbacks.onStageProgress(
      this.stageNum,
      delivered,
      Math.max(1, this.recipients.length),
      this.holdingItems.length
    );
  }

  public triggerLampPulse(): void {
    if (this.pulseCooldown > 0 || this.stageCleared) return;
    this.pulseCooldown = Math.max(2.2, this.gsm.getPulseCooldownSec() + 1.0);
    this.lampRevealTimer = 3.8;

    this.actor.onLampPulse(this.gsm.getPulseRadius());
    this.audio.playLampPulseSE(this.items.filter((i) => !i.collected).length);

    const p = this.projectToScreen(new THREE.Vector3(this.spotX, 0.5, this.spotZ));
    this.ripples.push({ x: p.x, y: p.y, radius: 22, maxRadius: 280, color: '#ffe89e', alpha: 0.9 });
    this.callbacks.onFloatingText('💡 街灯の輪がひろがった！', this.fxWidth * 0.5, this.fxHeight * 0.28, '#ffe89e', '隠れた忘れ物が見えています');
    this.callbacks.onPulseCooldownChange(0, false);
  }

  public deliverFullSack(): boolean {
    const cap = this.gsm.getSackCapacity();
    if (this.gsm.state.sackFill < cap) return false;
    this.gsm.state.sackFill = 0;
    const sprouts = this.gsm.getSproutsPerDelivery();
    this.gsm.state.sprouts += sprouts;
    this.gsm.state.totalDeliveries += 1;
    this.sessionStats.delivered += 1;
    this.sessionStats.sproutsEarned += sprouts;
    this.audio.playDeliverSE(false);
    this.actor.onCelebrate();
    this.callbacks.onFloatingText(`🌱 麻袋お届け！ +${sprouts} 思い出の芽`, this.fxWidth * 0.5, this.fxHeight * 0.34, '#a6f0be');
    this.callbacks.onStateDirty();
    return true;
  }

  public activateFever(): boolean {
    if (this.isFever || this.feverGauge < 100) return false;
    this.isFever = true;
    this.feverGauge = 100;
    this.feverRemaining = this.gsm.getFeverDurationSec();
    this.audio.playFeverStartSE();
    this.actor.onCelebrate();
    this.callbacks.onFeverChange(true, 100, this.feverRemaining);
    return true;
  }

  private spawnSparks(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 40 + Math.random() * 130;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 22,
        size: 2.2 + Math.random() * 3,
        color,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.32,
      });
    }
  }

  public update(elapsed: number, dt: number, _beatFloat: number, active: boolean): void {
    if (this.pulseCooldown > 0) {
      this.pulseCooldown = Math.max(0, this.pulseCooldown - dt);
      const maxCd = Math.max(2.2, this.gsm.getPulseCooldownSec() + 1.0);
      this.callbacks.onPulseCooldownChange(
        Math.min(1, 1 - this.pulseCooldown / maxCd),
        this.pulseCooldown <= 0
      );
    }
    if (this.lampRevealTimer > 0) this.lampRevealTimer = Math.max(0, this.lampRevealTimer - dt);
    if (this.stealthHideTimer > 0) this.stealthHideTimer = Math.max(0, this.stealthHideTimer - dt);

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

    const spotRadius3D = (this.isFever ? 9.0 : 2.1 + this.gsm.state.upgrades.streetLamp * 0.22);

    if (active && !this.stageCleared) {
      const kSpd = 5.4 * dt;
      if (this.keys.left) this.targetX = Math.max(-PLAY_AREA_HALF_X, this.targetX - kSpd);
      if (this.keys.right) this.targetX = Math.min(PLAY_AREA_HALF_X, this.targetX + kSpd);
      if (this.keys.up) this.targetZ = Math.max(PLAY_AREA_MIN_Z, this.targetZ - kSpd);
      if (this.keys.down) this.targetZ = Math.min(PLAY_AREA_MAX_Z, this.targetZ + kSpd);

      const prevX = this.spotX;
      const prevZ = this.spotZ;
      const k = 1 - Math.exp(-9.5 * dt);
      this.spotX += (this.targetX - this.spotX) * k;
      this.spotZ += (this.targetZ - this.spotZ) * k;

      const vx = (this.spotX - prevX) / Math.max(0.001, dt);
      const vz = (this.spotZ - prevZ) / Math.max(0.001, dt);
      this.actor.setMotion(this.spotX, this.spotZ, vx, vz, dt);

      // Update 3D spotlight pool
      this.spotLightGroup.position.set(this.spotX, 0, this.spotZ);
      this.spotFloorDisc.scale.setScalar(Math.min(4.8, spotRadius3D));
      this.spotFloorRing.scale.setScalar(Math.min(4.8, spotRadius3D));

      // Discover & collect 3D lost items
      for (const item of this.items) {
        if (item.collected) continue;
        const dist = Math.hypot(this.spotX - item.x, this.spotZ - item.z);
        const lit = dist < spotRadius3D * 0.95 || this.lampRevealTimer > 0 || this.isFever;
        item.reveal += ((lit ? 1 : 0) - item.reveal) * Math.min(1, dt * 6.5);

        item.group.position.set(item.x, 0.58 + Math.sin(elapsed * 2.5 + item.phase) * 0.14, item.z);
        item.orbMesh.rotation.y = elapsed * 1.8 + item.phase;
        const mat = item.orbMesh.material as THREE.MeshStandardMaterial;
        mat.opacity = 0.08 + item.reveal * 0.92;
        (item.halo.material as THREE.SpriteMaterial).opacity = 0.08 + item.reveal * 0.72;

        if (dist < 1.25 && this.stealthHideTimer <= 0) {
          item.pickupProgress += dt * (this.isFever ? 4.5 : 2.8);
          if (item.pickupProgress >= 1) {
            this.collectItem(item);
          }
        } else {
          item.pickupProgress = Math.max(0, item.pickupProgress - dt * 1.4);
        }
      }

      // Patrol 3D recipients, vision cone check & gentle stealth delivery
      for (const rec of this.recipients) {
        if (rec.alertCooldown > 0) rec.alertCooldown = Math.max(0, rec.alertCooldown - dt);
        if (rec.delivered) {
          rec.coneMesh.visible = false;
          (rec.ringMesh.material as THREE.MeshBasicMaterial).color.setHex(0x96f2b4);
          (rec.halo.material as THREE.SpriteMaterial).color.setHex(0x96f2b4);
          (rec.halo.material as THREE.SpriteMaterial).opacity = 0.65;
          continue;
        }

        rec.x = rec.baseX + Math.sin(elapsed * rec.patrolSpeed + rec.phase) * rec.patrolAmpX;
        rec.z = rec.baseZ + Math.cos(elapsed * rec.patrolSpeed * 0.8 + rec.phase) * rec.patrolAmpZ;
        rec.facingAngle += rec.turnSpeed * dt;
        rec.group.position.set(rec.x, 0, rec.z);

        // Rotate 3D vision cone on ground (CircleGeometry starts at +X, rotated -PI/2 around X)
        rec.coneMesh.visible = !this.isFever;
        rec.coneMesh.rotation.z = -rec.facingAngle;
        const coneScale = this.lampRevealTimer > 0 ? 0.65 : 1.0;
        rec.coneMesh.scale.setScalar(coneScale);

        const dx = this.spotX - rec.x;
        const dz = this.spotZ - rec.z;
        const dist = Math.hypot(dx, dz);
        const coneLen = 2.35 * coneScale;

        let inCone = false;
        if (!this.isFever && dist > 0.45 && dist < coneLen && this.stealthHideTimer <= 0 && rec.alertCooldown <= 0) {
          const ang = Math.atan2(dz, dx);
          let diff = ang - rec.facingAngle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          if (Math.abs(diff) < 0.44) inCone = true;
        }

        if (inCone) {
          this.handleSpotted(rec);
          continue;
        }

        if (dist < 1.35 && this.holdingItems.length > 0 && this.stealthHideTimer <= 0) {
          rec.deliverProgress += dt * (this.isFever ? 3.2 : 1.75);
          if (rec.deliverProgress >= 1) {
            this.deliverToRecipient(rec);
          }
        } else {
          rec.deliverProgress = Math.max(0, rec.deliverProgress - dt * 0.9);
        }
      }
    }

    // FX update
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
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.radius += (r.maxRadius - r.radius) * Math.min(1, dt * 7);
      r.alpha -= dt * 1.6;
      if (r.alpha <= 0.02) this.ripples.splice(i, 1);
    }

    this.renderFx(elapsed, active);
  }

  private collectItem(item: Hidden3DItem): void {
    item.collected = true;
    this.playRoot.remove(item.group);
    this.holdingItems.push(item.def.id);

    const p = this.projectToScreen(new THREE.Vector3(item.x, 0.7, item.z));

    this.combo += 1;
    if (this.combo > this.sessionStats.maxCombo) this.sessionStats.maxCombo = this.combo;
    if (this.combo > this.gsm.state.bestCombo) this.gsm.state.bestCombo = this.combo;

    const mult = 1 + Math.min(1.8, this.combo * 0.06);
    const feverMult = this.isFever ? 2 : 1;
    const gain = Math.round(item.def.baseValue * 1.6 * mult * feverMult * this.gsm.getLightMultiplier());

    this.gsm.state.lights += gain;
    this.gsm.state.totalLightsEarned += gain;
    this.gsm.state.sackFill = Math.min(this.gsm.getSackCapacity(), this.gsm.state.sackFill + 1);
    this.sessionStats.pickedUp += 1;
    this.sessionStats.lightsEarned += gain;
    this.sessionStats.score += gain * 10;

    if (!this.isFever) {
      this.feverGauge = Math.min(100, this.feverGauge + item.def.feverGain * 2.2);
      this.callbacks.onFeverChange(false, this.feverGauge, 0);
    }

    this.audio.playPickupSE(this.combo, item.def.id === 'starlight');
    this.actor.onPickup();
    this.spawnSparks(p.x, p.y, item.def.cssColor, 14);
    this.ripples.push({ x: p.x, y: p.y, radius: 12, maxRadius: 60, color: item.def.cssColor, alpha: 0.85 });
    this.callbacks.onFloatingText(`${item.def.icon} ${item.def.shortName} 発見！ +${gain}`, p.x, p.y - 16, item.def.cssColor);

    if (this.gsm.state.sackFill >= this.gsm.getSackCapacity()) this.deliverFullSack();
    this.syncOrderCard();
    this.emitStageProgress();
    this.callbacks.onComboChange(this.combo, mult);
    this.callbacks.onStateDirty();
  }

  private handleSpotted(rec: Night3DRecipient): void {
    rec.alertCooldown = 1.6;
    const p = this.projectToScreen(new THREE.Vector3(this.spotX, 1.0, this.spotZ));
    if (this.shieldsRemaining > 0) {
      this.shieldsRemaining -= 1;
      this.sessionStats.hazesCleared += 1;
      this.callbacks.onShieldChange(this.shieldsRemaining);
      this.audio.playShieldBlockSE();
      this.callbacks.onFloatingText('🛡️ 希望の小瓶が気配を隠した！', p.x, p.y - 18, '#a6d4ff');
      return;
    }

    this.combo = 0;
    this.stealthHideTimer = 0.75;
    this.targetZ = Math.min(PLAY_AREA_MAX_Z, this.spotZ + 1.5);
    this.audio.playHazeHitSE();
    this.actor.onHazeHit();
    this.callbacks.onComboChange(0, 1);
    this.callbacks.onFloatingText('あっ、気づかれそう…！', p.x, p.y - 18, '#ffb0a8', '赤い視線を避けて後ろから近づこう');
  }

  private deliverToRecipient(rec: Night3DRecipient): void {
    rec.delivered = true;
    const idx = this.holdingItems.indexOf(rec.wantedDef.id);
    if (idx >= 0) this.holdingItems.splice(idx, 1);
    else this.holdingItems.shift();

    const p = this.projectToScreen(new THREE.Vector3(rec.x, 1.3, rec.z));

    this.combo += 2;
    if (this.combo > this.sessionStats.maxCombo) this.sessionStats.maxCombo = this.combo;
    if (this.combo > this.gsm.state.bestCombo) this.gsm.state.bestCombo = this.combo;

    const mult = 1 + Math.min(1.8, this.combo * 0.06);
    const feverMult = this.isFever ? 2 : 1;
    const gain = Math.round(76 * mult * feverMult * this.gsm.getLightMultiplier());

    this.gsm.state.lights += gain;
    this.gsm.state.totalLightsEarned += gain;
    this.gsm.state.totalDeliveries += 1;
    this.sessionStats.delivered += 1;
    this.sessionStats.hazesCleared += 1;
    this.sessionStats.lightsEarned += gain;
    this.sessionStats.score += gain * 10;

    if (!this.isFever) {
      this.feverGauge = Math.min(100, this.feverGauge + 26);
      this.callbacks.onFeverChange(false, this.feverGauge, 0);
    }

    this.audio.playDeliverSE(false);
    this.actor.onCelebrate();
    this.spawnSparks(p.x, p.y, '#ffe699', 22);
    this.ripples.push({ x: p.x, y: p.y, radius: 14, maxRadius: 90, color: '#ffe699', alpha: 0.9 });
    this.callbacks.onFloatingText(`✨ そっと届けた！ +${gain}`, p.x, p.y - 22, '#ffe699', rec.whisper);

    this.syncOrderCard();
    this.emitStageProgress();
    this.callbacks.onComboChange(this.combo, mult);
    this.callbacks.onStateDirty();

    if (this.recipients.every((r) => r.delivered)) {
      this.stageCleared = true;
      const bonusLights = Math.round(120 * this.gsm.getLightMultiplier());
      const bonusSprouts = 1 + Math.floor(this.stageNum / 2);
      this.gsm.state.lights += bonusLights;
      this.gsm.state.totalLightsEarned += bonusLights;
      this.gsm.state.sprouts += bonusSprouts;
      this.gsm.state.totalOrdersCompleted += 1;
      this.sessionStats.ordersCompleted += 1;
      this.sessionStats.lightsEarned += bonusLights;
      this.sessionStats.sproutsEarned += bonusSprouts;
      this.sessionStats.score += bonusLights * 10;

      this.audio.playDeliverSE(true);
      this.callbacks.onOrderCompleted(
        `Stage ${this.stageNum} お届け完了！`,
        `今夜の忘れ物を全員にそっと届けました（+${bonusLights}灯り）`,
        bonusSprouts
      );
      this.callbacks.onStateDirty();
      this.callbacks.onStageComplete(this.stageNum);
    }
  }

  private renderFx(_elapsed: number, active: boolean): void {
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.fxWidth, this.fxHeight);
    if (!active) return;

    // Minimal crisp labels & progress rings directly projected over 3D world entities (no 2D box!)
    for (const item of this.items) {
      if (item.collected || item.reveal < 0.25) continue;
      const p = this.projectToScreen(new THREE.Vector3(item.x, 0.9, item.z));
      if (!p.visible) continue;
      ctx.save();
      ctx.globalAlpha = item.reveal;
      ctx.font = '22px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.def.icon, p.x, p.y - 8);
      if (item.pickupProgress > 0.02) {
        ctx.beginPath();
        ctx.arc(p.x, p.y - 8, 22, -Math.PI / 2, -Math.PI / 2 + item.pickupProgress * Math.PI * 2);
        ctx.strokeStyle = '#fff5cc';
        ctx.lineWidth = 3.2;
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const rec of this.recipients) {
      const p = this.projectToScreen(new THREE.Vector3(rec.x, 1.65, rec.z));
      if (!p.visible) continue;
      ctx.save();
      ctx.fillStyle = rec.delivered ? '#a8f8c4' : '#ffe8a8';
      ctx.font = '700 12px "Zen Maru Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(rec.delivered ? '😊 お届け完了' : `👤 ${rec.label}`, p.x, p.y);

      if (!rec.delivered && rec.deliverProgress > 0.02) {
        ctx.beginPath();
        ctx.arc(p.x, p.y + 24, 26, -Math.PI / 2, -Math.PI / 2 + rec.deliverProgress * Math.PI * 2);
        ctx.strokeStyle = '#ffe89e';
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Ripples & sparks
    for (const r of this.ripples) {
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
