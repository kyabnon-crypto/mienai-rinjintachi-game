import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { sanitizeAnimationClip } from './AnimationSanitizer';
import { PLAYER_EYE_HEIGHT, PlayerPhysics } from './Physics';
import { VoxelWorld } from './VoxelWorld';

export type CameraMode = 'tps' | 'fps';

export class PlayerActor {
  public readonly root = new THREE.Group();
  private readonly modelHolder = new THREE.Group();
  private readonly loader = new GLTFLoader();
  private mixer: THREE.AnimationMixer | null = null;
  private walkAction: THREE.AnimationAction | null = null;
  private runAction: THREE.AnimationAction | null = null;
  private activeState: 'idle' | 'walk' | 'run' = 'idle';
  private currentCharId = '';
  private facingYaw = 0;
  private bobTime = 0;
  public cameraMode: CameraMode = 'tps';

  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.root.add(this.modelHolder);
    // 足元をほんのり照らすランタンライト
    const lantern = new THREE.PointLight(0xffe4b5, 0.9, 9, 1.6);
    lantern.position.set(0, 1.2, 0);
    this.root.add(lantern);
    scene.add(this.root);
  }

  public async loadCharacter(charId: string): Promise<void> {
    if (this.currentCharId === charId) return;
    this.currentCharId = charId;

    // 既存モデルをクリア
    while (this.modelHolder.children.length > 0) {
      this.modelHolder.remove(this.modelHolder.children[0]);
    }
    this.mixer = null;
    this.walkAction = null;
    this.runAction = null;
    this.activeState = 'idle';

    try {
      const gltf = await this.loader.loadAsync(`./assets/models/${charId}.glb`);
      // 途中で別キャラに切り替えられていたら破棄
      if (this.currentCharId !== charId) return;

      const model = gltf.scene;
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });

      // バウンディングボックスから身長 ~1.42 ブロックに正規化し足元を y=0 に揃える
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      const targetHeight = 1.42;
      const scale = size.y > 0.01 ? targetHeight / size.y : 1;
      model.scale.setScalar(scale);

      const scaledBox = new THREE.Box3().setFromObject(model);
      model.position.y -= scaledBox.min.y;
      // モデルの正面(+Z)を進行方向(-Z)へ向ける
      model.rotation.y = Math.PI;

      this.modelHolder.add(model);

      if (gltf.animations.length > 0) {
        this.mixer = new THREE.AnimationMixer(model);
        const rawWalk =
          gltf.animations.find((c) => /walk/i.test(c.name)) ?? gltf.animations[0];
        const rawRun =
          gltf.animations.find((c) => /run/i.test(c.name)) ?? rawWalk;
        const walkClip = sanitizeAnimationClip(charId, rawWalk);
        const runClip = sanitizeAnimationClip(charId, rawRun);
        this.walkAction = this.mixer.clipAction(walkClip);
        this.runAction = this.mixer.clipAction(runClip);
      }
    } catch {
      // フォールバック：シンプルな可愛いボクセル人形
      const fallback = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 1.3, 0.6),
        new THREE.MeshLambertMaterial({ color: 0xffd28a })
      );
      fallback.position.y = 0.65;
      this.modelHolder.add(fallback);
    }
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.modelHolder.visible = mode === 'tps';
  }

  public toggleCameraMode(): CameraMode {
    this.setCameraMode(this.cameraMode === 'tps' ? 'fps' : 'tps');
    return this.cameraMode;
  }

  public update(
    dt: number,
    physics: PlayerPhysics,
    yaw: number,
    pitch: number,
    camera: THREE.PerspectiveCamera,
    world: VoxelWorld
  ): void {
    this.root.position.copy(physics.position);

    // 移動中は進行方向を向く
    if (physics.isMoving) {
      const targetYaw = Math.atan2(-physics.velocity.x, -physics.velocity.z);
      let diff = targetYaw - this.facingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.facingYaw += diff * Math.min(1, dt * 12);
    } else if (this.cameraMode === 'fps') {
      this.facingYaw = yaw;
    }
    this.modelHolder.rotation.y = this.facingYaw;

    // アニメーション制御
    const nextState: 'idle' | 'walk' | 'run' = !physics.isMoving
      ? 'idle'
      : physics.isRunning
      ? 'run'
      : 'walk';

    if (nextState !== this.activeState) {
      this.activeState = nextState;
      this.walkAction?.fadeOut(0.15);
      this.runAction?.fadeOut(0.15);
      if (nextState === 'walk') {
        this.walkAction?.reset().fadeIn(0.15).play();
      } else if (nextState === 'run') {
        this.runAction?.reset().fadeIn(0.15).play();
      }
    }

    if (this.mixer) {
      this.mixer.update(dt);
    } else if (physics.isMoving) {
      this.bobTime += dt * 10;
      this.modelHolder.position.y = Math.abs(Math.sin(this.bobTime)) * 0.08;
    } else {
      this.modelHolder.position.y = 0;
    }

    // カメラ位置＆向き更新
    this.tmpEye.set(
      physics.position.x,
      physics.position.y + PLAYER_EYE_HEIGHT,
      physics.position.z
    );

    const euler = new THREE.Euler(pitch, yaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(euler);

    if (this.cameraMode === 'fps') {
      camera.position.copy(this.tmpEye);
    } else {
      // TPS: カメラの後ろ方向へ最大 4.2 ブロック離す（壁めり込み防止）
      this.tmpDir.set(0, 0, 1).applyEuler(euler).normalize();
      const maxDist = 4.2;
      let actualDist = maxDist;
      for (let d = 0.6; d <= maxDist; d += 0.25) {
        const cx = Math.floor(this.tmpEye.x + this.tmpDir.x * d);
        const cy = Math.floor(this.tmpEye.y + this.tmpDir.y * d);
        const cz = Math.floor(this.tmpEye.z + this.tmpDir.z * d);
        if (world.isSolid(cx, cy, cz)) {
          actualDist = Math.max(0.55, d - 0.35);
          break;
        }
      }
      camera.position.copy(this.tmpEye).addScaledVector(this.tmpDir, actualDist);
    }
  }
}
