import { YumeatsumeAudioEngine } from './audioEngine';
import {
  DREAM_PEDESTALS,
  DREAM_RETURN_ORDERS,
  DREAM_TOKEN_MAP,
} from './config';
import { DreamGreenhouseScene } from './dreamGreenhouseScene';
import { YumeatsumeStateManager } from './state';
import {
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
  onFeverChange: (active: boolean, pct: number, remainingSec: number) => void;
  onShieldChange: (shields: number) => void;
  onLidCooldownChange: (pct: number, ready: boolean, opening: boolean) => void;
  onStageProgress: (stageNum: number, movesLeft: number, quotaRatio: number, feverMovesLeft: number) => void;
  onStageComplete: (stageNum: number, cleared: boolean, movesLeft: number) => void;
}

type BasicDreamKind = 'cakeDream' | 'astroDream' | 'painterDream' | 'musicDream';
type TileKind = BasicDreamKind | 'cottonDream';

const BASIC_KINDS: BasicDreamKind[] = ['cakeDream', 'astroDream', 'painterDream', 'musicDream'];

const KIND_TO_PEDESTAL: Record<BasicDreamKind, number> = {
  musicDream: 0,
  cakeDream: 1,
  astroDream: 2,
  painterDream: 3,
};

interface JarTile {
  id: number;
  kind: TileKind;
  row: number;
  col: number;
  x: number; // animated visual col
  y: number; // animated visual row
  scale: number;
  popOut: number; // 0..1 when matching
  matching: boolean;
  wobble: number;
}

interface SwapAnim {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
  t: number;
  reverting: boolean;
}

interface CorkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  life: number;
  maxLife: number;
  isCork: boolean;
}

interface FxRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
}

const GRID_ROWS = 6;
const GRID_COLS = 6;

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

  // Puzzle grid
  private grid: (JarTile | null)[][] = [];
  private nextTileId = 1;
  private selectedCell: { r: number; c: number } | null = null;
  private dragStartCell: { r: number; c: number; x: number; y: number } | null = null;
  private swapAnim: SwapAnim | null = null;
  private phase: 'idle' | 'swapping' | 'popping' | 'falling' | 'stage_end' = 'idle';
  private phaseTimer = 0;

  // Stage & Quota
  public stageNum = 1;
  public movesLeft = 18;
  private cottonGraceUsed = false;
  private quotas: StageQuotaItem[] = [];

  // Chain / Combo / Fever / Lid skill
  public combo = 0;
  private chainCount = 0;
  public feverGauge = 0;
  public isFever = false;
  public feverMovesLeft = 0;
  public isLidOpening = false;
  private lidOpenAnimTimer = 0;
  private lidCharge = 0;
  public shieldsRemaining = 0;

  // Active Order display synced to stage quota
  private activeOrder: DreamReturnOrderDef = DREAM_RETURN_ORDERS[0];

  // Particles
  private particles: CorkParticle[] = [];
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

    // Position Yumeatsume nicely on the left side of the greenhouse beside the puzzle shelf
    this.actor.setMotion(-2.6, 0.85, 0, 0, 1, { x: 0.4, z: 0.2 });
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

  public resetSession(spawnInitial = true, nextStage = false): void {
    if (nextStage) {
      this.stageNum += 1;
    } else if (!spawnInitial) {
      this.stageNum = 1;
    }

    this.particles = [];
    this.rings = [];
    this.selectedCell = null;
    this.dragStartCell = null;
    this.swapAnim = null;
    this.phase = 'idle';
    this.phaseTimer = 0;

    this.combo = 0;
    this.chainCount = 0;
    this.feverGauge = 0;
    this.isFever = false;
    this.feverMovesLeft = 0;
    this.isLidOpening = false;
    this.lidOpenAnimTimer = 0;
    this.lidCharge = 0;
    this.cottonGraceUsed = false;
    this.shieldsRemaining = this.gsm.getShieldCount();
    this.sessionStats = this.createEmptyStats();

    this.actor.setMotion(-2.6, 0.85, 0, 0, 1, { x: 0.4, z: 0.2 });
    this.actor.setAwakeningDream(false);

    // Setup stage moves & quotas
    const extraMoves = this.gsm.state.upgrades.cottonCandyNook;
    this.movesLeft = Math.min(26, 16 + Math.floor((this.stageNum - 1) / 2) + extraMoves);
    this.setupStageQuota();

    if (spawnInitial) {
      this.buildInitialBoard();
    } else {
      this.grid = [];
    }

    this.callbacks.onComboChange(0, 1);
    this.callbacks.onFeverChange(false, 0, 0);
    this.callbacks.onShieldChange(this.shieldsRemaining);
    this.callbacks.onLidCooldownChange(0, false, false);
    this.emitStageProgress();
    this.callbacks.onStateDirty();
  }

  public resetBeatCursors(_beatFloat: number): void {
    // Puzzle mode is move-based
  }

  public clearKeys(): void {
    this.dragStartCell = null;
  }

  public setKey(_dir: 'up' | 'down' | 'left' | 'right', _down: boolean): void {
    // Puzzle mode uses pointer swap/tap
  }

  public setPointerTarget(_vx: number, _vy: number): void {
    // Legacy shim
  }

  private setupStageQuota(): void {
    const order = DREAM_RETURN_ORDERS[(this.stageNum - 1) % DREAM_RETURN_ORDERS.length];
    this.activeOrder = order;

    const baseTarget = 5 + Math.min(10, (this.stageNum - 1) * 2);
    const kindCount = this.stageNum >= 3 ? 3 : 2;
    const picked: BasicDreamKind[] = [];
    for (let i = 0; i < kindCount; i++) {
      const k = BASIC_KINDS[(this.stageNum - 1 + i) % BASIC_KINDS.length];
      picked.push(k);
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

  private getBoardLayout(): {
    left: number;
    top: number;
    size: number;
    cell: number;
    cx: number;
    cy: number;
  } {
    const maxH = this.fxHeight - 152;
    const maxW = this.fxWidth - 260;
    const size = Math.max(216, Math.min(354, Math.min(maxH, maxW)));
    const cell = size / GRID_COLS;
    const cx = this.fxWidth * 0.52;
    const cy = this.fxHeight * 0.515;
    return {
      left: cx - size / 2,
      top: cy - size / 2,
      size,
      cell,
      cx,
      cy,
    };
  }

  private randomBasicKind(): BasicDreamKind {
    return BASIC_KINDS[Math.floor(Math.random() * BASIC_KINDS.length)];
  }

  private createTile(row: number, col: number, kind: TileKind, spawnRowOffset = 0): JarTile {
    return {
      id: this.nextTileId++,
      kind,
      row,
      col,
      x: col,
      y: row - spawnRowOffset,
      scale: 1,
      popOut: 0,
      matching: false,
      wobble: Math.random() * Math.PI * 2,
    };
  }

  private buildInitialBoard(): void {
    this.grid = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(null));
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        let kind = this.randomBasicKind();
        let guard = 0;
        while (
          guard < 12 &&
          ((c >= 2 &&
            this.grid[r][c - 1]?.kind === kind &&
            this.grid[r][c - 2]?.kind === kind) ||
            (r >= 2 &&
              this.grid[r - 1][c]?.kind === kind &&
              this.grid[r - 2][c]?.kind === kind))
        ) {
          kind = this.randomBasicKind();
          guard++;
        }
        this.grid[r][c] = this.createTile(r, c, kind, 1.4 + (GRID_ROWS - r) * 0.2);
      }
    }
    if (!this.hasAnyValidMove()) {
      this.shuffleBoard(false);
    }
    this.phase = 'falling';
  }

  private screenToCell(vx: number, vy: number): { r: number; c: number } | null {
    const layout = this.getBoardLayout();
    const c = Math.floor((vx - layout.left) / layout.cell);
    const r = Math.floor((vy - layout.top) / layout.cell);
    if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS) {
      return { r, c };
    }
    return null;
  }

  public onPointerDown(vx: number, vy: number): void {
    if (this.phase !== 'idle') return;
    const cell = this.screenToCell(vx, vy);
    if (!cell) {
      this.selectedCell = null;
      return;
    }

    const tile = this.grid[cell.r][cell.c];
    if (!tile) return;

    this.dragStartCell = { r: cell.r, c: cell.c, x: vx, y: vy };

    // If tapping a cottonDream special jar while nothing else is selected (or tapping it twice), trigger 3x3 pop!
    if (tile.kind === 'cottonDream' && this.selectedCell && this.selectedCell.r === cell.r && this.selectedCell.c === cell.c) {
      this.selectedCell = null;
      this.dragStartCell = null;
      this.triggerCottonSpecial(cell.r, cell.c, null);
      return;
    }

    if (this.selectedCell) {
      const dr = Math.abs(this.selectedCell.r - cell.r);
      const dc = Math.abs(this.selectedCell.c - cell.c);
      if (dr + dc === 1) {
        const prev = this.selectedCell;
        this.selectedCell = null;
        this.dragStartCell = null;
        this.startSwap(prev.r, prev.c, cell.r, cell.c);
        return;
      }
      if (dr === 0 && dc === 0) {
        if (tile.kind === 'cottonDream') {
          this.selectedCell = null;
          this.dragStartCell = null;
          this.triggerCottonSpecial(cell.r, cell.c, null);
        } else {
          this.selectedCell = null;
        }
        return;
      }
    }

    this.selectedCell = { r: cell.r, c: cell.c };
    this.audio.playAwakenStepSE(0);
  }

  public onPointerMove(vx: number, vy: number): void {
    if (this.phase !== 'idle' || !this.dragStartCell) return;
    const dx = vx - this.dragStartCell.x;
    const dy = vy - this.dragStartCell.y;
    const threshold = this.getBoardLayout().cell * 0.34;
    if (Math.hypot(dx, dy) < threshold) return;

    let tr = this.dragStartCell.r;
    let tc = this.dragStartCell.c;
    if (Math.abs(dx) > Math.abs(dy)) {
      tc += dx > 0 ? 1 : -1;
    } else {
      tr += dy > 0 ? 1 : -1;
    }

    const sr = this.dragStartCell.r;
    const sc = this.dragStartCell.c;
    this.dragStartCell = null;
    this.selectedCell = null;

    if (tr >= 0 && tr < GRID_ROWS && tc >= 0 && tc < GRID_COLS) {
      this.startSwap(sr, sc, tr, tc);
    }
  }

  public onPointerUp(): void {
    this.dragStartCell = null;
  }

  private startSwap(r1: number, c1: number, r2: number, c2: number): void {
    const a = this.grid[r1][c1];
    const b = this.grid[r2][c2];
    if (!a || !b) return;

    // Special case: swapping a cottonDream jar with any neighbor pops all jars of that color!
    if (a.kind === 'cottonDream' || b.kind === 'cottonDream') {
      const targetKind: BasicDreamKind | null =
        a.kind === 'cottonDream'
          ? b.kind === 'cottonDream'
            ? null
            : b.kind
          : a.kind;
      const cr = a.kind === 'cottonDream' ? r1 : r2;
      const cc = a.kind === 'cottonDream' ? c1 : c2;
      this.triggerCottonSpecial(cr, cc, targetKind);
      return;
    }

    this.swapAnim = { r1, c1, r2, c2, t: 0, reverting: false };
    this.phase = 'swapping';
    this.audio.playAwakenStepSE(1);
  }

  private triggerCottonSpecial(r: number, c: number, targetKind: BasicDreamKind | null): void {
    this.consumeMove();
    this.chainCount = 0;

    const toClear = new Set<string>();
    toClear.add(`${r},${c}`);

    if (targetKind) {
      for (let rr = 0; rr < GRID_ROWS; rr++) {
        for (let cc = 0; cc < GRID_COLS; cc++) {
          if (this.grid[rr][cc]?.kind === targetKind) {
            toClear.add(`${rr},${cc}`);
          }
        }
      }
    } else {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && rr < GRID_ROWS && cc >= 0 && cc < GRID_COLS && this.grid[rr][cc]) {
            toClear.add(`${rr},${cc}`);
          }
        }
      }
    }

    const layout = this.getBoardLayout();
    const px = layout.left + (c + 0.5) * layout.cell;
    const py = layout.top + (r + 0.5) * layout.cell;
    this.callbacks.onFloatingText('🍭 綿菓子のきせきオープン！', px, py - 14, '#fff2db', 'おかえり！');
    this.audio.playLidOpenWaveSE();
    this.markAndStartPop(toClear, null);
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

  private findMatchGroups(): { cells: Set<string>; spawnSpecialAt: { r: number; c: number } | null } {
    const matched = new Set<string>();
    let spawnSpecialAt: { r: number; c: number } | null = null;

    // Horizontal runs
    for (let r = 0; r < GRID_ROWS; r++) {
      let runStart = 0;
      while (runStart < GRID_COLS) {
        const t = this.grid[r][runStart];
        if (!t || t.kind === 'cottonDream') {
          runStart++;
          continue;
        }
        let end = runStart + 1;
        while (end < GRID_COLS && this.grid[r][end]?.kind === t.kind) end++;
        const len = end - runStart;
        if (len >= 3) {
          for (let c = runStart; c < end; c++) matched.add(`${r},${c}`);
          if (len >= 4 && !spawnSpecialAt) {
            spawnSpecialAt = { r, c: Math.floor((runStart + end) / 2) };
          }
        }
        runStart = end;
      }
    }

    // Vertical runs
    for (let c = 0; c < GRID_COLS; c++) {
      let runStart = 0;
      while (runStart < GRID_ROWS) {
        const t = this.grid[runStart][c];
        if (!t || t.kind === 'cottonDream') {
          runStart++;
          continue;
        }
        let end = runStart + 1;
        while (end < GRID_ROWS && this.grid[end][c]?.kind === t.kind) end++;
        const len = end - runStart;
        if (len >= 3) {
          for (let r = runStart; r < end; r++) matched.add(`${r},${c}`);
          if (len >= 4 && !spawnSpecialAt) {
            spawnSpecialAt = { r: Math.floor((runStart + end) / 2), c };
          }
        }
        runStart = end;
      }
    }

    return { cells: matched, spawnSpecialAt };
  }

  private markAndStartPop(
    cells: Set<string>,
    spawnSpecialAt: { r: number; c: number } | null
  ): void {
    this.chainCount += 1;
    this.combo += 1;
    if (this.combo > this.sessionStats.maxCombo) this.sessionStats.maxCombo = this.combo;
    if (this.combo > this.gsm.state.bestCombo) this.gsm.state.bestCombo = this.combo;

    const layout = this.getBoardLayout();
    let sumX = 0;
    let sumY = 0;
    let count = 0;

    const openedKinds: Partial<Record<BasicDreamKind, number>> = {};

    cells.forEach((key) => {
      const [r, c] = key.split(',').map(Number);
      const tile = this.grid[r][c];
      if (!tile) return;

      // Turn the center of a 4+ match into a special cottonDream jar instead of removing it
      if (spawnSpecialAt && spawnSpecialAt.r === r && spawnSpecialAt.c === c) {
        tile.kind = 'cottonDream';
        tile.matching = false;
        tile.popOut = 0;
        const px = layout.left + (c + 0.5) * layout.cell;
        const py = layout.top + (r + 0.5) * layout.cell;
        this.spawnCorkBurst(px, py, '#fff2db', 12);
        this.callbacks.onFloatingText('🍭 綿菓子瓶 誕生！', px, py - 12, '#fff2db');
        return;
      }

      tile.matching = true;
      tile.popOut = 0;

      const px = layout.left + (c + 0.5) * layout.cell;
      const py = layout.top + (r + 0.5) * layout.cell;
      sumX += px;
      sumY += py;
      count += 1;

      const def = DREAM_TOKEN_MAP[tile.kind];
      this.spawnCorkBurst(px, py, def.cssColor, 7);

      if (tile.kind !== 'cottonDream') {
        openedKinds[tile.kind] = (openedKinds[tile.kind] || 0) + 1;
      }
    });

    // Update quotas & 3D greenhouse reactions
    let quotaProgressMade = false;
    (Object.keys(openedKinds) as BasicDreamKind[]).forEach((k) => {
      const n = openedKinds[k] || 0;
      const pedIdx = KIND_TO_PEDESTAL[k];
      this.vaultScene.pulsePedestal(pedIdx);
      const ped = DREAM_PEDESTALS[pedIdx];
      this.vaultScene.launchDreamReturnArc(ped.x, 1.15, ped.z, DREAM_TOKEN_MAP[k].colorHex);

      for (const q of this.quotas) {
        if (q.kind === k && q.current < q.target) {
          q.current = Math.min(q.target, q.current + n);
          quotaProgressMade = true;
        }
      }
    });

    if (quotaProgressMade) {
      this.syncOrderCard();
    }

    // Scoring & currency
    const chainMult = 1 + (this.chainCount - 1) * 0.45;
    const feverMult = this.isFever ? 2 : 1;
    const dropsGain = Math.round(
      count * 14 * chainMult * feverMult * this.gsm.getDropsMultiplier()
    );
    const scoreGain = dropsGain * 10;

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
    this.sessionStats.score += scoreGain;
    if (this.sessionStats.score > this.gsm.state.bestScore) {
      this.gsm.state.bestScore = this.sessionStats.score;
    }

    // Charge "おかえり" Lid Open skill & NO EXPIRATION Fever
    const skillReq = Math.max(6, 11 - this.gsm.state.upgrades.slidingLadder);
    this.lidCharge = Math.min(skillReq, this.lidCharge + count);
    this.callbacks.onLidCooldownChange(
      this.lidCharge / skillReq,
      this.lidCharge >= skillReq,
      this.isLidOpening
    );

    if (!this.isFever) {
      this.feverGauge = Math.min(100, this.feverGauge + count * (3.6 + this.chainCount * 1.4));
      this.callbacks.onFeverChange(false, this.feverGauge, 0);
    }

    // Audio & Actor feedback
    if (this.chainCount >= 2 || count >= 4) {
      this.audio.playDreamAwakenSE();
      this.actor.triggerCelebrate();
    } else {
      this.audio.playDreamCollectSE(this.combo, false);
      this.actor.triggerPickupPop();
    }

    if (count > 0) {
      const avgX = sumX / count;
      const avgY = sumY / count;
      const label =
        this.chainCount >= 2
          ? `✨ ${this.chainCount} CHAIN! +${dropsGain}`
          : `おかえり！ +${dropsGain}`;
      this.callbacks.onFloatingText(
        label,
        avgX,
        avgY - 12,
        this.chainCount >= 2 ? '#ffe49e' : '#ffc8dc'
      );
      this.rings.push({
        x: avgX,
        y: avgY,
        radius: 14,
        maxRadius: 68 + this.chainCount * 18,
        color: this.chainCount >= 2 ? '#ffe49e' : '#ffc8dc',
        alpha: 0.85,
      });
    }

    // Auto-store satchel when full
    if (this.gsm.state.satchelFill >= this.gsm.getSatchelCapacity()) {
      this.storeDreamSatchel();
    }

    this.callbacks.onComboChange(this.combo, chainMult);
    this.emitStageProgress();
    this.callbacks.onStateDirty();

    this.phase = 'popping';
    this.phaseTimer = 0;
  }

  private collapseAndRefill(): void {
    let spawnedFeverSpecial = false;
    for (let c = 0; c < GRID_COLS; c++) {
      let writeRow = GRID_ROWS - 1;
      for (let r = GRID_ROWS - 1; r >= 0; r--) {
        const tile = this.grid[r][c];
        if (tile && !tile.matching) {
          this.grid[writeRow][c] = tile;
          if (writeRow !== r) {
            tile.row = writeRow;
            this.grid[r][c] = null;
          }
          writeRow--;
        } else {
          this.grid[r][c] = null;
        }
      }

      let spawnIdx = 1;
      for (let r = writeRow; r >= 0; r--) {
        let kind: TileKind = this.randomBasicKind();
        if (this.isFever && !spawnedFeverSpecial && Math.random() < 0.35) {
          kind = 'cottonDream';
          spawnedFeverSpecial = true;
        }
        this.grid[r][c] = this.createTile(r, c, kind, spawnIdx + 0.6);
        spawnIdx++;
      }
    }

    this.phase = 'falling';
  }

  private hasAnyValidMove(): boolean {
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const t = this.grid[r][c];
        if (!t) continue;
        if (t.kind === 'cottonDream') return true;
        if (c + 1 < GRID_COLS && this.wouldSwapMatch(r, c, r, c + 1)) return true;
        if (r + 1 < GRID_ROWS && this.wouldSwapMatch(r, c, r + 1, c)) return true;
      }
    }
    return false;
  }

  private wouldSwapMatch(r1: number, c1: number, r2: number, c2: number): boolean {
    const a = this.grid[r1][c1];
    const b = this.grid[r2][c2];
    if (!a || !b || a.kind === b.kind) return false;
    this.grid[r1][c1] = b;
    this.grid[r2][c2] = a;
    const res = this.findMatchGroups().cells.size > 0;
    this.grid[r1][c1] = a;
    this.grid[r2][c2] = b;
    return res;
  }

  private shuffleBoard(announce = true): void {
    const tiles: JarTile[] = [];
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        if (this.grid[r][c]) tiles.push(this.grid[r][c]!);
      }
    }
    for (let i = tiles.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    let idx = 0;
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const t = tiles[idx++];
        t.row = r;
        t.col = c;
        t.y = r - 1.2;
        this.grid[r][c] = t;
      }
    }
    if (announce) {
      const layout = this.getBoardLayout();
      this.callbacks.onFloatingText('✨ 棚をそっと並べかえました', layout.cx, layout.cy, '#ffe49e');
    }
  }

  private checkStageEnd(): void {
    const allDone = this.quotas.every((q) => q.current >= q.target);
    if (allDone) {
      this.phase = 'stage_end';
      const moveBonusDrops = Math.round(
        this.movesLeft * 28 * this.gsm.getDropsMultiplier()
      );
      const stageJars = 1 + Math.floor(this.stageNum / 2);

      this.gsm.state.drops += moveBonusDrops;
      this.gsm.state.totalDropsEarned += moveBonusDrops;
      this.gsm.state.jars += stageJars;
      this.gsm.state.totalOrdersCompleted += 1;

      this.sessionStats.ordersCompleted += 1;
      this.sessionStats.dropsEarned += moveBonusDrops;
      this.sessionStats.jarsEarned += stageJars;
      this.sessionStats.score += moveBonusDrops * 10 + 400;
      if (this.sessionStats.score > this.gsm.state.bestScore) {
        this.gsm.state.bestScore = this.sessionStats.score;
      }

      this.audio.playOrderCompleteSE(true);
      this.actor.triggerCelebrate();
      this.callbacks.onOrderCompleted(
        `Stage ${this.stageNum} クリア！`,
        `残り${this.movesLeft}手ボーナス +${moveBonusDrops} 夢のしずく`,
        stageJars
      );
      this.callbacks.onStateDirty();
      this.callbacks.onStageComplete(this.stageNum, true, this.movesLeft);
      return;
    }

    if (this.movesLeft <= 0 && !this.isFever) {
      if (!this.cottonGraceUsed) {
        // Casual-friendly one-time cotton candy grace (+5 moves)!
        this.cottonGraceUsed = true;
        this.movesLeft = 5;
        const layout = this.getBoardLayout();
        this.audio.playLidOpenWaveSE();
        this.callbacks.onFloatingText(
          '🍭 綿菓子のひとやすみ！ +5手',
          layout.cx,
          layout.cy,
          '#ffc8dc',
          'あとすこし、ゆっくりどうぞ'
        );
        this.emitStageProgress();
        return;
      }

      this.phase = 'stage_end';
      this.callbacks.onStateDirty();
      this.callbacks.onStageComplete(this.stageNum, false, 0);
    }
  }

  /** "おかえり" Lid-Open Skill (🏺 / Space): Opens all jars of the most needed quota color! */
  public triggerLidOpen(): void {
    const skillReq = Math.max(6, 11 - this.gsm.state.upgrades.slidingLadder);
    if (this.lidCharge < skillReq || this.phase !== 'idle') return;

    this.lidCharge = 0;
    this.isLidOpening = true;
    this.lidOpenAnimTimer = 1.1;
    this.callbacks.onLidCooldownChange(0, false, true);

    // Pick the unfinished quota color with most jars on board
    let targetKind: BasicDreamKind = BASIC_KINDS[0];
    let bestScore = -1;
    for (const q of this.quotas) {
      if (q.current >= q.target) continue;
      let count = 0;
      for (let r = 0; r < GRID_ROWS; r++) {
        for (let c = 0; c < GRID_COLS; c++) {
          if (this.grid[r][c]?.kind === q.kind) count++;
        }
      }
      if (count > bestScore) {
        bestScore = count;
        targetKind = q.kind;
      }
    }

    const toClear = new Set<string>();
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        if (this.grid[r][c]?.kind === targetKind) {
          toClear.add(`${r},${c}`);
        }
      }
    }

    if (toClear.size === 0) return;

    this.audio.playLidOpenWaveSE();
    this.actor.triggerLidOpenWave(this.gsm.getLidOpenRadius());
    this.vaultScene.triggerShake(0.24, 0.12);

    const layout = this.getBoardLayout();
    const def = DREAM_TOKEN_MAP[targetKind];
    this.callbacks.onFloatingText(
      `🏺 「おかえり！」 ${def.shortName} 一斉オープン！`,
      layout.cx,
      layout.cy - 20,
      def.cssColor
    );

    this.chainCount = 0;
    this.markAndStartPop(toClear, null);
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

    const layout = this.getBoardLayout();
    this.callbacks.onFloatingText(
      `🎒 夢の鞄にお届け！ +${jars} おかえりの瓶`,
      layout.cx,
      layout.top - 14,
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

  private spawnCorkBurst(x: number, y: number, color: string, count: number): void {
    // Cork popping upward
    this.particles.push({
      x,
      y: y - 10,
      vx: (Math.random() - 0.5) * 70,
      vy: -135 - Math.random() * 55,
      color: '#d4a373',
      size: 6,
      life: 0,
      maxLife: 0.52,
      isCork: true,
    });
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 125;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 35,
        color,
        size: 2.2 + Math.random() * 3.2,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.35,
        isCork: false,
      });
    }
  }

  public update(elapsed: number, dt: number, _beatFloat: number, active: boolean): void {
    if (this.lidOpenAnimTimer > 0) {
      this.lidOpenAnimTimer = Math.max(0, this.lidOpenAnimTimer - dt);
      if (this.lidOpenAnimTimer <= 0) {
        this.isLidOpening = false;
        const skillReq = Math.max(6, 11 - this.gsm.state.upgrades.slidingLadder);
        this.callbacks.onLidCooldownChange(this.lidCharge / skillReq, this.lidCharge >= skillReq, false);
      }
    }

    // Update 3D specimen jar pedestals to mirror quota progress
    for (const q of this.quotas) {
      const pedIdx = KIND_TO_PEDESTAL[q.kind];
      const pct = Math.min(100, (q.current / Math.max(1, q.target)) * 100);
      this.vaultScene.updatePedestalVisual(pedIdx, pct, false, q.current >= q.target, pct > 0, elapsed);
    }

    if (active) {
      if (this.phase === 'swapping' && this.swapAnim) {
        this.swapAnim.t += dt * 7.2;
        const a = this.grid[this.swapAnim.r1][this.swapAnim.c1];
        const b = this.grid[this.swapAnim.r2][this.swapAnim.c2];
        const u = Math.min(1, this.swapAnim.t);
        const ease = u * (2 - u);

        if (a && b) {
          if (!this.swapAnim.reverting) {
            a.x = this.swapAnim.c1 + (this.swapAnim.c2 - this.swapAnim.c1) * ease;
            a.y = this.swapAnim.r1 + (this.swapAnim.r2 - this.swapAnim.r1) * ease;
            b.x = this.swapAnim.c2 + (this.swapAnim.c1 - this.swapAnim.c2) * ease;
            b.y = this.swapAnim.r2 + (this.swapAnim.r1 - this.swapAnim.r2) * ease;
          } else {
            a.x = this.swapAnim.c2 + (this.swapAnim.c1 - this.swapAnim.c2) * ease;
            a.y = this.swapAnim.r2 + (this.swapAnim.r1 - this.swapAnim.r2) * ease;
            b.x = this.swapAnim.c1 + (this.swapAnim.c2 - this.swapAnim.c1) * ease;
            b.y = this.swapAnim.r1 + (this.swapAnim.r2 - this.swapAnim.r1) * ease;
          }
        }

        if (this.swapAnim.t >= 1) {
          if (!this.swapAnim.reverting) {
            // Commit swap in grid
            this.grid[this.swapAnim.r1][this.swapAnim.c1] = b;
            this.grid[this.swapAnim.r2][this.swapAnim.c2] = a;
            if (a) {
              a.row = this.swapAnim.r2;
              a.col = this.swapAnim.c2;
              a.x = a.col;
              a.y = a.row;
            }
            if (b) {
              b.row = this.swapAnim.r1;
              b.col = this.swapAnim.c1;
              b.x = b.col;
              b.y = b.row;
            }

            const { cells, spawnSpecialAt } = this.findMatchGroups();
            if (cells.size > 0) {
              this.swapAnim = null;
              this.chainCount = 0;
              this.consumeMove();
              this.markAndStartPop(cells, spawnSpecialAt);
            } else {
              // Swap back gently without spending a move!
              this.grid[this.swapAnim.r1][this.swapAnim.c1] = a;
              this.grid[this.swapAnim.r2][this.swapAnim.c2] = b;
              if (a) {
                a.row = this.swapAnim.r1;
                a.col = this.swapAnim.c1;
              }
              if (b) {
                b.row = this.swapAnim.r2;
                b.col = this.swapAnim.c2;
              }
              this.swapAnim.t = 0;
              this.swapAnim.reverting = true;
            }
          } else {
            if (a) {
              a.x = a.col;
              a.y = a.row;
            }
            if (b) {
              b.x = b.col;
              b.y = b.row;
            }
            this.swapAnim = null;
            this.phase = 'idle';
          }
        }
      } else if (this.phase === 'popping') {
        this.phaseTimer += dt;
        for (let r = 0; r < GRID_ROWS; r++) {
          for (let c = 0; c < GRID_COLS; c++) {
            const t = this.grid[r][c];
            if (t && t.matching) {
              t.popOut = Math.min(1, this.phaseTimer / 0.24);
            }
          }
        }
        if (this.phaseTimer >= 0.24) {
          this.collapseAndRefill();
        }
      } else if (this.phase === 'falling') {
        let anyMoving = false;
        const speed = 13.5 * dt;
        for (let r = 0; r < GRID_ROWS; r++) {
          for (let c = 0; c < GRID_COLS; c++) {
            const t = this.grid[r][c];
            if (!t) continue;
            if (t.y < t.row) {
              t.y = Math.min(t.row, t.y + speed);
              if (t.y < t.row) anyMoving = true;
            }
            if (t.x !== t.col) {
              t.x += (t.col - t.x) * Math.min(1, dt * 16);
              if (Math.abs(t.x - t.col) < 0.01) t.x = t.col;
              else anyMoving = true;
            }
          }
        }
        if (!anyMoving) {
          const { cells, spawnSpecialAt } = this.findMatchGroups();
          if (cells.size > 0) {
            this.markAndStartPop(cells, spawnSpecialAt);
          } else {
            this.phase = 'idle';
            this.checkStageEnd();
            if (this.phase === 'idle' && !this.hasAnyValidMove()) {
              this.shuffleBoard(true);
              this.phase = 'falling';
            }
          }
        }
      }
    }

    // Update particles & rings
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += (p.isCork ? 340 : 120) * dt;
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.radius += (r.maxRadius - r.radius) * Math.min(1, dt * 8);
      r.alpha -= dt * 1.9;
      if (r.alpha <= 0.02) this.rings.splice(i, 1);
    }

    this.renderFx(elapsed, active);
  }

  private renderFx(elapsed: number, active: boolean): void {
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.fxWidth, this.fxHeight);
    if (!active || this.grid.length === 0) return;

    const layout = this.getBoardLayout();

    // Glass greenhouse shelf backdrop
    ctx.save();
    ctx.shadowColor = this.isFever ? 'rgba(255, 210, 150, 0.55)' : 'rgba(6, 12, 26, 0.72)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = this.isFever ? 'rgba(34, 24, 52, 0.78)' : 'rgba(13, 22, 42, 0.74)';
    this.roundRect(ctx, layout.left - 12, layout.top - 12, layout.size + 24, layout.size + 24, 18);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Brass-and-glass shelf frame border
    ctx.strokeStyle = this.isFever ? 'rgba(255, 224, 150, 0.85)' : 'rgba(196, 224, 255, 0.42)';
    ctx.lineWidth = this.isFever ? 2.6 : 1.8;
    this.roundRect(ctx, layout.left - 12, layout.top - 12, layout.size + 24, layout.size + 24, 18);
    ctx.stroke();

    // Subtle wooden shelf ledges per row
    for (let r = 1; r < GRID_ROWS; r++) {
      const sy = layout.top + r * layout.cell;
      ctx.strokeStyle = 'rgba(214, 188, 156, 0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(layout.left - 4, sy);
      ctx.lineTo(layout.left + layout.size + 4, sy);
      ctx.stroke();
    }

    // Clip tiles gently inside shelf area
    ctx.save();
    this.roundRect(ctx, layout.left - 8, layout.top - 8, layout.size + 16, layout.size + 16, 14);
    ctx.clip();

    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const tile = this.grid[r][c];
        if (!tile) continue;
        const isSelected =
          this.selectedCell !== null && this.selectedCell.r === r && this.selectedCell.c === c;
        this.drawJarTile(ctx, tile, layout, elapsed, isSelected);
      }
    }

    ctx.restore();
    ctx.restore();

    // Draw expanding rings
    for (const ring of this.rings) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
      ctx.strokeStyle = ring.color;
      ctx.globalAlpha = Math.max(0, ring.alpha);
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    // Draw cork & dream light particles
    for (const p of this.particles) {
      const alpha = 1 - p.life / p.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = p.color;
      if (p.isCork) {
        ctx.fillRect(p.x - p.size * 0.6, p.y - p.size * 0.45, p.size * 1.2, p.size * 0.9);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.4 + alpha * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawJarTile(
    ctx: CanvasRenderingContext2D,
    tile: JarTile,
    layout: { left: number; top: number; cell: number },
    elapsed: number,
    isSelected: boolean
  ): void {
    const def = DREAM_TOKEN_MAP[tile.kind];
    const cx = layout.left + (tile.x + 0.5) * layout.cell;
    const cy = layout.top + (tile.y + 0.5) * layout.cell;
    const jarW = layout.cell * 0.72;
    const jarH = layout.cell * 0.76;

    const popScale = tile.matching ? 1 + tile.popOut * 0.35 : isSelected ? 1.12 : 1;
    const alpha = tile.matching ? Math.max(0, 1 - tile.popOut) : 1;
    const bob = isSelected ? Math.sin(elapsed * 9) * 2.5 : Math.sin(elapsed * 2.2 + tile.wobble) * 1.0;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy + bob);
    ctx.scale(popScale, popScale);

    // Selection glow ring
    if (isSelected) {
      ctx.beginPath();
      ctx.arc(0, 0, layout.cell * 0.46, 0, Math.PI * 2);
      ctx.strokeStyle = '#fff0b2';
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }

    // Special rainbow shimmer for cottonDream jar
    if (tile.kind === 'cottonDream') {
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, jarW * 0.75);
      glow.addColorStop(0, 'rgba(255, 224, 240, 0.85)');
      glow.addColorStop(1, 'rgba(255, 180, 216, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, jarW * 0.75, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cork stopper on top of jar (lifts up when matching!)
    const corkLift = tile.matching ? tile.popOut * 14 : 0;
    ctx.fillStyle = '#c89262';
    this.roundRect(ctx, -jarW * 0.24, -jarH * 0.52 - corkLift, jarW * 0.48, jarH * 0.16, 3);
    ctx.fill();

    // Glass jar body
    const bodyGrad = ctx.createLinearGradient(-jarW * 0.4, -jarH * 0.35, jarW * 0.4, jarH * 0.45);
    bodyGrad.addColorStop(0, 'rgba(255, 255, 255, 0.32)');
    bodyGrad.addColorStop(0.35, def.cssColor);
    bodyGrad.addColorStop(1, 'rgba(24, 34, 62, 0.55)');

    this.roundRect(ctx, -jarW * 0.44, -jarH * 0.34, jarW * 0.88, jarH * 0.78, 10);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    ctx.strokeStyle = tile.kind === 'cottonDream' ? '#ffe8a8' : 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = tile.kind === 'cottonDream' ? 2.4 : 1.5;
    ctx.stroke();

    // Glass highlight reflection
    ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
    this.roundRect(ctx, -jarW * 0.32, -jarH * 0.24, jarW * 0.14, jarH * 0.48, 4);
    ctx.fill();

    // Dream icon inside the jar
    ctx.font = `${Math.round(layout.cell * 0.4)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.icon, 0, jarH * 0.06);

    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}
