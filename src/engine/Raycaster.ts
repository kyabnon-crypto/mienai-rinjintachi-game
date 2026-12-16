import * as THREE from 'three';
import { BLOCK } from '../blocks/BlockRegistry';
import { VoxelWorld } from './VoxelWorld';

export interface VoxelHit {
  blockPos: [number, number, number];
  placePos: [number, number, number];
  normal: [number, number, number];
  blockId: number;
  distance: number;
}

/**
 * 3D DDA (Amanatides & Woo) による高速・正確なボクセルレイキャスト
 */
export function raycastVoxel(
  world: VoxelWorld,
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  maxDistance = 8.0
): VoxelHit | null {
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);

  const dx = direction.x;
  const dy = direction.y;
  const dz = direction.z;

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity;

  let tMaxX =
    dx > 0 ? (x + 1 - origin.x) * tDeltaX : dx < 0 ? (origin.x - x) * tDeltaX : Infinity;
  let tMaxY =
    dy > 0 ? (y + 1 - origin.y) * tDeltaY : dy < 0 ? (origin.y - y) * tDeltaY : Infinity;
  let tMaxZ =
    dz > 0 ? (z + 1 - origin.z) * tDeltaZ : dz < 0 ? (origin.z - z) * tDeltaZ : Infinity;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let dist = 0;

  for (let i = 0; i < 64; i++) {
    if (dist > maxDistance) break;

    if (i > 0) {
      const id = world.getBlock(x, y, z);
      if (id !== BLOCK.AIR) {
        return {
          blockPos: [x, y, z],
          placePos: [x + nx, y + ny, z + nz],
          normal: [nx, ny, nz],
          blockId: id,
          distance: dist,
        };
      }
    }

    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      dist = tMaxX;
      x += stepX;
      tMaxX += tDeltaX;
      nx = -stepX;
      ny = 0;
      nz = 0;
    } else if (tMaxY < tMaxZ) {
      dist = tMaxY;
      y += stepY;
      tMaxY += tDeltaY;
      nx = 0;
      ny = -stepY;
      nz = 0;
    } else {
      dist = tMaxZ;
      z += stepZ;
      tMaxZ += tDeltaZ;
      nx = 0;
      ny = 0;
      nz = -stepZ;
    }
  }

  return null;
}

export function createSelectionHighlight(): THREE.LineSegments {
  const box = new THREE.BoxGeometry(1.015, 1.015, 1.015);
  const edges = new THREE.EdgesGeometry(box);
  const mat = new THREE.LineBasicMaterial({
    color: 0xfff3c4,
    transparent: true,
    opacity: 0.9,
  });
  const line = new THREE.LineSegments(edges, mat);
  line.visible = false;
  return line;
}
