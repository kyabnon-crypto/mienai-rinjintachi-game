import { VoxelWorld } from '../engine/VoxelWorld';

export interface StageNpcSpec {
  charId: string;
  name: string;
  role: string;
  pos: [number, number, number];
  wanderRadius: number;
  dialogues: string[];
  giftBlockId: number;
  giftCount: number;
}

export interface StageQuestSpec {
  id: string;
  title: string;
  type: 'orbs' | 'gather' | 'build' | 'talk';
  targetCount: number;
  targetBlockId?: number;
  rewardBlockId: number;
  rewardCount: number;
}

export interface StageDefinition {
  num: string;
  id: string;
  neighborName: string;
  title: string;
  description: string;
  questText: string;
  npcGreeting: string;
  skyColor: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  ambientColor: string;
  ambientIntensity: number;
  sunColor: string;
  sunIntensity: number;
  particleColor: string;
  particleMotion: 'rise' | 'fall' | 'float';
  recommendedBlocks: number[];
  spawn: [number, number, number];
  npcPos: [number, number, number];
  npcs: StageNpcSpec[];
  quests: StageQuestSpec[];
  orbs: Array<[number, number, number]>;
  generate: (world: VoxelWorld) => void;
}
