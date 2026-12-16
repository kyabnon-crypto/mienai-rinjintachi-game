import { BgmArrange } from '../audio/SoundManager';

const STORAGE_PREFIX = 'tokoyo_craft_v2_';

export interface StageQuestProgress {
  gather: number;
  build: number;
  talkedNpcs: string[];
  completedIds: string[];
}

export interface GlobalSaveData {
  lastStageId: string;
  playerCharId: string;
  arrange: BgmArrange;
  creativeMode: boolean;
  hotbar: number[];
  inventory: Record<number, number>;
  collectedOrbs: Record<string, number[]>;
  questProgress: Record<string, StageQuestProgress>;
  warmth: number;
  starPoints: number;
}

export class SaveManager {
  public loadGlobal(defaultData: GlobalSaveData): GlobalSaveData {
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}global`);
      if (!raw) return defaultData;
      const parsed = JSON.parse(raw) as Partial<GlobalSaveData>;
      return {
        ...defaultData,
        ...parsed,
        inventory: {
          ...defaultData.inventory,
          ...(parsed.inventory ?? {}),
        },
        collectedOrbs: {
          ...defaultData.collectedOrbs,
          ...(parsed.collectedOrbs ?? {}),
        },
        questProgress: {
          ...defaultData.questProgress,
          ...(parsed.questProgress ?? {}),
        },
      };
    } catch {
      return defaultData;
    }
  }

  public saveGlobal(data: GlobalSaveData): void {
    try {
      localStorage.setItem(`${STORAGE_PREFIX}global`, JSON.stringify(data));
    } catch {
      // ignore quota errors
    }
  }

  public loadStageDeltas(stageId: string): Array<[number, number]> {
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}stage_${stageId}`);
      if (!raw) return [];
      return JSON.parse(raw) as Array<[number, number]>;
    } catch {
      return [];
    }
  }

  public saveStageDeltas(stageId: string, deltas: Array<[number, number]>): void {
    try {
      if (deltas.length === 0) {
        localStorage.removeItem(`${STORAGE_PREFIX}stage_${stageId}`);
      } else {
        localStorage.setItem(`${STORAGE_PREFIX}stage_${stageId}`, JSON.stringify(deltas));
      }
    } catch {
      // ignore quota errors
    }
  }

  public resetStage(stageId: string): void {
    localStorage.removeItem(`${STORAGE_PREFIX}stage_${stageId}`);
  }

  public resetAll(): void {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(STORAGE_PREFIX)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  }
}
