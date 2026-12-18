import * as THREE from 'three';
import './style.css';
import { BgmArrange, SoundManager } from './audio/SoundManager';
import { BLOCK, getBlockDef, getPlaceableBlocks } from './blocks/BlockRegistry';
import { CRAFT_RECIPES, CraftRecipe } from './blocks/CraftRecipes';
import { ChunkMesher } from './engine/ChunkMesher';
import { InputManager } from './engine/InputManager';
import { PlayerPhysics } from './engine/Physics';
import { PlayerActor } from './engine/PlayerActor';
import { createSelectionHighlight, raycastVoxel, VoxelHit } from './engine/Raycaster';
import { GlobalSaveData, SaveManager, StageQuestProgress } from './engine/SaveManager';
import { ActiveNpc, StageEntities } from './engine/StageEntities';
import { TextureAtlas } from './engine/TextureAtlas';
import { VoxelWorld } from './engine/VoxelWorld';
import { getStageById, STAGES } from './stages/StageRegistry';
import { StageDefinition } from './stages/StageTypes';

type WorldEventType = 'none' | 'starfall' | 'golden' | 'mist';

class TokoyoCraftApp {
  private readonly canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly ambientLight = new THREE.AmbientLight(0xffffff, 0.8);
  private readonly sunLight = new THREE.DirectionalLight(0xffffff, 1.0);

  private readonly atlas = new TextureAtlas();
  private readonly world = new VoxelWorld();
  private readonly mesher: ChunkMesher;
  private readonly physics = new PlayerPhysics();
  private readonly player: PlayerActor;
  private readonly entities: StageEntities;
  private readonly sound: SoundManager;
  private readonly save = new SaveManager();
  private readonly highlight = createSelectionHighlight();
  private readonly input: InputManager;

  private state: GlobalSaveData;
  private currentStage: StageDefinition;
  private selectedSlot = 0;
  private currentHit: VoxelHit | null = null;
  private modalOpen = false;
  private dialogueNpc: ActiveNpc | null = null;
  private dialogueIndex = 0;
  private nearNpc: ActiveNpc | null = null;
  private photoMode = false;
  private started = false;
  private lastTime = performance.now();
  private toastTimer = 0;
  private saveDebounceTimer: number | null = null;

  // ダイナミックワールドイベント管理
  private activeEvent: WorldEventType = 'none';
  private eventTimer = 0;
  private nextAutoEventTimer = 50;
  private starSpawnAccum = 0;
  private warmthTickAccum = 0;

  constructor() {
    this.sound = new SoundManager(() => this.updateModeButtons());

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.PerspectiveCamera(
      68,
      window.innerWidth / window.innerHeight,
      0.1,
      180
    );

    this.scene.add(this.ambientLight);
    this.sunLight.position.set(62, 68, 52);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 160;
    const d = 48;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.scene.add(this.sunLight);

    this.mesher = new ChunkMesher(this.atlas);
    this.scene.add(this.mesher.group);
    this.scene.add(this.highlight);

    this.player = new PlayerActor(this.scene);
    this.entities = new StageEntities(this.scene);

    // 初期サバイバル所持品
    const starterInv: Record<number, number> = {
      [BLOCK.WARM_BRICK]: 16,
      [BLOCK.WOOD_PLANKS]: 16,
      [BLOCK.WOOD_LOG]: 8,
      [BLOCK.COBBLESTONE]: 12,
      [BLOCK.STONE]: 12,
      [BLOCK.GLASS]: 10,
      [BLOCK.LANTERN]: 6,
      [BLOCK.SNOW]: 10,
      [BLOCK.DREAM_FLOWER]: 6,
      [BLOCK.STAR_STONE]: 4,
      [BLOCK.GOLD_THREAD_LIGHT]: 4,
    };

    this.state = this.save.loadGlobal({
      lastStageId: STAGES[0].id,
      playerCharId: STAGES[0].id,
      arrange: 'dreamy',
      creativeMode: false, // サバイバル探索をデフォルトに！
      hotbar: [...STAGES[0].recommendedBlocks],
      inventory: starterInv,
      collectedOrbs: {},
      questProgress: {},
      warmth: 100,
      starPoints: 0,
    });
    this.sound.arrange = this.state.arrange;
    this.currentStage = getStageById(this.state.lastStageId);

    this.input = new InputManager(this.canvas, {
      onBreak: () => this.handleBreak(),
      onPlace: () => this.handlePlace(),
      onSelectSlot: (idx) => this.selectHotbarSlot(idx),
      onScrollSlot: (delta) => {
        const next = (this.selectedSlot + delta + 9) % 9;
        this.selectHotbarSlot(next);
      },
      onToggleFly: () => this.toggleFly(),
      onToggleCamera: () => this.toggleCamera(),
      onToggleMode: () => this.toggleCreativeMode(),
      onToggleMenu: () => this.toggleModal('stages'),
      onTogglePhoto: () => this.togglePhotoMode(),
      onInteract: () => this.handleInteractNpc(),
      onOpenCraft: () => this.toggleModal('craft'),
      onEscape: () => {
        if (this.modalOpen) this.closeModal();
        else if (this.dialogueNpc) this.closeDialogue();
      },
    });

    this.bindUI();
    window.addEventListener('resize', () => this.onResize());

    this.loadStage(this.currentStage.id, false);
    this.player.loadCharacter(this.state.playerCharId);
    this.renderHotbar();
    this.updateModeButtons();
    this.updateStatusHUD();

    this.animate();
  }

  private getStageProgress(stageId: string): StageQuestProgress {
    if (!this.state.questProgress[stageId]) {
      this.state.questProgress[stageId] = {
        gather: 0,
        build: 0,
        talkedNpcs: [],
        completedIds: [],
      };
    }
    return this.state.questProgress[stageId];
  }

  private addInventory(blockId: number, amount: number): void {
    this.state.inventory[blockId] = Math.max(0, (this.state.inventory[blockId] ?? 0) + amount);
  }

  private getInventoryCount(blockId: number): number {
    return this.state.inventory[blockId] ?? 0;
  }

  private async loadStage(stageId: string, playAudio = true): Promise<void> {
    if (this.currentStage) {
      this.save.saveStageDeltas(this.currentStage.id, this.world.exportDeltas());
    }

    const stage = getStageById(stageId);
    this.currentStage = stage;
    this.state.lastStageId = stage.id;
    this.state.hotbar = [...stage.recommendedBlocks];

    // 初めて訪れたステージのおすすめブロックを少し支給（サバイバルで即楽しめるように）
    for (const bid of stage.recommendedBlocks) {
      if (this.getInventoryCount(bid) < 6) {
        this.state.inventory[bid] = 6;
      }
    }
    this.save.saveGlobal(this.state);

    // BGMは必ず await の前（同期タイミング）で再生開始する！
    if (playAudio && this.started) {
      this.sound.playWarp();
      this.sound.playStageBgm(stage.id);
    }

    // イベントリセット＆環境適用
    this.activeEvent = 'none';
    this.eventTimer = 0;
    this.updateEventBanner();
    this.applyStageAtmosphere(stage);

    // 96x40x96 地形生成＋差分復元
    this.world.clear();
    stage.generate(this.world);
    const deltas = this.save.loadStageDeltas(stage.id);
    if (deltas.length > 0) {
      this.world.applyDeltas(deltas);
    }
    // 最初は一括メッシュ生成して即座に広大な景色を表示
    this.mesher.rebuildDirtyChunks(this.world, 999);

    this.physics.spawnAt(stage.spawn[0], stage.spawn[1], stage.spawn[2]);
    this.physics.flying = false;
    this.updateFlyUI();
    this.input.yaw = 0;
    this.input.pitch = -0.14;
    this.closeDialogue();

    const collected = this.state.collectedOrbs[stage.id] ?? [];
    await this.entities.setupStage(stage, collected, this.world);

    document.getElementById('hud-stage-num')!.textContent = stage.num;
    document.getElementById('hud-stage-title')!.textContent = stage.title;
    document.getElementById('hud-stage-sub')!.textContent = `${stage.neighborName}の世界 (96×96)`;
    this.updateQuestHUD();
    this.renderHotbar();
    this.updateModeButtons();
  }

  private applyStageAtmosphere(stage: StageDefinition): void {
    this.scene.background = new THREE.Color(stage.skyColor);
    this.scene.fog = new THREE.Fog(stage.fogColor, stage.fogNear, stage.fogFar);
    this.ambientLight.color.set(stage.ambientColor);
    this.ambientLight.intensity = stage.ambientIntensity;
    this.sunLight.color.set(stage.sunColor);
    this.sunLight.intensity = stage.sunIntensity;
  }

  private handleBreak(): void {
    if (this.modalOpen || this.dialogueNpc || !this.started || !this.currentHit) return;
    const [x, y, z] = this.currentHit.blockPos;
    if (y <= 0) {
      this.showToast('いちばん下の岩盤は掘れません');
      return;
    }
    const blockId = this.currentHit.blockId;
    const def = getBlockDef(blockId);
    if (this.world.setBlock(x, y, z, BLOCK.AIR)) {
      this.sound.playBlockSound(def.sound, false);
      const gain = this.activeEvent === 'golden' ? 2 : 1;
      this.addInventory(blockId, gain);
      const prog = this.getStageProgress(this.currentStage.id);
      prog.gather += 1;
      this.checkQuests();
      this.renderHotbar();
      this.scheduleSave();
    }
  }

  private handlePlace(): void {
    if (this.modalOpen || this.dialogueNpc || !this.started || !this.currentHit) return;
    const [px, py, pz] = this.currentHit.placePos;
    const blockId = this.state.hotbar[this.selectedSlot] ?? BLOCK.WARM_BRICK;
    const def = getBlockDef(blockId);

    if (!this.state.creativeMode && this.getInventoryCount(blockId) <= 0) {
      this.showToast(`「${def.name}」の在庫がありません（掘るかクラフト・創造モード切替）`);
      return;
    }

    if (def.solid && this.physics.overlapsBlock(px, py, pz)) {
      return;
    }
    if (this.world.setBlock(px, py, pz, blockId)) {
      this.sound.playBlockSound(def.sound, true);
      if (!this.state.creativeMode) {
        this.addInventory(blockId, -1);
      }
      const prog = this.getStageProgress(this.currentStage.id);
      prog.build += 1;
      this.checkQuests();
      this.renderHotbar();
      this.scheduleSave();
    }
  }

  private checkQuests(): void {
    const prog = this.getStageProgress(this.currentStage.id);
    const orbs = (this.state.collectedOrbs[this.currentStage.id] ?? []).length;

    let anyCompleted = false;
    for (const q of this.currentStage.quests) {
      if (prog.completedIds.includes(q.id)) continue;
      let val = 0;
      if (q.type === 'orbs') val = orbs;
      else if (q.type === 'gather') val = prog.gather;
      else if (q.type === 'build') val = prog.build;
      else if (q.type === 'talk') val = prog.talkedNpcs.length;

      if (val >= q.targetCount) {
        prog.completedIds.push(q.id);
        this.addInventory(q.rewardBlockId, q.rewardCount);
        this.state.starPoints += 10;
        anyCompleted = true;
        const rewardDef = getBlockDef(q.rewardBlockId);
        this.sound.playQuestClear();
        this.showToast(
          `🎉 クエスト達成！「${q.title}」報酬：${rewardDef.name}×${q.rewardCount} & ★+10`
        );
      }
    }

    if (anyCompleted) {
      this.save.saveGlobal(this.state);
      this.updateStatusHUD();
      this.renderHotbar();
    }
    this.updateQuestHUD();
  }

  private startWorldEvent(type: Exclude<WorldEventType, 'none'>): void {
    this.activeEvent = type;
    this.sound.playEventStart();

    if (type === 'starfall') {
      this.eventTimer = 26;
      this.starSpawnAccum = 0;
      this.showToast('🌠 流れ星シャワー発生！ 空から降る星くずを拾おう！');
    } else if (type === 'golden') {
      this.eventTimer = 26;
      this.scene.fog = new THREE.Fog('#f5c976', 24, 95);
      this.sunLight.color.set('#ffe58a');
      this.sunLight.intensity = 1.45;
      this.showToast('✨ 黄金のとき発生！ 移動・跳躍UP＆採集2倍！');
    } else if (type === 'mist') {
      this.eventTimer = 20;
      this.scene.fog = new THREE.Fog('#25304a', 6, 30);
      this.showToast('🌫️ 迷い霧が発生！ 隣人やランタンのそばでぬくもりを守ろう');
    }
    this.updateEventBanner();
  }

  private endWorldEvent(): void {
    const prev = this.activeEvent;
    this.activeEvent = 'none';
    this.eventTimer = 0;
    this.applyStageAtmosphere(this.currentStage);
    this.updateEventBanner();

    if (prev === 'mist') {
      this.state.starPoints += 5;
      this.addInventory(BLOCK.LANTERN, 2);
      this.save.saveGlobal(this.state);
      this.updateStatusHUD();
      this.showToast('☀ 迷い霧が晴れた！ ボーナス：しんちゅうランタン×2 & ★+5');
    } else if (prev !== 'none') {
      this.showToast('ふしぎなイベントが静かに終わりました');
    }
  }

  private updateEventBanner(): void {
    const el = document.getElementById('event-banner')!;
    const txt = document.getElementById('event-banner-text')!;
    if (this.activeEvent === 'none') {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    const sec = Math.ceil(this.eventTimer);
    if (this.activeEvent === 'starfall') {
      txt.textContent = `🌠 流れ星シャワー発生中！ (${sec}s)`;
    } else if (this.activeEvent === 'golden') {
      txt.textContent = `✨ 黄金のとき：採集2倍＆跳躍UP！ (${sec}s)`;
    } else {
      txt.textContent = `🌫️ 迷い霧の夜：灯りや隣人の近くへ！ (${sec}s)`;
    }
  }

  private handleInteractNpc(): void {
    if (!this.started || this.modalOpen) return;
    if (this.dialogueNpc) {
      this.closeDialogue();
      return;
    }
    const target = this.nearNpc ?? this.entities.getNearestTalkableNpc(this.physics.position);
    if (!target) return;

    this.dialogueNpc = target;
    this.dialogueIndex = 0;
    this.input.exitPointerLock();
    this.input.clearKeys();
    this.sound.playNpcTalk();

    // クエスト進捗（NPC会話）
    const prog = this.getStageProgress(this.currentStage.id);
    if (!prog.talkedNpcs.includes(target.spec.charId)) {
      prog.talkedNpcs.push(target.spec.charId);
      this.save.saveGlobal(this.state);
      this.checkQuests();
    }

    this.renderDialogue();
    document.getElementById('npc-dialogue')!.classList.remove('hidden');
    document.getElementById('npc-prompt')!.classList.add('hidden');
  }

  private renderDialogue(): void {
    if (!this.dialogueNpc) return;
    const spec = this.dialogueNpc.spec;
    (document.getElementById('dlg-avatar') as HTMLImageElement).src = `./assets/images/${spec.charId}_main.jpg`;
    document.getElementById('dlg-name')!.textContent = spec.name;
    document.getElementById('dlg-role')!.textContent = spec.role;
    document.getElementById('dlg-text')!.textContent =
      spec.dialogues[this.dialogueIndex % spec.dialogues.length];

    const giftBtn = document.getElementById('dlg-gift-btn') as HTMLButtonElement;
    const giftDef = getBlockDef(spec.giftBlockId);
    if (this.dialogueNpc.giftGiven) {
      giftBtn.disabled = true;
      giftBtn.textContent = '🎁 おすそ分け受取済み';
    } else {
      giftBtn.disabled = false;
      giftBtn.textContent = `🎁 ${giftDef.name}×${spec.giftCount} をもらう`;
    }
  }

  private closeDialogue(): void {
    this.dialogueNpc = null;
    document.getElementById('npc-dialogue')!.classList.add('hidden');
  }

  private canCraft(recipe: CraftRecipe): boolean {
    if (this.state.creativeMode) return true;
    return recipe.ingredients.every((ing) => this.getInventoryCount(ing.blockId) >= ing.count);
  }

  private executeCraft(recipe: CraftRecipe): void {
    if (!this.canCraft(recipe)) {
      this.showToast('素材が足りません！ブロックを掘って集めよう');
      return;
    }
    if (!this.state.creativeMode) {
      for (const ing of recipe.ingredients) {
        this.addInventory(ing.blockId, -ing.count);
      }
    }

    this.sound.playCraft();

    if (recipe.healWarmth) {
      this.state.warmth = Math.min(100, this.state.warmth + recipe.healWarmth);
      this.updateStatusHUD();
      this.showToast(`🍲「${recipe.name}」でぬくもりが全回復しました！`);
    }
    if (recipe.resultBlockId && recipe.resultCount) {
      this.addInventory(recipe.resultBlockId, recipe.resultCount);
      this.state.hotbar[this.selectedSlot] = recipe.resultBlockId;
      this.renderHotbar();
      this.showToast(`⚒「${recipe.name}」をクラフトしました！`);
    }
    if (recipe.triggerEvent) {
      this.closeModal();
      this.startWorldEvent(recipe.triggerEvent);
    }

    this.save.saveGlobal(this.state);
    if (this.modalOpen) this.renderCraftTab();
  }

  private scheduleSave(): void {
    if (this.saveDebounceTimer !== null) {
      window.clearTimeout(this.saveDebounceTimer);
    }
    this.saveDebounceTimer = window.setTimeout(() => {
      this.save.saveStageDeltas(this.currentStage.id, this.world.exportDeltas());
      this.save.saveGlobal(this.state);
      this.saveDebounceTimer = null;
    }, 450);
  }

  private updateFlyUI(): void {
    const flying = this.physics.flying;
    document.body.classList.toggle('is-flying', flying);
    const descBtn = document.getElementById('mob-btn-descend');
    if (descBtn) descBtn.classList.toggle('hidden', !flying);
    const jumpBtn = document.getElementById('mob-btn-jump');
    if (jumpBtn) jumpBtn.textContent = flying ? '上昇 ▲' : '跳ぶ';
    const flyBtn = document.getElementById('mob-btn-fly');
    if (flyBtn) flyBtn.textContent = flying ? '飛行 ON' : '飛行';
  }

  private returnToTop(): void {
    this.closeModal();
    this.closeDialogue();
    if (this.photoMode) this.togglePhotoMode();
    this.input.exitPointerLock();
    this.input.clearKeys();
    this.started = false;
    const playBtn = document.getElementById('btn-start-play');
    if (playBtn) playBtn.textContent = 'つづきから遊ぶ';
    document.getElementById('start-overlay')!.classList.remove('hidden');
  }

  private toggleFly(): void {
    if (!this.state.creativeMode) {
      this.showToast('飛行は「創造モード (M)」で使えます');
      return;
    }
    this.physics.flying = !this.physics.flying;
    this.updateFlyUI();
    this.showToast(
      this.physics.flying
        ? '飛行モード ON（上昇▲ / 下降▼ または Space / Shift）'
        : '飛行モード OFF'
    );
  }

  private toggleCamera(): void {
    const mode = this.player.toggleCameraMode();
    document.getElementById('hud-cam-label')!.textContent = mode === 'tps' ? '三人称' : '一人称';
    this.showToast(mode === 'tps' ? '三人称視点（キャラ表示）' : '一人称視点（建築向け）');
  }

  private toggleCreativeMode(): void {
    this.state.creativeMode = !this.state.creativeMode;
    if (!this.state.creativeMode) {
      this.physics.flying = false;
      this.updateFlyUI();
    } else {
      this.state.warmth = 100;
    }
    this.save.saveGlobal(this.state);
    this.updateModeButtons();
    this.updateStatusHUD();
    this.renderHotbar();
    this.showToast(
      this.state.creativeMode
        ? '創造モード：飛行ON・全ブロック無限に建築できます'
        : 'サバイバルモード：採集・クラフト・ぬくもり管理で冒険しよう'
    );
  }

  private togglePhotoMode(): void {
    if (this.modalOpen) return;
    this.photoMode = !this.photoMode;
    document.body.classList.toggle('photo-mode', this.photoMode);
    document.getElementById('btn-exit-photo')!.classList.toggle('hidden', !this.photoMode);
  }

  private updateModeButtons(): void {
    document.getElementById('hud-mode-label')!.textContent = this.state.creativeMode
      ? '創造モード'
      : 'サバイバル';
    const bgmLabel = !this.sound.bgmEnabled
      ? '♪ BGM OFF'
      : this.sound.isPlayingBgm
      ? '♪ BGM 再生中'
      : '♪ BGM 押して再生';
    document.getElementById('hud-bgm-label')!.textContent = bgmLabel;
  }

  private updateStatusHUD(): void {
    const w = Math.max(0, Math.min(100, Math.round(this.state.warmth)));
    document.getElementById('hud-warmth-fill')!.style.width = `${w}%`;
    document.getElementById('hud-warmth-val')!.textContent = `${w}`;
    document.getElementById('hud-star-points')!.textContent = `${this.state.starPoints}`;
  }

  private updateQuestHUD(): void {
    const prog = this.getStageProgress(this.currentStage.id);
    const orbs = (this.state.collectedOrbs[this.currentStage.id] ?? []).length;
    const totalQuests = this.currentStage.quests.length;
    const doneCount = prog.completedIds.length;

    const nextQ = this.currentStage.quests.find((q) => !prog.completedIds.includes(q.id));
    let text = `✦ 全クエスト達成！ (${doneCount}/${totalQuests})`;
    if (nextQ) {
      let cur = 0;
      if (nextQ.type === 'orbs') cur = orbs;
      else if (nextQ.type === 'gather') cur = prog.gather;
      else if (nextQ.type === 'build') cur = prog.build;
      else if (nextQ.type === 'talk') cur = prog.talkedNpcs.length;
      text = `${nextQ.title} (${Math.min(cur, nextQ.targetCount)}/${nextQ.targetCount}) [${doneCount}/${totalQuests}]`;
    }
    document.getElementById('hud-quest-text')!.textContent = text;
  }

  private selectHotbarSlot(index: number): void {
    this.selectedSlot = Math.max(0, Math.min(8, index));
    this.renderHotbar();
  }

  private renderHotbar(): void {
    const bar = document.getElementById('hotbar')!;
    bar.innerHTML = '';
    this.state.hotbar.slice(0, 9).forEach((blockId, idx) => {
      const def = getBlockDef(blockId);
      const count = this.getInventoryCount(blockId);
      const isEmpty = !this.state.creativeMode && count <= 0;
      const slot = document.createElement('button');
      slot.className = `hotbar-slot${idx === this.selectedSlot ? ' active' : ''}${isEmpty ? ' empty' : ''}`;
      slot.title = def.name;
      const countLabel = this.state.creativeMode ? '∞' : `${count}`;
      slot.innerHTML = `
        <span class="slot-key">${idx + 1}</span>
        <img src="${this.atlas.getIconDataURL(def)}" alt="${def.name}" />
        <span class="slot-count">${countLabel}</span>
      `;
      slot.addEventListener('click', () => this.selectHotbarSlot(idx));
      bar.appendChild(slot);
    });
    const cur = getBlockDef(this.state.hotbar[this.selectedSlot] ?? BLOCK.WARM_BRICK);
    const curCount = this.state.creativeMode ? '∞' : `${this.getInventoryCount(cur.id)}個`;
    document.getElementById('selected-block-name')!.textContent = `${cur.name}（${curCount}）`;
  }

  private showToast(msg: string): void {
    const el = document.getElementById('toast')!;
    el.textContent = msg;
    el.classList.remove('hidden');
    this.toastTimer = 3.2;
  }

  private openModal(
    tab: 'stages' | 'quests' | 'craft' | 'blocks' | 'characters' | 'settings' = 'stages'
  ): void {
    this.closeDialogue();
    this.modalOpen = true;
    this.input.exitPointerLock();
    this.input.clearKeys();
    document.getElementById('modal-overlay')!.classList.remove('hidden');
    this.switchModalTab(tab);
  }

  private closeModal(): void {
    this.modalOpen = false;
    document.getElementById('modal-overlay')!.classList.add('hidden');
  }

  private toggleModal(
    tab: 'stages' | 'quests' | 'craft' | 'blocks' | 'characters' | 'settings'
  ): void {
    if (!this.started) return;
    if (this.modalOpen) this.closeModal();
    else this.openModal(tab);
  }

  private switchModalTab(tab: string): void {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.tab === tab);
    });
    document.querySelectorAll('.tab-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.id === `tab-${tab}`);
    });

    if (tab === 'stages') this.renderStagesTab();
    else if (tab === 'quests') this.renderQuestsTab();
    else if (tab === 'craft') this.renderCraftTab();
    else if (tab === 'blocks') this.renderBlocksTab();
    else if (tab === 'characters') this.renderCharactersTab();
    else if (tab === 'settings') this.renderSettingsTab();
  }

  private renderStagesTab(): void {
    const pane = document.getElementById('tab-stages')!;
    const grid = document.createElement('div');
    grid.className = 'stage-grid';

    for (const st of STAGES) {
      const orbs = (this.state.collectedOrbs[st.id] ?? []).length;
      const doneQ = this.getStageProgress(st.id).completedIds.length;
      const card = document.createElement('div');
      card.className = `stage-card${st.id === this.currentStage.id ? ' current' : ''}`;
      card.innerHTML = `
        <img class="stage-thumb" src="./assets/images/${st.id}_main.jpg" alt="${st.neighborName}" loading="lazy" />
        <div class="stage-card-body">
          <div class="stage-card-top">
            <span>STAGE ${st.num} ・ ${st.neighborName}</span>
            <span>✦ ${orbs}/${st.orbs.length} ・ Q ${doneQ}/${st.quests.length}</span>
          </div>
          <div class="stage-card-name">${st.title}</div>
          <div class="stage-card-desc">${st.description}</div>
        </div>
      `;
      card.addEventListener('click', () => {
        this.closeModal();
        this.started = true;
        document.getElementById('start-overlay')!.classList.add('hidden');
        this.loadStage(st.id, true);
        this.showToast(`STAGE ${st.num}「${st.title}」へ移動しました`);
      });
      grid.appendChild(card);
    }

    pane.innerHTML = '';
    pane.appendChild(grid);
  }

  private renderQuestsTab(): void {
    const pane = document.getElementById('tab-quests')!;
    const prog = this.getStageProgress(this.currentStage.id);
    const orbs = (this.state.collectedOrbs[this.currentStage.id] ?? []).length;

    const list = document.createElement('div');
    list.className = 'quest-list';

    for (const q of this.currentStage.quests) {
      const done = prog.completedIds.includes(q.id);
      let cur = 0;
      if (q.type === 'orbs') cur = orbs;
      else if (q.type === 'gather') cur = prog.gather;
      else if (q.type === 'build') cur = prog.build;
      else if (q.type === 'talk') cur = prog.talkedNpcs.length;

      const rewardDef = getBlockDef(q.rewardBlockId);
      const card = document.createElement('div');
      card.className = `quest-card${done ? ' done' : ''}`;
      card.innerHTML = `
        <div>
          <div class="quest-card-title">${done ? '✓ ' : '✦ '}${q.title}</div>
          <div class="quest-card-sub">報酬：${rewardDef.name} ×${q.rewardCount} ＆ ★+10</div>
        </div>
        <div class="quest-badge">${done ? 'クリア済' : `${Math.min(cur, q.targetCount)} / ${q.targetCount}`}</div>
      `;
      list.appendChild(card);
    }

    pane.innerHTML = `<p style="margin:0 0 12px;font-size:12.5px;color:rgba(255,255,255,0.75)">STAGE ${this.currentStage.num}「${this.currentStage.title}」のクエスト一覧（この世界のNPCは3人います）</p>`;
    pane.appendChild(list);
  }

  private renderCraftTab(): void {
    const pane = document.getElementById('tab-craft')!;
    const grid = document.createElement('div');
    grid.className = 'craft-grid';

    for (const r of CRAFT_RECIPES) {
      const ok = this.canCraft(r);
      const iconDef = getBlockDef(r.resultBlockId ?? BLOCK.LANTERN);
      const ingText = r.ingredients
        .map((ing) => {
          const d = getBlockDef(ing.blockId);
          const have = this.state.creativeMode ? '∞' : this.getInventoryCount(ing.blockId);
          return `${d.name} ${have}/${ing.count}`;
        })
        .join(' ＋ ');

      const card = document.createElement('div');
      card.className = 'craft-card';
      card.innerHTML = `
        <div class="craft-head">
          <img src="${this.atlas.getIconDataURL(iconDef)}" alt="${r.name}" />
          <div>
            <div class="craft-title">${r.name}</div>
            <div class="craft-desc">${r.description}</div>
          </div>
        </div>
        <div class="craft-ing">必要素材：${ingText}</div>
      `;
      const btn = document.createElement('button');
      btn.className = `hud-btn${ok ? ' accent' : ''}`;
      btn.textContent = r.triggerEvent ? 'クラフトして発動！' : 'クラフトする';
      btn.disabled = !ok;
      btn.addEventListener('click', () => this.executeCraft(r));
      card.appendChild(btn);
      grid.appendChild(card);
    }

    pane.innerHTML = '';
    pane.appendChild(grid);
  }

  private renderBlocksTab(): void {
    const pane = document.getElementById('tab-blocks')!;
    pane.innerHTML =
      '<p style="margin:0 0 12px;font-size:12.5px;color:rgba(255,255,255,0.75)">クリックすると現在選択中のホットバースロットにセットされます。</p>';
    const grid = document.createElement('div');
    grid.className = 'block-grid';

    for (const def of getPlaceableBlocks()) {
      const count = this.state.creativeMode ? '∞' : `${this.getInventoryCount(def.id)}個`;
      const item = document.createElement('div');
      item.className = 'block-item';
      item.innerHTML = `
        <img src="${this.atlas.getIconDataURL(def)}" alt="${def.name}" />
        <div class="block-item-name">${def.name}</div>
        <div class="block-item-tag">${def.stageTag ?? 'きほん'} ・ ${count}</div>
      `;
      item.addEventListener('click', () => {
        this.state.hotbar[this.selectedSlot] = def.id;
        this.save.saveGlobal(this.state);
        this.renderHotbar();
        this.showToast(`「${def.name}」をスロット ${this.selectedSlot + 1} にセットしました`);
      });
      grid.appendChild(item);
    }
    pane.appendChild(grid);
  }

  private renderCharactersTab(): void {
    const pane = document.getElementById('tab-characters')!;
    const grid = document.createElement('div');
    grid.className = 'char-grid';

    for (const st of STAGES) {
      const card = document.createElement('div');
      card.className = `char-card${st.id === this.state.playerCharId ? ' active' : ''}`;
      card.innerHTML = `
        <img src="./assets/images/${st.id}_main.jpg" alt="${st.neighborName}" />
        <div class="char-card-name">${st.num}. ${st.neighborName}</div>
      `;
      card.addEventListener('click', () => {
        this.state.playerCharId = st.id;
        this.save.saveGlobal(this.state);
        this.player.loadCharacter(st.id);
        this.renderCharactersTab();
        this.showToast(`操作キャラを「${st.neighborName}」に変更しました`);
      });
      grid.appendChild(card);
    }

    pane.innerHTML = '';
    pane.appendChild(grid);
  }

  private renderSettingsTab(): void {
    const pane = document.getElementById('tab-settings')!;
    const arranges: Array<{ id: BgmArrange; label: string }> = [
      { id: 'dreamy', label: 'Dreamy Ver.' },
      { id: 'normal', label: '通常版' },
      { id: 'instrumental', label: 'Instrumental' },
    ];

    pane.innerHTML = `
      <div class="settings-box">
        <div class="setting-row">
          <div>
            <strong>公式BGMアレンジ切替</strong>
            <div style="font-size:12px;color:rgba(255,255,255,0.68)">各ステージごとに3つの公式アレンジを楽しめます</div>
          </div>
          <div class="setting-group" id="arrange-group"></div>
        </div>

        <div class="setting-row">
          <div>
            <strong>ふしぎイベントを今すぐ発生させる</strong>
            <div style="font-size:12px;color:rgba(255,255,255,0.68)">自然発生を待たずにイベントを体験できます</div>
          </div>
          <div class="setting-group">
            <button class="hud-btn accent" id="btn-ev-star">🌠 流れ星シャワー</button>
            <button class="hud-btn accent" id="btn-ev-gold">✨ 黄金のとき</button>
            <button class="hud-btn" id="btn-ev-mist">🌫️ 迷い霧</button>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <strong>このステージの建築をリセット</strong>
            <div style="font-size:12px;color:rgba(255,255,255,0.68)">「${this.currentStage.title}」の地形を初期状態に戻します</div>
          </div>
          <button class="danger-btn" id="btn-reset-stage">このステージを初期化</button>
        </div>

        <div class="setting-row">
          <div>
            <strong>全セーブデータをリセット</strong>
            <div style="font-size:12px;color:rgba(255,255,255,0.68)">全13ステージの建築・オーブ・クエスト記録を消去します</div>
          </div>
          <button class="danger-btn" id="btn-reset-all">すべて初期化</button>
        </div>
      </div>
    `;

    const arrGroup = pane.querySelector('#arrange-group')!;
    for (const a of arranges) {
      const b = document.createElement('button');
      b.className = `hud-btn${this.state.arrange === a.id ? ' accent' : ''}`;
      b.textContent = a.label;
      b.addEventListener('click', () => {
        this.state.arrange = a.id;
        this.save.saveGlobal(this.state);
        this.sound.setArrange(a.id);
        this.renderSettingsTab();
        this.showToast(`BGMアレンジを「${a.label}」に変更しました`);
      });
      arrGroup.appendChild(b);
    }

    pane.querySelector('#btn-ev-star')?.addEventListener('click', () => {
      this.closeModal();
      this.startWorldEvent('starfall');
    });
    pane.querySelector('#btn-ev-gold')?.addEventListener('click', () => {
      this.closeModal();
      this.startWorldEvent('golden');
    });
    pane.querySelector('#btn-ev-mist')?.addEventListener('click', () => {
      this.closeModal();
      this.startWorldEvent('mist');
    });

    pane.querySelector('#btn-reset-stage')?.addEventListener('click', () => {
      this.save.resetStage(this.currentStage.id);
      this.loadStage(this.currentStage.id, false);
      this.closeModal();
      this.showToast(`「${this.currentStage.title}」を初期状態に戻しました`);
    });

    pane.querySelector('#btn-reset-all')?.addEventListener('click', () => {
      this.save.resetAll();
      this.state.collectedOrbs = {};
      this.state.questProgress = {};
      this.state.starPoints = 0;
      this.state.warmth = 100;
      this.loadStage(this.currentStage.id, false);
      this.closeModal();
      this.updateStatusHUD();
      this.showToast('すべてのセーブデータを初期化しました');
    });
  }

  private bindUI(): void {
    document.getElementById('btn-start-play')?.addEventListener('click', () => {
      this.started = true;
      document.getElementById('start-overlay')!.classList.add('hidden');
      this.sound.playStageBgm(this.currentStage.id, true);
      this.showToast('常世町へようこそ！ 画面クリックで視点操作・Fキーで隣人と話せます');
    });

    document.getElementById('btn-start-stages')?.addEventListener('click', () => {
      this.started = true;
      document.getElementById('start-overlay')!.classList.add('hidden');
      this.sound.playStageBgm(this.currentStage.id, false);
      this.openModal('stages');
    });

    document.getElementById('stage-badge')?.addEventListener('click', () => this.openModal('stages'));
    document.getElementById('quest-pill')?.addEventListener('click', () => this.openModal('quests'));
    document.getElementById('btn-craft')?.addEventListener('click', () => this.openModal('craft'));
    document.getElementById('btn-menu')?.addEventListener('click', () => this.openModal('stages'));
    document.getElementById('btn-mode')?.addEventListener('click', () => this.toggleCreativeMode());
    document.getElementById('btn-camera')?.addEventListener('click', () => this.toggleCamera());
    document.getElementById('btn-photo')?.addEventListener('click', () => this.togglePhotoMode());
    document.getElementById('btn-exit-photo')?.addEventListener('click', () => this.togglePhotoMode());
    document.getElementById('btn-top')?.addEventListener('click', () => this.returnToTop());
    document.getElementById('npc-prompt')?.addEventListener('click', () => this.handleInteractNpc());

    document.getElementById('dlg-next-btn')?.addEventListener('click', () => {
      if (!this.dialogueNpc) return;
      this.dialogueIndex++;
      this.sound.playNpcTalk();
      this.renderDialogue();
    });
    document.getElementById('dlg-gift-btn')?.addEventListener('click', () => {
      if (!this.dialogueNpc || this.dialogueNpc.giftGiven) return;
      this.dialogueNpc.giftGiven = true;
      const spec = this.dialogueNpc.spec;
      this.addInventory(spec.giftBlockId, spec.giftCount);
      this.state.warmth = Math.min(100, this.state.warmth + 30);
      this.save.saveGlobal(this.state);
      this.sound.playOrbCollect();
      this.updateStatusHUD();
      this.renderHotbar();
      this.renderDialogue();
      const def = getBlockDef(spec.giftBlockId);
      this.showToast(`🎁 ${spec.name}から「${def.name}×${spec.giftCount}」とぬくもりをもらった！`);
    });
    document.getElementById('dlg-close-btn')?.addEventListener('click', () => this.closeDialogue());

    document.getElementById('btn-bgm')?.addEventListener('click', () => {
      this.sound.toggleBgm();
      this.updateModeButtons();
    });

    document.getElementById('btn-modal-close')?.addEventListener('click', () => this.closeModal());
    document.getElementById('modal-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.closeModal();
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = (btn as HTMLElement).dataset.tab;
        if (tab) this.switchModalTab(tab);
      });
    });
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);

    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        document.getElementById('toast')!.classList.add('hidden');
      }
    }

    const canControl = this.started && !this.modalOpen && !this.dialogueNpc;
    if (canControl) {
      const moveInput = this.input.getMoveInput();
      const speedMul = this.activeEvent === 'golden' ? 1.35 : 1.0;
      const jumpMul = this.activeEvent === 'golden' ? 1.25 : 1.0;
      const fallDmg = this.physics.update(dt, this.input.yaw, moveInput, this.world, speedMul, jumpMul);

      if (fallDmg > 0 && !this.state.creativeMode) {
        this.state.warmth = Math.max(5, this.state.warmth - fallDmg);
        this.sound.playHurt();
        this.updateStatusHUD();
        this.showToast(`高所からの着地でぬくもりが -${fallDmg} 減った！`);
      }
    } else if (!this.started) {
      this.input.yaw += dt * 0.12;
    }

    this.player.update(
      dt,
      this.physics,
      this.input.yaw,
      this.input.pitch,
      this.camera,
      this.world
    );

    // 1フレーム最大6チャンクずつスムーズに再構築
    this.mesher.rebuildDirtyChunks(this.world, 6);

    // レイキャスト＆ターゲット枠更新
    if (canControl) {
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this.currentHit = raycastVoxel(this.world, this.camera.position, dir, 10.0);
      if (this.currentHit) {
        const [bx, by, bz] = this.currentHit.blockPos;
        this.highlight.position.set(bx + 0.5, by + 0.5, bz + 0.5);
        this.highlight.visible = true;
      } else {
        this.highlight.visible = false;
      }
    } else {
      this.highlight.visible = false;
    }

    // ステージエンティティ（3体の徘徊NPC・5個のオーブ・流れ星ドロップ・パーティクル）更新
    const { nearNpc, nearWarmth } = this.entities.update(
      dt,
      this.physics.position,
      this.world,
      (orbIdx) => {
        const list = this.state.collectedOrbs[this.currentStage.id] ?? [];
        if (!list.includes(orbIdx)) {
          list.push(orbIdx);
          this.state.collectedOrbs[this.currentStage.id] = list;
          this.state.starPoints += 5;
          this.state.warmth = Math.min(100, this.state.warmth + 20);
          this.save.saveGlobal(this.state);
          this.sound.playOrbCollect();
          this.updateStatusHUD();
          this.checkQuests();
          this.showToast(
            `✦ 記憶のオーブを発見！ (${list.length}/${this.currentStage.orbs.length}) ★+5`
          );
        }
      },
      () => {
        this.addInventory(BLOCK.STAR_STONE, 2);
        this.state.starPoints += 3;
        this.state.warmth = Math.min(100, this.state.warmth + 15);
        this.save.saveGlobal(this.state);
        this.sound.playOrbCollect();
        this.updateStatusHUD();
        this.renderHotbar();
        this.showToast('🌠 流れ星のかけらを拾った！ ほしくずブロック×2 & ★+3');
      }
    );

    // NPC会話プロンプト表示制御
    this.nearNpc = nearNpc;
    const promptEl = document.getElementById('npc-prompt')!;
    if (canControl && nearNpc) {
      document.getElementById('npc-prompt-text')!.textContent = `${nearNpc.spec.name}と話す`;
      promptEl.classList.remove('hidden');
    } else {
      promptEl.classList.add('hidden');
    }

    // ダイナミックイベント＆サバイバルぬくもり更新
    if (this.started) {
      if (this.activeEvent !== 'none') {
        this.eventTimer -= dt;
        this.updateEventBanner();

        if (this.activeEvent === 'starfall') {
          this.starSpawnAccum += dt;
          if (this.starSpawnAccum >= 2.2) {
            this.starSpawnAccum = 0;
            this.entities.spawnStarfallDrop(this.physics.position, this.world);
          }
        }
        if (this.eventTimer <= 0) {
          this.endWorldEvent();
        }
      } else {
        this.nextAutoEventTimer -= dt;
        if (this.nextAutoEventTimer <= 0) {
          this.nextAutoEventTimer = 65 + Math.random() * 25;
          const pool: Array<Exclude<WorldEventType, 'none'>> = ['starfall', 'golden', 'mist'];
          const pick = pool[Math.floor(Math.random() * pool.length)];
          this.startWorldEvent(pick);
        }
      }

      // サバイバルぬくもり増減（NPCの近くならぽかぽか回復、迷い霧の中なら少しずつ減少）
      if (!this.state.creativeMode) {
        this.warmthTickAccum += dt;
        if (this.warmthTickAccum >= 1.0) {
          this.warmthTickAccum = 0;
          if (nearWarmth) {
            if (this.state.warmth < 100) {
              this.state.warmth = Math.min(100, this.state.warmth + 5);
              this.updateStatusHUD();
            }
          } else if (this.activeEvent === 'mist') {
            this.state.warmth = Math.max(10, this.state.warmth - 2);
            this.updateStatusHUD();
          }
        }
      }
    }

    const coordsEl = document.getElementById('hud-coords');
    if (coordsEl) {
      coordsEl.textContent = `X:${Math.floor(this.physics.position.x)} Y:${Math.floor(this.physics.position.y)} Z:${Math.floor(this.physics.position.z)}`;
    }

    this.renderer.render(this.scene, this.camera);
  };
}

new TokoyoCraftApp();
