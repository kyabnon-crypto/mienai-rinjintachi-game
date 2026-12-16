import { BLOCK } from '../blocks/BlockRegistry';
import { VoxelWorld, WORLD_DEPTH, WORLD_WIDTH } from '../engine/VoxelWorld';
import { StageDefinition, StageNpcSpec, StageQuestSpec } from './StageTypes';

const CENTER_OFFSET = 24; // 48x48 の中央構造物を 96x96 の中心 (24..71) に配置

function noise2D(x: number, z: number, seed: number): number {
  return (
    Math.sin(x * 0.11 + seed * 1.7) * Math.cos(z * 0.11 - seed * 2.3) +
    0.55 * Math.sin((x + z) * 0.065 + seed) +
    0.25 * Math.cos((x - z) * 0.19 + seed * 3.1)
  );
}

function buildTree(
  world: VoxelWorld,
  cx: number,
  baseY: number,
  cz: number,
  leafBlock: number = BLOCK.LEAVES,
  trunkBlock: number = BLOCK.WOOD_LOG
): void {
  for (let y = 0; y < 4; y++) {
    world.setBaseBlock(cx, baseY + y, cz, trunkBlock);
  }
  for (let dy = 3; dy <= 5; dy++) {
    const r = dy === 5 ? 1 : 2;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.abs(dx) === r && Math.abs(dz) === r && dy === 3) continue;
        world.setBaseBlock(cx + dx, baseY + dy, cz + dz, leafBlock);
      }
    }
  }
}

function buildLanternPost(
  world: VoxelWorld,
  x: number,
  baseY: number,
  z: number,
  lightBlock: number = BLOCK.LANTERN
): void {
  world.setBaseBlock(x, baseY, z, BLOCK.COBBLESTONE);
  world.setBaseBlock(x, baseY + 1, z, BLOCK.WOOD_LOG);
  world.setBaseBlock(x, baseY + 2, z, BLOCK.WOOD_LOG);
  world.setBaseBlock(x, baseY + 3, z, lightBlock);
}

/**
 * 既存の 48x48 中央ランドマークを 96x96 ワールドの中央 (24..71) へ綺麗に配置しつつ、
 * 外周エリア (0..95) に広大な自然地形・四方の離れスポット・秘密の小屋を生成する
 */
interface OuterBiomeSpec {
  seed: number;
  baseBlock: number;
  topBlock: number;
  accentBlock: number;
  lightBlock: number;
  treeLeaf?: number;
  floating?: boolean;
  waterLevel?: number;
}

function populateWideSurroundings(world: VoxelWorld, spec: OuterBiomeSpec): void {
  const { seed, baseBlock, topBlock, accentBlock, lightBlock, treeLeaf, floating, waterLevel } = spec;

  if (floating) {
    // 浮島バイオーム（アシタヨビ・ホシハコビなど）
    const outerIslands: Array<[number, number, number, number]> = [
      [14, 10, 14, 7],
      [81, 11, 14, 7],
      [14, 10, 81, 7],
      [81, 12, 81, 7],
      [48, 12, 10, 8],
      [10, 9, 48, 6],
      [86, 10, 48, 6],
      [48, 9, 86, 6],
    ];
    for (const [ix, iy, iz, r] of outerIslands) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          const d = Math.hypot(dx, dz);
          if (d <= r) {
            const depth = Math.max(1, Math.round((r - d) * 0.6));
            world.fillBox(ix + dx, iy - depth, iz + dz, ix + dx, iy - 1, iz + dz, baseBlock);
            world.setBaseBlock(ix + dx, iy, iz + dz, topBlock);
          }
        }
      }
      // 島ごとの小さな展望モニュメント
      world.fillBox(ix - 1, iy + 1, iz - 1, ix + 1, iy + 1, iz + 1, accentBlock);
      world.setBaseBlock(ix, iy + 2, iz, lightBlock);
    }
    return;
  }

  // 通常の大地バイオーム：外周リング (x<26 || x>69 || z<26 || z>69) に起伏ある地形を生成
  for (let x = 1; x < WORLD_WIDTH - 1; x++) {
    for (let z = 1; z < WORLD_DEPTH - 1; z++) {
      const inCenter = x >= 26 && x <= 69 && z >= 26 && z <= 69;
      if (inCenter) continue;

      const edgeDist = Math.min(x, z, WORLD_WIDTH - 1 - x, WORLD_DEPTH - 1 - z);
      const n = noise2D(x, z, seed);
      let h = 4 + Math.round(n * 2.2);
      if (edgeDist < 6) h += Math.round((6 - edgeDist) * 0.55); // 外縁を少し丘にして自然な境界に
      h = Math.max(2, Math.min(12, h));

      world.fillBox(x, 0, z, x, h - 1, z, baseBlock);
      world.setBaseBlock(x, h, z, topBlock);

      if (waterLevel && h < waterLevel) {
        world.fillBox(x, h + 1, z, x, waterLevel, z, BLOCK.WATER);
      }
    }
  }

  // 四隅に探索用の「離れの小塔／あずまや」を配置
  const outposts: Array<[number, number]> = [
    [13, 13],
    [82, 13],
    [13, 82],
    [82, 82],
  ];
  for (const [ox, oz] of outposts) {
    const gy = world.getHighestSolidY(ox, oz);
    world.fillBox(ox - 3, gy - 1, oz - 3, ox + 3, gy - 1, oz + 3, accentBlock);
    world.fillBox(ox - 2, gy, oz - 2, ox - 2, gy + 4, oz - 2, accentBlock);
    world.fillBox(ox + 2, gy, oz - 2, ox + 2, gy + 4, oz - 2, accentBlock);
    world.fillBox(ox - 2, gy, oz + 2, ox - 2, gy + 4, oz + 2, accentBlock);
    world.fillBox(ox + 2, gy, oz + 2, ox + 2, gy + 4, oz + 2, accentBlock);
    world.fillBox(ox - 3, gy + 5, oz - 3, ox + 3, gy + 5, oz + 3, topBlock);
    world.setBaseBlock(ox, gy, oz, lightBlock);
    world.setBaseBlock(ox, gy + 6, oz, lightBlock);
  }

  // 中央から東西南北へ延びる散策小道と街灯
  for (let i = 10; i <= 25; i++) {
    const spots: Array<[number, number]> = [
      [48, i],
      [48, 95 - i],
      [i, 48],
      [95 - i, 48],
    ];
    for (const [px, pz] of spots) {
      const gy = Math.max(4, world.getHighestSolidY(px, pz) - 1);
      world.fillBox(px - 1, gy, pz - 1, px + 1, gy, pz + 1, accentBlock);
      if (i % 7 === 0) {
        buildLanternPost(world, px + 2, gy + 1, pz, lightBlock);
      }
    }
  }

  // 外周の木やクリスタル柱を点在させる
  if (treeLeaf) {
    const treeCoords: Array<[number, number]> = [
      [18, 28], [15, 62], [30, 14], [64, 16],
      [78, 30], [80, 64], [32, 80], [66, 78],
      [9, 40], [86, 42], [40, 9], [56, 86],
    ];
    for (const [tx, tz] of treeCoords) {
      const gy = world.getHighestSolidY(tx, tz);
      if (gy >= 4) {
        buildTree(world, tx, gy, tz, treeLeaf);
      }
    }
  }
}

/** 48x48 座標系で書かれた中央生成関数を 96x96 の中心へオフセットするプロキシ */
function withCenterOffset(
  world: VoxelWorld,
  fn: (proxy: VoxelWorld) => void
): void {
  const proxy = {
    setBaseBlock(x: number, y: number, z: number, id: number) {
      world.setBaseBlock(x + CENTER_OFFSET, y, z + CENTER_OFFSET, id);
    },
    fillBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, id: number) {
      world.fillBox(
        x0 + CENTER_OFFSET,
        y0,
        z0 + CENTER_OFFSET,
        x1 + CENTER_OFFSET,
        y1,
        z1 + CENTER_OFFSET,
        id
      );
    },
    getHighestSolidY(x: number, z: number) {
      return world.getHighestSolidY(x + CENTER_OFFSET, z + CENTER_OFFSET);
    },
  } as unknown as VoxelWorld;
  fn(proxy);
}

interface RawStageInput {
  num: string;
  id: string;
  neighborName: string;
  title: string;
  description: string;
  questText: string;
  npcGreeting: string;
  npcExtraDialogues: string[];
  guestIds: [string, string];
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
  spawn48: [number, number, number];
  npc48: [number, number, number];
  orbs48: Array<[number, number, number]>;
  outerBiome: OuterBiomeSpec;
  generateCenter: (world: VoxelWorld) => void;
}

const NEIGHBOR_NAME_MAP: Record<string, string> = {
  susunomi: 'ススノミ',
  kagemichi: 'カゲミチ',
  tokitsugi: 'トキツギ',
  wasuredama: 'ワスレダマ',
  nukumori: 'ヌクモリ',
  henjiro: 'ヘンジロウ',
  tsumazuki: 'ツマヅキ',
  kazoeru: 'カゾエル',
  tomerun: 'トメルン',
  hoshihakobi: 'ホシハコビ',
  yumeatsume: 'ユメアツメ',
  namidabin: 'ナミダビン',
  ashitayobi: 'アシタヨビ',
};

const GUEST_DIALOGUES: Record<string, string[]> = {
  susunomi: ['ここでもおいしいスープが作れそうだね！', 'お腹がすいたら、あたたかい灯りのそばで休んでね。'],
  kagemichi: ['遠くの線路まで歩いてきたんだ。この場所も静かでいいね。', '迷ったときは高いところにランタンを置くと目印になるよ。'],
  tokitsugi: ['この世界にも、すてきな時間の欠片が落ちているね。', 'ブロックを積み上げると、新しい物語が紡がれるよ。'],
  wasuredama: ['誰かの忘れ物を探しに遊びに来たんだ。', '外周の離れのあずまやにも、光るオーブがあった気がするよ！'],
  nukumori: ['すこし風が冷たいかな？ ぼくのそばならぽかぽかだよ。', 'ランタンや灯りブロックを増やすと、夜も安心だね。'],
  henjiro: ['すてきな景色だね。誰かに手紙を書きたくなるよ。', 'クラフトでいろんなブロックを組み合わせてみるのも楽しいよ。'],
  tsumazuki: ['段差が多いところは、あわてず一歩ずつ行こうね。', '高い場所から落ちると「ぬくもり」が減るから気をつけて！'],
  kazoeru: ['きみが掘ったブロックも置いたブロックも、ぜんぶ数えてるよ。', 'クエストを達成すると、めずらしいブロックがもらえるんだって！'],
  tomerun: ['この気持ちいい時間、すこしだけ冷蔵庫にしまっておきたいな。', 'たまに流れ星や黄金のときが起きるから、空も見てみてね。'],
  hoshihakobi: ['今夜の空はよく澄んでいるね。星くずが降ってくるかも！', '高い塔を建てたら、空のオーブにも届きそうだね。'],
  yumeatsume: ['いろんなステージのブロックを混ぜて建築すると、夢みたいになるよ。', 'お花のブロックを植えて、ここをにぎやかにしてみたいな。'],
  namidabin: ['静かな場所って落ち着くね。青い結晶を飾るのもおすすめだよ。', '困ったらいつでも話しかけて。おすそ分けをあげるよ。'],
  ashitayobi: ['もうすぐ新しい朝が来るよ！ 広い世界を隅々まで冒険しよう。', '外周の島や森にも不思議な場所があるから行ってみてね！'],
};

function buildStage(raw: RawStageInput): StageDefinition {
  const spawn: [number, number, number] = [
    raw.spawn48[0] + CENTER_OFFSET,
    raw.spawn48[1],
    raw.spawn48[2] + CENTER_OFFSET,
  ];
  const npcPos: [number, number, number] = [
    raw.npc48[0] + CENTER_OFFSET,
    raw.npc48[1],
    raw.npc48[2] + CENTER_OFFSET,
  ];

  // 中央オーブ3個 + 広大な外周エリアの追加オーブ2個 = 計5個！
  const orbs: Array<[number, number, number]> = [
    ...raw.orbs48.map(
      ([x, y, z]): [number, number, number] => [x + CENTER_OFFSET, y, z + CENTER_OFFSET]
    ),
    [13.5, raw.outerBiome.floating ? 12.5 : 8.5, 13.5],
    [82.5, raw.outerBiome.floating ? 14.5 : 8.5, 82.5],
  ];

  const [guest1, guest2] = raw.guestIds;
  const npcs: StageNpcSpec[] = [
    {
      charId: raw.id,
      name: raw.neighborName,
      role: 'この世界の主',
      pos: npcPos,
      wanderRadius: 5.5,
      dialogues: [raw.npcGreeting, ...raw.npcExtraDialogues],
      giftBlockId: raw.recommendedBlocks[0] ?? BLOCK.LANTERN,
      giftCount: 8,
    },
    {
      charId: guest1,
      name: NEIGHBOR_NAME_MAP[guest1] ?? guest1,
      role: 'あそびに来た隣人',
      pos: [npcPos[0] - 8, npcPos[1], npcPos[2] + 5],
      wanderRadius: 8,
      dialogues: GUEST_DIALOGUES[guest1] ?? ['こんにちは！ ここは素敵な場所だね。'],
      giftBlockId: raw.recommendedBlocks[2] ?? BLOCK.LANTERN,
      giftCount: 5,
    },
    {
      charId: guest2,
      name: NEIGHBOR_NAME_MAP[guest2] ?? guest2,
      role: '旅する隣人',
      pos: [npcPos[0] + 9, npcPos[1], npcPos[2] - 4],
      wanderRadius: 9,
      dialogues: GUEST_DIALOGUES[guest2] ?? ['遠くまで歩いてきたよ！'],
      giftBlockId: BLOCK.LANTERN,
      giftCount: 4,
    },
  ];

  const quests: StageQuestSpec[] = [
    {
      id: `${raw.id}_orbs`,
      title: `${raw.questText}`,
      type: 'orbs',
      targetCount: orbs.length,
      rewardBlockId: raw.recommendedBlocks[2] ?? BLOCK.LANTERN,
      rewardCount: 12,
    },
    {
      id: `${raw.id}_gather`,
      title: '素材ブロックを8個採集しよう',
      type: 'gather',
      targetCount: 8,
      rewardBlockId: raw.recommendedBlocks[0] ?? BLOCK.WOOD_PLANKS,
      rewardCount: 16,
    },
    {
      id: `${raw.id}_build`,
      title: '自由にブロックを6個配置して街を飾ろう',
      type: 'build',
      targetCount: 6,
      rewardBlockId: BLOCK.STAR_STONE,
      rewardCount: 10,
    },
    {
      id: `${raw.id}_talk`,
      title: 'この世界にいる隣人2人と話そう (Fキー)',
      type: 'talk',
      targetCount: 2,
      rewardBlockId: BLOCK.GOLD_THREAD_LIGHT,
      rewardCount: 8,
    },
  ];

  return {
    num: raw.num,
    id: raw.id,
    neighborName: raw.neighborName,
    title: raw.title,
    description: raw.description,
    questText: raw.questText,
    npcGreeting: raw.npcGreeting,
    skyColor: raw.skyColor,
    fogColor: raw.fogColor,
    fogNear: raw.fogNear,
    fogFar: raw.fogFar + 26, // 広大な世界が見渡せるようフォグを遠くへ
    ambientColor: raw.ambientColor,
    ambientIntensity: raw.ambientIntensity,
    sunColor: raw.sunColor,
    sunIntensity: raw.sunIntensity,
    particleColor: raw.particleColor,
    particleMotion: raw.particleMotion,
    recommendedBlocks: raw.recommendedBlocks,
    spawn,
    npcPos,
    npcs,
    quests,
    orbs,
    generate(world: VoxelWorld) {
      populateWideSurroundings(world, raw.outerBiome);
      withCenterOffset(world, raw.generateCenter);
    },
  };
}

const RAW_STAGES: RawStageInput[] = [
  // 01. ススノミ
  {
    num: '01',
    id: 'susunomi',
    neighborName: 'ススノミ',
    title: '換気口の奥の台所',
    description: '暖色レンガと銅パイプが走る立体キッチン空間。外にはレンガの丘と森が広がる。',
    questText: '記憶のオーブを見つけよう',
    npcGreeting: 'いい匂いがするでしょ？ レンガや銅パイプで好きに台所を広げてみてね。',
    npcExtraDialogues: [
      '外周のあずまやにも、あったかい香りの記憶オーブが浮かんでいるよ。',
      'サバイバル中は、掘ったブロックでクラフトもできるんだ！',
    ],
    guestIds: ['nukumori', 'wasuredama'],
    skyColor: '#291a16',
    fogColor: '#36211a',
    fogNear: 24,
    fogFar: 68,
    ambientColor: '#ffd1a3',
    ambientIntensity: 0.78,
    sunColor: '#ffba75',
    sunIntensity: 1.05,
    particleColor: '#ffe0a8',
    particleMotion: 'rise',
    recommendedBlocks: [
      BLOCK.WARM_BRICK, BLOCK.COPPER_BLOCK, BLOCK.STEAM_LIGHT,
      BLOCK.WOOD_PLANKS, BLOCK.COBBLESTONE, BLOCK.GLASS,
      BLOCK.LANTERN, BLOCK.BOOKSHELF, BLOCK.WATER,
    ],
    spawn48: [24.5, 6, 31.5],
    npc48: [24.5, 5, 22.5],
    orbs48: [[14.5, 9.5, 16.5], [35.5, 11.5, 24.5], [24.5, 14.5, 12.5]],
    outerBiome: {
      seed: 1,
      baseBlock: BLOCK.DIRT,
      topBlock: BLOCK.GRASS,
      accentBlock: BLOCK.WARM_BRICK,
      lightBlock: BLOCK.STEAM_LIGHT,
      treeLeaf: BLOCK.LEAVES,
    },
    generateCenter(world) {
      world.fillBox(4, 0, 4, 43, 4, 43, BLOCK.WARM_BRICK);
      world.fillBox(6, 4, 6, 41, 4, 41, BLOCK.WOOD_PLANKS);
      world.fillBox(4, 5, 4, 43, 14, 5, BLOCK.WARM_BRICK);
      world.fillBox(4, 5, 4, 5, 13, 21, BLOCK.WARM_BRICK);
      world.fillBox(4, 5, 27, 5, 13, 43, BLOCK.WARM_BRICK);
      world.fillBox(42, 5, 4, 43, 13, 21, BLOCK.WARM_BRICK);
      world.fillBox(42, 5, 27, 43, 13, 43, BLOCK.WARM_BRICK);
      world.fillBox(19, 8, 4, 29, 12, 5, BLOCK.GLASS);
      world.fillBox(20, 5, 21, 28, 6, 26, BLOCK.WOOD_PLANKS);
      world.fillBox(22, 7, 22, 26, 7, 25, BLOCK.COPPER_BLOCK);
      world.setBaseBlock(24, 8, 23, BLOCK.STEAM_LIGHT);
      for (let i = 0; i < 8; i++) {
        world.fillBox(12 + i, 5 + i, 15, 13 + i, 5 + i, 17, BLOCK.COPPER_BLOCK);
      }
      world.fillBox(19, 12, 10, 30, 12, 15, BLOCK.COPPER_BLOCK);
      world.setBaseBlock(24, 13, 12, BLOCK.STEAM_LIGHT);
      world.fillBox(33, 5, 18, 38, 10, 29, BLOCK.WOOD_LOG);
      world.fillBox(34, 6, 19, 37, 9, 28, BLOCK.BOOKSHELF);
      world.setBaseBlock(35, 11, 24, BLOCK.LANTERN);
      buildLanternPost(world, 12, 5, 32, BLOCK.STEAM_LIGHT);
      buildLanternPost(world, 36, 5, 32, BLOCK.STEAM_LIGHT);
    },
  },

  // 02. カゲミチ
  {
    num: '02',
    id: 'kagemichi',
    neighborName: 'カゲミチ',
    title: 'おわりの駅',
    description: '終電が去った静かなホームと、広大な夜霧の大地へ伸びる見えない線路。',
    questText: '終点ホーム周辺のオーブを探そう',
    npcGreeting: '終電はもう行ってしまったよ。でもここなら、好きな場所へ線路を繋げる。',
    npcExtraDialogues: [
      '線路の先には静かな夜の丘が広がっているんだ。歩いてみるといいよ。',
      '迷い霧のイベントが起きたら、ランタンの近くに避難すると安心だよ。',
    ],
    guestIds: ['tokitsugi', 'hoshihakobi'],
    skyColor: '#131b2e',
    fogColor: '#1a2540',
    fogNear: 22,
    fogFar: 66,
    ambientColor: '#98b4e6',
    ambientIntensity: 0.72,
    sunColor: '#ffe0a3',
    sunIntensity: 0.9,
    particleColor: '#c4d9ff',
    particleMotion: 'float',
    recommendedBlocks: [
      BLOCK.STATION_TILE, BLOCK.RAIL_BLOCK, BLOCK.FOG_GLASS,
      BLOCK.LANTERN, BLOCK.NIGHT_COBBLE, BLOCK.WOOD_PLANKS,
      BLOCK.COPPER_BLOCK, BLOCK.STREET_LAMP, BLOCK.CLOUD_BLOCK,
    ],
    spawn48: [24.5, 7, 34.5],
    npc48: [24.5, 6, 25.5],
    orbs48: [[8.5, 7.5, 24.5], [39.5, 7.5, 24.5], [24.5, 13.5, 14.5]],
    outerBiome: {
      seed: 2,
      baseBlock: BLOCK.STONE,
      topBlock: BLOCK.NIGHT_COBBLE,
      accentBlock: BLOCK.STATION_TILE,
      lightBlock: BLOCK.LANTERN,
      treeLeaf: BLOCK.FOG_GLASS,
    },
    generateCenter(world) {
      world.fillBox(2, 0, 2, 45, 2, 45, BLOCK.NIGHT_COBBLE);
      world.fillBox(2, 3, 14, 45, 3, 16, BLOCK.RAIL_BLOCK);
      world.fillBox(2, 3, 31, 45, 3, 33, BLOCK.RAIL_BLOCK);
      world.fillBox(5, 3, 18, 42, 5, 29, BLOCK.STATION_TILE);
      for (let x = 8; x <= 40; x += 8) {
        world.fillBox(x, 6, 20, x, 11, 20, BLOCK.WOOD_LOG);
        world.fillBox(x, 6, 27, x, 11, 27, BLOCK.WOOD_LOG);
        world.setBaseBlock(x, 10, 21, BLOCK.LANTERN);
        world.setBaseBlock(x, 10, 26, BLOCK.LANTERN);
      }
      world.fillBox(7, 12, 19, 41, 12, 28, BLOCK.ROOF_TILE);
      for (let i = 0; i < 6; i++) {
        world.fillBox(22, 6 + i, 19 - i, 26, 6 + i, 19 - i, BLOCK.STATION_TILE);
      }
      world.fillBox(21, 12, 12, 27, 12, 15, BLOCK.FOG_GLASS);
      buildLanternPost(world, 12, 6, 24, BLOCK.LANTERN);
      buildLanternPost(world, 36, 6, 24, BLOCK.LANTERN);
    },
  },

  // 03. トキツギ
  {
    num: '03',
    id: 'tokitsugi',
    neighborName: 'トキツギ',
    title: '押し入れの時計工房',
    description: '畳と古木の隙間に巨大な真鍮の歯車が噛み合う、広大な時間職人の工房。',
    questText: '歯車のあいだの記憶オーブを集めよう',
    npcGreeting: '壊れた時間も、ブロックも、金の糸で繋ぎ直せばまた動き出すよ。',
    npcExtraDialogues: [
      '黄金のときイベントが来たら、ジャンプ力が上がって歯車の上にも楽に登れるよ！',
      '真鍮歯車と金の糸を組み合わせたクラフトも試してみてね。',
    ],
    guestIds: ['tomerun', 'henjiro'],
    skyColor: '#1f1914',
    fogColor: '#2b221a',
    fogNear: 24,
    fogFar: 68,
    ambientColor: '#f5d9a6',
    ambientIntensity: 0.78,
    sunColor: '#ffd478',
    sunIntensity: 1.0,
    particleColor: '#ffea94',
    particleMotion: 'float',
    recommendedBlocks: [
      BLOCK.BRASS_GEAR, BLOCK.TATAMI, BLOCK.GOLD_THREAD_LIGHT,
      BLOCK.WOOD_PLANKS, BLOCK.WOOD_LOG, BLOCK.LANTERN,
      BLOCK.BOOKSHELF, BLOCK.GLASS, BLOCK.GOLD_PILLAR,
    ],
    spawn48: [24.5, 6, 35.5],
    npc48: [24.5, 5, 28.5],
    orbs48: [[24.5, 14.5, 21.5], [12.5, 9.5, 16.5], [36.5, 10.5, 18.5]],
    outerBiome: {
      seed: 3,
      baseBlock: BLOCK.WOOD_LOG,
      topBlock: BLOCK.TATAMI,
      accentBlock: BLOCK.BRASS_GEAR,
      lightBlock: BLOCK.GOLD_THREAD_LIGHT,
    },
    generateCenter(world) {
      world.fillBox(4, 0, 4, 43, 4, 43, BLOCK.WOOD_LOG);
      world.fillBox(6, 4, 6, 41, 4, 41, BLOCK.TATAMI);
      const cx = 24;
      const cy = 11;
      const cz = 21;
      for (let dx = -6; dx <= 6; dx++) {
        for (let dy = -6; dy <= 6; dy++) {
          const d = Math.hypot(dx, dy);
          if (d >= 4.2 && d <= 6.2) {
            world.setBaseBlock(cx + dx, cy + dy, cz, BLOCK.BRASS_GEAR);
          } else if (d < 1.8) {
            world.setBaseBlock(cx + dx, cy + dy, cz, BLOCK.GOLD_THREAD_LIGHT);
          }
        }
      }
      for (let i = 0; i < 10; i++) {
        const ang = i * 0.65;
        const sx = Math.round(cx + Math.cos(ang) * 9);
        const sz = Math.round(cz + Math.sin(ang) * 9);
        world.fillBox(sx - 1, 5 + i, sz - 1, sx + 1, 5 + i, sz + 1, BLOCK.WOOD_PLANKS);
      }
      world.fillBox(8, 5, 12, 16, 8, 20, BLOCK.WOOD_PLANKS);
      world.fillBox(32, 5, 14, 40, 9, 22, BLOCK.BRASS_GEAR);
      world.setBaseBlock(12, 9, 16, BLOCK.GOLD_THREAD_LIGHT);
      world.setBaseBlock(36, 10, 18, BLOCK.GOLD_THREAD_LIGHT);
    },
  },

  // 04. ワスレダマ
  {
    num: '04',
    id: 'wasuredama',
    neighborName: 'ワスレダマ',
    title: '街灯の下の夜道',
    description: '雨上がりの石畳と水たまり、街灯の光の輪が静かに並ぶ広大な夜の路地。',
    questText: '夜道に落ちた記憶のオーブを集めよう',
    npcGreeting: '誰かが落としていった大切なもの、ここに置いてあるよ。街も自由に飾ってね。',
    npcExtraDialogues: [
      '路地の外には静かな並木道と離れのあずまやがあるよ。',
      '夜の街に街灯を増やしてあげると、きっと誰かが安心するね。',
    ],
    guestIds: ['kazoeru', 'susunomi'],
    skyColor: '#111629',
    fogColor: '#19203b',
    fogNear: 22,
    fogFar: 64,
    ambientColor: '#9ab0e0',
    ambientIntensity: 0.72,
    sunColor: '#ffe3a8',
    sunIntensity: 0.9,
    particleColor: '#fff0b3',
    particleMotion: 'rise',
    recommendedBlocks: [
      BLOCK.NIGHT_COBBLE, BLOCK.PUDDLE_WATER, BLOCK.STREET_LAMP,
      BLOCK.WARM_BRICK, BLOCK.WOOD_PLANKS, BLOCK.GLASS,
      BLOCK.LANTERN, BLOCK.ROOF_TILE, BLOCK.DREAM_FLOWER,
    ],
    spawn48: [24.5, 6, 36.5],
    npc48: [24.5, 5, 25.5],
    orbs48: [[11.5, 6.5, 24.5], [37.5, 6.5, 24.5], [24.5, 12.5, 11.5]],
    outerBiome: {
      seed: 4,
      baseBlock: BLOCK.STONE,
      topBlock: BLOCK.NIGHT_COBBLE,
      accentBlock: BLOCK.WARM_BRICK,
      lightBlock: BLOCK.STREET_LAMP,
      treeLeaf: BLOCK.LEAVES,
    },
    generateCenter(world) {
      world.fillBox(2, 0, 2, 45, 4, 45, BLOCK.NIGHT_COBBLE);
      world.fillBox(14, 4, 15, 20, 4, 21, BLOCK.PUDDLE_WATER);
      world.fillBox(28, 4, 27, 34, 4, 33, BLOCK.PUDDLE_WATER);
      const houses: Array<[number, number]> = [[6, 6], [34, 6], [6, 34], [34, 34]];
      for (const [hx, hz] of houses) {
        world.fillBox(hx, 5, hz, hx + 7, 9, hz + 7, BLOCK.WARM_BRICK);
        world.fillBox(hx + 1, 6, hz + 1, hx + 6, 8, hz + 6, BLOCK.AIR);
        world.fillBox(hx - 1, 10, hz - 1, hx + 8, 10, hz + 8, BLOCK.ROOF_TILE);
        world.setBaseBlock(hx + 3, 7, hz, BLOCK.GLASS);
        world.setBaseBlock(hx + 3, 7, hz + 7, BLOCK.GLASS);
        world.setBaseBlock(hx + 3, 6, hz + 3, BLOCK.LANTERN);
      }
      for (const [lx, lz] of [[20, 20], [28, 20], [20, 28], [28, 28], [12, 24], [36, 24]]) {
        world.fillBox(lx, 5, lz, lx, 9, lz, BLOCK.COBBLESTONE);
        world.setBaseBlock(lx, 10, lz, BLOCK.STREET_LAMP);
      }
      world.fillBox(21, 5, 9, 27, 11, 13, BLOCK.COBBLESTONE);
      for (let i = 0; i < 6; i++) {
        world.fillBox(22, 5 + i, 14 + i, 26, 5 + i, 14 + i, BLOCK.WOOD_PLANKS);
      }
    },
  },

  // 05. ヌクモリ
  {
    num: '05',
    id: 'nukumori',
    neighborName: 'ヌクモリ',
    title: '真冬の自販機裏と公園',
    description: '広大な雪原と凍った池、青白く光る自販機の裏に暖かい小屋がある。',
    questText: '雪の公園でぬくもりのオーブを見つけよう',
    npcGreeting: '寒い夜だね。自販機の裏はぽかぽかだよ。雪のかまくらでも作ってみる？',
    npcExtraDialogues: [
      '雪原の奥にも雪だるまみたいな松林が続いているよ。',
      'ぬくもりが減ったら、ぼくやランタンの近くに来ればすぐ回復するよ！',
    ],
    guestIds: ['tomerun', 'susunomi'],
    skyColor: '#182438',
    fogColor: '#253754',
    fogNear: 22,
    fogFar: 66,
    ambientColor: '#c4deff',
    ambientIntensity: 0.85,
    sunColor: '#ffe3bd',
    sunIntensity: 0.95,
    particleColor: '#ffffff',
    particleMotion: 'fall',
    recommendedBlocks: [
      BLOCK.SNOW, BLOCK.ICE, BLOCK.VENDING_LIGHT,
      BLOCK.WARM_BRICK, BLOCK.LANTERN, BLOCK.WOOD_LOG,
      BLOCK.WOOD_PLANKS, BLOCK.STEAM_LIGHT, BLOCK.MINT_ICE,
    ],
    spawn48: [24.5, 7, 35.5],
    npc48: [24.5, 6, 24.5],
    orbs48: [[13.5, 8.5, 16.5], [35.5, 9.5, 16.5], [24.5, 11.5, 19.5]],
    outerBiome: {
      seed: 5,
      baseBlock: BLOCK.DIRT,
      topBlock: BLOCK.SNOW,
      accentBlock: BLOCK.ICE,
      lightBlock: BLOCK.VENDING_LIGHT,
      treeLeaf: BLOCK.SNOW,
    },
    generateCenter(world) {
      for (let x = 2; x < 46; x++) {
        for (let z = 2; z < 46; z++) {
          const h = 5 + Math.round(noise2D(x, z, 5) * 1.4);
          world.fillBox(x, 0, z, x, h - 1, z, BLOCK.DIRT);
          world.setBaseBlock(x, h, z, BLOCK.SNOW);
        }
      }
      world.fillBox(9, 4, 24, 18, 5, 34, BLOCK.ICE);
      world.fillBox(21, 5, 17, 27, 10, 22, BLOCK.WARM_BRICK);
      world.fillBox(22, 6, 18, 26, 9, 21, BLOCK.AIR);
      world.fillBox(22, 6, 22, 26, 9, 22, BLOCK.VENDING_LIGHT);
      world.setBaseBlock(24, 6, 19, BLOCK.STEAM_LIGHT);
      world.fillBox(20, 11, 16, 28, 11, 23, BLOCK.SNOW);
      buildTree(world, 12, 6, 14, BLOCK.SNOW);
      buildTree(world, 36, 6, 15, BLOCK.SNOW);
      buildTree(world, 37, 6, 33, BLOCK.SNOW);
      world.fillBox(29, 6, 26, 33, 6, 27, BLOCK.WOOD_PLANKS);
      buildLanternPost(world, 28, 6, 26, BLOCK.LANTERN);
    },
  },

  // 06. ヘンジロウ
  {
    num: '06',
    id: 'henjiro',
    neighborName: 'ヘンジロウ',
    title: '赤いポストの書斎',
    description: '巨大な赤い円筒ポストの書斎と、その外に広がる手紙と本棚の庭園。',
    questText: '書斎と庭園の記憶オーブを集めよう',
    npcGreeting: '届かなかった手紙に、そっと返事を書いているんだ。本棚の塔を伸ばしてみて。',
    npcExtraDialogues: [
      'ポストの外側へ抜ける通路から、月あかりの本棚庭園へ出られるよ。',
      '手紙ブロックをたくさん集めると、特別な灯りがクラフトできるんだ。',
    ],
    guestIds: ['wasuredama', 'tsumazuki'],
    skyColor: '#1b1626',
    fogColor: '#291e36',
    fogNear: 22,
    fogFar: 66,
    ambientColor: '#ffd9b8',
    ambientIntensity: 0.78,
    sunColor: '#ffe8b5',
    sunIntensity: 1.0,
    particleColor: '#fff2d6',
    particleMotion: 'fall',
    recommendedBlocks: [
      BLOCK.POST_RED, BLOCK.BOOKSHELF, BLOCK.LETTER_BLOCK,
      BLOCK.DEEP_GREEN_WOOD, BLOCK.WOOD_PLANKS, BLOCK.LANTERN,
      BLOCK.GLASS, BLOCK.MORNING_WINDOW, BLOCK.GOLD_PILLAR,
    ],
    spawn48: [24.5, 6, 33.5],
    npc48: [24.5, 5, 24.5],
    orbs48: [[15.5, 11.5, 18.5], [33.5, 13.5, 18.5], [24.5, 16.5, 14.5]],
    outerBiome: {
      seed: 6,
      baseBlock: BLOCK.DEEP_GREEN_WOOD,
      topBlock: BLOCK.WOOD_PLANKS,
      accentBlock: BLOCK.POST_RED,
      lightBlock: BLOCK.LANTERN,
    },
    generateCenter(world) {
      const cx = 24;
      const cz = 24;
      for (let x = 4; x <= 44; x++) {
        for (let z = 4; z <= 44; z++) {
          const d = Math.hypot(x - cx, z - cz);
          if (d <= 19) {
            world.fillBox(x, 0, z, x, 3, z, BLOCK.DEEP_GREEN_WOOD);
            world.setBaseBlock(x, 4, z, (x + z) % 2 === 0 ? BLOCK.WOOD_PLANKS : BLOCK.DEEP_GREEN_WOOD);
          }
          if (d >= 17.5 && d <= 19.5) {
            // 南側に出入口を開けて外周と繋ぐ
            if (!(z > 38 && Math.abs(x - 24) <= 2)) {
              world.fillBox(x, 5, z, x, 9, z, BLOCK.DEEP_GREEN_WOOD);
              world.fillBox(x, 10, z, x, 18, z, BLOCK.POST_RED);
            }
          }
        }
      }
      world.fillBox(22, 11, 4, 26, 15, 7, BLOCK.GLASS);
      world.fillBox(13, 5, 16, 17, 10, 20, BLOCK.BOOKSHELF);
      world.fillBox(31, 5, 16, 35, 12, 20, BLOCK.BOOKSHELF);
      world.fillBox(18, 8, 22, 20, 8, 24, BLOCK.LETTER_BLOCK);
      world.fillBox(26, 10, 19, 29, 10, 21, BLOCK.LETTER_BLOCK);
      world.fillBox(22, 14, 13, 26, 14, 16, BLOCK.LETTER_BLOCK);
      world.setBaseBlock(24, 15, 14, BLOCK.LANTERN);
      buildLanternPost(world, 20, 5, 29, BLOCK.LANTERN);
      buildLanternPost(world, 28, 5, 29, BLOCK.LANTERN);
    },
  },

  // 07. ツマヅキ
  {
    num: '07',
    id: 'tsumazuki',
    neighborName: 'ツマヅキ',
    title: '朝の階段の踊り場',
    description: '朝の光の柱が差し込む、四方へ立体的に繋がる不思議な大理石の階段とテラス。',
    questText: '踊り場と庭園の記憶オーブを探そう',
    npcGreeting: 'あわてないで、だいじょうぶ。一段ずつゆっくり登っていこう。',
    npcExtraDialogues: [
      '外のテラスにも朝の光がいっぱい差し込んでいるよ。',
      '高い場所から飛び降りる前に、ブロックで足場を作ると安全だよ！',
    ],
    guestIds: ['ashitayobi', 'kazoeru'],
    skyColor: '#8ebce8',
    fogColor: '#cbe3fa',
    fogNear: 26,
    fogFar: 78,
    ambientColor: '#fff5e4',
    ambientIntensity: 0.92,
    sunColor: '#fff0c7',
    sunIntensity: 1.2,
    particleColor: '#fff7d6',
    particleMotion: 'float',
    recommendedBlocks: [
      BLOCK.MARBLE, BLOCK.MORNING_WINDOW, BLOCK.WOOD_PLANKS,
      BLOCK.GOLD_PILLAR, BLOCK.GLASS, BLOCK.LANTERN,
      BLOCK.DEEP_GREEN_WOOD, BLOCK.DREAM_FLOWER, BLOCK.CLOUD_BLOCK,
    ],
    spawn48: [24.5, 6, 34.5],
    npc48: [24.5, 5, 24.5],
    orbs48: [[11.5, 13.5, 24.5], [37.5, 13.5, 24.5], [24.5, 18.5, 11.5]],
    outerBiome: {
      seed: 7,
      baseBlock: BLOCK.MARBLE,
      topBlock: BLOCK.GRASS,
      accentBlock: BLOCK.MARBLE,
      lightBlock: BLOCK.MORNING_WINDOW,
      treeLeaf: BLOCK.LEAVES,
    },
    generateCenter(world) {
      world.fillBox(6, 0, 6, 41, 4, 41, BLOCK.MARBLE);
      for (let i = 0; i < 8; i++) {
        world.fillBox(19 - i, 5 + i, 22, 19 - i, 5 + i, 26, BLOCK.MARBLE);
        world.fillBox(29 + i, 5 + i, 22, 29 + i, 5 + i, 26, BLOCK.MARBLE);
        world.fillBox(22, 5 + i, 19 - i, 26, 5 + i, 19 - i, BLOCK.MARBLE);
      }
      world.fillBox(8, 12, 20, 13, 12, 28, BLOCK.WOOD_PLANKS);
      world.fillBox(35, 12, 20, 40, 12, 28, BLOCK.WOOD_PLANKS);
      world.fillBox(18, 12, 8, 30, 12, 13, BLOCK.MARBLE);
      world.fillBox(20, 13, 8, 28, 17, 8, BLOCK.MORNING_WINDOW);
      world.fillBox(22, 17, 9, 26, 17, 13, BLOCK.MARBLE);
      for (let i = 0; i < 5; i++) {
        world.fillBox(19, 13 + i, 12 - i, 21, 13 + i, 12 - i, BLOCK.GOLD_PILLAR);
      }
      buildLanternPost(world, 20, 5, 28, BLOCK.LANTERN);
      buildLanternPost(world, 28, 5, 28, BLOCK.LANTERN);
    },
  },

  // 08. カゾエル
  {
    num: '08',
    id: 'kazoeru',
    neighborName: 'カゾエル',
    title: '夜の公園とベンチの下',
    description: '広大な芝生と煉瓦塀の夜の公園。ベンチの下から秘密の数えもの部屋へ降りられる。',
    questText: '公園と地下の数え部屋でオーブを見つけよう',
    npcGreeting: 'きみの今日のがんばり、ちゃんと数えてるよ。地下の部屋も覗いてみて。',
    npcExtraDialogues: [
      '公園の煉瓦塀の外には、大きな夜の森が広がっているんだ。',
      '地下の黒板部屋を広く掘り抜いて、秘密基地にするのもおすすめだよ！',
    ],
    guestIds: ['yumeatsume', 'wasuredama'],
    skyColor: '#131d30',
    fogColor: '#1b2a42',
    fogNear: 24,
    fogFar: 68,
    ambientColor: '#9ec2e8',
    ambientIntensity: 0.78,
    sunColor: '#ffe3a3',
    sunIntensity: 0.95,
    particleColor: '#b8f2ff',
    particleMotion: 'rise',
    recommendedBlocks: [
      BLOCK.GRASS, BLOCK.PARK_BRICK, BLOCK.CHALKBOARD,
      BLOCK.WOOD_PLANKS, BLOCK.WOOD_LOG, BLOCK.LEAVES,
      BLOCK.LANTERN, BLOCK.STREET_LAMP, BLOCK.GLASS,
    ],
    spawn48: [24.5, 9, 35.5],
    npc48: [24.5, 8, 26.5],
    orbs48: [[24.5, 4.5, 24.5], [11.5, 9.5, 14.5], [36.5, 11.5, 16.5]],
    outerBiome: {
      seed: 8,
      baseBlock: BLOCK.DIRT,
      topBlock: BLOCK.GRASS,
      accentBlock: BLOCK.PARK_BRICK,
      lightBlock: BLOCK.STREET_LAMP,
      treeLeaf: BLOCK.LEAVES,
    },
    generateCenter(world) {
      world.fillBox(3, 0, 3, 44, 6, 44, BLOCK.DIRT);
      world.fillBox(3, 7, 3, 44, 7, 44, BLOCK.GRASS);
      world.fillBox(17, 2, 17, 31, 6, 31, BLOCK.AIR);
      world.fillBox(17, 1, 17, 31, 1, 31, BLOCK.WOOD_PLANKS);
      world.fillBox(18, 3, 17, 30, 5, 17, BLOCK.CHALKBOARD);
      world.setBaseBlock(20, 5, 20, BLOCK.LANTERN);
      world.setBaseBlock(28, 5, 20, BLOCK.LANTERN);
      world.setBaseBlock(20, 5, 28, BLOCK.LANTERN);
      world.setBaseBlock(28, 5, 28, BLOCK.LANTERN);
      world.fillBox(23, 7, 29, 25, 7, 33, BLOCK.AIR);
      for (let i = 0; i < 5; i++) {
        world.fillBox(23, 6 - i, 32 - i, 25, 6 - i, 32 - i, BLOCK.WOOD_PLANKS);
      }
      world.fillBox(4, 8, 4, 21, 10, 4, BLOCK.PARK_BRICK);
      world.fillBox(27, 8, 4, 43, 10, 4, BLOCK.PARK_BRICK);
      world.fillBox(4, 8, 4, 4, 10, 43, BLOCK.PARK_BRICK);
      world.fillBox(43, 8, 4, 43, 10, 43, BLOCK.PARK_BRICK);
      world.fillBox(20, 8, 16, 20, 13, 16, BLOCK.WOOD_LOG);
      world.fillBox(28, 8, 16, 28, 13, 16, BLOCK.WOOD_LOG);
      world.fillBox(20, 13, 16, 28, 13, 16, BLOCK.WOOD_LOG);
      buildTree(world, 11, 8, 14);
      buildTree(world, 36, 8, 16);
      buildTree(world, 12, 8, 34);
      buildLanternPost(world, 17, 8, 24, BLOCK.STREET_LAMP);
      buildLanternPost(world, 31, 8, 24, BLOCK.STREET_LAMP);
    },
  },

  // 09. トメルン
  {
    num: '09',
    id: 'tomerun',
    neighborName: 'トメルン',
    title: '冷蔵庫の奥の氷棚',
    description: 'ミントグリーンの氷壁と白い棚板、外周に氷河の丘が広がる時間保存室。',
    questText: '氷の棚に保存されたオーブを探そう',
    npcGreeting: '大切な時間、すこしだけ止めておけるよ。氷の棚を自由に組み替えてみて。',
    npcExtraDialogues: [
      'ミント氷の結晶は、クラフトすると光る時間ブロックになるよ。',
      '広くなった氷原の隅にも、ひっそりオーブが保存されているんだ。',
    ],
    guestIds: ['nukumori', 'namidabin'],
    skyColor: '#1a383a',
    fogColor: '#295759',
    fogNear: 22,
    fogFar: 68,
    ambientColor: '#c2fff5',
    ambientIntensity: 0.88,
    sunColor: '#e6fffb',
    sunIntensity: 1.05,
    particleColor: '#b8fff3',
    particleMotion: 'float',
    recommendedBlocks: [
      BLOCK.MINT_ICE, BLOCK.FROST_CRYSTAL, BLOCK.WHITE_SHELF,
      BLOCK.ICE, BLOCK.GLASS, BLOCK.SNOW,
      BLOCK.LANTERN, BLOCK.TEAR_CRYSTAL, BLOCK.GOLD_THREAD_LIGHT,
    ],
    spawn48: [24.5, 6, 36.5],
    npc48: [24.5, 5, 25.5],
    orbs48: [[12.5, 11.5, 14.5], [36.5, 11.5, 14.5], [24.5, 16.5, 12.5]],
    outerBiome: {
      seed: 9,
      baseBlock: BLOCK.MINT_ICE,
      topBlock: BLOCK.SNOW,
      accentBlock: BLOCK.WHITE_SHELF,
      lightBlock: BLOCK.FROST_CRYSTAL,
    },
    generateCenter(world) {
      world.fillBox(4, 0, 4, 43, 4, 43, BLOCK.MINT_ICE);
      world.fillBox(6, 4, 6, 41, 4, 41, BLOCK.WHITE_SHELF);
      world.fillBox(4, 5, 4, 43, 17, 5, BLOCK.MINT_ICE);
      world.fillBox(4, 5, 4, 5, 16, 21, BLOCK.MINT_ICE);
      world.fillBox(4, 5, 27, 5, 16, 43, BLOCK.MINT_ICE);
      world.fillBox(42, 5, 4, 43, 16, 21, BLOCK.MINT_ICE);
      world.fillBox(42, 5, 27, 43, 16, 43, BLOCK.MINT_ICE);
      world.fillBox(7, 9, 6, 19, 9, 17, BLOCK.WHITE_SHELF);
      world.fillBox(29, 9, 6, 40, 9, 17, BLOCK.WHITE_SHELF);
      world.fillBox(16, 14, 6, 32, 14, 15, BLOCK.WHITE_SHELF);
      world.fillBox(22, 6, 19, 26, 6, 21, BLOCK.ICE);
      world.fillBox(18, 8, 18, 21, 8, 20, BLOCK.ICE);
      world.fillBox(27, 8, 18, 30, 8, 20, BLOCK.ICE);
      world.fillBox(22, 12, 16, 26, 12, 18, BLOCK.ICE);
      world.fillBox(12, 5, 27, 13, 11, 28, BLOCK.FROST_CRYSTAL);
      world.fillBox(35, 5, 27, 36, 11, 28, BLOCK.FROST_CRYSTAL);
      world.setBaseBlock(24, 15, 11, BLOCK.FROST_CRYSTAL);
    },
  },

  // 10. ホシハコビ
  {
    num: '10',
    id: 'hoshihakobi',
    neighborName: 'ホシハコビ',
    title: '屋根の上と星の工房',
    description: '眠る町の瓦屋根と星空に浮かぶ星くず島が連なる、広大な夜空のアスレチック。',
    questText: '屋根と星の島を巡ってオーブを集めよう',
    npcGreeting: '今夜は星がよく見えるよ。屋根と屋根を繋いで、新しい星座の道を作ろう。',
    npcExtraDialogues: [
      '流れ星シャワーが来たら、空から星くずオーブが降ってくるよ！',
      '遠くの浮島まで星くずブロックで橋を架けてみるのも素敵だね。',
    ],
    guestIds: ['kagemichi', 'ashitayobi'],
    skyColor: '#0c1026',
    fogColor: '#161d40',
    fogNear: 24,
    fogFar: 74,
    ambientColor: '#9eb0f0',
    ambientIntensity: 0.76,
    sunColor: '#ffe79e',
    sunIntensity: 0.95,
    particleColor: '#fff1a6',
    particleMotion: 'float',
    recommendedBlocks: [
      BLOCK.ROOF_TILE, BLOCK.STAR_STONE, BLOCK.WOOD_PLANKS,
      BLOCK.GLASS, BLOCK.LANTERN, BLOCK.GOLD_THREAD_LIGHT,
      BLOCK.NIGHT_COBBLE, BLOCK.CLOUD_BLOCK, BLOCK.WARM_BRICK,
    ],
    spawn48: [24.5, 11, 28.5],
    npc48: [24.5, 10, 23.5],
    orbs48: [[11.5, 12.5, 14.5], [37.5, 14.5, 15.5], [24.5, 19.5, 10.5]],
    outerBiome: {
      seed: 10,
      baseBlock: BLOCK.NIGHT_COBBLE,
      topBlock: BLOCK.ROOF_TILE,
      accentBlock: BLOCK.STAR_STONE,
      lightBlock: BLOCK.GOLD_THREAD_LIGHT,
      floating: true,
    },
    generateCenter(world) {
      world.fillBox(2, 0, 2, 45, 2, 45, BLOCK.NIGHT_COBBLE);
      world.fillBox(18, 3, 18, 30, 9, 30, BLOCK.WOOD_PLANKS);
      world.fillBox(17, 9, 17, 31, 9, 31, BLOCK.ROOF_TILE);
      world.fillBox(21, 9, 21, 27, 9, 27, BLOCK.GLASS);
      const roofs: Array<[number, number, number, number, number]> = [
        [7, 10, 15, 18, 10], [33, 11, 41, 19, 12],
        [8, 28, 15, 36, 9], [33, 28, 41, 36, 11],
      ];
      for (const [x0, z0, x1, z1, h] of roofs) {
        world.fillBox(x0, 3, z0, x1, h - 1, z1, BLOCK.WARM_BRICK);
        world.fillBox(x0 - 1, h, z0 - 1, x1 + 1, h, z1 + 1, BLOCK.ROOF_TILE);
        world.setBaseBlock(Math.floor((x0 + x1) / 2), h + 1, Math.floor((z0 + z1) / 2), BLOCK.STAR_STONE);
      }
      for (let i = 0; i < 9; i++) {
        world.fillBox(23, 10 + i, 18 - i, 25, 10 + i, 18 - i, BLOCK.STAR_STONE);
      }
      world.fillBox(21, 18, 8, 27, 18, 11, BLOCK.STAR_STONE);
    },
  },

  // 11. ユメアツメ
  {
    num: '11',
    id: 'yumeatsume',
    neighborName: 'ユメアツメ',
    title: '西の丘のガラス温室',
    description: '西の丘の上に建つ鉄骨とガラスの大温室。周囲に桜色の花畑と丘が広がる。',
    questText: 'ガラス温室と花の丘のオーブを見つけよう',
    npcGreeting: 'ここにある夢に賞味期限はないよ。温室にお花やガラスをもっと増やしてみて。',
    npcExtraDialogues: [
      '丘の外側には、たくさんの木々と秘密のあずまやが並んでいるよ。',
      '夢の花とガラスをクラフトすると、さくら色の夢あかりが作れるよ！',
    ],
    guestIds: ['namidabin', 'henjiro'],
    skyColor: '#291c33',
    fogColor: '#3d284d',
    fogNear: 24,
    fogFar: 70,
    ambientColor: '#ffcce3',
    ambientIntensity: 0.82,
    sunColor: '#ffd1e8',
    sunIntensity: 1.0,
    particleColor: '#ffb3d9',
    particleMotion: 'rise',
    recommendedBlocks: [
      BLOCK.GREENHOUSE_FRAME, BLOCK.DREAM_FLOWER, BLOCK.SAKURA_LAMP,
      BLOCK.GRASS, BLOCK.GLASS, BLOCK.WOOD_PLANKS,
      BLOCK.MARBLE, BLOCK.WATER, BLOCK.LANTERN,
    ],
    spawn48: [24.5, 7, 36.5],
    npc48: [24.5, 6, 26.5],
    orbs48: [[14.5, 8.5, 20.5], [34.5, 8.5, 20.5], [24.5, 14.5, 20.5]],
    outerBiome: {
      seed: 11,
      baseBlock: BLOCK.DIRT,
      topBlock: BLOCK.GRASS,
      accentBlock: BLOCK.DREAM_FLOWER,
      lightBlock: BLOCK.SAKURA_LAMP,
      treeLeaf: BLOCK.DREAM_FLOWER,
    },
    generateCenter(world) {
      for (let x = 2; x < 46; x++) {
        for (let z = 2; z < 46; z++) {
          const dist = Math.hypot(x - 24, z - 22);
          const h = dist < 17 ? 5 : Math.max(3, Math.round(5 - (dist - 17) * 0.22));
          world.fillBox(x, 0, z, x, h - 1, z, BLOCK.DIRT);
          world.setBaseBlock(x, h, z, BLOCK.GRASS);
        }
      }
      for (let x = 12; x <= 36; x++) {
        for (let z = 10; z <= 30; z++) {
          world.setBaseBlock(x, 5, z, (x + z) % 2 === 0 ? BLOCK.MARBLE : BLOCK.WOOD_PLANKS);
        }
      }
      for (let y = 6; y <= 12; y++) {
        for (let x = 12; x <= 36; x++) {
          world.setBaseBlock(x, y, 10, BLOCK.GREENHOUSE_FRAME);
          if (x < 22 || x > 26 || y > 9) {
            world.setBaseBlock(x, y, 30, BLOCK.GREENHOUSE_FRAME);
          }
        }
        for (let z = 10; z <= 30; z++) {
          world.setBaseBlock(12, y, z, BLOCK.GREENHOUSE_FRAME);
          world.setBaseBlock(36, y, z, BLOCK.GREENHOUSE_FRAME);
        }
      }
      world.fillBox(13, 13, 11, 35, 13, 29, BLOCK.GLASS);
      world.fillBox(14, 6, 13, 18, 6, 26, BLOCK.DREAM_FLOWER);
      world.fillBox(30, 6, 13, 34, 6, 26, BLOCK.DREAM_FLOWER);
      world.setBaseBlock(16, 7, 20, BLOCK.SAKURA_LAMP);
      world.setBaseBlock(32, 7, 20, BLOCK.SAKURA_LAMP);
      world.fillBox(22, 6, 18, 26, 7, 22, BLOCK.MARBLE);
      world.setBaseBlock(24, 8, 20, BLOCK.SAKURA_LAMP);
    },
  },

  // 12. ナミダビン
  {
    num: '12',
    id: 'namidabin',
    neighborName: 'ナミダビン',
    title: '地下の青い涙蔵',
    description: '青い発光結晶と静かな水面が広がる、常世町の地下深くの広大な神殿空間。',
    questText: '青い涙蔵に眠る記憶オーブを集めよう',
    npcGreeting: '泣いた日の涙も、ここでは青い宝石になるよ。結晶で自分だけの神殿を飾ってね。',
    npcExtraDialogues: [
      '水面を渡って遠くの離れ島へ行くと、青い涙結晶がたくさん見つかるよ。',
      'クラフト画面で、涙結晶から輝く宝石ブロックを作ってみてね。',
    ],
    guestIds: ['yumeatsume', 'tomerun'],
    skyColor: '#0b182e',
    fogColor: '#102647',
    fogNear: 20,
    fogFar: 66,
    ambientColor: '#8ac7ff',
    ambientIntensity: 0.78,
    sunColor: '#b3e0ff',
    sunIntensity: 0.95,
    particleColor: '#75ccff',
    particleMotion: 'rise',
    recommendedBlocks: [
      BLOCK.TEAR_CRYSTAL, BLOCK.MOSSY_STONE, BLOCK.WATER,
      BLOCK.STONE, BLOCK.GLASS, BLOCK.FROST_CRYSTAL,
      BLOCK.LANTERN, BLOCK.MARBLE, BLOCK.STAR_STONE,
    ],
    spawn48: [24.5, 7, 36.5],
    npc48: [24.5, 6, 25.5],
    orbs48: [[11.5, 8.5, 16.5], [37.5, 8.5, 16.5], [24.5, 13.5, 14.5]],
    outerBiome: {
      seed: 12,
      baseBlock: BLOCK.MOSSY_STONE,
      topBlock: BLOCK.MOSSY_STONE,
      accentBlock: BLOCK.MARBLE,
      lightBlock: BLOCK.TEAR_CRYSTAL,
      waterLevel: 4,
    },
    generateCenter(world) {
      world.fillBox(2, 0, 2, 45, 2, 45, BLOCK.MOSSY_STONE);
      world.fillBox(3, 3, 3, 44, 4, 44, BLOCK.WATER);
      world.fillBox(21, 3, 6, 27, 5, 41, BLOCK.MOSSY_STONE);
      world.fillBox(6, 3, 21, 41, 5, 27, BLOCK.MOSSY_STONE);
      world.fillBox(19, 3, 19, 29, 5, 29, BLOCK.MARBLE);
      for (const [ix, iz] of [[11, 15], [37, 15], [11, 34], [37, 34]]) {
        world.fillBox(ix - 3, 3, iz - 3, ix + 3, 5, iz + 3, BLOCK.MOSSY_STONE);
        world.fillBox(ix, 6, iz, ix, 10, iz, BLOCK.TEAR_CRYSTAL);
        world.fillBox(ix + 1, 6, iz, ix + 1, 8, iz, BLOCK.TEAR_CRYSTAL);
        world.fillBox(ix, 6, iz + 1, ix, 7, iz + 1, BLOCK.TEAR_CRYSTAL);
      }
      world.fillBox(18, 6, 12, 19, 13, 14, BLOCK.MOSSY_STONE);
      world.fillBox(29, 6, 12, 30, 13, 14, BLOCK.MOSSY_STONE);
      world.fillBox(18, 12, 12, 30, 12, 14, BLOCK.MOSSY_STONE);
      world.setBaseBlock(24, 13, 13, BLOCK.TEAR_CRYSTAL);
      world.fillBox(15, 5, 18, 17, 5, 20, BLOCK.STONE);
      world.fillBox(31, 5, 18, 33, 5, 20, BLOCK.STONE);
    },
  },

  // 13. アシタヨビ
  {
    num: '13',
    id: 'ashitayobi',
    neighborName: 'アシタヨビ',
    title: '東門と朝焼けの雲海',
    description: '石造りの壮大な東門から広がる広大な雲の浮島群。夜と朝のあいだの茜空。',
    questText: '朝焼けの雲海に浮かぶオーブを集めよう',
    npcGreeting: '新しい朝を届けに行こう！ 雲ブロックで空の島をどこまでも繋げられるよ。',
    npcExtraDialogues: [
      '東門の周りには8つもの雲の浮島が広がっているよ！ 橋を架けて探検しよう。',
      'すべてのステージを旅して、あなただけの常世町を完成させてね！',
    ],
    guestIds: ['hoshihakobi', 'tsumazuki'],
    skyColor: '#e88b76',
    fogColor: '#f5b493',
    fogNear: 28,
    fogFar: 86,
    ambientColor: '#ffe0c4',
    ambientIntensity: 0.92,
    sunColor: '#ffd485',
    sunIntensity: 1.25,
    particleColor: '#fff0ba',
    particleMotion: 'rise',
    recommendedBlocks: [
      BLOCK.CLOUD_BLOCK, BLOCK.DAWN_STONE, BLOCK.GOLD_PILLAR,
      BLOCK.SUNRISE_LIGHT, BLOCK.MARBLE, BLOCK.GLASS,
      BLOCK.LANTERN, BLOCK.DREAM_FLOWER, BLOCK.STAR_STONE,
    ],
    spawn48: [24.5, 9, 36.5],
    npc48: [24.5, 8, 28.5],
    orbs48: [[11.5, 11.5, 20.5], [37.5, 12.5, 20.5], [24.5, 17.5, 13.5]],
    outerBiome: {
      seed: 13,
      baseBlock: BLOCK.CLOUD_BLOCK,
      topBlock: BLOCK.CLOUD_BLOCK,
      accentBlock: BLOCK.DAWN_STONE,
      lightBlock: BLOCK.SUNRISE_LIGHT,
      floating: true,
    },
    generateCenter(world) {
      world.fillBox(16, 5, 24, 32, 7, 40, BLOCK.CLOUD_BLOCK);
      world.fillBox(18, 7, 26, 30, 7, 38, BLOCK.DAWN_STONE);
      world.fillBox(18, 8, 24, 20, 17, 26, BLOCK.GOLD_PILLAR);
      world.fillBox(28, 8, 24, 30, 17, 26, BLOCK.GOLD_PILLAR);
      world.fillBox(17, 17, 23, 31, 18, 27, BLOCK.DAWN_STONE);
      world.setBaseBlock(24, 19, 25, BLOCK.SUNRISE_LIGHT);
      world.fillBox(7, 8, 16, 15, 10, 24, BLOCK.CLOUD_BLOCK);
      world.setBaseBlock(11, 11, 20, BLOCK.SUNRISE_LIGHT);
      world.fillBox(33, 9, 16, 41, 11, 24, BLOCK.CLOUD_BLOCK);
      world.setBaseBlock(37, 12, 20, BLOCK.SUNRISE_LIGHT);
      world.fillBox(19, 14, 9, 29, 16, 17, BLOCK.CLOUD_BLOCK);
      world.fillBox(21, 16, 11, 27, 16, 15, BLOCK.DAWN_STONE);
      world.fillBox(15, 8, 22, 17, 8, 24, BLOCK.CLOUD_BLOCK);
      world.fillBox(31, 8, 22, 33, 8, 24, BLOCK.CLOUD_BLOCK);
      for (let i = 0; i < 6; i++) {
        world.fillBox(23, 9 + i, 22 - i, 25, 9 + i, 22 - i, BLOCK.CLOUD_BLOCK);
      }
    },
  },
];

export const STAGES: StageDefinition[] = RAW_STAGES.map(buildStage);

const stageById = new Map<string, StageDefinition>();
for (const s of STAGES) {
  stageById.set(s.id, s);
}

export function getStageById(id: string): StageDefinition {
  return stageById.get(id) ?? STAGES[0];
}
