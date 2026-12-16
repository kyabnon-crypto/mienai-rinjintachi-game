import * as THREE from 'three';
import {
  VoxelWorld,
  WORLD_CENTER_X,
  WORLD_CENTER_Z,
  WORLD_DEPTH,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from './VoxelWorld';

export const PLAYER_RADIUS = 0.3;
export const PLAYER_HEIGHT = 1.55;
export const PLAYER_EYE_HEIGHT = 1.32;

export interface PlayerMoveInput {
  forward: number; // -1..1
  right: number;   // -1..1
  jump: boolean;
  descend: boolean;
  sprint: boolean;
}

export class PlayerPhysics {
  public position = new THREE.Vector3(WORLD_CENTER_X, 10, WORLD_CENTER_Z);
  public velocity = new THREE.Vector3();
  public onGround = false;
  public flying = false;
  public isMoving = false;
  public isRunning = false;
  private fallStartY = 10;
  private wasOnGround = true;

  public spawnAt(x: number, y: number, z: number): void {
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.onGround = false;
    this.fallStartY = y;
    this.wasOnGround = false;
  }

  /**
   * 物理更新。サバイバル時の落下ダメージが発生した場合はそのダメージ量(0以上)を返す。
   */
  public update(
    dt: number,
    yaw: number,
    input: PlayerMoveInput,
    world: VoxelWorld,
    speedMultiplier = 1.0,
    jumpMultiplier = 1.0
  ): number {
    const clampedDt = Math.min(dt, 0.05);

    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    let moveX = -sinY * input.forward + cosY * input.right;
    let moveZ = -cosY * input.forward - sinY * input.right;
    const len = Math.hypot(moveX, moveZ);
    if (len > 1e-4) {
      moveX /= len;
      moveZ /= len;
      this.isMoving = true;
    } else {
      this.isMoving = false;
    }

    const baseSpeed = (this.flying ? 11.5 : 5.8) * speedMultiplier;
    const speed = input.sprint ? baseSpeed * 1.48 : baseSpeed;
    this.isRunning = this.isMoving && input.sprint;

    this.velocity.x = moveX * speed;
    this.velocity.z = moveZ * speed;

    if (this.flying) {
      let vy = 0;
      if (input.jump) vy += 7.2;
      if (input.descend) vy -= 7.2;
      this.velocity.y = vy;
      this.onGround = false;
      this.fallStartY = this.position.y;
    } else {
      this.velocity.y -= 23.0 * clampedDt;
      if (this.velocity.y < -28) this.velocity.y = -28;

      if (input.jump && this.onGround) {
        this.velocity.y = 8.6 * jumpMultiplier;
        this.onGround = false;
        this.fallStartY = this.position.y;
      }
    }

    this.moveAxis(0, this.velocity.x * clampedDt, world);
    this.moveAxis(2, this.velocity.z * clampedDt, world);
    this.onGround = false;
    this.moveAxis(1, this.velocity.y * clampedDt, world);

    // 落下ダメージ計算
    let fallDamage = 0;
    if (!this.flying) {
      if (this.onGround) {
        if (!this.wasOnGround) {
          const drop = this.fallStartY - this.position.y;
          if (drop > 5.5) {
            fallDamage = Math.min(45, Math.round((drop - 5.0) * 6));
          }
        }
        this.fallStartY = this.position.y;
      } else if (this.velocity.y > 0) {
        this.fallStartY = Math.max(this.fallStartY, this.position.y);
      }
    }
    this.wasOnGround = this.onGround;

    // ワールド端クランプ
    this.position.x = Math.max(0.5, Math.min(WORLD_WIDTH - 0.5, this.position.x));
    this.position.z = Math.max(0.5, Math.min(WORLD_DEPTH - 0.5, this.position.z));

    // 奈落落下時はステージ中央上空へ戻す
    if (this.position.y < -6) {
      const safeY = world.getHighestSolidY(WORLD_CENTER_X, WORLD_CENTER_Z) + 1;
      this.spawnAt(WORLD_CENTER_X + 0.5, safeY, WORLD_CENTER_Z + 0.5);
      fallDamage = Math.max(fallDamage, 20);
    }
    if (this.position.y > WORLD_HEIGHT + 12) {
      this.position.y = WORLD_HEIGHT + 12;
    }

    return fallDamage;
  }

  public overlapsBlock(bx: number, by: number, bz: number): boolean {
    const pMinX = this.position.x - PLAYER_RADIUS;
    const pMaxX = this.position.x + PLAYER_RADIUS;
    const pMinY = this.position.y;
    const pMaxY = this.position.y + PLAYER_HEIGHT;
    const pMinZ = this.position.z - PLAYER_RADIUS;
    const pMaxZ = this.position.z + PLAYER_RADIUS;

    return (
      pMaxX > bx &&
      pMinX < bx + 1 &&
      pMaxY > by &&
      pMinY < by + 1 &&
      pMaxZ > bz &&
      pMinZ < bz + 1
    );
  }

  private moveAxis(axis: 0 | 1 | 2, delta: number, world: VoxelWorld): void {
    if (Math.abs(delta) < 1e-6) return;

    if (axis === 0) this.position.x += delta;
    else if (axis === 1) this.position.y += delta;
    else this.position.z += delta;

    const minX = Math.floor(this.position.x - PLAYER_RADIUS);
    const maxX = Math.floor(this.position.x + PLAYER_RADIUS);
    const minY = Math.floor(this.position.y);
    const maxY = Math.floor(this.position.y + PLAYER_HEIGHT - 0.01);
    const minZ = Math.floor(this.position.z - PLAYER_RADIUS);
    const maxZ = Math.floor(this.position.z + PLAYER_RADIUS);

    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (!world.isSolid(x, y, z)) continue;

          if (axis === 0) {
            if (delta > 0) this.position.x = x - PLAYER_RADIUS - 0.001;
            else this.position.x = x + 1 + PLAYER_RADIUS + 0.001;
            this.velocity.x = 0;
            return;
          } else if (axis === 1) {
            if (delta > 0) {
              this.position.y = y - PLAYER_HEIGHT - 0.001;
            } else {
              this.position.y = y + 1;
              this.onGround = true;
            }
            this.velocity.y = 0;
            return;
          } else {
            if (delta > 0) this.position.z = z - PLAYER_RADIUS - 0.001;
            else this.position.z = z + 1 + PLAYER_RADIUS + 0.001;
            this.velocity.z = 0;
            return;
          }
        }
      }
    }
  }
}
