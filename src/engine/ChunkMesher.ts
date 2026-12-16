import * as THREE from 'three';
import { BLOCK, getBlockDef } from '../blocks/BlockRegistry';
import { TextureAtlas } from './TextureAtlas';
import { CHUNK_SIZE, VoxelWorld, WORLD_HEIGHT } from './VoxelWorld';

interface FaceDef {
  dir: [number, number, number];
  slot: 'top' | 'side' | 'bottom';
  corners: Array<{ pos: [number, number, number]; uv: [number, number] }>;
  shade: number;
}

const FACES: FaceDef[] = [
  {
    // +Y (top)
    dir: [0, 1, 0],
    slot: 'top',
    shade: 1.0,
    corners: [
      { pos: [0, 1, 1], uv: [0, 0] },
      { pos: [1, 1, 1], uv: [1, 0] },
      { pos: [1, 1, 0], uv: [1, 1] },
      { pos: [0, 1, 0], uv: [0, 1] },
    ],
  },
  {
    // -Y (bottom)
    dir: [0, -1, 0],
    slot: 'bottom',
    shade: 0.62,
    corners: [
      { pos: [0, 0, 0], uv: [0, 0] },
      { pos: [1, 0, 0], uv: [1, 0] },
      { pos: [1, 0, 1], uv: [1, 1] },
      { pos: [0, 0, 1], uv: [0, 1] },
    ],
  },
  {
    // +X (east)
    dir: [1, 0, 0],
    slot: 'side',
    shade: 0.86,
    corners: [
      { pos: [1, 0, 1], uv: [0, 0] },
      { pos: [1, 0, 0], uv: [1, 0] },
      { pos: [1, 1, 0], uv: [1, 1] },
      { pos: [1, 1, 1], uv: [0, 1] },
    ],
  },
  {
    // -X (west)
    dir: [-1, 0, 0],
    slot: 'side',
    shade: 0.78,
    corners: [
      { pos: [0, 0, 0], uv: [0, 0] },
      { pos: [0, 0, 1], uv: [1, 0] },
      { pos: [0, 1, 1], uv: [1, 1] },
      { pos: [0, 1, 0], uv: [0, 1] },
    ],
  },
  {
    // +Z (south)
    dir: [0, 0, 1],
    slot: 'side',
    shade: 0.92,
    corners: [
      { pos: [0, 0, 1], uv: [0, 0] },
      { pos: [1, 0, 1], uv: [1, 0] },
      { pos: [1, 1, 1], uv: [1, 1] },
      { pos: [0, 1, 1], uv: [0, 1] },
    ],
  },
  {
    // -Z (north)
    dir: [0, 0, -1],
    slot: 'side',
    shade: 0.74,
    corners: [
      { pos: [1, 0, 0], uv: [0, 0] },
      { pos: [0, 0, 0], uv: [1, 0] },
      { pos: [0, 1, 0], uv: [1, 1] },
      { pos: [1, 1, 0], uv: [0, 1] },
    ],
  },
];

interface MeshBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

function createBuffers(): MeshBuffers {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

export class ChunkMesher {
  public readonly group = new THREE.Group();
  private readonly chunkMeshes = new Map<string, THREE.Group>();
  private readonly opaqueMat: THREE.MeshLambertMaterial;
  private readonly transparentMat: THREE.MeshLambertMaterial;
  private readonly emissiveMat: THREE.MeshBasicMaterial;

  constructor(private readonly atlas: TextureAtlas) {
    this.opaqueMat = new THREE.MeshLambertMaterial({
      map: atlas.texture,
      vertexColors: true,
    });
    this.transparentMat = new THREE.MeshLambertMaterial({
      map: atlas.texture,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.emissiveMat = new THREE.MeshBasicMaterial({
      map: atlas.texture,
      vertexColors: true,
    });
  }

  public rebuildDirtyChunks(world: VoxelWorld, maxPerFrame = 8): void {
    const dirty = world.consumeDirtyChunks(maxPerFrame);
    for (const [cx, cz] of dirty) {
      this.rebuildChunk(world, cx, cz);
    }
  }

  private rebuildChunk(world: VoxelWorld, cx: number, cz: number): void {
    const key = `${cx},${cz}`;
    const existing = this.chunkMeshes.get(key);
    if (existing) {
      existing.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
      this.group.remove(existing);
    }

    const opaque = createBuffers();
    const trans = createBuffers();
    const emissive = createBuffers();

    const startX = cx * CHUNK_SIZE;
    const startZ = cz * CHUNK_SIZE;

    for (let y = 0; y < WORLD_HEIGHT; y++) {
      for (let dz = 0; dz < CHUNK_SIZE; dz++) {
        const z = startZ + dz;
        for (let dx = 0; dx < CHUNK_SIZE; dx++) {
          const x = startX + dx;
          const id = world.getBlock(x, y, z);
          if (id === BLOCK.AIR) continue;

          const def = getBlockDef(id);
          const uvs = this.atlas.getUV(id);
          const target = def.emissive ? emissive : def.transparent ? trans : opaque;

          for (const face of FACES) {
            const nx = x + face.dir[0];
            const ny = y + face.dir[1];
            const nz = z + face.dir[2];

            const neighborId = world.getBlock(nx, ny, nz);
            if (neighborId !== BLOCK.AIR) {
              const nDef = getBlockDef(neighborId);
              if (!def.transparent && !nDef.transparent) continue;
              if (def.transparent && neighborId === id) continue;
              if (def.transparent && !nDef.transparent) continue;
            }

            const baseIndex = target.positions.length / 3;
            const [u0, v0, u1, v1] = uvs[face.slot];

            for (const c of face.corners) {
              const vx = x + c.pos[0];
              const vy = y + c.pos[1];
              const vz = z + c.pos[2];
              target.positions.push(vx, vy, vz);
              target.normals.push(face.dir[0], face.dir[1], face.dir[2]);
              target.uvs.push(c.uv[0] === 0 ? u0 : u1, c.uv[1] === 0 ? v0 : v1);

              // 簡易アンビエントオクルージョン（発光ブロックは明るく保つ）
              const ao = def.emissive ? 1.0 : this.computeVertexAO(world, x, y, z, face.dir, c.pos);
              const light = Math.min(1, face.shade * ao);
              target.colors.push(light, light, light);
            }

            target.indices.push(
              baseIndex,
              baseIndex + 1,
              baseIndex + 2,
              baseIndex,
              baseIndex + 2,
              baseIndex + 3
            );
          }
        }
      }
    }

    const chunkGroup = new THREE.Group();
    this.appendMesh(chunkGroup, opaque, this.opaqueMat, true);
    this.appendMesh(chunkGroup, emissive, this.emissiveMat, false);
    this.appendMesh(chunkGroup, trans, this.transparentMat, false);

    this.chunkMeshes.set(key, chunkGroup);
    this.group.add(chunkGroup);
  }

  private computeVertexAO(
    world: VoxelWorld,
    x: number,
    y: number,
    z: number,
    dir: [number, number, number],
    corner: [number, number, number]
  ): number {
    const sx = corner[0] === 1 ? 1 : -1;
    const sy = corner[1] === 1 ? 1 : -1;
    const sz = corner[2] === 1 ? 1 : -1;

    let occluders = 0;
    const nx = x + dir[0];
    const ny = y + dir[1];
    const nz = z + dir[2];

    if (dir[1] !== 0) {
      if (world.isSolid(nx + sx, ny, nz)) occluders++;
      if (world.isSolid(nx, ny, nz + sz)) occluders++;
      if (world.isSolid(nx + sx, ny, nz + sz)) occluders++;
    } else if (dir[0] !== 0) {
      if (world.isSolid(nx, ny + sy, nz)) occluders++;
      if (world.isSolid(nx, ny, nz + sz)) occluders++;
      if (world.isSolid(nx, ny + sy, nz + sz)) occluders++;
    } else {
      if (world.isSolid(nx + sx, ny, nz)) occluders++;
      if (world.isSolid(nx, ny + sy, nz)) occluders++;
      if (world.isSolid(nx + sx, ny + sy, nz)) occluders++;
    }

    return 1.0 - occluders * 0.12;
  }

  private appendMesh(
    parent: THREE.Group,
    buf: MeshBuffers,
    material: THREE.Material,
    castShadow: boolean
  ): void {
    if (buf.positions.length === 0) return;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(buf.normals, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(buf.colors, 3));
    geom.setIndex(buf.indices);

    const mesh = new THREE.Mesh(geom, material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
  }
}
