import * as THREE from 'three';
import { BLOCK_DEFS, BlockDef, TexturePattern } from '../blocks/BlockRegistry';

const TILE_SIZE = 16;
const COLS = 16;

export interface FaceUVs {
  top: [number, number, number, number];
  side: [number, number, number, number];
  bottom: [number, number, number, number];
}

export class TextureAtlas {
  public readonly texture: THREE.CanvasTexture;
  private readonly uvMap = new Map<number, FaceUVs>();
  private readonly iconCache = new Map<number, string>();
  private readonly canvas: HTMLCanvasElement;
  private readonly rows: number;

  constructor() {
    // 各ブロックにつき最大3タイル（top, side, bottom）を配置
    const tileEntries: Array<{
      blockId: number;
      slot: 'top' | 'side' | 'bottom';
      pattern: TexturePattern;
      color: string;
      accent: string;
    }> = [];

    for (const def of BLOCK_DEFS) {
      if (def.id === 0) continue;
      const topPat = def.topPattern ?? def.sidePattern;
      const botPat = def.bottomPattern ?? def.sidePattern;
      const topCol = def.topColor ?? def.color;

      tileEntries.push({
        blockId: def.id,
        slot: 'side',
        pattern: def.sidePattern,
        color: def.color,
        accent: def.accentColor,
      });

      if (topPat !== def.sidePattern || topCol !== def.color) {
        tileEntries.push({
          blockId: def.id,
          slot: 'top',
          pattern: topPat,
          color: topCol,
          accent: def.accentColor,
        });
      }
      if (botPat !== def.sidePattern) {
        tileEntries.push({
          blockId: def.id,
          slot: 'bottom',
          pattern: botPat,
          color: def.accentColor,
          accent: def.color,
        });
      }
    }

    this.rows = Math.max(4, Math.ceil(tileEntries.length / COLS));
    this.canvas = document.createElement('canvas');
    this.canvas.width = COLS * TILE_SIZE;
    this.canvas.height = this.rows * TILE_SIZE;
    const ctx = this.canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;

    const slotCoords = new Map<string, [number, number, number, number]>();

    tileEntries.forEach((entry, idx) => {
      const col = idx % COLS;
      const row = Math.floor(idx / COLS);
      const x = col * TILE_SIZE;
      const y = row * TILE_SIZE;

      this.drawTile(ctx, x, y, entry.pattern, entry.color, entry.accent, entry.blockId);

      // UV (Three.js flipY=true なので v は下から上)
      const eps = 0.0015;
      const u0 = col / COLS + eps;
      const u1 = (col + 1) / COLS - eps;
      const v1 = 1 - row / this.rows - eps;
      const v0 = 1 - (row + 1) / this.rows + eps;
      slotCoords.set(`${entry.blockId}:${entry.slot}`, [u0, v0, u1, v1]);
    });

    for (const def of BLOCK_DEFS) {
      if (def.id === 0) continue;
      const side = slotCoords.get(`${def.id}:side`)!;
      const top = slotCoords.get(`${def.id}:top`) ?? side;
      const bottom = slotCoords.get(`${def.id}:bottom`) ?? side;
      this.uvMap.set(def.id, { top, side, bottom });
    }

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
  }

  public getUV(blockId: number): FaceUVs {
    return (
      this.uvMap.get(blockId) ?? {
        top: [0, 0, 1 / COLS, 1 / this.rows],
        side: [0, 0, 1 / COLS, 1 / this.rows],
        bottom: [0, 0, 1 / COLS, 1 / this.rows],
      }
    );
  }

  /** ホットバー・インベントリ用の小さなブロックアイコンDataURLを生成 */
  public getIconDataURL(def: BlockDef): string {
    const cached = this.iconCache.get(def.id);
    if (cached) return cached;

    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    const tmp = document.createElement('canvas');
    tmp.width = TILE_SIZE;
    tmp.height = TILE_SIZE;
    const tctx = tmp.getContext('2d')!;
    this.drawTile(tctx, 0, 0, def.sidePattern, def.color, def.accentColor, def.id);
    ctx.drawImage(tmp, 0, 0, 32, 32);

    const url = c.toDataURL();
    this.iconCache.set(def.id, url);
    return url;
  }

  private drawTile(
    ctx: CanvasRenderingContext2D,
    ox: number,
    oy: number,
    pattern: TexturePattern,
    baseColor: string,
    accentColor: string,
    seed: number
  ): void {
    const S = TILE_SIZE;
    // 擬似乱数
    let s = (seed * 73856093) ^ 0x9e3779b9;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s & 0xffff) / 0xffff;
    };

    const px = (x: number, y: number, col: string) => {
      ctx.fillStyle = col;
      ctx.fillRect(ox + x, oy + y, 1, 1);
    };

    // ベース塗り
    ctx.fillStyle = baseColor;
    ctx.fillRect(ox, oy, S, S);

    // 控えめな手描き風ノイズ
    const addNoise = (amount: number, alpha = 0.14) => {
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const r = rand();
          if (r < amount) {
            ctx.fillStyle = r < amount * 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
            ctx.fillRect(ox + x, oy + y, 1, 1);
          }
        }
      }
    };

    switch (pattern) {
      case 'stone':
        addNoise(0.55, 0.12);
        ctx.fillStyle = accentColor;
        for (let i = 0; i < 18; i++) {
          px(Math.floor(rand() * S), Math.floor(rand() * S), accentColor);
        }
        break;

      case 'cobble':
        addNoise(0.35, 0.1);
        ctx.fillStyle = accentColor;
        for (let y = 0; y < S; y += 4) {
          ctx.fillRect(ox, oy + y, S, 1);
          const offset = (y % 8 === 0) ? 0 : 4;
          for (let x = offset; x < S; x += 8) {
            ctx.fillRect(ox + x, oy + y, 1, 4);
          }
        }
        break;

      case 'brick':
        addNoise(0.25, 0.08);
        ctx.fillStyle = '#e8dfd1';
        ctx.globalAlpha = 0.45;
        for (let y = 0; y < S; y += 4) {
          ctx.fillRect(ox, oy + y, S, 1);
          const off = (y / 4) % 2 === 0 ? 0 : 4;
          for (let x = off; x < S; x += 8) {
            ctx.fillRect(ox + x, oy + y, 1, 4);
          }
        }
        ctx.globalAlpha = 1;
        break;

      case 'wood':
        addNoise(0.3, 0.08);
        ctx.fillStyle = accentColor;
        for (let x = 1; x < S; x += 3) {
          ctx.fillRect(ox + x, oy, 1, S);
        }
        break;

      case 'planks':
        addNoise(0.25, 0.07);
        ctx.fillStyle = accentColor;
        for (let y = 0; y < S; y += 4) {
          ctx.fillRect(ox, oy + y, S, 1);
          const split = (y * 3 + 5) % S;
          ctx.fillRect(ox + split, oy + y, 1, 4);
        }
        break;

      case 'grass_top':
        addNoise(0.65, 0.14);
        ctx.fillStyle = accentColor;
        for (let i = 0; i < 20; i++) {
          px(Math.floor(rand() * S), Math.floor(rand() * S), accentColor);
        }
        break;

      case 'grass_side':
        ctx.fillStyle = accentColor; // 土色
        ctx.fillRect(ox, oy, S, S);
        addNoise(0.4, 0.12);
        ctx.fillStyle = baseColor; // 草の縁
        ctx.fillRect(ox, oy, S, 4);
        for (let x = 0; x < S; x++) {
          const drop = (x * 7 + seed) % 3;
          ctx.fillRect(ox + x, oy + 4, 1, drop);
        }
        break;

      case 'snow_top':
        addNoise(0.3, 0.08);
        ctx.fillStyle = '#ffffff';
        for (let i = 0; i < 16; i++) {
          px(Math.floor(rand() * S), Math.floor(rand() * S), '#ffffff');
        }
        break;

      case 'snow_side':
        ctx.fillStyle = '#738294';
        ctx.fillRect(ox, oy, S, S);
        ctx.fillStyle = baseColor;
        ctx.fillRect(ox, oy, S, 6);
        for (let x = 0; x < S; x++) {
          const drop = (x * 5 + 2) % 4;
          ctx.fillRect(ox + x, oy + 6, 1, drop);
        }
        break;

      case 'glass':
        ctx.clearRect(ox, oy, S, S);
        ctx.fillStyle = baseColor;
        ctx.globalAlpha = 0.34;
        ctx.fillRect(ox, oy, S, S);
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox, oy, S, 1);
        ctx.fillRect(ox, oy + S - 1, S, 1);
        ctx.fillRect(ox, oy, 1, S);
        ctx.fillRect(ox + S - 1, oy, 1, S);
        // 斜めハイライト
        px(3, 3, '#ffffff');
        px(4, 2, '#ffffff');
        px(11, 12, '#ffffff');
        ctx.globalAlpha = 1;
        break;

      case 'iron_frame':
        ctx.clearRect(ox, oy, S, S);
        ctx.fillStyle = baseColor;
        ctx.globalAlpha = 0.36;
        ctx.fillRect(ox, oy, S, S);
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox, oy, S, 2);
        ctx.fillRect(ox, oy + S - 2, S, 2);
        ctx.fillRect(ox, oy, 2, S);
        ctx.fillRect(ox + S - 2, oy, 2, S);
        ctx.fillRect(ox + 7, oy, 2, S);
        ctx.fillRect(ox, oy + 7, S, 2);
        ctx.globalAlpha = 1;
        break;

      case 'water':
        ctx.clearRect(ox, oy, S, S);
        ctx.fillStyle = baseColor;
        ctx.globalAlpha = 0.68;
        ctx.fillRect(ox, oy, S, S);
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 2, oy + 3, 6, 1);
        ctx.fillRect(ox + 8, oy + 9, 5, 1);
        ctx.fillRect(ox + 3, oy + 13, 7, 1);
        ctx.globalAlpha = 1;
        break;

      case 'lantern':
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox, oy, S, S);
        ctx.fillStyle = baseColor;
        ctx.fillRect(ox + 2, oy + 2, S - 4, S - 4);
        ctx.fillStyle = '#fff9e6';
        ctx.fillRect(ox + 4, oy + 4, S - 8, S - 8);
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 7, oy + 2, 2, S - 4);
        ctx.fillRect(ox + 2, oy + 7, S - 4, 2);
        break;

      case 'crystal':
        addNoise(0.3, 0.15);
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 3, oy + 2, 3, 10);
        ctx.fillRect(ox + 9, oy + 4, 4, 9);
        ctx.fillStyle = '#ffffff';
        px(4, 3, '#ffffff');
        px(10, 5, '#ffffff');
        px(11, 6, '#ffffff');
        break;

      case 'gear':
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox, oy, S, S);
        ctx.fillStyle = baseColor;
        ctx.fillRect(ox + 1, oy + 1, S - 2, S - 2);
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 4, oy + 4, 8, 8);
        ctx.fillStyle = baseColor;
        ctx.fillRect(ox + 6, oy + 6, 4, 4);
        // 歯
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 7, oy + 1, 2, 3);
        ctx.fillRect(ox + 7, oy + 12, 2, 3);
        ctx.fillRect(ox + 1, oy + 7, 3, 2);
        ctx.fillRect(ox + 12, oy + 7, 3, 2);
        break;

      case 'bookshelf':
        ctx.fillStyle = baseColor;
        ctx.fillRect(ox, oy, S, S);
        ctx.fillStyle = '#362216';
        ctx.fillRect(ox + 1, oy + 2, S - 2, 5);
        ctx.fillRect(ox + 1, oy + 9, S - 2, 5);
        {
          const bookCols = ['#c94a4a', '#4a7ec9', '#d9a45b', '#529c6a', '#9c528b'];
          for (let x = 2; x < S - 2; x += 2) {
            ctx.fillStyle = bookCols[(x + seed) % bookCols.length];
            ctx.fillRect(ox + x, oy + 3, 2, 4);
            ctx.fillStyle = bookCols[(x * 3 + 1) % bookCols.length];
            ctx.fillRect(ox + x, oy + 10, 2, 4);
          }
        }
        break;

      case 'rail':
        addNoise(0.2, 0.1);
        ctx.fillStyle = '#6b4c35';
        for (let y = 1; y < S; y += 4) {
          ctx.fillRect(ox + 2, oy + y, S - 4, 2);
        }
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 3, oy, 2, S);
        ctx.fillRect(ox + S - 5, oy, 2, S);
        break;

      case 'tile':
        addNoise(0.18, 0.08);
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox, oy, S, 1);
        ctx.fillRect(ox, oy, 1, S);
        ctx.fillRect(ox, oy + 8, S, 1);
        ctx.fillRect(ox + 8, oy, 1, S);
        break;

      case 'copper':
        addNoise(0.22, 0.1);
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox, oy, S, 1);
        ctx.fillRect(ox, oy + S - 1, S, 1);
        ctx.fillRect(ox, oy, 1, S);
        ctx.fillRect(ox + S - 1, oy, 1, S);
        // リベット
        px(2, 2, accentColor);
        px(S - 3, 2, accentColor);
        px(2, S - 3, accentColor);
        px(S - 3, S - 3, accentColor);
        break;

      case 'cloud':
        ctx.clearRect(ox, oy, S, S);
        ctx.fillStyle = baseColor;
        ctx.globalAlpha = 0.86;
        ctx.fillRect(ox, oy, S, S);
        ctx.fillStyle = accentColor;
        ctx.globalAlpha = 0.35;
        ctx.fillRect(ox, oy + 11, S, 5);
        ctx.globalAlpha = 1;
        break;

      case 'roof':
        addNoise(0.2, 0.08);
        ctx.fillStyle = accentColor;
        for (let y = 0; y < S; y += 4) {
          ctx.fillRect(ox, oy + y + 3, S, 1);
          for (let x = (y % 8 === 0 ? 0 : 2); x < S; x += 4) {
            ctx.fillRect(ox + x, oy + y, 1, 4);
          }
        }
        break;

      case 'chalkboard':
        ctx.fillStyle = '#6e4c2e';
        ctx.fillRect(ox, oy, S, S);
        ctx.fillStyle = baseColor;
        ctx.fillRect(ox + 1, oy + 1, S - 2, S - 2);
        // 「正」の字風チョーク線
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 4, oy + 4, 8, 1);
        ctx.fillRect(ox + 8, oy + 5, 1, 6);
        ctx.fillRect(ox + 8, oy + 7, 4, 1);
        ctx.fillRect(ox + 5, oy + 7, 1, 4);
        ctx.fillRect(ox + 3, oy + 11, 10, 1);
        break;

      case 'letter':
        addNoise(0.15, 0.06);
        ctx.fillStyle = '#d4c3a3';
        ctx.fillRect(ox, oy, S, 1);
        ctx.fillRect(ox, oy + S - 1, S, 1);
        ctx.fillRect(ox, oy, 1, S);
        ctx.fillRect(ox + S - 1, oy, 1, S);
        // 封筒の折れ線と赤い封蝋
        for (let i = 1; i < 8; i++) {
          px(i, i, '#c4b08b');
          px(S - 1 - i, i, '#c4b08b');
        }
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 6, oy + 6, 4, 4);
        break;

      case 'flower':
        addNoise(0.35, 0.12);
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 3, oy + 3, 3, 3);
        ctx.fillRect(ox + 10, oy + 5, 3, 3);
        ctx.fillRect(ox + 6, oy + 10, 3, 3);
        px(4, 4, '#fff6a6');
        px(11, 6, '#fff6a6');
        px(7, 11, '#fff6a6');
        break;

      case 'vending':
        ctx.fillStyle = '#dfe9f2';
        ctx.fillRect(ox, oy, S, S);
        ctx.fillStyle = baseColor;
        ctx.fillRect(ox + 2, oy + 2, S - 4, 7);
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox + 3, oy + 4, 2, 3);
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(ox + 7, oy + 4, 2, 3);
        ctx.fillStyle = '#5ec4a8';
        ctx.fillRect(ox + 11, oy + 4, 2, 3);
        ctx.fillStyle = '#404a5c';
        ctx.fillRect(ox + 3, oy + 11, S - 6, 3);
        break;

      case 'starstone':
        addNoise(0.3, 0.12);
        ctx.fillStyle = accentColor;
        px(3, 3, accentColor);
        px(11, 4, accentColor);
        px(7, 8, accentColor);
        px(4, 12, accentColor);
        px(12, 11, accentColor);
        px(7, 7, '#ffffff');
        break;

      case 'tatami':
        addNoise(0.25, 0.07);
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox, oy, S, 2);
        ctx.fillRect(ox, oy + S - 2, S, 2);
        break;

      case 'marble':
        addNoise(0.22, 0.08);
        ctx.fillStyle = accentColor;
        for (let i = 0; i < S; i++) {
          px(i, (i + 3) % S, accentColor);
        }
        break;

      case 'gold_pillar':
        addNoise(0.18, 0.08);
        ctx.fillStyle = accentColor;
        ctx.fillRect(ox, oy, S, 2);
        ctx.fillRect(ox, oy + S - 2, S, 2);
        ctx.fillRect(ox + 3, oy + 2, 2, S - 4);
        ctx.fillRect(ox + 11, oy + 2, 2, S - 4);
        break;

      default:
        addNoise(0.2, 0.08);
        break;
    }
  }
}
