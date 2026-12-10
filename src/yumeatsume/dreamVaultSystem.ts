import * as THREE from 'three';
import { YumeatsumeAudioEngine } from './audioEngine';
import {
  DREAM_PEDESTALS,
  DREAM_RETURN_ORDERS,
  DREAM_TOKEN_LIST,
  DREAM_TOKEN_MAP,
} from './config';
import { DreamGreenhouseScene } from './dreamGreenhouseScene';
import { YumeatsumeStateManager } from './state';
import {
  DreamLightTokenDef,
  DreamLightTokenId,
  DreamReturnOrderDef,
  YumeatsumeRunStats,
} from './types';
import { YumeatsumeActor } from './yumeatsumeActor';

export interface StageQuotaItem {
  kind: BasicDreamKind;
  target: number;
  current: number;
}

export interface DreamVaultSystemCallbacks {
  onFloatingText: (label: string, sx: number, sy: number, color: string, sub?: string) => void;
  onComboChange: (combo: number, mult: number) => void;
  onStateDirty: () => void;
  onOrderChange: (order: DreamReturnOrderDef, filled: boolean[]) => void;
  onOrderCompleted: (title: string, message: string, jarsEarned: number) => void;
  onFeverChange: (active: boolean, pct: number, remainingMoves: number) => void;
  onShieldChange: (shields: number) => void;
  onLidCooldownChange: (pct: number, ready: boolean, opening: boolean) => void;
  onStageProgress: (stageNum: number, movesLeft: number, quotaRatio: number, feverMovesLeft: number) => void;
  onStageComplete: (stageNum: number, cleared: boolean, movesLeft: number) => void;
}

type BasicDreamKind = 'cakeDream' | 'astroDream' | 'painterDream' | 'musicDream';
type JarKind = BasicDreamKind | 'cottonDream';

const BASIC_KINDS: BasicDreamKind[] = ['cakeDream', 'astroDream', 'painterDream', 'musicDream'];

const KIND_TO_PEDESTAL: Record<BasicDreamKind, number> = {
  musicDream: 0,
  cakeDream: 1,
  astroDream: 2,
  painterDream: 3,
};

interface Floating3DJar {
  id: number;
  slotIndex: number;
  row: number;
  col: number;
  kind: JarKind;
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  coreMesh: THREE.Mesh;
  corkMesh: THREE.Mesh;
  badgeSprite: THREE.Sprite;
  haloSprite: THREE.Sprite;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  phase: number;
  popOut: number; // 0..1 when opening
  opening: boolean;
}

interface CorkSpark {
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

const COLS = 5;
const ROWS = 4;

function makeJarIconTexture(def: DreamLightTokenDef): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);

  // Soft translucent circle pill
  g.beginPath();
  g.arc(64, 64, 52, 0, Math.PI * 2);
  g.fillStyle = 'rgba(12, 20, 38, 0.55)';
  g.fill();
  g.strokeStyle = def.cssColor;
  g.lineWidth = 5;
  g.stroke();

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '58px sans-serif';
  g.fillText(def.icon, 64, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class DreamVaultSystem {
  private vaultScene: DreamGreenhouseScene;
  private actor: YumeatsumeActor;
  private audio: YumeatsumeAudioEngine;
  private gsm: YumeatsumeStateManager;
  private fxCanvas: HTMLCanvasElement;
  private fxCtx: CanvasRenderingContext2D;
  private callbacks: DreamVaultSystemCallbacks;

  private fxWidth = 960;
  private fxHeight = 540;

  // 3D Floating Dream Jars directly inside the 3D Glass Greenhouse!
  private jarsRoot = new THREE.Group();
  private jars: Floating3DJar[] = [];
  private iconTextures: Partial<Record<DreamLightTokenId, THREE.CanvasTexture>> = {};
  private nextJarId = 1;

  // Full-screen link gesture state
  private pointerDown = false;
  private pointerX = 0;
  private pointerY = 0;
  private linkedJars: Floating3DJar[] = [];

  // Stage & Quota
  public stageNum = 1;
  public movesLeft = 14;
  private stageEnded = false;
  private cottonGraceUsed = false;
  private quotas: StageQuotaItem[] = [];

  // Combo / Fever / Lid Open Skill
  public combo = 0;
  public feverGauge = 0;
  public isFever = false;
  public feverMovesLeft = 0;
  public isLidOpening = false;
  private lidOpenAnimTimer = 0;
  private lidCharge = 0;
  public shieldsRemaining = 0;

  private activeOrder: DreamReturnOrderDef = DREAM_RETURN_ORDERS[0];

  // FX
  private sparks: CorkSpark[] = [];
  private rings: FxRing[] = [];

  public sessionStats: YumeatsumeRunStats = this.createEmptyStats();

  constructor(
    vaultScene: DreamGreenhouseScene,
    actor: YumeatsumeActor,
    audio: YumeatsumeAudioEngine,
    gsm: YumeatsumeStateManager,
    fxCanvas: HTMLCanvasElement,
    callbacks: DreamVaultSystemCallbacks
  ) {
    this.vaultScene = vaultScene;
    this.actor = actor;
    this.audio = audio;
    this.gsm = gsm;
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d')!;
    this.callbacks = callbacks;

    this.vaultScene.worldGroup.add(this.jarsRoot);
    for (const def of DREAM_TOKEN_LIST) {
      this.iconTextures[def.id] = makeJarIconTexture(def);
    }

    this.actor.setMotion(0, -1.65, 0, 0, 1, { x: 0, z: 2.0 });
  }

  private createEmptyStats(): YumeatsumeRunStats {
    return {
      score: 0,
      lightsGathered: 0,
      dreamsAwakened: 0,
      lidsOpened: 0,
      ordersCompleted: 0,
      satchelsStored: 0,
      mistsCleared: 0,
      maxCombo: 0,
      dropsEarned: 0,
      jarsEarned: 0,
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

  private clearAllJars(): void {
    for (const j of this.jars) {
      this.jarsRoot.remove(j.group);
    }
    this.jars = [];
  }

  public resetSession(spawnInitial = true, nextStage = false): void {
    if (nextStage) {
      this.stageNum += 1;
    } else if (!spawnInitial) {
      this.stageNum = 1;
    }

    this.clearAllJars();
    this.linkedJars = [];
    this.sparks = [];
    this.rings = [];
    this.pointerDown = false;
    this.stageEnded = false;

    this.combo = 0;
    this.feverGauge = 0;
    this.isFever = false;
    this.feverMovesLeft = 0;
    this.isLidOpening = false;
    this.lidOpenAnimTimer = 0;
    this.lidCharge = 0;
    this.cottonGraceUsed = false;
    this.shieldsRemaining = this.gsm.getShieldCount();
    this.sessionStats = this.createEmptyStats();

    this.actor.setMotion(0, -1.65, 0, 0, 1, { x: 0, z: 2.0 });
    this.actor.setAwakeningDream(false);

    const extraMoves = this.gsm.state.upgrades.cottonCandyNook;
    this.movesLeft = Math.min(22, 12 + Math.floor((this.stageNum - 1) / 2) + extraMoves);
    this.setupStageQuota();

    if (spawnInitial) {
      this.populate3DJars();
    }

    this.callbacks.onComboChange(0, 1);
    this.callbacks.onFeverChange(false, 0, 0);
    this.callbacks.onShieldChange(this.shieldsRemaining);
    this.callbacks.onLidCooldownChange(0, false, false);
    this.emitStageProgress();
    this.callbacks.onStateDirty();
  }

  public resetBeatCursors(_beatFloat: number): void {}
  public clearKeys(): void {
    this.pointerDown = false;
    this.linkedJars = [];
  }
  public setKey(_dir: 'up' | 'down' | 'left' | 'right', _down: boolean): void {}
  public setPointerTarget(_vx: number, _vy: number): void {}

  private setupStageQuota(): void {
    const order = DREAM_RETURN_ORDERS[(this.stageNum - 1) % DREAM_RETURN_ORDERS.length];
    this.activeOrder = order;

    const baseTarget = 5 + Math.min(10, (this.stageNum - 1) * 2);
    const kindCount = this.stageNum >= 3 ? 3 : 2;
    const picked: BasicDreamKind[] = [];
    for (let i = 0; i < kindCount; i++) {
      picked.push(BASIC_KINDS[(this.stageNum - 1 + i) % BASIC_KINDS.length]);
    }
    this.quotas = picked.map((kind, idx) => ({
      kind,
      target: baseTarget + (idx === 0 ? 1 : 0),
      current: 0,
    }));
    this.syncOrderCard();
  }

  private syncOrderCard(): void {
    const items: DreamLightTokenId[] = this.quotas.map((q) => q.kind);
    const filled = this.quotas.map((q) => q.current >= q.target);
    const summaryText = this.quotas
      .map((q) => `${DREAM_TOKEN_MAP[q.kind].icon}${q.current}/${q.target}`)
      .join('  ');

    this.callbacks.onOrderChange(
      {
        ...this.activeOrder,
        name: `Stage ${this.stageNum} ノルマ：${summaryText}`,
        items,
      },
      filled
    );
  }

  private getQuotaRatio(): number {
    let cur = 0;
    let tot = 0;
    for (const q of this.quotas) {
      cur += Math.min(q.target, q.current);
      tot += q.target;
    }
    return tot > 0 ? cur / tot : 0;
  }

  private emitStageProgress(): void {
    this.callbacks.onStageProgress(
      this.stageNum,
      this.movesLeft,
      this.getQuotaRatio(),
      this.feverMovesLeft
    );
  }

  private slotToWorldPos(row: number, col: number): THREE.Vector3 {
    // Wide, spacious 3D tiered arrangement across the entire glass greenhouse floor & mid-air!
    const x = (col - (COLS - 1) / 2) * 1.62;
    const z = -0.95 + row * 1.12;
    const y = 2.05 - row * 0.28; // Back rows float higher so every single jar is clearly visible in 3D!
    return new THREE.Vector3(x, y, z);
  }

  private pickRandomKind(): BasicDreamKind {
    // Slightly favor unfinished quota kinds so chains feel generous and rewarding
    const needed = this.quotas.filter((q) => q.current < q.target).map((q) => q.kind);
    if (needed.length > 0 && Math.random() < 0.42) {
      return needed[Math.floor(Math.random() * needed.length)];
    }
    return BASIC_KINDS[Math.floor(Math.random() * BASIC_KINDS.length)];
  }

  private create3DJar(row: number, col: number, kind: JarKind, dropHeight = 3.2): Floating3DJar {
    const def = DREAM_TOKEN_MAP[kind];
    const targetPos = this.slotToWorldPos(row, col);
    const startPos = targetPos.clone().add(new THREE.Vector3(0, dropHeight, 0));

    const group = new THREE.Group();
    group.position.copy(startPos);

    // Translucent 3D glass jar body
    const bodyMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.4, 0.72, 18),
      new THREE.MeshPhysicalMaterial({
        color: def.colorHex,
        emissive: def.emissiveHex,
        emissiveIntensity: kind === 'cottonDream' ? 0.65 : 0.35,
        transparent: true,
        opacity: 0.56,
        roughness: 0.15,
        metalness: 0.05,
      })
    );
    group.add(bodyMesh);

    // Glowing dream light orb inside the jar
    const coreMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 14, 12),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: def.colorHex,
        emissiveIntensity: 1.25,
        roughness: 0.2,
      })
    );
    coreMesh.position.y = -0.02;
    group.add(coreMesh);

    // Wooden cork stopper on top (pops upward when opened!)
    const corkMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.17, 0.18, 14),
      new THREE.MeshStandardMaterial({
        color: 0xc99362,
        roughness: 0.85,
      })
    );
    corkMesh.position.y = 0.44;
    group.add(corkMesh);

    // Crisp icon badge floating on the front of the 3D jar
    const badgeSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.iconTextures[kind],
        transparent: true,
        depthTest: false,
      })
    );
    badgeSprite.scale.set(0.72, 0.72, 1);
    badgeSprite.position.set(0, 0.04, 0.38);
    group.add(badgeSprite);

    // Soft glowing halo
    const haloSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.vaultScene.glowTex,
        color: def.colorHex,
        transparent: true,
        opacity: kind === 'cottonDream' ? 0.82 : 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    haloSprite.scale.set(1.45, 1.45, 1);
    group.add(haloSprite);

    this.jarsRoot.add(group);

    return {
      id: this.nextJarId++,
      slotIndex: row * COLS + col,
      row,
      col,
      kind,
      group,
      bodyMesh,
      coreMesh,
      corkMesh,
      badgeSprite,
      haloSprite,
      pos: startPos,
      targetPos,
      phase: Math.random() * Math.PI * 2,
      popOut: 0,
      opening: false,
    };
  }

  private populate3DJars(): void {
    this.jars = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        this.jars.push(this.create3DJar(r, c, this.pickRandomKind(), 2.2 + (ROWS - r) * 0.5));
      }
    }
  }

  private getJarAtScreen(vx: number, vy: number): Floating3DJar | null {
    const hitR = 58;
    let best: Floating3DJar | null = null;
    let bestD = hitR;
    for (const j of this.jars) {
      if (j.opening) continue;
      const p = this.vaultScene.projectToScreen(j.pos, this.fxWidth, this.fxHeight);
      const d = Math.hypot(vx - p.x, vy - p.y);
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    return best;
  }

  public onPointerDown(vx: number, vy: number): void {
    if (this.stageEnded) return;
    this.pointerDown = true;
    this.pointerX = vx;
    this.pointerY = vy;
    this.linkedJars = [];

    const jar = this.getJarAtScreen(vx, vy);
    if (!jar) return;

    // Tapping a special cottonDream jar immediately pops all nearby 3D jars!
    if (jar.kind === 'cottonDream') {
      this.pointerDown = false;
      this.triggerCottonExplosion(jar);
      return;
    }

    this.linkedJars = [jar];
    this.audio.playAwakenStepSE(0);
    this.actor.triggerPickupPop();
  }

  public onPointerMove(vx: number, vy: number): void {
    this.pointerX = vx;
    this.pointerY = vy;
    if (!this.pointerDown || this.linkedJars.length === 0 || this.stageEnded) return;

    const jar = this.getJarAtScreen(vx, vy);
    if (!jar || jar.opening) return;

    const last = this.linkedJars[this.linkedJars.length - 1];
    if (jar === last) return;

    // Step back 1 jar if player drags back to the previous jar
    if (
      this.linkedJars.length >= 2 &&
      jar === this.linkedJars[this.linkedJars.length - 2]
    ) {
      this.linkedJars.pop();
      this.audio.playAwakenStepSE(Math.max(0, this.linkedJars.length - 1));
      return;
    }

    if (this.linkedJars.includes(jar)) return;
    if (jar.kind !== last.kind) return;

    // Must be adjacent (horizontal, vertical, or diagonal!) in the 5x4 3D greenhouse layout
    const dr = Math.abs(jar.row - last.row);
    const dc = Math.abs(jar.col - last.col);
    if (dr <= 1 && dc <= 1) {
      this.linkedJars.push(jar);
      this.audio.playDreamCollectSE(this.linkedJars.length, false);
      this.actor.triggerPickupPop();
      this.actor.setMotion(this.actor.x, this.actor.z, 0, 0, 0.2, { x: jar.pos.x, z: jar.pos.z });
    }
  }

  public onPointerUp(): void {
    if (!this.pointerDown) return;
    this.pointerDown = false;

    if (this.linkedJars.length >= 3) {
      const toOpen = [...this.linkedJars];
      this.linkedJars = [];
      this.consumeMove();
      const spawnSpecialAt =
        toOpen.length >= 5
          ? { row: toOpen[toOpen.length - 1].row, col: toOpen[toOpen.length - 1].col }
          : null;
      this.openJarsBatch(toOpen, spawnSpecialAt);
    } else {
      this.linkedJars = [];
    }
  }

  private triggerCottonExplosion(center: Floating3DJar): void {
    this.consumeMove();
    const toOpen = this.jars.filter(
      (j) =>
        !j.opening &&
        Math.abs(j.row - center.row) <= 1 &&
        Math.abs(j.col - center.col) <= 1
    );
    const p = this.vaultScene.projectToScreen(center.pos, this.fxWidth, this.fxHeight);
    this.callbacks.onFloatingText('🍭 綿菓子のきせきオープン！', p.x, p.y - 24, '#fff2db', 'おかえり！');
    this.audio.playLidOpenWaveSE();
    this.openJarsBatch(toOpen, null);
  }

  private consumeMove(): void {
    if (this.isFever) {
      this.feverMovesLeft = Math.max(0, this.feverMovesLeft - 1);
      if (this.feverMovesLeft <= 0) {
        this.isFever = false;
        this.feverGauge = 0;
        this.callbacks.onFeverChange(false, 0, 0);
      } else {
        this.callbacks.onFeverChange(true, (this.feverMovesLeft / 5) * 100, this.feverMovesLeft);
      }
    } else {
      this.movesLeft = Math.max(0, this.movesLeft - 1);
    }
    this.emitStageProgress();
  }

  private openJarsBatch(
    targets: Floating3DJar[],
    spawnSpecialAt: { row: number; col: number } | null
  ): void {
    const count = targets.length;
    if (count === 0) return;

    this.combo += 1;
    if (this.combo > this.sessionStats.maxCombo) this.sessionStats.maxCombo = this.combo;
    if (this.combo > this.gsm.state.bestCombo) this.gsm.state.bestCombo = this.combo;

    let sumX = 0;
    let sumY = 0;
    const openedKinds: Partial<Record<BasicDreamKind, number>> = {};

    for (const j of targets) {
      j.opening = true;
      j.popOut = 0;
      const p = this.vaultScene.projectToScreen(j.pos, this.fxWidth, this.fxHeight);
      sumX += p.x;
      sumY += p.y;
      const def = DREAM_TOKEN_MAP[j.kind];
      this.spawnSparks(p.x, p.y, def.cssColor, 8);

      // Launch real 3D dream-light star upward through the glass greenhouse roof!
      this.vaultScene.launchDreamReturnArc(j.pos.x, j.pos.y + 0.35, j.pos.z, def.colorHex);

      if (j.kind !== 'cottonDream') {
        openedKinds[j.kind] = (openedKinds[j.kind] || 0) + 1;
      }
    }

    // Update quotas & pulse 3D pedestals
    let quotaChanged = false;
    (Object.keys(openedKinds) as BasicDreamKind[]).forEach((k) => {
      const n = openedKinds[k] || 0;
      const pedIdx = KIND_TO_PEDESTAL[k];
      this.vaultScene.pulsePedestal(pedIdx);
      for (const q of this.quotas) {
        if (q.kind === k && q.current < q.target) {
          q.current = Math.min(q.target, q.current + n);
          quotaChanged = true;
        }
      }
    });
    if (quotaChanged) this.syncOrderCard();

    // Score & rewards
    const chainMult = 1 + Math.max(0, count - 3) * 0.35;
    const feverMult = this.isFever ? 2 : 1;
    const dropsGain = Math.round(count * 18 * chainMult * feverMult * this.gsm.getDropsMultiplier());

    this.gsm.state.drops += dropsGain;
    this.gsm.state.totalDropsEarned += dropsGain;
    this.gsm.state.totalLidsOpened += count;
    this.gsm.state.totalDreamsReturned += Math.max(1, Math.floor(count / 3));
    this.gsm.state.satchelFill = Math.min(
      this.gsm.getSatchelCapacity(),
      this.gsm.state.satchelFill + Math.max(1, Math.floor(count / 2))
    );

    this.sessionStats.lightsGathered += count;
    this.sessionStats.lidsOpened += count;
    this.sessionStats.dreamsAwakened += Math.max(1, Math.floor(count / 3));
    this.sessionStats.dropsEarned += dropsGain;
    this.sessionStats.score += dropsGain * 10;
    if (this.sessionStats.score > this.gsm.state.bestScore) {
      this.gsm.state.bestScore = this.sessionStats.score;
    }

    // Charge Lid-Open skill & Fever
    const skillReq = Math.max(6, 10 - this.gsm.state.upgrades.slidingLadder);
    this.lidCharge = Math.min(skillReq, this.lidCharge + count);
    this.callbacks.onLidCooldownChange(
      this.lidCharge / skillReq,
      this.lidCharge >= skillReq,
      this.isLidOpening
    );

    if (!this.isFever) {
      this.feverGauge = Math.min(100, this.feverGauge + count * 5.2);
      this.callbacks.onFeverChange(false, this.feverGauge, 0);
    }

    this.audio.playDreamAwakenSE();
    if (count >= 4) this.actor.triggerCelebrate();
    else this.actor.triggerPickupPop();

    const avgX = sumX / count;
    const avgY = sumY / count;
    this.rings.push({
      x: avgX,
      y: avgY,
      radius: 18,
      maxRadius: 84 + count * 12,
      color: count >= 5 ? '#ffe68c' : '#ffc8dc',
      alpha: 0.9,
    });
    this.callbacks.onFloatingText(
      count >= 5 ? `✨ ${count}本大連鎖！ +${dropsGain}` : `🏺 ${count}本おかえり！ +${dropsGain}`,
      avgX,
      avgY - 22,
      count >= 5 ? '#ffe68c' : '#ffc8dc',
      spawnSpecialAt ? '🍭 綿菓子スペシャル瓶が誕生！' : undefined
    );

    // Schedule replacement jars for all opened slots
    setTimeout(() => {
      this.refillOpenedJars(spawnSpecialAt);
      this.checkStageEnd();
    }, 260);

    if (this.gsm.state.satchelFill >= this.gsm.getSatchelCapacity()) {
      this.storeDreamSatchel();
    }

    this.callbacks.onComboChange(this.combo, chainMult);
    this.emitStageProgress();
    this.callbacks.onStateDirty();
  }

  private refillOpenedJars(spawnSpecialAt: { row: number; col: number } | null): void {
    const openedSlots: { row: number; col: number }[] = [];
    for (let i = this.jars.length - 1; i >= 0; i--) {
      if (this.jars[i].opening) {
        openedSlots.push({ row: this.jars[i].row, col: this.jars[i].col });
        this.jarsRoot.remove(this.jars[i].group);
        this.jars.splice(i, 1);
      }
    }

    let spawnedFeverSpecial = false;
    for (const s of openedSlots) {
      let kind: JarKind = this.pickRandomKind();
      if (spawnSpecialAt && s.row === spawnSpecialAt.row && s.col === spawnSpecialAt.col) {
        kind = 'cottonDream';
      } else if (this.isFever && !spawnedFeverSpecial && Math.random() < 0.35) {
        kind = 'cottonDream';
        spawnedFeverSpecial = true;
      }
      this.jars.push(this.create3DJar(s.row, s.col, kind, 3.0 + Math.random() * 0.9));
    }
  }

  private checkStageEnd(): void {
    if (this.stageEnded) return;
    if (this.quotas.every((q) => q.current >= q.target)) {
      this.stageEnded = true;
      const moveBonus = Math.round(this.movesLeft * 30 * this.gsm.getDropsMultiplier());
      const stageJars = 1 + Math.floor(this.stageNum / 2);

      this.gsm.state.drops += moveBonus;
      this.gsm.state.totalDropsEarned += moveBonus;
      this.gsm.state.jars += stageJars;
      this.gsm.state.totalOrdersCompleted += 1;

      this.sessionStats.ordersCompleted += 1;
      this.sessionStats.dropsEarned += moveBonus;
      this.sessionStats.jarsEarned += stageJars;
      this.sessionStats.score += moveBonus * 10 + 400;

      this.audio.playOrderCompleteSE(true);
      this.actor.triggerCelebrate();
      this.callbacks.onOrderCompleted(
        `Stage ${this.stageNum} クリア！`,
        `残り${this.movesLeft}手ボーナス +${moveBonus} 夢のしずく`,
        stageJars
      );
      this.callbacks.onStateDirty();
      this.callbacks.onStageComplete(this.stageNum, true, this.movesLeft);
      return;
    }

    if (this.movesLeft <= 0 && !this.isFever) {
      if (!this.cottonGraceUsed) {
        this.cottonGraceUsed = true;
        this.movesLeft = 5;
        this.audio.playLidOpenWaveSE();
        this.callbacks.onFloatingText(
          '🍭 綿菓子のひとやすみ！ +5手',
          this.fxWidth * 0.5,
          this.fxHeight * 0.42,
          '#ffc8dc',
          'あとすこし、ゆっくりどうぞ'
        );
        this.emitStageProgress();
        return;
      }
      this.stageEnded = true;
      this.callbacks.onStateDirty();
      this.callbacks.onStageComplete(this.stageNum, false, 0);
    }
  }

  public triggerLidOpen(): void {
    const skillReq = Math.max(6, 10 - this.gsm.state.upgrades.slidingLadder);
    if (this.lidCharge < skillReq || this.stageEnded) return;

    this.lidCharge = 0;
    this.isLidOpening = true;
    this.lidOpenAnimTimer = 1.0;
    this.callbacks.onLidCooldownChange(0, false, true);

    // Open all 3D jars of the most needed quota color across the entire greenhouse!
    let targetKind: BasicDreamKind = BASIC_KINDS[0];
    let bestCount = -1;
    for (const q of this.quotas) {
      if (q.current >= q.target) continue;
      const cnt = this.jars.filter((j) => !j.opening && j.kind === q.kind).length;
      if (cnt > bestCount) {
        bestCount = cnt;
        targetKind = q.kind;
      }
    }

    const targets = this.jars.filter((j) => !j.opening && j.kind === targetKind);
    if (targets.length === 0) return;

    this.audio.playLidOpenWaveSE();
    this.actor.triggerLidOpenWave(this.gsm.getLidOpenRadius());
    this.vaultScene.triggerShake(0.24, 0.12);
    this.openJarsBatch(targets, null);
  }

  public storeDreamSatchel(): boolean {
    const cap = this.gsm.getSatchelCapacity();
    if (this.gsm.state.satchelFill < cap) return false;
    this.gsm.state.satchelFill = 0;
    const jars = this.gsm.getJarsPerSatchelStore();
    this.gsm.state.jars += jars;
    this.gsm.state.totalSatchelsStored += 1;
    this.sessionStats.satchelsStored += 1;
    this.sessionStats.jarsEarned += jars;

    this.audio.playSatchelStoreSE();
    this.actor.triggerCelebrate();
    this.callbacks.onFloatingText(
      `🎒 夢の鞄にお届け！ +${jars} おかえりの瓶`,
      this.fxWidth * 0.5,
      this.fxHeight * 0.3,
      '#ffe49e'
    );
    this.callbacks.onStateDirty();
    return true;
  }

  public activateFever(): boolean {
    if (this.isFever || this.feverGauge < 100) return false;
    this.isFever = true;
    this.feverGauge = 100;
    this.feverMovesLeft = 5;
    this.audio.playFeverSE();
    this.actor.triggerCelebrate();
    this.vaultScene.triggerShake(0.26, 0.14);
    this.callbacks.onFeverChange(true, 100, this.feverMovesLeft);
    this.emitStageProgress();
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
        vy: Math.sin(a) * s - 32,
        size: 2.4 + Math.random() * 3.2,
        color,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.35,
      });
    }
  }

  public update(elapsed: number, dt: number, _beatFloat: number, active: boolean): void {
    if (this.lidOpenAnimTimer > 0) {
      this.lidOpenAnimTimer = Math.max(0, this.lidOpenAnimTimer - dt);
      if (this.lidOpenAnimTimer <= 0) {
        this.isLidOpening = false;
        const skillReq = Math.max(6, 10 - this.gsm.state.upgrades.slidingLadder);
        this.callbacks.onLidCooldownChange(this.lidCharge / skillReq, this.lidCharge >= skillReq, false);
      }
    }

    // Mirror quota progress onto the 4 3D specimen jar pedestals
    for (const q of this.quotas) {
      const pedIdx = KIND_TO_PEDESTAL[q.kind];
      const pct = Math.min(100, (q.current / Math.max(1, q.target)) * 100);
      this.vaultScene.updatePedestalVisual(pedIdx, pct, false, q.current >= q.target, pct > 0, elapsed);
    }

    // Animate 3D glass jars floating gently in the greenhouse!
    for (const j of this.jars) {
      const isLinked = this.linkedJars.includes(j);
      if (j.opening) {
        j.popOut = Math.min(1, j.popOut + dt * 4.2);
        j.corkMesh.position.y = 0.44 + j.popOut * 1.4;
        j.corkMesh.rotation.z = j.popOut * 2.2;
        const s = 1 + j.popOut * 0.35;
        j.group.scale.setScalar(s * (1 - j.popOut * 0.6));
      } else {
        j.pos.lerp(j.targetPos, 1 - Math.exp(-6.5 * dt));
        const bob = Math.sin(elapsed * 2.2 + j.phase) * 0.08;
        j.group.position.set(j.pos.x, j.pos.y + bob, j.pos.z);
        const s = isLinked ? 1.24 + Math.sin(elapsed * 12) * 0.06 : 1.0;
        j.group.scale.setScalar(s);
        j.corkMesh.position.y = isLinked ? 0.54 : 0.44;
        j.bodyMesh.rotation.y = elapsed * (isLinked ? 2.6 : 0.6) + j.phase;
        (j.haloSprite.material as THREE.SpriteMaterial).opacity = isLinked
          ? 0.92
          : j.kind === 'cottonDream'
            ? 0.78
            : 0.38;
      }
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

    // Draw luminous chain line connecting linked 3D glass jars across the full 3D greenhouse!
    if (this.linkedJars.length > 0) {
      const def = DREAM_TOKEN_MAP[this.linkedJars[0].kind];
      ctx.save();
      ctx.strokeStyle = def.cssColor;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = def.cssColor;
      ctx.shadowBlur = 16;

      ctx.beginPath();
      this.linkedJars.forEach((j, idx) => {
        const p = this.vaultScene.projectToScreen(j.pos, this.fxWidth, this.fxHeight);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      if (this.pointerDown) {
        ctx.lineTo(this.pointerX, this.pointerY);
      }
      ctx.stroke();

      // Highlight circles around each linked 3D jar + chain counter badge
      this.linkedJars.forEach((j) => {
        const p = this.vaultScene.projectToScreen(j.pos, this.fxWidth, this.fxHeight);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 38, 0, Math.PI * 2);
        ctx.strokeStyle = '#fff5d4';
        ctx.lineWidth = 3;
        ctx.stroke();
      });

      const lastP = this.vaultScene.projectToScreen(
        this.linkedJars[this.linkedJars.length - 1].pos,
        this.fxWidth,
        this.fxHeight
      );
      ctx.shadowBlur = 0;
      ctx.font = '700 15px "Zen Maru Gothic", sans-serif';
      ctx.textAlign = 'center';
      const linkLabel =
        this.linkedJars.length >= 3
          ? `✨ ${this.linkedJars.length}こリンク！ はなしておかえり！`
          : `${this.linkedJars.length} / 3こ`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(10, 14, 28, 0.88)';
      ctx.strokeText(linkLabel, lastP.x, lastP.y - 46);
      ctx.fillStyle = this.linkedJars.length >= 3 ? '#ffe896' : '#d6e4ff';
      ctx.fillText(linkLabel, lastP.x, lastP.y - 46);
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

void DREAM_PEDESTALS;
