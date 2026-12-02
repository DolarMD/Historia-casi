import type { BiomeId, MonsterKind, WorldGenConfig } from './types';
import { getBiomeTier } from './monsters';
import {
  ALL_BIOME_IDS,
  CLEARING_RADIUS_TILES,
  DEFAULT_WORLD_GEN_CONFIG,
  DEFAULT_WORLD_SEED,
  getBiomeAt,
  getMicroPoiReservationAt,
  getSiteReservationAt,
  getWorldGenConfigKey,
  getWorldSitesInBounds,
  isWaterBrook,
  seededHash2D,
} from './world';

export const PRIMORDIAL_STONE_COUNT = 16;
export const PRIMORDIAL_STONE_MAX_HP = 750;
export const PRIMORDIAL_STONE_W = 7;
export const PRIMORDIAL_STONE_H = 5;
export const PRIMORDIAL_STONE_MIN_CAMP_RADIUS = 155;

export type PrimordialStoneBossFlagKey =
  | 'firstBossDefeated'
  | 'rootBossDefeated'
  | 'emberBossDefeated'
  | 'mirageBossDefeated'
  | 'mireBossDefeated'
  | 'glacialBossDefeated'
  | 'hiveBossDefeated'
  | 'sandBossDefeated';

export interface PrimordialStoneBiomeRule {
  bossKind: MonsterKind;
  bossName: string;
  bossFlag: PrimordialStoneBossFlagKey;
  requiredPickTier: number;
}

export const PRIMORDIAL_STONE_BIOME_RULES: Record<BiomeId, PrimordialStoneBiomeRule> = {
  dawn_meadow: {
    bossKind: 'flash_sentinel',
    bossName: 'Centinela del Destello',
    bossFlag: 'firstBossDefeated',
    requiredPickTier: 2,
  },
  mossy_ruins: {
    bossKind: 'root_heart',
    bossName: 'El Corazón de Raíz',
    bossFlag: 'rootBossDefeated',
    requiredPickTier: 3,
  },
  autumn_maple: {
    bossKind: 'ember_reaper',
    bossName: 'El Segador de Brasas',
    bossFlag: 'emberBossDefeated',
    requiredPickTier: 4,
  },
  twilight_garden: {
    bossKind: 'mirage_sovereign',
    bossName: 'Soberana del Espejismo',
    bossFlag: 'mirageBossDefeated',
    requiredPickTier: 5,
  },
  misty_fen: {
    bossKind: 'mire_abomination',
    bossName: 'Abominación del Fango',
    bossFlag: 'mireBossDefeated',
    requiredPickTier: 5,
  },
  frost_pine: {
    bossKind: 'glacial_titan',
    bossName: 'Titán Glacial',
    bossFlag: 'glacialBossDefeated',
    requiredPickTier: 6,
  },
  golden_terrace: {
    bossKind: 'hive_queen',
    bossName: 'Reina de la Colmena',
    bossFlag: 'hiveBossDefeated',
    requiredPickTier: 6,
  },
  red_canyon: {
    bossKind: 'sand_emperor',
    bossName: 'Emperador de Arena',
    bossFlag: 'sandBossDefeated',
    requiredPickTier: 7,
  },
};

export interface PrimordialStoneLoreEntry {
  index: number;
  roman: string;
  biome: BiomeId;
  title: string;
  inscription: string;
  runeHex: string;
  glowHex: string;
  stoneTint: string;
}

export interface PrimordialStoneSite {
  index: number;
  roman: string;
  biome: BiomeId;
  title: string;
  tx: number;
  ty: number;
  w: number;
  h: number;
}

export const PRIMORDIAL_STONE_LORE: ReadonlyArray<PrimordialStoneLoreEntry> = [
  {
    index: 0,
    roman: 'I',
    biome: 'dawn_meadow',
    title: 'El Cielo Esmeralda',
    inscription:
      'Lo último que la humanidad contempló antes del silencio fue el cielo tornándose verde. Sin nubes ni trueno, una luz desconocida detuvo cada latido sobre la tierra.',
    runeHex: '#66f7c6',
    glowHex: '#8effda',
    stoneTint: '#4f6270',
  },
  {
    index: 1,
    roman: 'II',
    biome: 'dawn_meadow',
    title: 'Diez Mil Inviernos de Piedra',
    inscription:
      'Durante más de diez mil años permanecimos petrificados bajo esa claridad inmóvil. Torres, caminos y toda tecnología humana se deshicieron en polvo bajo el peso del tiempo.',
    runeHex: '#72f5b8',
    glowHex: '#9affcf',
    stoneTint: '#52656d',
  },
  {
    index: 2,
    roman: 'III',
    biome: 'mossy_ruins',
    title: 'Despertares Esporádicos',
    inscription:
      'Miles de humanos lograron romper la piedra de forma esporádica a lo largo de las eras, pero ninguno sobrevivió lo suficiente para levantar de nuevo algo duradero.',
    runeHex: '#66f29c',
    glowHex: '#96ffbe',
    stoneTint: '#4b6359',
  },
  {
    index: 3,
    roman: 'IV',
    biome: 'mossy_ruins',
    title: 'La Furia del Mundo Nuevo',
    inscription:
      'El planeta cambió en silencio: los insectos crecieron hasta volverse colosos y las bestias de la espesura adquirieron una violencia antinatural contra todo vestigio humano.',
    runeHex: '#5ee8a8',
    glowHex: '#8cffcb',
    stoneTint: '#465e57',
  },
  {
    index: 4,
    roman: 'V',
    biome: 'twilight_garden',
    title: 'Espectros del Ocaso',
    inscription:
      'Cuando cae la noche, fantasmas y espectros reclaman los bosques. Sus ecos vibran con la misma luz extraña que se apoderó del cielo y congeló nuestras vidas.',
    runeHex: '#94f7df',
    glowHex: '#bdffef',
    stoneTint: '#4d5873',
  },
  {
    index: 5,
    roman: 'VI',
    biome: 'twilight_garden',
    title: 'El Maná en la Sangre',
    inscription:
      'Una energía desconocida recorre ahora las piedras, las criaturas nocturnas y el interior de cada humano despierto: el maná. Perdimos todo, pero heredamos magia aún sin domar.',
    runeHex: '#7ef2ff',
    glowHex: '#b8f7ff',
    stoneTint: '#4a5570',
  },
  {
    index: 6,
    roman: 'VII',
    biome: 'golden_terrace',
    title: '¿Regalo o Maldición?',
    inscription:
      'Los sabios que tallaron estas estelas antes de caer dudaron siempre de su origen: ¿es el maná un regalo para sobrevivir en la oscuridad, o una condena marcada en nuestra carne?',
    runeHex: '#ffe278',
    glowHex: '#fff0ab',
    stoneTint: '#635c4e',
  },
  {
    index: 7,
    roman: 'VIII',
    biome: 'golden_terrace',
    title: 'Las Dieciséis Rocas Primogénitas',
    inscription:
      'Antes de que las ciudades fueran polvo, dieciséis Rocas Primogénitas brotaron como pilares colosales. Su piedra oscura no nació de la corteza de este mundo.',
    runeHex: '#ffd966',
    glowHex: '#ffeba3',
    stoneTint: '#665b4a',
  },
  {
    index: 8,
    roman: 'IX',
    biome: 'autumn_maple',
    title: 'El Filtro Milenario',
    inscription:
      'Al filtrarse el maná a través de las Rocas Primogénitas durante más de diez milenios, la energía se fue condensando capa tras capa en el corazón de cada región.',
    runeHex: '#ffaf66',
    glowHex: '#ffd1a3',
    stoneTint: '#5e504c',
  },
  {
    index: 9,
    roman: 'X',
    biome: 'autumn_maple',
    title: 'El Despertar de los Jefes',
    inscription:
      'Donde el maná filtrado se concentró sin medida, dio forma y voluntad a criaturas poderosas. Cada bioma engendró así guardianes nacidos de aquella luz primitiva.',
    runeHex: '#ff9d5c',
    glowHex: '#ffc59e',
    stoneTint: '#594b4a',
  },
  {
    index: 10,
    roman: 'XI',
    biome: 'frost_pine',
    title: 'Cicatrices de Ocho Biomas',
    inscription:
      'Hielos perpetuos, brumas pantanosas y cañones rojos quedaron divididos por el pulso de estas dieciséis estelas. Dos yacen en cada bioma como testigos mudos del cataclismo.',
    runeHex: '#84ecff',
    glowHex: '#bdf4ff',
    stoneTint: '#4d6073',
  },
  {
    index: 11,
    roman: 'XII',
    biome: 'frost_pine',
    title: 'Ecos del Destello',
    inscription:
      'En la pradera central aún resuena el primer sello. Quien invoque al Centinela del Destello verá cómo la piedra y el rayo obedecen a la misma fuerza antigua.',
    runeHex: '#7be3ff',
    glowHex: '#b3f0ff',
    stoneTint: '#485a6e',
  },
  {
    index: 12,
    roman: 'XIII',
    biome: 'misty_fen',
    title: 'Dureza Quebrantable',
    inscription:
      'Aunque su silencio parece eterno, un pico firme puede herir la corteza de las Rocas Primogénitas. Quien insista en golpearlas verá abrirse sus grietas luminosas.',
    runeHex: '#6df5bd',
    glowHex: '#a3ffda',
    stoneTint: '#425959',
  },
  {
    index: 13,
    roman: 'XIV',
    biome: 'misty_fen',
    title: 'La Promesa de la Ciencia',
    inscription:
      'Solo un sabio capaz de unir el saber perdido de la humanidad con la energía recién nacida comprenderá por qué las estrellas tornaron su brillo hacia nosotros.',
    runeHex: '#63e8b5',
    glowHex: '#9effda',
    stoneTint: '#3f5457',
  },
  {
    index: 14,
    roman: 'XV',
    biome: 'red_canyon',
    title: 'Aliento de Otra Dimensión',
    inscription:
      'La luz verde no era de este cielo. Nuestro mundo fue alcanzado por el roce de una dimensión distinta, hostil y peligrosa, que derramó su maná sobre la superficie.',
    runeHex: '#ff7894',
    glowHex: '#ffb0c2',
    stoneTint: '#5c454a',
  },
  {
    index: 15,
    roman: 'XVI',
    biome: 'red_canyon',
    title: 'El Báculo del Inframundo',
    inscription:
      'Cuando caiga la decimosexta Roca Primogénita, su esencia convergerá en el Báculo del Inframundo: la reliquia destinada a abrir el paso hacia aquel reino hostil.',
    runeHex: '#e67aff',
    glowHex: '#f5b8ff',
    stoneTint: '#524059',
  },
];

export function getPrimordialStoneLore(index: number): PrimordialStoneLoreEntry {
  const safeIdx = ((Math.floor(index) % PRIMORDIAL_STONE_COUNT) + PRIMORDIAL_STONE_COUNT) % PRIMORDIAL_STONE_COUNT;
  return PRIMORDIAL_STONE_LORE[safeIdx];
}

/** First 8 stones (1 per biome, even indices 0,2,...,14): hidden/extinguished until uncovered. */
export function isConcealedPrimordialStone(index: number): boolean {
  const safeIdx = ((Math.floor(index) % PRIMORDIAL_STONE_COUNT) + PRIMORDIAL_STONE_COUNT) % PRIMORDIAL_STONE_COUNT;
  return safeIdx % 2 === 0;
}

/** Second 8 stones (1 per biome, odd indices 1,3,...,15): protected by biome boss shield + zone pickaxe tier. */
export function isBossShieldedPrimordialStone(index: number): boolean {
  const safeIdx = ((Math.floor(index) % PRIMORDIAL_STONE_COUNT) + PRIMORDIAL_STONE_COUNT) % PRIMORDIAL_STONE_COUNT;
  return safeIdx % 2 === 1;
}

export function getPrimordialStoneBiomeRule(biome: BiomeId): PrimordialStoneBiomeRule {
  return PRIMORDIAL_STONE_BIOME_RULES[biome];
}

export function getPrimordialStoneRequiredPickTier(index: number): number {
  const lore = getPrimordialStoneLore(index);
  if (!isBossShieldedPrimordialStone(lore.index)) return 1;
  return PRIMORDIAL_STONE_BIOME_RULES[lore.biome].requiredPickTier;
}

export function isPrimordialStoneShieldActive(
  index: number,
  bossFlags: Partial<Record<PrimordialStoneBossFlagKey, boolean>>,
): boolean {
  const lore = getPrimordialStoneLore(index);
  if (!isBossShieldedPrimordialStone(lore.index)) return false;
  const rule = PRIMORDIAL_STONE_BIOME_RULES[lore.biome];
  return !bossFlags[rule.bossFlag];
}

const stoneSitesCache = new Map<string, PrimordialStoneSite[]>();

const MONUMENT_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [4, 0],
  [-4, 0],
  [0, 4],
  [0, -4],
];

const WATER_CHECK_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.7, 0.7],
  [-0.7, 0.7],
  [0.7, -0.7],
  [-0.7, -0.7],
];

function isTileDryAndUnreserved(
  px: number,
  py: number,
  seed: number,
  config: WorldGenConfig,
): boolean {
  if (getSiteReservationAt(px, py, seed, config)) return false;
  if (getMicroPoiReservationAt(px, py, seed, config)) return false;
  if (isWaterBrook(px, py, seed, config)) return false;
  return true;
}

function isCleanMonumentFootprint(
  tx: number,
  ty: number,
  seed: number,
  config: WorldGenConfig,
  placed: PrimordialStoneSite[],
  minStoneSpacing: number,
  minCampDist = PRIMORDIAL_STONE_MIN_CAMP_RADIUS,
): boolean {
  const cx = tx + PRIMORDIAL_STONE_W * 0.5;
  const cy = ty + PRIMORDIAL_STONE_H * 0.5;
  if (Math.hypot(cx, cy) < Math.max(minCampDist, CLEARING_RADIUS_TILES + 125)) {
    return false;
  }
  const minSpacingSq = minStoneSpacing * minStoneSpacing;
  for (let i = 0; i < placed.length; i++) {
    const prev = placed[i];
    const dx = cx - (prev.tx + prev.w * 0.5);
    const dy = cy - (prev.ty + prev.h * 0.5);
    if (dx * dx + dy * dy < minSpacingSq) {
      return false;
    }
  }

  // Fast-reject center and footprint corners before scanning all 81 margin tiles
  if (
    !isTileDryAndUnreserved(tx + 3, ty + 2, seed, config) ||
    !isTileDryAndUnreserved(tx, ty, seed, config) ||
    !isTileDryAndUnreserved(tx + PRIMORDIAL_STONE_W - 1, ty, seed, config) ||
    !isTileDryAndUnreserved(tx, ty + PRIMORDIAL_STONE_H - 1, seed, config) ||
    !isTileDryAndUnreserved(tx + PRIMORDIAL_STONE_W - 1, ty + PRIMORDIAL_STONE_H - 1, seed, config)
  ) {
    return false;
  }

  // Require a dry, site-free margin around the 7x5 colossal monument base
  for (let py = ty - 2; py <= ty + PRIMORDIAL_STONE_H + 1; py++) {
    for (let px = tx - 1; px <= tx + PRIMORDIAL_STONE_W; px++) {
      if (!isTileDryAndUnreserved(px, py, seed, config)) return false;
    }
  }
  return true;
}

function scoreAdvancedPlacement(
  cTx: number,
  cTy: number,
  seed: number,
  config: WorldGenConfig,
): number {
  const cx = cTx + PRIMORDIAL_STONE_W * 0.5;
  const cy = cTy + PRIMORDIAL_STONE_H * 0.5;
  const radial = Math.hypot(cx, cy);
  let score = Math.min(240, radial * 0.3);

  // Prefer proximity to mine sites (remote mining enclaves in advanced biomes)
  if (config.enabledSiteKinds.includes('mine')) {
    const nearbySites = getWorldSitesInBounds(
      cTx - 64,
      cTy - 64,
      cTx + 64,
      cTy + 64,
      seed,
      config,
      false,
    );
    let bestMineDist = Infinity;
    for (let i = 0; i < nearbySites.length; i++) {
      const site = nearbySites[i];
      if (site.kind !== 'mine') continue;
      const md = Math.hypot(site.centerTx - cx, site.centerTy - cy);
      if (md < bestMineDist) bestMineDist = md;
    }
    if (bestMineDist <= 68) {
      score += 360 - bestMineDist * 2.2;
    }
  }

  // Prefer coastal peninsulas / island formations surrounded by water
  let waterDirs = 0;
  for (let i = 0; i < WATER_CHECK_DIRS.length; i++) {
    const [dx, dy] = WATER_CHECK_DIRS[i];
    if (
      isWaterBrook(Math.round(cx + dx * 7), Math.round(cy + dy * 7), seed, config) ||
      isWaterBrook(Math.round(cx + dx * 13), Math.round(cy + dy * 13), seed, config)
    ) {
      waterDirs++;
    }
  }
  if (waterDirs >= 2) {
    score += 240 + waterDirs * 45;
  }

  return score;
}

function findStonePlacement(
  lore: PrimordialStoneLoreEntry,
  seed: number,
  config: WorldGenConfig,
  placed: PrimordialStoneSite[],
): PrimordialStoneSite {
  const enabledBiomes =
    config.enabledBiomes && config.enabledBiomes.length > 0 ? config.enabledBiomes : ALL_BIOME_IDS;
  const targetBiome: BiomeId = enabledBiomes.includes(lore.biome)
    ? lore.biome
    : enabledBiomes[lore.index % enabledBiomes.length] ?? 'dawn_meadow';
  const baseAngle = seededHash2D(lore.index * 37 + 11, lore.index * 53 + 29, seed + 9901) * Math.PI * 2;
  const isFirstMeadow = lore.index === 0;
  const isSecondMeadow = lore.index === 1;
  const isAdvancedBiome = targetBiome !== 'dawn_meadow';
  const biomeTier = getBiomeTier(targetBiome);

  const minR = isFirstMeadow
    ? 170
    : isSecondMeadow
      ? 200
      : biomeTier >= 4
        ? 390
        : biomeTier === 3
          ? 330
          : 270;
  const maxR = isFirstMeadow ? 620 : isSecondMeadow ? 700 : 1080;
  const rStep = isAdvancedBiome ? 20 : 12;
  const angleSamples = isAdvancedBiome ? 28 : 36;
  const minSpacing = isFirstMeadow ? 120 : isSecondMeadow ? 140 : 150;

  const firstMeadow = placed[0];

  if (isAdvancedBiome) {
    for (const strictSpacing of [minSpacing, 95, 42]) {
      let bestSite: { tx: number; ty: number; score: number } | null = null;
      let cleanCandidates = 0;
      const scanEnd = Math.min(maxR, minR + 380);
      for (let r = minR; r <= scanEnd; r += rStep) {
        for (let aIdx = 0; aIdx < angleSamples; aIdx++) {
          const angle = baseAngle + (aIdx / angleSamples) * Math.PI * 2;
          const tx = Math.round(Math.cos(angle) * r);
          const ty = Math.round(Math.sin(angle) * r);
          if (getBiomeAt(tx + 3, ty + 2, seed, config) !== targetBiome) continue;

          for (let oIdx = 0; oIdx < MONUMENT_OFFSETS.length; oIdx++) {
            const [ox, oy] = MONUMENT_OFFSETS[oIdx];
            const cTx = tx + ox;
            const cTy = ty + oy;
            if (oIdx > 0 && getBiomeAt(cTx + 3, cTy + 2, seed, config) !== targetBiome) continue;
            if (!isCleanMonumentFootprint(cTx, cTy, seed, config, placed, strictSpacing, minR - 20)) {
              continue;
            }
            cleanCandidates++;
            const score = scoreAdvancedPlacement(cTx, cTy, seed, config);
            if (!bestSite || score > bestSite.score) {
              bestSite = { tx: cTx, ty: cTy, score };
            }
            break;
          }
          if ((bestSite && bestSite.score >= 420) || cleanCandidates >= 4) break;
        }
        if ((bestSite && bestSite.score >= 420) || cleanCandidates >= 4) break;
      }
      if (bestSite) {
        return {
          index: lore.index,
          roman: lore.roman,
          biome: lore.biome,
          title: lore.title,
          tx: bestSite.tx,
          ty: bestSite.ty,
          w: PRIMORDIAL_STONE_W,
          h: PRIMORDIAL_STONE_H,
        };
      }
    }
  } else {
    for (const strictSpacing of [minSpacing, 80, 42]) {
      for (let r = minR; r <= maxR; r += rStep) {
        for (let aIdx = 0; aIdx < angleSamples; aIdx++) {
          const angle = baseAngle + (aIdx / angleSamples) * Math.PI * 2;
          const tx = Math.round(Math.cos(angle) * r);
          const ty = Math.round(Math.sin(angle) * r);

          if (isSecondMeadow && firstMeadow) {
            // Place second dawn_meadow stone broadly opposite the first one
            const dot = tx * firstMeadow.tx + ty * firstMeadow.ty;
            if (strictSpacing >= minSpacing && dot > 0) continue;
          }

          if (getBiomeAt(tx + 3, ty + 2, seed, config) !== targetBiome) continue;

          for (let oIdx = 0; oIdx < MONUMENT_OFFSETS.length; oIdx++) {
            const [ox, oy] = MONUMENT_OFFSETS[oIdx];
            const cTx = tx + ox;
            const cTy = ty + oy;
            if (oIdx > 0 && getBiomeAt(cTx + 3, cTy + 2, seed, config) !== targetBiome) continue;
            if (
              isCleanMonumentFootprint(
                cTx,
                cTy,
                seed,
                config,
                placed,
                strictSpacing,
                PRIMORDIAL_STONE_MIN_CAMP_RADIUS,
              )
            ) {
              return {
                index: lore.index,
                roman: lore.roman,
                biome: lore.biome,
                title: lore.title,
                tx: cTx,
                ty: cTy,
                w: PRIMORDIAL_STONE_W,
                h: PRIMORDIAL_STONE_H,
              };
            }
          }
        }
      }
    }
  }

  // Fallback outward spiral strictly outside the starter camp region
  for (let r = PRIMORDIAL_STONE_MIN_CAMP_RADIUS; r <= 1650; r += 10) {
    for (let aIdx = 0; aIdx < 40; aIdx++) {
      const angle = baseAngle + (aIdx / 40) * Math.PI * 2;
      const cTx = Math.round(Math.cos(angle) * r);
      const cTy = Math.round(Math.sin(angle) * r);
      if (getBiomeAt(cTx + 3, cTy + 2, seed, config) !== targetBiome) continue;
      if (isCleanMonumentFootprint(cTx, cTy, seed, config, placed, 24, PRIMORDIAL_STONE_MIN_CAMP_RADIUS)) {
        return {
          index: lore.index,
          roman: lore.roman,
          biome: lore.biome,
          title: lore.title,
          tx: cTx,
          ty: cTy,
          w: PRIMORDIAL_STONE_W,
          h: PRIMORDIAL_STONE_H,
        };
      }
    }
  }

  // Last-resort safe coordinate far from spawn
  const fallbackAngle = (lore.index / PRIMORDIAL_STONE_COUNT) * Math.PI * 2;
  const fallbackR = 200 + lore.index * 26;
  return {
    index: lore.index,
    roman: lore.roman,
    biome: lore.biome,
    title: lore.title,
    tx: Math.round(Math.cos(fallbackAngle) * fallbackR),
    ty: Math.round(Math.sin(fallbackAngle) * fallbackR),
    w: PRIMORDIAL_STONE_W,
    h: PRIMORDIAL_STONE_H,
  };
}

export function getPrimordialStoneSites(
  seed = DEFAULT_WORLD_SEED,
  config: WorldGenConfig = DEFAULT_WORLD_GEN_CONFIG,
): ReadonlyArray<PrimordialStoneSite> {
  if (config.primordialStonesEnabled === false) {
    return [];
  }

  const cacheKey = `${seed}:${getWorldGenConfigKey(config)}`;
  const cached = stoneSitesCache.get(cacheKey);
  if (cached) return cached;

  const placed: PrimordialStoneSite[] = [];
  for (const lore of PRIMORDIAL_STONE_LORE) {
    placed.push(findStonePlacement(lore, seed, config, placed));
  }

  if (stoneSitesCache.size >= 12) {
    const oldest = stoneSitesCache.keys().next().value;
    if (oldest !== undefined) stoneSitesCache.delete(oldest);
  }
  stoneSitesCache.set(cacheKey, placed);
  return placed;
}
