import { BLOCK } from './BlockRegistry';

export interface CraftRecipe {
  id: string;
  name: string;
  description: string;
  ingredients: Array<{ blockId: number; count: number }>;
  resultBlockId?: number;
  resultCount?: number;
  healWarmth?: number;
  triggerEvent?: 'starfall' | 'golden';
}

export const CRAFT_RECIPES: CraftRecipe[] = [
  {
    id: 'warm_soup',
    name: 'あたたか記憶スープ',
    description: 'ぬくもりゲージを全回復する特製スープ',
    ingredients: [
      { blockId: BLOCK.WOOD_PLANKS, count: 2 },
      { blockId: BLOCK.WARM_BRICK, count: 1 },
    ],
    healWarmth: 100,
  },
  {
    id: 'lantern',
    name: 'しんちゅうランタン ×2',
    description: '周囲を照らし、ぬくもりも回復する大切な灯り',
    ingredients: [
      { blockId: BLOCK.WOOD_PLANKS, count: 2 },
      { blockId: BLOCK.GLASS, count: 1 },
    ],
    resultBlockId: BLOCK.LANTERN,
    resultCount: 2,
  },
  {
    id: 'wood_planks',
    name: 'きのいた ×4',
    description: 'きのみきから建築用の木の板を作る',
    ingredients: [{ blockId: BLOCK.WOOD_LOG, count: 1 }],
    resultBlockId: BLOCK.WOOD_PLANKS,
    resultCount: 4,
  },
  {
    id: 'bookshelf',
    name: 'しょさいの本棚 ×2',
    description: '物語が詰まったあたたかい本棚ブロック',
    ingredients: [{ blockId: BLOCK.WOOD_PLANKS, count: 4 }],
    resultBlockId: BLOCK.BOOKSHELF,
    resultCount: 2,
  },
  {
    id: 'steam_light',
    name: 'かおりの灯り ×2',
    description: 'レンガとランタンから生まれる優しい灯り',
    ingredients: [
      { blockId: BLOCK.WARM_BRICK, count: 2 },
      { blockId: BLOCK.LANTERN, count: 1 },
    ],
    resultBlockId: BLOCK.STEAM_LIGHT,
    resultCount: 2,
  },
  {
    id: 'street_lamp',
    name: 'がいとうの灯り ×2',
    description: '夜道を照らすノスタルジックな街灯',
    ingredients: [
      { blockId: BLOCK.COBBLESTONE, count: 2 },
      { blockId: BLOCK.LANTERN, count: 1 },
    ],
    resultBlockId: BLOCK.STREET_LAMP,
    resultCount: 2,
  },
  {
    id: 'brass_gear',
    name: 'しんちゅう歯車 ×2',
    description: '時計工房の輝きを宿す真鍮ブロック',
    ingredients: [
      { blockId: BLOCK.COPPER_BLOCK, count: 2 },
      { blockId: BLOCK.STONE, count: 2 },
    ],
    resultBlockId: BLOCK.BRASS_GEAR,
    resultCount: 2,
  },
  {
    id: 'tear_crystal',
    name: 'あおい涙結晶 ×2',
    description: '石とガラスから澄んだ青い宝石結晶を精製',
    ingredients: [
      { blockId: BLOCK.STONE, count: 2 },
      { blockId: BLOCK.GLASS, count: 2 },
    ],
    resultBlockId: BLOCK.TEAR_CRYSTAL,
    resultCount: 2,
  },
  {
    id: 'frost_crystal',
    name: 'しもの時間結晶 ×2',
    description: '雪とガラスから時間を留める結晶を作る',
    ingredients: [
      { blockId: BLOCK.SNOW, count: 2 },
      { blockId: BLOCK.GLASS, count: 2 },
    ],
    resultBlockId: BLOCK.FROST_CRYSTAL,
    resultCount: 2,
  },
  {
    id: 'sakura_lamp',
    name: 'さくら色の夢あかり ×2',
    description: '夢の花の香りを閉じ込めた幻想的なランプ',
    ingredients: [
      { blockId: BLOCK.DREAM_FLOWER, count: 2 },
      { blockId: BLOCK.LANTERN, count: 1 },
    ],
    resultBlockId: BLOCK.SAKURA_LAMP,
    resultCount: 2,
  },
  {
    id: 'cloud_block',
    name: 'ふわふわ雲ブロック ×4',
    description: '空に浮島や橋を架けられる軽やかな雲',
    ingredients: [
      { blockId: BLOCK.SNOW, count: 2 },
      { blockId: BLOCK.GLASS, count: 1 },
    ],
    resultBlockId: BLOCK.CLOUD_BLOCK,
    resultCount: 4,
  },
  {
    id: 'starfall_bell',
    name: '流れ星よぶ星のベル',
    description: '使うと即座に「流れ星シャワー」イベントが発生！',
    ingredients: [
      { blockId: BLOCK.LANTERN, count: 2 },
      { blockId: BLOCK.STAR_STONE, count: 1 },
    ],
    triggerEvent: 'starfall',
  },
  {
    id: 'golden_hour_bell',
    name: '黄金のときの懐中時計',
    description: '使うと「黄金のとき」イベントが発生（採集2倍＆跳躍UP）！',
    ingredients: [
      { blockId: BLOCK.GOLD_THREAD_LIGHT, count: 1 },
      { blockId: BLOCK.LANTERN, count: 1 },
    ],
    triggerEvent: 'golden',
  },
];
