export type TexturePattern =
  | 'solid'
  | 'brick'
  | 'wood'
  | 'planks'
  | 'stone'
  | 'cobble'
  | 'grass_top'
  | 'grass_side'
  | 'snow_top'
  | 'snow_side'
  | 'glass'
  | 'water'
  | 'lantern'
  | 'crystal'
  | 'gear'
  | 'bookshelf'
  | 'rail'
  | 'tile'
  | 'copper'
  | 'cloud'
  | 'roof'
  | 'chalkboard'
  | 'letter'
  | 'flower'
  | 'vending'
  | 'starstone'
  | 'tatami'
  | 'marble'
  | 'iron_frame'
  | 'gold_pillar';

export type SoundCategory = 'stone' | 'wood' | 'glass' | 'snow' | 'metal' | 'soft';

export interface BlockDef {
  id: number;
  key: string;
  name: string;
  stageTag?: string;
  color: string;
  accentColor: string;
  topColor?: string;
  topPattern?: TexturePattern;
  sidePattern: TexturePattern;
  bottomPattern?: TexturePattern;
  transparent?: boolean;
  liquid?: boolean;
  solid: boolean;
  emissive?: boolean;
  emissiveColor?: string;
  sound: SoundCategory;
}

export const BLOCK = {
  AIR: 0,
  // 汎用・基本ブロック
  GRASS: 1,
  DIRT: 2,
  STONE: 3,
  COBBLESTONE: 4,
  WOOD_LOG: 5,
  WOOD_PLANKS: 6,
  LEAVES: 7,
  WATER: 8,
  GLASS: 9,
  LANTERN: 10,

  // 01 ススノミ（換気口の奥の台所）
  WARM_BRICK: 11,
  COPPER_BLOCK: 12,
  STEAM_LIGHT: 13,

  // 02 カゲミチ（おわりの駅）
  STATION_TILE: 14,
  RAIL_BLOCK: 15,
  FOG_GLASS: 16,

  // 03 トキツギ（押し入れの時計工房）
  BRASS_GEAR: 17,
  TATAMI: 18,
  GOLD_THREAD_LIGHT: 19,

  // 04 ワスレダマ（街灯の下の夜道）
  NIGHT_COBBLE: 20,
  PUDDLE_WATER: 21,
  STREET_LAMP: 22,

  // 05 ヌクモリ（真冬の自販機裏と公園）
  SNOW: 23,
  ICE: 24,
  VENDING_LIGHT: 25,

  // 06 ヘンジロウ（赤いポストの書斎）
  POST_RED: 26,
  BOOKSHELF: 27,
  LETTER_BLOCK: 28,
  DEEP_GREEN_WOOD: 29,

  // 07 ツマヅキ（朝の階段の踊り場）
  MARBLE: 30,
  MORNING_WINDOW: 31,

  // 08 カゾエル（夜の公園とベンチの下）
  CHALKBOARD: 32,
  PARK_BRICK: 33,

  // 09 トメルン（冷蔵庫の奥の氷棚）
  MINT_ICE: 34,
  FROST_CRYSTAL: 35,
  WHITE_SHELF: 36,

  // 10 ホシハコビ（屋根の上と星の工房）
  ROOF_TILE: 37,
  STAR_STONE: 38,

  // 11 ユメアツメ（西の丘のガラス温室）
  GREENHOUSE_FRAME: 39,
  DREAM_FLOWER: 40,
  SAKURA_LAMP: 41,

  // 12 ナミダビン（地下の青い涙蔵）
  TEAR_CRYSTAL: 42,
  MOSSY_STONE: 43,

  // 13 アシタヨビ（東門と朝焼けの雲海）
  CLOUD_BLOCK: 44,
  DAWN_STONE: 45,
  GOLD_PILLAR: 46,
  SUNRISE_LIGHT: 47,
} as const;

export const BLOCK_DEFS: BlockDef[] = [
  {
    id: BLOCK.AIR,
    key: 'air',
    name: '空気',
    color: '#000000',
    accentColor: '#000000',
    sidePattern: 'solid',
    transparent: true,
    solid: false,
    sound: 'soft',
  },
  {
    id: BLOCK.GRASS,
    key: 'grass',
    name: 'くさブロック',
    color: '#5a8f58',
    accentColor: '#7a5c43',
    topColor: '#69a861',
    topPattern: 'grass_top',
    sidePattern: 'grass_side',
    bottomPattern: 'stone',
    solid: true,
    sound: 'soft',
  },
  {
    id: BLOCK.DIRT,
    key: 'dirt',
    name: 'つち',
    color: '#7a5c43',
    accentColor: '#634732',
    sidePattern: 'stone',
    solid: true,
    sound: 'soft',
  },
  {
    id: BLOCK.STONE,
    key: 'stone',
    name: 'いし',
    color: '#7c828f',
    accentColor: '#606673',
    sidePattern: 'stone',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.COBBLESTONE,
    key: 'cobblestone',
    name: 'いしだたみ',
    color: '#6e7482',
    accentColor: '#505561',
    sidePattern: 'cobble',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.WOOD_LOG,
    key: 'wood_log',
    name: 'きのみき',
    color: '#6f4e37',
    accentColor: '#523826',
    topColor: '#a6825c',
    topPattern: 'tile',
    sidePattern: 'wood',
    solid: true,
    sound: 'wood',
  },
  {
    id: BLOCK.WOOD_PLANKS,
    key: 'wood_planks',
    name: 'きのいた',
    color: '#a87d52',
    accentColor: '#87603a',
    sidePattern: 'planks',
    solid: true,
    sound: 'wood',
  },
  {
    id: BLOCK.LEAVES,
    key: 'leaves',
    name: 'はっぱ',
    color: '#4c8554',
    accentColor: '#36633d',
    sidePattern: 'grass_top',
    solid: true,
    sound: 'soft',
  },
  {
    id: BLOCK.WATER,
    key: 'water',
    name: 'みず',
    color: '#3b82b8',
    accentColor: '#6bb8e8',
    sidePattern: 'water',
    transparent: true,
    liquid: true,
    solid: false,
    sound: 'soft',
  },
  {
    id: BLOCK.GLASS,
    key: 'glass',
    name: 'ガラス',
    color: '#c9e8ff',
    accentColor: '#ffffff',
    sidePattern: 'glass',
    transparent: true,
    solid: true,
    sound: 'glass',
  },
  {
    id: BLOCK.LANTERN,
    key: 'lantern',
    name: 'しんちゅうランタン',
    color: '#ffcf70',
    accentColor: '#7a5429',
    sidePattern: 'lantern',
    solid: true,
    emissive: true,
    emissiveColor: '#ffcb6b',
    sound: 'glass',
  },
  {
    id: BLOCK.WARM_BRICK,
    key: 'warm_brick',
    name: 'あたたかレンガ',
    stageTag: '01 ススノミ',
    color: '#b85d44',
    accentColor: '#8c3f2c',
    sidePattern: 'brick',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.COPPER_BLOCK,
    key: 'copper_block',
    name: 'どうのパイプ壁',
    stageTag: '01 ススノミ',
    color: '#c97b42',
    accentColor: '#8a4c22',
    sidePattern: 'copper',
    solid: true,
    sound: 'metal',
  },
  {
    id: BLOCK.STEAM_LIGHT,
    key: 'steam_light',
    name: 'かおりの灯り',
    stageTag: '01 ススノミ',
    color: '#ffe2a3',
    accentColor: '#d99043',
    sidePattern: 'lantern',
    solid: true,
    emissive: true,
    emissiveColor: '#ffd98a',
    sound: 'glass',
  },
  {
    id: BLOCK.STATION_TILE,
    key: 'station_tile',
    name: 'えきのタイル',
    stageTag: '02 カゲミチ',
    color: '#4b556b',
    accentColor: '#d1b76b',
    sidePattern: 'tile',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.RAIL_BLOCK,
    key: 'rail_block',
    name: 'みえない線路',
    stageTag: '02 カゲミチ',
    color: '#3f4554',
    accentColor: '#b8c4d9',
    topPattern: 'rail',
    sidePattern: 'stone',
    solid: true,
    sound: 'metal',
  },
  {
    id: BLOCK.FOG_GLASS,
    key: 'fog_glass',
    name: 'よぎりのガラス',
    stageTag: '02 カゲミチ',
    color: '#889ec4',
    accentColor: '#c7d8f5',
    sidePattern: 'glass',
    transparent: true,
    solid: true,
    sound: 'glass',
  },
  {
    id: BLOCK.BRASS_GEAR,
    key: 'brass_gear',
    name: 'しんちゅう歯車',
    stageTag: '03 トキツギ',
    color: '#c49a45',
    accentColor: '#75561c',
    sidePattern: 'gear',
    solid: true,
    sound: 'metal',
  },
  {
    id: BLOCK.TATAMI,
    key: 'tatami',
    name: 'たたみブロック',
    stageTag: '03 トキツギ',
    color: '#9ea86c',
    accentColor: '#485434',
    sidePattern: 'tatami',
    solid: true,
    sound: 'soft',
  },
  {
    id: BLOCK.GOLD_THREAD_LIGHT,
    key: 'gold_thread_light',
    name: 'きんいとの光',
    stageTag: '03 トキツギ',
    color: '#ffe885',
    accentColor: '#c99326',
    sidePattern: 'starstone',
    solid: true,
    emissive: true,
    emissiveColor: '#ffdf6b',
    sound: 'glass',
  },
  {
    id: BLOCK.NIGHT_COBBLE,
    key: 'night_cobble',
    name: 'よみちの石畳',
    stageTag: '04 ワスレダマ',
    color: '#4a5066',
    accentColor: '#313647',
    sidePattern: 'cobble',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.PUDDLE_WATER,
    key: 'puddle_water',
    name: 'あめあがりの水たまり',
    stageTag: '04 ワスレダマ',
    color: '#4e78b0',
    accentColor: '#a6d1ff',
    sidePattern: 'water',
    transparent: true,
    liquid: true,
    solid: false,
    sound: 'soft',
  },
  {
    id: BLOCK.STREET_LAMP,
    key: 'street_lamp',
    name: 'がいとうの灯り',
    stageTag: '04 ワスレダマ',
    color: '#ffebb5',
    accentColor: '#3d4454',
    sidePattern: 'lantern',
    solid: true,
    emissive: true,
    emissiveColor: '#ffe399',
    sound: 'glass',
  },
  {
    id: BLOCK.SNOW,
    key: 'snow',
    name: 'ゆきブロック',
    stageTag: '05 ヌクモリ',
    color: '#e8f1fa',
    accentColor: '#c7d9eb',
    topPattern: 'snow_top',
    sidePattern: 'snow_side',
    solid: true,
    sound: 'snow',
  },
  {
    id: BLOCK.ICE,
    key: 'ice',
    name: 'こおり',
    stageTag: '05 ヌクモリ',
    color: '#9ad3f5',
    accentColor: '#d9f2ff',
    sidePattern: 'glass',
    transparent: true,
    solid: true,
    sound: 'glass',
  },
  {
    id: BLOCK.VENDING_LIGHT,
    key: 'vending_light',
    name: 'じはんきの明かり',
    stageTag: '05 ヌクモリ',
    color: '#a8e4ff',
    accentColor: '#ff7066',
    sidePattern: 'vending',
    solid: true,
    emissive: true,
    emissiveColor: '#9be0ff',
    sound: 'metal',
  },
  {
    id: BLOCK.POST_RED,
    key: 'post_red',
    name: 'あかいポスト鉄板',
    stageTag: '06 ヘンジロウ',
    color: '#b83939',
    accentColor: '#822323',
    sidePattern: 'copper',
    solid: true,
    sound: 'metal',
  },
  {
    id: BLOCK.BOOKSHELF,
    key: 'bookshelf',
    name: 'しょさいの本棚',
    stageTag: '06 ヘンジロウ',
    color: '#785032',
    accentColor: '#d9a45b',
    topPattern: 'planks',
    sidePattern: 'bookshelf',
    bottomPattern: 'planks',
    solid: true,
    sound: 'wood',
  },
  {
    id: BLOCK.LETTER_BLOCK,
    key: 'letter_block',
    name: 'ふうろうの手紙箱',
    stageTag: '06 ヘンジロウ',
    color: '#f2e6cf',
    accentColor: '#c93838',
    sidePattern: 'letter',
    solid: true,
    sound: 'soft',
  },
  {
    id: BLOCK.DEEP_GREEN_WOOD,
    key: 'deep_green_wood',
    name: 'ふかみどりの腰板',
    stageTag: '06 ヘンジロウ',
    color: '#2e5746',
    accentColor: '#1f3d30',
    sidePattern: 'planks',
    solid: true,
    sound: 'wood',
  },
  {
    id: BLOCK.MARBLE,
    key: 'marble',
    name: 'おどり場の大理石',
    stageTag: '07 ツマヅキ',
    color: '#e6e1d8',
    accentColor: '#c2bab0',
    sidePattern: 'marble',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.MORNING_WINDOW,
    key: 'morning_window',
    name: 'あさひの窓ガラス',
    stageTag: '07 ツマヅキ',
    color: '#fff1cc',
    accentColor: '#d6a45c',
    sidePattern: 'glass',
    transparent: true,
    solid: true,
    emissive: true,
    emissiveColor: '#ffe7a8',
    sound: 'glass',
  },
  {
    id: BLOCK.CHALKBOARD,
    key: 'chalkboard',
    name: '正の字こくばん',
    stageTag: '08 カゾエル',
    color: '#264538',
    accentColor: '#e8ede9',
    sidePattern: 'chalkboard',
    solid: true,
    sound: 'wood',
  },
  {
    id: BLOCK.PARK_BRICK,
    key: 'park_brick',
    name: 'こうえんの煉瓦塀',
    stageTag: '08 カゾエル',
    color: '#9c5646',
    accentColor: '#6e382c',
    sidePattern: 'brick',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.MINT_ICE,
    key: 'mint_ice',
    name: 'ミント氷壁',
    stageTag: '09 トメルン',
    color: '#8ee3d4',
    accentColor: '#5cb8a8',
    sidePattern: 'tile',
    solid: true,
    sound: 'glass',
  },
  {
    id: BLOCK.FROST_CRYSTAL,
    key: 'frost_crystal',
    name: 'しもの時間結晶',
    stageTag: '09 トメルン',
    color: '#c2fff6',
    accentColor: '#6ee8d8',
    sidePattern: 'crystal',
    solid: true,
    emissive: true,
    emissiveColor: '#a3fff0',
    sound: 'glass',
  },
  {
    id: BLOCK.WHITE_SHELF,
    key: 'white_shelf',
    name: 'れいぞうこの棚板',
    stageTag: '09 トメルン',
    color: '#edf5f7',
    accentColor: '#bed3d9',
    sidePattern: 'tile',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.ROOF_TILE,
    key: 'roof_tile',
    name: 'よぞらの瓦屋根',
    stageTag: '10 ホシハコビ',
    color: '#434b63',
    accentColor: '#2c3245',
    sidePattern: 'roof',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.STAR_STONE,
    key: 'star_stone',
    name: 'ほしくずブロック',
    stageTag: '10 ホシハコビ',
    color: '#343b6b',
    accentColor: '#ffe77a',
    sidePattern: 'starstone',
    solid: true,
    emissive: true,
    emissiveColor: '#a6b4ff',
    sound: 'stone',
  },
  {
    id: BLOCK.GREENHOUSE_FRAME,
    key: 'greenhouse_frame',
    name: 'おんしつの鉄骨ガラス',
    stageTag: '11 ユメアツメ',
    color: '#d4f2e8',
    accentColor: '#455954',
    sidePattern: 'iron_frame',
    transparent: true,
    solid: true,
    sound: 'glass',
  },
  {
    id: BLOCK.DREAM_FLOWER,
    key: 'dream_flower',
    name: 'ゆめの花ブロック',
    stageTag: '11 ユメアツメ',
    color: '#5a9465',
    accentColor: '#ff9ec4',
    sidePattern: 'flower',
    solid: true,
    sound: 'soft',
  },
  {
    id: BLOCK.SAKURA_LAMP,
    key: 'sakura_lamp',
    name: 'さくら色の夢あかり',
    stageTag: '11 ユメアツメ',
    color: '#ffb8d6',
    accentColor: '#fff0f7',
    sidePattern: 'lantern',
    solid: true,
    emissive: true,
    emissiveColor: '#ffa3cc',
    sound: 'glass',
  },
  {
    id: BLOCK.TEAR_CRYSTAL,
    key: 'tear_crystal',
    name: 'あおい涙結晶',
    stageTag: '12 ナミダビン',
    color: '#4ea8ff',
    accentColor: '#b8e2ff',
    sidePattern: 'crystal',
    solid: true,
    emissive: true,
    emissiveColor: '#59b2ff',
    sound: 'glass',
  },
  {
    id: BLOCK.MOSSY_STONE,
    key: 'mossy_stone',
    name: 'こけむした蔵石',
    stageTag: '12 ナミダビン',
    color: '#506470',
    accentColor: '#4e8a6b',
    sidePattern: 'cobble',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.CLOUD_BLOCK,
    key: 'cloud_block',
    name: 'ふわふわ雲ブロック',
    stageTag: '13 アシタヨビ',
    color: '#fff5eb',
    accentColor: '#ffd9c7',
    sidePattern: 'cloud',
    transparent: true,
    solid: true,
    sound: 'soft',
  },
  {
    id: BLOCK.DAWN_STONE,
    key: 'dawn_stone',
    name: 'あさやけの石',
    stageTag: '13 アシタヨビ',
    color: '#d98477',
    accentColor: '#f5b887',
    sidePattern: 'marble',
    solid: true,
    sound: 'stone',
  },
  {
    id: BLOCK.GOLD_PILLAR,
    key: 'gold_pillar',
    name: 'ひがし門の黄金柱',
    stageTag: '13 アシタヨビ',
    color: '#e0b354',
    accentColor: '#a67926',
    sidePattern: 'gold_pillar',
    solid: true,
    sound: 'metal',
  },
  {
    id: BLOCK.SUNRISE_LIGHT,
    key: 'sunrise_light',
    name: 'あさひの光ブロック',
    stageTag: '13 アシタヨビ',
    color: '#ffd285',
    accentColor: '#ff8a5c',
    sidePattern: 'crystal',
    solid: true,
    emissive: true,
    emissiveColor: '#ffbe63',
    sound: 'glass',
  },
];

const blockById = new Map<number, BlockDef>();
for (const def of BLOCK_DEFS) {
  blockById.set(def.id, def);
}

export function getBlockDef(id: number): BlockDef {
  return blockById.get(id) ?? BLOCK_DEFS[0];
}

export function getPlaceableBlocks(): BlockDef[] {
  return BLOCK_DEFS.filter((b) => b.id !== BLOCK.AIR);
}
