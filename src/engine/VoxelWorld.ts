import { BLOCK, getBlockDef } from '../blocks/BlockRegistry';

export const CHUNK_SIZE = 16;
export const WORLD_CHUNKS_X = 6; // 96 blocks wide (4x area!)
export const WORLD_CHUNKS_Z = 6; // 96 blocks deep
export const WORLD_WIDTH = CHUNK_SIZE * WORLD_CHUNKS_X; // 96
export const WORLD_HEIGHT = 40;
export const WORLD_DEPTH = CHUNK_SIZE * WORLD_CHUNKS_Z; // 96
export const WORLD_CENTER_X = WORLD_WIDTH / 2; // 48
export const WORLD_CENTER_Z = WORLD_DEPTH / 2; // 48

export class VoxelWorld {
  private readonly data: Uint8Array;
  private readonly baseData: Uint8Array;
  private readonly dirtyChunks = new Set<string>();
  public readonly deltas = new Map<number, number>();

  constructor() {
    const total = WORLD_WIDTH * WORLD_HEIGHT * WORLD_DEPTH;
    this.data = new Uint8Array(total);
    this.baseData = new Uint8Array(total);
  }

  public clear(): void {
    this.data.fill(BLOCK.AIR);
    this.baseData.fill(BLOCK.AIR);
    this.deltas.clear();
    this.markAllDirty();
  }

  public inBounds(x: number, y: number, z: number): boolean {
    return (
      x >= 0 &&
      x < WORLD_WIDTH &&
      y >= 0 &&
      y < WORLD_HEIGHT &&
      z >= 0 &&
      z < WORLD_DEPTH
    );
  }

  public getIndex(x: number, y: number, z: number): number {
    return (y * WORLD_DEPTH + z) * WORLD_WIDTH + x;
  }

  public getBlock(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return BLOCK.AIR;
    return this.data[this.getIndex(x, y, z)];
  }

  public isSolid(x: number, y: number, z: number): boolean {
    if (!this.inBounds(x, y, z)) return false;
    const id = this.data[this.getIndex(x, y, z)];
    return id !== BLOCK.AIR && getBlockDef(id).solid;
  }

  /** 初期地形生成用（差分として記録しない） */
  public setBaseBlock(x: number, y: number, z: number, blockId: number): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inBounds(ix, iy, iz)) return;
    const idx = this.getIndex(ix, iy, iz);
    this.data[idx] = blockId;
    this.baseData[idx] = blockId;
  }

  /** 直方体一括塗り（ステージ生成用） */
  public fillBox(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    blockId: number
  ): void {
    const minX = Math.max(0, Math.min(Math.floor(x0), Math.floor(x1)));
    const maxX = Math.min(WORLD_WIDTH - 1, Math.max(Math.floor(x0), Math.floor(x1)));
    const minY = Math.max(0, Math.min(Math.floor(y0), Math.floor(y1)));
    const maxY = Math.min(WORLD_HEIGHT - 1, Math.max(Math.floor(y0), Math.floor(y1)));
    const minZ = Math.max(0, Math.min(Math.floor(z0), Math.floor(z1)));
    const maxZ = Math.min(WORLD_DEPTH - 1, Math.max(Math.floor(z0), Math.floor(z1)));

    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          this.setBaseBlock(x, y, z, blockId);
        }
      }
    }
  }

  /** プレイヤーによる破壊・設置（差分として記録し、周辺チャンクをDirty化） */
  public setBlock(x: number, y: number, z: number, blockId: number): boolean {
    if (!this.inBounds(x, y, z)) return false;
    const idx = this.getIndex(x, y, z);
    if (this.data[idx] === blockId) return false;

    this.data[idx] = blockId;

    if (this.baseData[idx] === blockId) {
      this.deltas.delete(idx);
    } else {
      this.deltas.set(idx, blockId);
    }

    this.markChunkAndNeighborsDirty(x, z);
    return true;
  }

  public applyDeltas(entries: Array<[number, number]>): void {
    this.deltas.clear();
    for (const [idx, blockId] of entries) {
      if (idx >= 0 && idx < this.data.length) {
        this.data[idx] = blockId;
        if (this.baseData[idx] !== blockId) {
          this.deltas.set(idx, blockId);
        }
      }
    }
    this.markAllDirty();
  }

  public exportDeltas(): Array<[number, number]> {
    return Array.from(this.deltas.entries());
  }

  public getHighestSolidY(x: number, z: number): number {
    const ix = Math.max(0, Math.min(WORLD_WIDTH - 1, Math.floor(x)));
    const iz = Math.max(0, Math.min(WORLD_DEPTH - 1, Math.floor(z)));
    for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
      if (this.isSolid(ix, y, iz)) return y + 1;
    }
    return 4;
  }

  public markAllDirty(): void {
    this.dirtyChunks.clear();
    for (let cz = 0; cz < WORLD_CHUNKS_Z; cz++) {
      for (let cx = 0; cx < WORLD_CHUNKS_X; cx++) {
        this.dirtyChunks.add(`${cx},${cz}`);
      }
    }
  }

  private markChunkAndNeighborsDirty(x: number, z: number): void {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    this.dirtyChunks.add(`${cx},${cz}`);

    const lx = x % CHUNK_SIZE;
    const lz = z % CHUNK_SIZE;
    if (lx === 0 && cx > 0) this.dirtyChunks.add(`${cx - 1},${cz}`);
    if (lx === CHUNK_SIZE - 1 && cx < WORLD_CHUNKS_X - 1) this.dirtyChunks.add(`${cx + 1},${cz}`);
    if (lz === 0 && cz > 0) this.dirtyChunks.add(`${cx},${cz - 1}`);
    if (lz === CHUNK_SIZE - 1 && cz < WORLD_CHUNKS_Z - 1) this.dirtyChunks.add(`${cx},${cz + 1}`);
  }

  public consumeDirtyChunks(maxCount = 999): Array<[number, number]> {
    const list: Array<[number, number]> = [];
    for (const key of this.dirtyChunks) {
      if (list.length >= maxCount) break;
      const [cx, cz] = key.split(',').map(Number);
      list.push([cx, cz]);
      this.dirtyChunks.delete(key);
    }
    return list;
  }
}
