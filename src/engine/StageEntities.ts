import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { StageDefinition, StageNpcSpec } from '../stages/StageTypes';
import { sanitizeAnimationClip } from './AnimationSanitizer';
import { VoxelWorld } from './VoxelWorld';

interface OrbEntity {
  index: number;
  mesh: THREE.Group;
  basePos: THREE.Vector3;
  collected: boolean;
}

interface StarfallDrop {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  targetY: number;
  life: number;
}

export interface ActiveNpc {
  spec: StageNpcSpec;
  group: THREE.Group;
  modelRoot: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  walkAction: THREE.AnimationAction | null;
  homePos: THREE.Vector3;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  waitTimer: number;
  isWalking: boolean;
  facingYaw: number;
  talked: boolean;
  giftGiven: boolean;
}

function createNameplateSprite(name: string, role: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 84;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = 'rgba(18, 22, 38, 0.82)';
  ctx.strokeStyle = 'rgba(255, 212, 121, 0.85)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(10, 10, 236, 64, 18);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffd479';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(role, 128, 34);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(name, 128, 63);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.3, 0.76, 1);
  sprite.position.set(0, 2.05, 0);
  return sprite;
}

export class StageEntities {
  public readonly group = new THREE.Group();
  private readonly loader = new GLTFLoader();
  public npcs: ActiveNpc[] = [];
  private orbs: OrbEntity[] = [];
  private starDrops: StarfallDrop[] = [];
  private particles: THREE.Points | null = null;
  private particleMotion: 'rise' | 'fall' | 'float' = 'float';
  private elapsed = 0;
  private setupToken = 0;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
  }

  public async setupStage(
    stage: StageDefinition,
    collectedIndices: number[],
    world: VoxelWorld
  ): Promise<void> {
    const token = ++this.setupToken;
    this.clearStage();
    this.particleMotion = stage.particleMotion;

    // 1. 記憶のオーブ生成（地形に埋まらないよう高さを安全補正）
    const collectedSet = new Set(collectedIndices);
    stage.orbs.forEach((pos, idx) => {
      const groundY = world.getHighestSolidY(pos[0], pos[2]);
      const safeY = Math.max(pos[1], groundY + 1.0);
      const orbGroup = new THREE.Group();
      orbGroup.position.set(pos[0], safeY, pos[2]);

      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.45, 0),
        new THREE.MeshBasicMaterial({ color: 0xffe896 })
      );
      const halo = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.68, 0),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(stage.particleColor),
          transparent: true,
          opacity: 0.4,
          wireframe: true,
        })
      );
      orbGroup.add(core, halo);
      orbGroup.visible = !collectedSet.has(idx);
      this.group.add(orbGroup);

      this.orbs.push({
        index: idx,
        mesh: orbGroup,
        basePos: new THREE.Vector3(pos[0], safeY, pos[2]),
        collected: collectedSet.has(idx),
      });
    });

    // 2. 広大な96x96空間に広がる環境パーティクル
    const count = 320;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = 4 + Math.random() * 88;
      positions[i * 3 + 1] = 2 + Math.random() * 28;
      positions[i * 3 + 2] = 4 + Math.random() * 88;
    }
    const pGeom = new THREE.BufferGeometry();
    pGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      color: new THREE.Color(stage.particleColor),
      size: 0.24,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    this.particles = new THREE.Points(pGeom, pMat);
    this.group.add(this.particles);

    // 3. 複数の徘徊NPCを配置（主役＋ゲスト隣人2体）
    for (const spec of stage.npcs) {
      if (token !== this.setupToken) return;
      const gy = world.getHighestSolidY(spec.pos[0], spec.pos[2]);
      const npcGroup = new THREE.Group();
      const modelRoot = new THREE.Group();
      npcGroup.add(modelRoot);

      // 足元リング
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.55, 0.72, 24),
        new THREE.MeshBasicMaterial({
          color: 0xffd97d,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.55,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.04;
      npcGroup.add(ring);

      // 頭上ネームプレート
      const plate = createNameplateSprite(spec.name, spec.role);
      npcGroup.add(plate);

      const startPos = new THREE.Vector3(spec.pos[0], gy, spec.pos[2]);
      npcGroup.position.copy(startPos);
      this.group.add(npcGroup);

      const active: ActiveNpc = {
        spec,
        group: npcGroup,
        modelRoot,
        mixer: null,
        walkAction: null,
        homePos: startPos.clone(),
        pos: startPos.clone(),
        targetPos: startPos.clone(),
        waitTimer: 1 + Math.random() * 2.5,
        isWalking: false,
        facingYaw: Math.random() * Math.PI * 2,
        talked: false,
        giftGiven: false,
      };
      this.npcs.push(active);

      // 非同期でGLBモデルをロード（並列で速く出す）
      this.loadNpcModel(active, token);
    }
  }

  private async loadNpcModel(npc: ActiveNpc, token: number): Promise<void> {
    try {
      const gltf = await this.loader.loadAsync(`./assets/models/${npc.spec.charId}.glb`);
      if (token !== this.setupToken) return;

      const model = gltf.scene;
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });

      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      const scale = size.y > 0.01 ? 1.5 / size.y : 1;
      model.scale.setScalar(scale);
      const sBox = new THREE.Box3().setFromObject(model);
      model.position.y -= sBox.min.y;
      npc.modelRoot.add(model);

      if (gltf.animations.length > 0) {
        npc.mixer = new THREE.AnimationMixer(model);
        const rawWalk =
          gltf.animations.find((c) => /walk/i.test(c.name)) ?? gltf.animations[0];
        const walkClip = sanitizeAnimationClip(npc.spec.charId, rawWalk);
        npc.walkAction = npc.mixer.clipAction(walkClip);
        npc.walkAction.timeScale = 0.85;
      }
    } catch {
      if (token !== this.setupToken) return;
      // フォールバックの可愛いボクセル人形
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(0.65, 1.15, 0.55),
        new THREE.MeshLambertMaterial({ color: 0xffd479 })
      );
      body.position.y = 0.6;
      const head = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.5, 0.55),
        new THREE.MeshLambertMaterial({ color: 0xfff0d4 })
      );
      head.position.y = 1.38;
      npc.modelRoot.add(body, head);
    }
  }

  /** 流れ星シャワーイベント用：空から星くずオーブを降らせる */
  public spawnStarfallDrop(playerPos: THREE.Vector3, world: VoxelWorld): void {
    const angle = Math.random() * Math.PI * 2;
    const dist = 5 + Math.random() * 16;
    const x = Math.max(4, Math.min(91, playerPos.x + Math.cos(angle) * dist));
    const z = Math.max(4, Math.min(91, playerPos.z + Math.sin(angle) * dist));
    const targetY = world.getHighestSolidY(x, z) + 0.85;

    const dropGroup = new THREE.Group();
    const star = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.38, 0),
      new THREE.MeshBasicMaterial({ color: 0xfff49c })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.52, 0.05, 8, 18),
      new THREE.MeshBasicMaterial({ color: 0x9be4ff })
    );
    ring.rotation.x = Math.PI / 2;
    dropGroup.add(star, ring);

    const startPos = new THREE.Vector3(x, targetY + 14, z);
    dropGroup.position.copy(startPos);
    this.group.add(dropGroup);

    this.starDrops.push({
      mesh: dropGroup,
      pos: startPos,
      targetY,
      life: 24,
    });
  }

  /** プレイヤーに最も近い会話可能NPCを返す */
  public getNearestTalkableNpc(playerPos: THREE.Vector3, maxDist = 4.2): ActiveNpc | null {
    let best: ActiveNpc | null = null;
    let bestDist = maxDist;
    for (const npc of this.npcs) {
      const d = npc.pos.distanceTo(playerPos);
      if (d < bestDist) {
        bestDist = d;
        best = npc;
      }
    }
    return best;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    world: VoxelWorld,
    onCollectOrb: (index: number) => void,
    onCollectStarDrop: () => void
  ): { nearNpc: ActiveNpc | null; nearWarmth: boolean } {
    this.elapsed += dt;
    let nearNpc: ActiveNpc | null = null;
    let bestDist = 4.2;
    let nearWarmth = false;

    // 1. 徘徊NPC更新
    for (const npc of this.npcs) {
      npc.mixer?.update(dt);

      const distToPlayer = npc.pos.distanceTo(playerPos);
      if (distToPlayer < 4.5) nearWarmth = true;
      if (distToPlayer < bestDist) {
        bestDist = distToPlayer;
        nearNpc = npc;
      }

      if (distToPlayer < 3.6) {
        // プレイヤーが近くにいる時は立ち止まってプレイヤーを見る
        if (npc.isWalking) {
          npc.isWalking = false;
          npc.walkAction?.fadeOut(0.18);
        }
        const targetYaw = Math.atan2(playerPos.x - npc.pos.x, playerPos.z - npc.pos.z);
        npc.facingYaw = lerpAngle(npc.facingYaw, targetYaw, dt * 6);
      } else {
        if (npc.isWalking) {
          const dx = npc.targetPos.x - npc.pos.x;
          const dz = npc.targetPos.z - npc.pos.z;
          const dist = Math.hypot(dx, dz);
          if (dist < 0.35) {
            npc.isWalking = false;
            npc.waitTimer = 2.0 + Math.random() * 3.5;
            npc.walkAction?.fadeOut(0.2);
          } else {
            const speed = 1.65;
            const nx = npc.pos.x + (dx / dist) * speed * dt;
            const nz = npc.pos.z + (dz / dist) * speed * dt;
            const ny = world.getHighestSolidY(nx, nz);
            if (Math.abs(ny - npc.pos.y) <= 1.5) {
              npc.pos.set(nx, ny, nz);
              const moveYaw = Math.atan2(dx, dz);
              npc.facingYaw = lerpAngle(npc.facingYaw, moveYaw, dt * 7);
            } else {
              // 急な段差なら別ターゲットを選び直す
              npc.isWalking = false;
              npc.waitTimer = 0.8;
              npc.walkAction?.fadeOut(0.2);
            }
          }
        } else {
          npc.waitTimer -= dt;
          if (npc.waitTimer <= 0) {
            const ang = Math.random() * Math.PI * 2;
            const r = 1.5 + Math.random() * npc.spec.wanderRadius;
            const tx = Math.max(4, Math.min(91, npc.homePos.x + Math.cos(ang) * r));
            const tz = Math.max(4, Math.min(91, npc.homePos.z + Math.sin(ang) * r));
            const ty = world.getHighestSolidY(tx, tz);
            if (Math.abs(ty - npc.pos.y) <= 2.5) {
              npc.targetPos.set(tx, ty, tz);
              npc.isWalking = true;
              npc.walkAction?.reset().fadeIn(0.2).play();
            } else {
              npc.waitTimer = 1.2;
            }
          }
        }
      }

      npc.group.position.copy(npc.pos);
      npc.modelRoot.rotation.y = npc.facingYaw;
    }

    // 2. 記憶のオーブ更新
    const pCenter = new THREE.Vector3(playerPos.x, playerPos.y + 0.9, playerPos.z);
    for (const orb of this.orbs) {
      if (orb.collected) continue;
      orb.mesh.rotation.y += dt * 1.8;
      orb.mesh.position.y = orb.basePos.y + Math.sin(this.elapsed * 2.5 + orb.index) * 0.25;
      if (orb.mesh.position.distanceTo(pCenter) < 1.6) {
        orb.collected = true;
        orb.mesh.visible = false;
        onCollectOrb(orb.index);
      }
    }

    // 3. 流れ星ドロップ更新
    for (let i = this.starDrops.length - 1; i >= 0; i--) {
      const drop = this.starDrops[i];
      drop.life -= dt;
      if (drop.pos.y > drop.targetY) {
        drop.pos.y = Math.max(drop.targetY, drop.pos.y - dt * 7.5);
      } else {
        drop.pos.y = drop.targetY + Math.sin(this.elapsed * 3.5 + i) * 0.2;
      }
      drop.mesh.position.copy(drop.pos);
      drop.mesh.rotation.y += dt * 3.0;

      if (drop.pos.distanceTo(pCenter) < 1.8) {
        this.group.remove(drop.mesh);
        this.starDrops.splice(i, 1);
        onCollectStarDrop();
        continue;
      }
      if (drop.life <= 0) {
        this.group.remove(drop.mesh);
        this.starDrops.splice(i, 1);
      }
    }

    // 4. パーティクル更新
    if (this.particles) {
      const attr = this.particles.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < attr.count; i++) {
        let y = attr.getY(i);
        if (this.particleMotion === 'rise') {
          y += dt * 0.7;
          if (y > 30) y = 2;
        } else if (this.particleMotion === 'fall') {
          y -= dt * 1.1;
          if (y < 2) y = 30;
        } else {
          y += Math.sin(this.elapsed + i) * dt * 0.25;
        }
        attr.setY(i, y);
      }
      attr.needsUpdate = true;
    }

    return { nearNpc, nearWarmth };
  }

  private clearStage(): void {
    for (const orb of this.orbs) {
      this.group.remove(orb.mesh);
    }
    this.orbs = [];
    for (const drop of this.starDrops) {
      this.group.remove(drop.mesh);
    }
    this.starDrops = [];
    for (const npc of this.npcs) {
      this.group.remove(npc.group);
    }
    this.npcs = [];
    if (this.particles) {
      this.particles.geometry.dispose();
      this.group.remove(this.particles);
      this.particles = null;
    }
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * Math.min(1, t);
}
