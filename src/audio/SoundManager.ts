import { SoundCategory } from '../blocks/BlockRegistry';

export type BgmArrange = 'dreamy' | 'normal' | 'instrumental';

export class SoundManager {
  private readonly bgmAudio: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private bgmGain: GainNode | null = null;
  private bufferSource: AudioBufferSourceNode | null = null;
  private synthTimer: number | null = null;
  private readonly bufferCache = new Map<string, AudioBuffer>();

  public bgmEnabled = true;
  public bgmVolume = 0.48;
  public seEnabled = true;
  public arrange: BgmArrange = 'dreamy';
  public isPlayingBgm = false;
  private currentStageId = '';
  private currentUrl = '';
  private playToken = 0;
  private onStateChange?: () => void;

  constructor(onStateChange?: () => void) {
    this.onStateChange = onStateChange;
    this.bgmAudio = new Audio();
    this.bgmAudio.loop = true;
    this.bgmAudio.preload = 'auto';
    this.bgmAudio.volume = this.bgmVolume;

    this.bgmAudio.addEventListener('playing', () => {
      this.isPlayingBgm = true;
      this.onStateChange?.();
    });
    this.bgmAudio.addEventListener('pause', () => {
      if (!this.bufferSource && this.synthTimer === null) {
        this.isPlayingBgm = false;
        this.onStateChange?.();
      }
    });

    // ブラウザの自動再生制限で止まっていた場合、最初のユーザー操作で確実に鳴らす
    const unlock = () => {
      this.ensureAudioContext();
      if (this.bgmEnabled && this.currentStageId && !this.isPlayingBgm) {
        this.playStageBgm(this.currentStageId, false);
      }
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  private ensureAudioContext(): AudioContext | null {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
        this.bgmGain = this.ctx.createGain();
        this.bgmGain.gain.value = this.bgmVolume;
        this.bgmGain.connect(this.ctx.destination);
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private stopAllBgmSources(): void {
    this.bgmAudio.pause();
    if (this.bufferSource) {
      try {
        this.bufferSource.stop();
        this.bufferSource.disconnect();
      } catch {
        // ignore
      }
      this.bufferSource = null;
    }
    if (this.synthTimer !== null) {
      window.clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
    this.isPlayingBgm = false;
  }

  /** ユーザージェスチャー内で同期的に呼ぶこと */
  public playStageBgm(stageId: string, forceRestart = false): void {
    this.currentStageId = stageId;
    const nextUrl = `./assets/audio/${stageId}_${this.arrange}.mp3`;

    if (!this.bgmEnabled) {
      this.stopAllBgmSources();
      this.onStateChange?.();
      return;
    }

    if (!forceRestart && this.currentUrl === nextUrl && this.isPlayingBgm) {
      return;
    }

    const token = ++this.playToken;
    this.stopAllBgmSources();
    this.currentUrl = nextUrl;

    // 1. まず標準 HTMLAudioElement で再生を試みる
    this.bgmAudio.src = nextUrl;
    this.bgmAudio.currentTime = 0;
    this.bgmAudio.volume = this.bgmVolume;

    const p = this.bgmAudio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (token !== this.playToken || !this.bgmEnabled) return;
        // 2. HTMLAudioElement が失敗した場合、fetch + WebAudio API で再生を試みる
        this.playViaWebAudioFallback(nextUrl, token);
      });
    }
  }

  private async playViaWebAudioFallback(url: string, token: number): Promise<void> {
    const ctx = this.ensureAudioContext();
    if (!ctx || !this.bgmGain) return;

    try {
      let buf = this.bufferCache.get(url);
      if (!buf) {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arr = await res.arrayBuffer();
        buf = await ctx.decodeAudioData(arr);
        this.bufferCache.set(url, buf);
      }
      if (token !== this.playToken || !this.bgmEnabled) return;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(this.bgmGain);
      src.start(0);
      this.bufferSource = src;
      this.isPlayingBgm = true;
      this.onStateChange?.();
    } catch {
      if (token !== this.playToken || !this.bgmEnabled) return;
      // 3. ネットワーク/プロキシ制限時でも優しいオルゴール風BGMを鳴らす
      this.startMusicBoxFallback(ctx);
    }
  }

  private startMusicBoxFallback(ctx: AudioContext): void {
    const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];
    let step = 0;
    const playNote = () => {
      if (!this.bgmEnabled || !this.bgmGain) return;
      const now = ctx.currentTime;
      const freq = scale[(step * 3 + (step % 2)) % scale.length];
      step++;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.08 * this.bgmVolume, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.85);
      osc.connect(gain);
      gain.connect(this.bgmGain);
      osc.start(now);
      osc.stop(now + 0.9);
    };
    playNote();
    this.synthTimer = window.setInterval(playNote, 620);
    this.isPlayingBgm = true;
    this.onStateChange?.();
  }

  public toggleBgm(): boolean {
    if (this.bgmEnabled && !this.isPlayingBgm && this.currentStageId) {
      this.playStageBgm(this.currentStageId, true);
      return true;
    }
    this.bgmEnabled = !this.bgmEnabled;
    if (!this.bgmEnabled) {
      this.stopAllBgmSources();
    } else if (this.currentStageId) {
      this.playStageBgm(this.currentStageId, true);
    }
    this.onStateChange?.();
    return this.bgmEnabled;
  }

  public setArrange(arrange: BgmArrange): void {
    this.arrange = arrange;
    if (this.bgmEnabled && this.currentStageId) {
      this.playStageBgm(this.currentStageId, true);
    }
  }

  public setBgmVolume(vol: number): void {
    this.bgmVolume = Math.max(0, Math.min(1, vol));
    this.bgmAudio.volume = this.bgmVolume;
    if (this.bgmGain) {
      this.bgmGain.gain.value = this.bgmVolume;
    }
  }

  public playBlockSound(category: SoundCategory, isPlace: boolean): void {
    if (!this.seEnabled) return;
    const ctx = this.ensureAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    const baseFreqMap: Record<SoundCategory, number> = {
      stone: 165,
      wood: 230,
      glass: 620,
      snow: 320,
      metal: 420,
      soft: 280,
    };

    const base = baseFreqMap[category] * (0.9 + Math.random() * 0.2);
    osc.type = category === 'glass' || category === 'metal' ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isPlace ? base * 1.15 : base * 0.85, now);
    osc.frequency.exponentialRampToValueAtTime(
      isPlace ? base * 1.45 : Math.max(60, base * 0.5),
      now + 0.08
    );

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  public playOrbCollect(): void {
    this.playArpeggio([523.25, 659.25, 783.99, 1046.5], 0.06, 0.22, 'triangle', 0.12);
  }

  public playQuestClear(): void {
    this.playArpeggio([523.25, 659.25, 783.99, 987.77, 1046.5, 1318.5], 0.07, 0.3, 'triangle', 0.14);
  }

  public playCraft(): void {
    this.playArpeggio([392.0, 523.25, 659.25], 0.055, 0.18, 'sine', 0.13);
  }

  public playNpcTalk(): void {
    this.playArpeggio([440, 554.37], 0.05, 0.12, 'sine', 0.09);
  }

  public playEventStart(): void {
    this.playArpeggio([329.63, 440, 554.37, 659.25, 880], 0.08, 0.35, 'triangle', 0.12);
  }

  public playHurt(): void {
    if (!this.seEnabled) return;
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.18);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playWarp(): void {
    if (!this.seEnabled) return;
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.25);
    gain.gain.setValueAtTime(0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.29);
  }

  private playArpeggio(
    notes: number[],
    step: number,
    dur: number,
    type: OscillatorType,
    vol: number
  ): void {
    if (!this.seEnabled) return;
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    notes.forEach((freq, i) => {
      const now = ctx.currentTime + i * step;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    });
  }
}
