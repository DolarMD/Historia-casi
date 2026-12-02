import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { getTreeSizeVisualScale, isTorchStructureKind, ITEM_DEFINITIONS, resolveEquipmentVisuals } from '../items';
import { generateMineRockForTile } from '../mine';
import { PET_SPECS } from '../pets';
import { getPrimordialStoneLore, isPrimordialStoneShieldActive } from '../primordialStones';
import {
  GEM_ORE_VISUALS,
  GUIDE_APPEARANCE,
  SHADOW_APPEARANCE,
  SHADOW_NPC_EQUIPMENT,
  getAnimalShadowWidth,
  getMineChunkMeta,
  getMonsterShadowMetrics,
  getMonsterTopOffset,
  getTreeCanopyHpOffset,
  isGemOre,
  snapRenderCoord,
} from '../renderer';
import { DROP_LIFETIME_SECONDS, getSwingPhaseRatios, type GameSimulation } from '../simulation';
import { forEachTileMapInRange, tileMapGet, tileMapSet } from '../spatialMap';
import type {
  AnimalEntity,
  EquipmentVisuals,
  MonsterEntity,
  NpcEntity,
  PlacedStructure,
  TreeEntity,
  VillageRoof,
} from '../types';
import {
  BIOME_PALETTES,
  TILE_SIZE,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  getBiomeAt,
  getStructureAtTileFromMap,
  getWorldSitesInBounds,
} from '../world';
import type { BakedSprite, PixiTextureAtlas } from './textureAtlas';

function hexToNumber(hex: string): number {
  const clean = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
  const parsed = Number.parseInt(clean, 16);
  return Number.isFinite(parsed) ? parsed : 0xffffff;
}

import type { BiomeId, WorldSite } from '../types';

const WHITE_W = Texture.WHITE.orig.width || 16;
const WHITE_H = Texture.WHITE.orig.height || 16;

interface PooledSpriteEntry {
  sprite: Sprite;
  customTransform: boolean;
  alpha: number;
  tint: number;
  zIndex: number;
}

class SpritePool {
  readonly container: Container;
  private readonly entries: PooledSpriteEntry[] = [];
  private cursor = 0;
  private lastGeneration = -1;

  constructor(container: Container) {
    this.container = container;
  }

  beginFrame(generation = 0): void {
    if (generation !== this.lastGeneration) {
      this.lastGeneration = generation;
      for (let i = 0; i < this.entries.length; i++) {
        this.entries[i].sprite.texture = Texture.WHITE;
      }
    }
    this.cursor = 0;
  }

  acquireEntry(): PooledSpriteEntry {
    if (this.cursor < this.entries.length) {
      const entry = this.entries[this.cursor++];
      const sprite = entry.sprite;
      if (!sprite.visible) {
        sprite.visible = true;
      }
      if (entry.customTransform) {
        sprite.scale.set(1, 1);
        sprite.anchor.set(0, 0);
        sprite.rotation = 0;
        entry.customTransform = false;
      }
      if (entry.alpha !== 1) {
        sprite.alpha = 1;
        entry.alpha = 1;
      }
      if (entry.tint !== 0xffffff) {
        sprite.tint = 0xffffff;
        entry.tint = 0xffffff;
      }
      return entry;
    }
    const sprite = new Sprite(Texture.WHITE);
    sprite.anchor.set(0, 0);
    const entry: PooledSpriteEntry = {
      sprite,
      customTransform: false,
      alpha: 1,
      tint: 0xffffff,
      zIndex: 0,
    };
    this.entries.push(entry);
    this.container.addChild(sprite);
    this.cursor++;
    return entry;
  }

  endFrame(): void {
    for (let i = this.cursor; i < this.entries.length; i++) {
      const sprite = this.entries[i].sprite;
      if (sprite.visible) {
        sprite.visible = false;
      }
    }
  }

  destroy(): void {
    for (const entry of this.entries) {
      entry.sprite.destroy();
    }
    this.entries.length = 0;
  }
}

class GraphicsPool {
  readonly container: Container;
  private readonly items: Graphics[] = [];
  private cursor = 0;

  constructor(container: Container) {
    this.container = container;
  }

  beginFrame(): void {
    this.cursor = 0;
  }

  acquire(zIndex: number, alpha = 1): Graphics {
    if (this.cursor < this.items.length) {
      const g = this.items[this.cursor++];
      g.clear();
      g.visible = true;
      g.alpha = alpha;
      g.zIndex = zIndex;
      return g;
    }
    const g = new Graphics();
    g.alpha = alpha;
    g.zIndex = zIndex;
    this.items.push(g);
    this.container.addChild(g);
    this.cursor++;
    return g;
  }

  endFrame(): void {
    for (let i = this.cursor; i < this.items.length; i++) {
      this.items[i].visible = false;
    }
  }

  destroy(): void {
    for (const g of this.items) {
      g.destroy();
    }
    this.items.length = 0;
  }
}

interface PooledLabel {
  node: Text;
  text: string;
  fill: number;
  shadow: number;
}

class TextPool {
  readonly container: Container;
  private readonly items: PooledLabel[] = [];
  private cursor = 0;
  private resolution = 2;

  constructor(container: Container, initialScale: number) {
    this.container = container;
    this.resolution = Math.max(1, Math.round(initialScale));
  }

  beginFrame(renderScale: number): void {
    const targetRes = Math.max(1, Math.round(renderScale));
    if (targetRes !== this.resolution) {
      this.resolution = targetRes;
      for (const item of this.items) {
        item.node.resolution = targetRes;
      }
    }
    this.cursor = 0;
  }

  place(text: string, x: number, y: number, fill: number, shadow: number, zIndex: number): void {
    let entry: PooledLabel;
    if (this.cursor < this.items.length) {
      entry = this.items[this.cursor++];
      entry.node.visible = true;
    } else {
      const node = new Text({
        text: '',
        resolution: this.resolution,
        style: {
          fontFamily: '"Pixelify Sans", monospace',
          fontSize: 6,
          fontWeight: 'bold',
          fill,
          dropShadow: {
            color: shadow,
            alpha: 1,
            distance: 1,
            blur: 0,
            angle: Math.PI / 2,
          },
        },
      });
      node.anchor.set(0.5, 1);
      this.container.addChild(node);
      entry = { node, text: '', fill, shadow };
      this.items.push(entry);
      this.cursor++;
    }

    if (entry.text !== text) {
      entry.text = text;
      entry.node.text = text;
    }
    if (entry.fill !== fill) {
      entry.fill = fill;
      entry.node.style.fill = fill;
    }
    if (entry.shadow !== shadow) {
      entry.shadow = shadow;
      if (entry.node.style.dropShadow && typeof entry.node.style.dropShadow === 'object') {
        entry.node.style.dropShadow.color = shadow;
      }
    }
    entry.node.x = x;
    entry.node.y = y;
    entry.node.zIndex = zIndex;
  }

  endFrame(): void {
    for (let i = this.cursor; i < this.items.length; i++) {
      this.items[i].node.visible = false;
    }
  }

  destroy(): void {
    for (const item of this.items) {
      item.node.destroy();
    }
    this.items.length = 0;
  }
}

function drawDashedLine(
  g: Graphics,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  dashLen: number,
  gapLen: number,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len <= 0.001) return;
  const ux = dx / len;
  const uy = dy / len;
  const step = dashLen + gapLen;
  for (let d = 0; d < len; d += step) {
    const end = Math.min(len, d + dashLen);
    g.moveTo(x1 + ux * d, y1 + uy * d);
    g.lineTo(x1 + ux * end, y1 + uy * end);
  }
}

function drawDashedCircle(
  g: Graphics,
  cx: number,
  cy: number,
  radius: number,
  dashArcRad: number,
  gapArcRad: number,
): void {
  const full = Math.PI * 2;
  const step = dashArcRad + gapArcRad;
  g.beginPath();
  for (let a = 0; a < full; a += step) {
    const end = Math.min(full, a + dashArcRad);
    g.moveTo(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
    g.arc(cx, cy, radius, a, end);
  }
}

function isBuildingIntact(roof: VillageRoof, sim: GameSimulation): boolean {
  if (roof.wallKeys.length === 0) return true;
  let intact = 0;
  for (const wk of roof.wallKeys) {
    if (sim.structuresByTile.has(wk)) intact++;
  }
  return intact >= Math.ceil(roof.wallKeys.length * 0.45);
}

function makeCharacterVisualKey(
  appearance: GameSimulation['playerAppearance'],
  eq: EquipmentVisuals,
): string {
  return `${appearance.hatColor}|${appearance.hatBandColor}|${appearance.shirtColor}|${appearance.skinColor}|${appearance.eyeStyle}|${appearance.eyeColor}|${appearance.hairStyle}|${appearance.hairColor}|${appearance.facialHair}|${appearance.faceDetail}|${appearance.bodyBuild}|${appearance.baseOutfitStyle}|${appearance.pantsColor}|${appearance.bootColor}|${appearance.starterHat}|${eq.head}|${eq.chest}|${eq.boots}|${eq.cape}|${eq.scarf}|${eq.goggles ? 1 : 0}|${eq.belt ? 1 : 0}|${eq.backpack ? 1 : 0}`;
}

const GUIDE_NPC_EQUIPMENT: EquipmentVisuals = {
  head: 'none',
  chest: 'traveler_tunic',
  boots: 'field_boots',
  cape: 'leaf_cloak',
  scarf: 'none',
  goggles: false,
  belt: true,
  backpack: false,
};

const PET_RENDER_SCRATCH: AnimalEntity = {
  id: 0,
  kind: 'fox',
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  facingAngle: 0,
  hp: 100,
  maxHp: 100,
  state: 'idle',
  stateTimer: 0,
  variant: 0,
  walkCycle: 0,
  hopZ: 0,
  hopVz: 0,
  grazeAmount: 0,
  tailPhase: 0,
  hitFlash: 0,
  invulnTimer: 0,
  sheared: false,
  shearedDay: 0,
  eggTimer: 0,
  provoked: false,
  active: true,
};

export class PixiEntityLayer {
  private readonly entityLayer: Container;
  private readonly fxLayer: Container;
  private readonly overheadLayer: Container;

  private cachedPlayerAppearance: GameSimulation['playerAppearance'] | null = null;
  private cachedPlayerVisualKey = '';
  private cachedEqHead: EquipmentVisuals['head'] = 'none';
  private cachedEqChest: EquipmentVisuals['chest'] = 'none';
  private cachedEqBoots: EquipmentVisuals['boots'] = 'none';
  private cachedEqCape: EquipmentVisuals['cape'] = 'none';
  private cachedEqScarf: EquipmentVisuals['scarf'] = 'none';
  private cachedEqGoggles = false;
  private cachedEqBelt = false;
  private cachedEqBackpack = false;
  private readonly atlas: PixiTextureAtlas;

  private readonly dropsContainer: Container;
  private readonly canopiesContainer: Container;
  private readonly roofsContainer: Container;
  private readonly hpBarsContainer: Container;

  private readonly entityPool: SpritePool;
  private readonly graphicsPool: GraphicsPool;
  private readonly textPool: TextPool;
  private readonly dropPool: SpritePool;
  private readonly canopyPool: SpritePool;
  private readonly roofPool: SpritePool;
  private readonly hpBarPool: SpritePool;

  private readonly visibleTrees: TreeEntity[] = [];
  private readonly visibleRoofs: VillageRoof[] = [];
  private readonly visiblePrimordialStones: PlacedStructure[] = [];
  private readonly visibleGlowMushrooms: import('../types').GrassTuft[] = [];
  private visibleMineSites: WorldSite[] = [];

  private biomeCacheSeed = Number.NaN;
  private readonly biomeCacheTx = new Int32Array(2048).fill(0x7fffffff);
  private readonly biomeCacheTy = new Int32Array(2048).fill(0x7fffffff);
  private readonly biomeCacheVal: (BiomeId | undefined)[] = new Array(2048);

  constructor(
    entityLayer: Container,
    fxLayer: Container,
    overheadLayer: Container,
    atlas: PixiTextureAtlas,
    initialScale = 1,
  ) {
    this.entityLayer = entityLayer;
    this.fxLayer = fxLayer;
    this.overheadLayer = overheadLayer;
    this.atlas = atlas;

    this.dropsContainer = new Container({ label: 'dropsLayer' });
    this.fxLayer.addChildAt(this.dropsContainer, 0);

    this.canopiesContainer = new Container({ label: 'canopiesLayer' });
    this.roofsContainer = new Container({ label: 'roofsLayer' });
    this.hpBarsContainer = new Container({ label: 'overheadHpBarsLayer' });
    this.overheadLayer.addChild(this.canopiesContainer, this.roofsContainer, this.hpBarsContainer);

    this.entityPool = new SpritePool(this.entityLayer);
    this.graphicsPool = new GraphicsPool(this.entityLayer);
    this.textPool = new TextPool(this.entityLayer, initialScale);
    this.dropPool = new SpritePool(this.dropsContainer);
    this.canopyPool = new SpritePool(this.canopiesContainer);
    this.roofPool = new SpritePool(this.roofsContainer);
    this.hpBarPool = new SpritePool(this.hpBarsContainer);
  }

  getFrameVisibility(): {
    visibleRoofs: readonly VillageRoof[];
    visibleGlowMushrooms: readonly import('../types').GrassTuft[];
    visibleMineSites: readonly WorldSite[];
  } {
    return {
      visibleRoofs: this.visibleRoofs,
      visibleGlowMushrooms: this.visibleGlowMushrooms,
      visibleMineSites: this.visibleMineSites,
    };
  }

  private biomeCacheSig = '';

  private getCachedBiome(
    tx: number,
    ty: number,
    worldSeed: number,
    worldGenConfig?: GameSimulation['worldGenConfig'],
  ): BiomeId {
    const sig = worldGenConfig
      ? `${worldGenConfig.biomeScale ?? 1}|${worldGenConfig.waterLevel ?? 1}|${worldGenConfig.enabledBiomes?.join(',') ?? ''}`
      : '';
    if (this.biomeCacheSeed !== worldSeed || this.biomeCacheSig !== sig) {
      this.biomeCacheSeed = worldSeed;
      this.biomeCacheSig = sig;
      this.biomeCacheTx.fill(0x7fffffff);
    }
    const slot = ((tx * 73856093) ^ (ty * 19349663)) & 2047;
    if (this.biomeCacheTx[slot] === tx && this.biomeCacheTy[slot] === ty) {
      return this.biomeCacheVal[slot]!;
    }
    const biome = getBiomeAt(tx, ty, worldSeed, worldGenConfig);
    this.biomeCacheTx[slot] = tx;
    this.biomeCacheTy[slot] = ty;
    this.biomeCacheVal[slot] = biome;
    return biome;
  }

  private placeEntitySprite(
    texture: Texture,
    x: number,
    y: number,
    zIndex: number,
    alpha = 1,
    hasRotation = false,
  ): Sprite {
    const entry = this.entityPool.acquireEntry();
    const sprite = entry.sprite;
    if (sprite.texture !== texture) {
      sprite.texture = texture;
    }
    sprite.position.set(x, y);
    if (entry.zIndex !== zIndex) {
      sprite.zIndex = zIndex;
      entry.zIndex = zIndex;
    }
    if (alpha !== 1) {
      sprite.alpha = alpha;
      entry.alpha = alpha;
    }
    if (hasRotation) {
      entry.customTransform = true;
    }
    return sprite;
  }

  private placePivotedSprite(
    baked: BakedSprite,
    x: number,
    y: number,
    zIndex: number,
    scaleX = 1,
    scaleY = 1,
    alpha = 1,
  ): Sprite {
    const entry = this.entityPool.acquireEntry();
    const sprite = entry.sprite;
    if (sprite.texture !== baked.texture) {
      sprite.texture = baked.texture;
    }
    const w = baked.width ?? baked.texture.width;
    const h = baked.height ?? baked.texture.height;
    sprite.anchor.set(baked.ox / Math.max(1, w), baked.oy / Math.max(1, h));
    sprite.position.set(x, y);
    if (scaleX !== 1 || scaleY !== 1) {
      sprite.scale.set(scaleX, scaleY);
    }
    entry.customTransform = true;
    if (entry.zIndex !== zIndex) {
      sprite.zIndex = zIndex;
      entry.zIndex = zIndex;
    }
    if (alpha !== 1) {
      sprite.alpha = alpha;
      entry.alpha = alpha;
    }
    return sprite;
  }

  private placeRotatedSprite(
    baked: BakedSprite,
    x: number,
    y: number,
    zIndex: number,
    rotation: number,
    scaleX = 1,
    scaleY = 1,
    alpha = 1,
  ): Sprite {
    const entry = this.entityPool.acquireEntry();
    const sprite = entry.sprite;
    if (sprite.texture !== baked.texture) {
      sprite.texture = baked.texture;
    }
    const w = baked.width ?? baked.texture.width;
    const h = baked.height ?? baked.texture.height;
    sprite.anchor.set(baked.ox / Math.max(1, w), baked.oy / Math.max(1, h));
    sprite.position.set(x, y);
    sprite.rotation = rotation;
    if (scaleX !== 1 || scaleY !== 1) {
      sprite.scale.set(scaleX, scaleY);
    }
    entry.customTransform = true;
    if (entry.zIndex !== zIndex) {
      sprite.zIndex = zIndex;
      entry.zIndex = zIndex;
    }
    if (alpha !== 1) {
      sprite.alpha = alpha;
      entry.alpha = alpha;
    }
    return sprite;
  }

  private placeEntityRect(
    x: number,
    y: number,
    w: number,
    h: number,
    tint: number,
    alpha: number,
    zIndex: number,
  ): void {
    const entry = this.entityPool.acquireEntry();
    const sprite = entry.sprite;
    if (sprite.texture !== Texture.WHITE) {
      sprite.texture = Texture.WHITE;
    }
    sprite.position.set(x, y);
    sprite.scale.set(w / WHITE_W, h / WHITE_H);
    entry.customTransform = true;
    if (tint !== 0xffffff) {
      sprite.tint = tint;
      entry.tint = tint;
    }
    if (alpha !== 1) {
      sprite.alpha = alpha;
      entry.alpha = alpha;
    }
    if (entry.zIndex !== zIndex) {
      sprite.zIndex = zIndex;
      entry.zIndex = zIndex;
    }
  }

  private placeFlippedRect(
    cx: number,
    cy: number,
    dir: number,
    lx: number,
    ly: number,
    w: number,
    h: number,
    tint: number,
    alpha: number,
    zIndex: number,
  ): void {
    this.placeEntityRect(
      dir >= 0 ? cx + lx : cx - lx - w,
      cy + ly,
      w,
      h,
      tint,
      alpha,
      zIndex,
    );
  }

  private placePooledSprite(
    pool: SpritePool,
    texture: Texture,
    x: number,
    y: number,
    alpha = 1,
    customScale = false,
  ): Sprite {
    const entry = pool.acquireEntry();
    const sprite = entry.sprite;
    if (sprite.texture !== texture) {
      sprite.texture = texture;
    }
    sprite.position.set(x, y);
    if (alpha !== 1) {
      sprite.alpha = alpha;
      entry.alpha = alpha;
    }
    if (customScale) {
      entry.customTransform = true;
    }
    return sprite;
  }

  private placePooledRect(
    pool: SpritePool,
    x: number,
    y: number,
    w: number,
    h: number,
    tint: number,
    alpha: number,
  ): void {
    const entry = pool.acquireEntry();
    const sprite = entry.sprite;
    if (sprite.texture !== Texture.WHITE) {
      sprite.texture = Texture.WHITE;
    }
    sprite.position.set(x, y);
    sprite.scale.set(w / WHITE_W, h / WHITE_H);
    entry.customTransform = true;
    if (tint !== 0xffffff) {
      sprite.tint = tint;
      entry.tint = tint;
    }
    if (alpha !== 1) {
      sprite.alpha = alpha;
      entry.alpha = alpha;
    }
  }

  private renderMonster(
    m: MonsterEntity,
    sim: GameSimulation,
    camX: number,
    camY: number,
  ): void {
    const sx = m.x - camX;
    const sy = m.y - camY;
    const margin =
      m.kind === 'flash_sentinel' ||
      m.kind === 'root_heart' ||
      m.kind === 'ember_reaper' ||
      m.kind === 'mirage_sovereign' ||
      m.kind === 'mire_abomination' ||
      m.kind === 'glacial_titan' ||
      m.kind === 'hive_queen' ||
      m.kind === 'sand_emperor'
        ? 148
        : 56;
    if (sx < -margin || sx > WORLD_WIDTH + margin || sy < -margin || sy > WORLD_HEIGHT + margin) return;

    const dying = m.dyingTimer > 0;
    const isMirageVanished = m.kind === 'mirage_sovereign' && (m.mirageVanishTimer ?? 0) > 0;
    const isSandBurrowed = !dying && m.kind === 'sand_emperor' && (m.sandBurrowTimer ?? 0) > 0;
    const isSandEmerging = !dying && m.kind === 'sand_emperor' && !isSandBurrowed && (m.sandEmergeTimer ?? 0) > 0;

    if (isSandBurrowed) {
      const g = this.graphicsPool.acquire(m.y - 0.002, 1);
      const tremor = Math.sin(sim.time * 38 + m.id) * 2;
      const pulseR = 14 + Math.sin(sim.time * 20) * 3;
      g.beginPath().ellipse(sx + tremor, sy + 1, pulseR + 6, Math.round((pulseR + 6) * 0.56));
      g.fill({ color: 0xb85828, alpha: 0.24 });
      g.stroke({ color: 0xff9238, alpha: 0.72, width: 1.5 });
      g.beginPath().ellipse(sx - tremor * 0.5, sy, 11, 6);
      g.fill({ color: 0x6e2b18, alpha: 0.92 });
      g.stroke({ color: 0xffd27d, alpha: 0.85, width: 1 });
      g.beginPath().ellipse(sx, sy - 2, 7, 3.5);
      g.fill({ color: 0xd97236, alpha: 0.9 });
      return;
    }

    const isWindup = !dying && !isMirageVanished && m.state === 'windup';
    const windupPulse = isWindup && Math.sin(m.animPhase * 9) > 0;
    const bodyAlpha = dying
      ? Math.min(1, Math.max(0.12, m.dyingTimer / 0.35))
      : isMirageVanished
        ? 0.1
        : (m.dayDespawnTimer ?? 0) > 0 && (m.dayDespawnTimer ?? 0) < 1.2
          ? Math.max(0.35, 0.48 + 0.52 * ((m.dayDespawnTimer ?? 0) / 1.2))
          : 1;

    const speed = Math.hypot(m.vx, m.vy);
    const isMoving = speed > 4;
    const bodyBob = isMoving
      ? Math.abs(Math.sin(m.walkCycle)) * 1.0
      : Math.sin(sim.time * 2.4 + m.id) * 0.25;
    const hop = Math.round(m.hopZ);
    const crouch = isWindup ? 1 : 0;
    const dir = Math.cos(m.facingAngle) >= -0.05 ? 1 : -1;

    // 1. Telegraph rings & sight lines (Pixi Graphics)
    if (isWindup) {
      const g = this.graphicsPool.acquire(m.y - 0.003, bodyAlpha);
      if (m.kind === 'flash_sentinel') {
        if (m.bossAttackMode === 'flash') {
          const curR = Math.max(18, m.bossFlashRadius ?? 28);
          const maxR = 132;
          drawDashedCircle(g, sx, sy - 6, maxR, 4 / maxR, 4 / maxR);
          g.stroke({ color: 0x9ef7ff, alpha: 0.42, width: 1 });

          g.beginPath();
          g.circle(sx, sy - 6, curR);
          g.fill({ color: 0x82f5ff, alpha: 0.12 });
          g.stroke({
            color: windupPulse ? 0xfff2a8 : 0x82f5ff,
            alpha: windupPulse ? 0.96 : 0.88,
            width: 1.5,
          });
        } else if (m.bossAttackMode === 'lunge') {
          const px = -Math.sin(m.attackAngle) * 11;
          const py = Math.cos(m.attackAngle) * 11;
          const tx = Math.cos(m.attackAngle) * 86;
          const ty = Math.sin(m.attackAngle) * 86;
          drawDashedLine(g, sx + px, sy + py, sx + px + tx, sy + py + ty, 4, 3);
          drawDashedLine(g, sx - px, sy - py, sx - px + tx, sy - py + ty, 4, 3);
          g.stroke({
            color: windupPulse ? 0xff7656 : 0xffce54,
            alpha: windupPulse ? 0.94 : 0.82,
            width: 1,
          });
        } else {
          const angles =
            (m.bossPhase ?? 1) === 2
              ? [-0.38, -0.19, 0, 0.19, 0.38]
              : [-0.26, 0, 0.26];
          for (const off of angles) {
            const ang = m.attackAngle + off;
            drawDashedLine(g, sx, sy - 10, sx + Math.cos(ang) * 68, sy - 10 + Math.sin(ang) * 68, 3, 3);
          }
          g.stroke({
            color: (m.bossPhase ?? 1) === 2 ? 0xffd966 : 0x8bf5ff,
            alpha: (m.bossPhase ?? 1) === 2 ? 0.86 : 0.84,
            width: 1,
          });
        }
      } else if (m.kind === 'root_heart') {
        if (m.bossAttackMode === 'pillar_burst') {
          for (let i = 0; i < 6; i++) {
            const ang = (i * Math.PI * 2) / 6;
            drawDashedLine(g, sx, sy - 6, sx + Math.cos(ang) * 44, sy - 6 + Math.sin(ang) * 44, 3, 3);
          }
          g.stroke({ color: windupPulse ? 0xff7ac6 : 0x7df29d, alpha: 0.85, width: 1 });
        } else if (m.bossAttackMode === 'healing_buds') {
          drawDashedLine(g, sx, sy - 12, sx - 42, sy + 4, 3, 3);
          drawDashedLine(g, sx, sy - 12, sx + 42, sy + 4, 3, 3);
          g.stroke({ color: 0x8cf5a6, alpha: 0.88, width: 1 });
        } else {
          drawDashedCircle(g, sx, sy - 2, 26, 4 / 26, 4 / 26);
          g.stroke({ color: windupPulse ? 0xff7ac6 : 0x66ff99, alpha: 0.84, width: 1 });
        }
      } else if (m.kind === 'ember_reaper') {
        if (m.bossAttackMode === 'ember_dash') {
          const px = -Math.sin(m.attackAngle) * 11;
          const py = Math.cos(m.attackAngle) * 11;
          const tx = Math.cos(m.attackAngle) * 90;
          const ty = Math.sin(m.attackAngle) * 90;
          drawDashedLine(g, sx + px, sy + py, sx + px + tx, sy + py + ty, 4, 3);
          drawDashedLine(g, sx - px, sy - py, sx - px + tx, sy - py + ty, 4, 3);
          g.stroke({ color: windupPulse ? 0xffe066 : 0xff8b2b, alpha: 0.9, width: 1 });
        } else if (m.bossAttackMode === 'boomerang_scythe') {
          drawDashedLine(
            g,
            sx,
            sy - 10,
            sx + Math.cos(m.attackAngle) * 96,
            sy - 10 + Math.sin(m.attackAngle) * 96,
            4,
            3,
          );
          g.stroke({ color: windupPulse ? 0xffe066 : 0xff6d2e, alpha: 0.9, width: 1.5 });
        } else {
          drawDashedCircle(g, sx, sy - 4, 24, 4 / 24, 4 / 24);
          g.stroke({ color: 0xffaa40, alpha: 0.86, width: 1 });
        }
      } else if (m.kind === 'mirage_sovereign') {
        if (m.bossAttackMode === 'mirage_beam') {
          const halfArc = Math.PI / 3;
          const beamColor = windupPulse ? 0x7af5ff : 0xd88cff;
          const beamAlpha = windupPulse ? 0.92 : 0.84;
          drawDashedLine(
            g,
            sx,
            sy - 10,
            sx + Math.cos(m.attackAngle - halfArc) * 140,
            sy - 10 + Math.sin(m.attackAngle - halfArc) * 140,
            4,
            3,
          );
          drawDashedLine(
            g,
            sx,
            sy - 10,
            sx + Math.cos(m.attackAngle + halfArc) * 140,
            sy - 10 + Math.sin(m.attackAngle + halfArc) * 140,
            4,
            3,
          );
          g.stroke({ color: beamColor, alpha: beamAlpha, width: 1 });
          g.beginPath();
          g.arc(sx, sy - 10, 140, m.attackAngle - halfArc, m.attackAngle + halfArc);
          g.stroke({ color: beamColor, alpha: beamAlpha * 0.55, width: 1 });
        } else {
          g.ellipse(sx, sy - 8, 24, 15);
          g.fill({ color: 0xd88cff, alpha: 0.12 });
          g.stroke({ color: windupPulse ? 0x7af5ff : 0xd88cff, alpha: windupPulse ? 0.9 : 0.8, width: 1 });
        }
      } else if (m.kind === 'mire_abomination') {
        if (m.bossAttackMode === 'mud_tongue') {
          drawDashedLine(
            g,
            sx,
            sy - 8,
            sx + Math.cos(m.attackAngle) * 122,
            sy - 8 + Math.sin(m.attackAngle) * 122,
            4,
            3,
          );
          g.stroke({ color: windupPulse ? 0xa6ff4d : 0x73e06c, alpha: windupPulse ? 0.94 : 0.84, width: 1.5 });
        } else {
          const sc = m.bossSplitPhase ? 0.78 : 1;
          g.ellipse(sx, sy + 2, Math.round(24 * sc), Math.round(13 * sc));
          g.fill({ color: 0x73e06c, alpha: 0.12 });
          g.stroke({ color: windupPulse ? 0xa6ff4d : 0x73e06c, alpha: windupPulse ? 0.9 : 0.8, width: 1 });
        }
      } else if (m.kind === 'glacial_titan') {
        if (m.bossAttackMode === 'titan_blizzard') {
          const halfArc = 0.58;
          const coneColor = windupPulse ? 0xd8faff : 0x8eeaff;
          const coneAlpha = windupPulse ? 0.94 : 0.82;
          g.moveTo(sx, sy - 8);
          g.arc(sx, sy - 8, 138, m.attackAngle - halfArc, m.attackAngle + halfArc);
          g.closePath();
          g.fill({ color: 0x82e4ff, alpha: 0.14 });
          g.stroke({ color: coneColor, alpha: coneAlpha, width: 1.2 });
        } else if (m.bossAttackMode === 'titan_hammer_slam') {
          const slamX = sx + Math.cos(m.attackAngle) * 22;
          const slamY = sy + Math.sin(m.attackAngle) * 22;
          g.ellipse(slamX, slamY, 34, 21);
          g.fill({ color: 0x8eeaff, alpha: 0.16 });
          g.stroke({ color: windupPulse ? 0xffd666 : 0x8eeaff, alpha: windupPulse ? 0.96 : 0.85, width: 1.5 });
        } else {
          drawDashedCircle(g, sx, sy + 2, 26, 4 / 26, 4 / 26);
          g.stroke({ color: windupPulse ? 0xffffff : 0x8eeaff, alpha: 0.85, width: 1 });
        }
      } else if (m.kind === 'hive_queen') {
        if (m.bossAttackMode === 'queen_strafe_mines') {
          const px = -Math.sin(m.attackAngle) * 10;
          const py = Math.cos(m.attackAngle) * 10;
          const tx = Math.cos(m.attackAngle) * 210;
          const ty = Math.sin(m.attackAngle) * 210;
          drawDashedLine(g, sx + px, sy - 6 + py, sx + px + tx, sy - 6 + py + ty, 5, 3);
          drawDashedLine(g, sx - px, sy - 6 - py, sx - px + tx, sy - 6 - py + ty, 5, 3);
          g.stroke({ color: windupPulse ? 0xffd447 : 0xffa838, alpha: 0.88, width: 1.2 });
        } else if (m.bossAttackMode === 'queen_pheromone_dart') {
          drawDashedLine(
            g,
            sx,
            sy - 8,
            sx + Math.cos(m.attackAngle) * 145,
            sy - 8 + Math.sin(m.attackAngle) * 145,
            4,
            3,
          );
          g.stroke({ color: windupPulse ? 0xff66b2 : 0xff94ce, alpha: 0.92, width: 1.5 });
        } else {
          for (const off of [-0.36, 0, 0.36]) {
            drawDashedLine(
              g,
              sx,
              sy - 8,
              sx + Math.cos(m.attackAngle + off) * 78,
              sy - 8 + Math.sin(m.attackAngle + off) * 78,
              3,
              3,
            );
          }
          g.stroke({ color: windupPulse ? 0xffd447 : 0xff66b2, alpha: 0.88, width: 1 });
        }
      } else if (m.kind === 'sand_emperor') {
        if (m.bossAttackMode === 'sand_vortex') {
          g.beginPath().ellipse(sx, sy + 2, 42, 24);
          g.fill({ color: 0xff9238, alpha: 0.12 });
          g.stroke({ color: windupPulse ? 0xffd27d : 0xff9238, alpha: 0.88, width: 1.4 });
          drawDashedCircle(g, sx, sy + 2, 112, 4 / 112, 4 / 112);
          g.stroke({ color: 0xe0a96d, alpha: 0.55, width: 1 });
        } else if (m.bossAttackMode === 'sand_faults') {
          for (const off of [-0.18, 0, 0.18]) {
            const ang = m.attackAngle + off;
            drawDashedLine(g, sx, sy, sx + Math.cos(ang) * 138, sy + Math.sin(ang) * 138, 5, 3);
          }
          g.stroke({ color: windupPulse ? 0xffd27d : 0xff9238, alpha: 0.9, width: 1.4 });
        } else {
          g.beginPath().ellipse(sx, sy + 2, 24, 14);
          g.fill({ color: 0xb85828, alpha: 0.2 });
          g.stroke({ color: windupPulse ? 0xffd27d : 0xff9238, alpha: 0.9, width: 1.5 });
        }
      } else if (
        m.kind === 'spore_cap' ||
        m.kind === 'hollow_pumpkin' ||
        m.kind === 'bloom_treant' ||
        m.kind === 'fungal_warden' ||
        m.kind === 'mycelium_brute'
      ) {
        const sporeR = Math.round(
          14 +
            (1 - Math.min(1, m.stateTimer / 0.54)) *
              (m.kind === 'bloom_treant' || m.kind === 'fungal_warden' || m.kind === 'mycelium_brute' ? 20 : 16),
        );
        const isPumpkin = m.kind === 'hollow_pumpkin';
        const isTreant = m.kind === 'bloom_treant';
        const isFungal = m.kind === 'fungal_warden';
        const isMycelium = m.kind === 'mycelium_brute';
        const strokeColor = isPumpkin
          ? windupPulse
            ? 0xffa242
            : 0xeb762e
          : isTreant
            ? windupPulse
              ? 0xffb2db
              : 0xff80c0
            : isFungal
              ? windupPulse
                ? 0x73f5ff
                : 0x48dae8
              : isMycelium
                ? windupPulse
                  ? 0xe88cff
                  : 0xc366f0
                : windupPulse
                  ? 0xe566ff
                  : 0xc452f0;
        const strokeAlpha = isPumpkin
          ? windupPulse
            ? 0.92
            : 0.75
          : isTreant
            ? windupPulse
              ? 0.92
              : 0.74
            : isFungal || isMycelium
              ? windupPulse
                ? 0.94
                : 0.76
              : windupPulse
                ? 0.92
                : 0.72;
        const fillColor = isPumpkin
          ? 0xf58030
          : isTreant
            ? 0xff91ce
            : isFungal
              ? 0x52e8f8
              : 0xcd54f5;
        g.ellipse(sx, sy + 1, sporeR, Math.round(sporeR * 0.6));
        g.fill({ color: fillColor, alpha: 0.16 });
        g.stroke({ color: strokeColor, alpha: strokeAlpha, width: 1 });
      } else if (m.kind === 'elder_golem') {
        if (m.variant > 0) {
          drawDashedLine(
            g,
            sx,
            sy - 14,
            sx + Math.cos(m.attackAngle) * 76,
            sy - 14 + Math.sin(m.attackAngle) * 76,
            4,
            3,
          );
          g.stroke({
            color: windupPulse ? 0xffc65c : 0xb6c8e0,
            alpha: windupPulse ? 0.9 : 0.78,
            width: 1,
          });
        } else {
          const px = -Math.sin(m.attackAngle) * 9;
          const py = Math.cos(m.attackAngle) * 9;
          const tx = Math.cos(m.attackAngle) * 74;
          const ty = Math.sin(m.attackAngle) * 74;
          drawDashedLine(g, sx + px, sy + py, sx + px + tx, sy + py + ty, 4, 3);
          drawDashedLine(g, sx - px, sy - py, sx - px + tx, sy - py + ty, 4, 3);
          g.stroke({
            color: windupPulse ? 0xff5644 : 0xffa840,
            alpha: windupPulse ? 0.92 : 0.78,
            width: 1,
          });
        }
      } else if (
        m.kind === 'golden_hornet' ||
        m.kind === 'twilight_wisp' ||
        m.kind === 'frost_wisp' ||
        m.kind === 'briar_sprite' ||
        m.kind === 'meadow_hopper' ||
        m.kind === 'relic_wisp' ||
        m.kind === 'fern_imp' ||
        m.kind === 'petal_weaver' ||
        m.kind === 'fae_sprite' ||
        m.kind === 'sun_specter' ||
        m.kind === 'sand_wraith' ||
        m.kind === 'meadow_wyrm' ||
        m.kind === 'ancient_hydra' ||
        m.kind === 'sylvan_leviathan'
      ) {
        const lineLen =
          m.kind === 'golden_hornet' ||
          m.kind === 'meadow_hopper' ||
          m.kind === 'fern_imp' ||
          m.kind === 'fae_sprite'
            ? 42
            : 52;
        const angles =
          m.kind === 'sun_specter' ||
          m.kind === 'sand_wraith' ||
          m.kind === 'meadow_wyrm' ||
          m.kind === 'ancient_hydra' ||
          m.kind === 'sylvan_leviathan'
            ? [m.attackAngle - 0.24, m.attackAngle, m.attackAngle + 0.24]
            : [m.attackAngle];
        const lineColor =
          m.kind === 'twilight_wisp' || m.kind === 'petal_weaver' || m.kind === 'sylvan_leviathan'
            ? 0xe1a8ff
            : m.kind === 'fae_sprite'
              ? 0xff9ce6
              : m.kind === 'frost_wisp'
                ? 0x8eeaff
                : m.kind === 'relic_wisp' || m.kind === 'ancient_hydra'
                  ? 0x66ffb8
                  : m.kind === 'briar_sprite' || m.kind === 'meadow_hopper' || m.kind === 'fern_imp'
                    ? 0x8ef06e
                    : m.kind === 'sand_wraith'
                      ? 0xff8240
                      : 0xffc648;
        const lineAlpha =
          m.kind === 'twilight_wisp' || m.kind === 'petal_weaver' || m.kind === 'sylvan_leviathan'
            ? 0.76
            : m.kind === 'relic_wisp' || m.kind === 'ancient_hydra' || m.kind === 'sand_wraith'
              ? 0.82
              : m.kind === 'fae_sprite' || m.kind === 'frost_wisp'
                ? 0.8
                : 0.78;
        for (const ang of angles) {
          drawDashedLine(g, sx, sy - 4, sx + Math.cos(ang) * lineLen, sy - 4 + Math.sin(ang) * lineLen, 3, 3);
        }
        g.stroke({ color: lineColor, alpha: lineAlpha, width: 1 });
      }

      const ringR =
        m.kind === 'mire_abomination' && m.bossSplitPhase
          ? 14
          : m.kind === 'flash_sentinel' ||
              m.kind === 'root_heart' ||
              m.kind === 'ember_reaper' ||
              m.kind === 'mirage_sovereign' ||
              m.kind === 'mire_abomination' ||
              m.kind === 'glacial_titan' ||
              m.kind === 'hive_queen' ||
              m.kind === 'sand_emperor'
            ? 18
            : m.kind === 'elder_golem' ||
                m.kind === 'hay_behemoth' ||
                m.kind === 'moss_colossus' ||
                m.kind === 'willow_colossus'
              ? 15
            : m.kind === 'meadow_wyrm' || m.kind === 'ancient_hydra' || m.kind === 'sylvan_leviathan'
              ? 14
              : m.kind === 'golem' ||
                  m.kind === 'stone_sentinel' ||
                  m.kind === 'ice_golem' ||
                  m.kind === 'bloom_treant' ||
                  m.kind === 'fungal_warden' ||
                  m.kind === 'mycelium_brute'
                ? 12
                : 8;
      g.ellipse(sx, sy + 2, ringR, Math.round(ringR * 0.55));
      g.fill({ color: windupPulse ? 0xff4840 : 0xffb240, alpha: windupPulse ? 0.25 : 0.16 });
      g.stroke({ color: windupPulse ? 0xff5644 : 0xffc248, alpha: windupPulse ? 0.92 : 0.78, width: 1 });
    }

    // 2. Ground shadow
    const splitScale = m.kind === 'mire_abomination' && m.bossSplitPhase ? 0.78 : 1;
    const { halfW: rawShadowHalf, h: rawShadowH } = getMonsterShadowMetrics(m.kind);
    const shadowHalf = Math.round(rawShadowHalf * splitScale);
    const shadowH = Math.max(3, Math.round(rawShadowH * splitScale));
    const isRealMirage = m.kind === 'mirage_sovereign' && m.mirageDecoyRole !== 'decoy';
    this.placeEntityRect(
      sx - shadowHalf,
      sy + 1,
      shadowHalf * 2,
      shadowH,
      isRealMirage ? 0x1b2442 : 0x0f1214,
      (isRealMirage ? 0.44 : 0.34) * bodyAlpha,
      m.y - 0.002,
    );

    // 3. Cached segmented body sprite flipped & bobbed on GPU + articulated outer boss limbs
    const bodyY = sy - hop - bodyBob + crouch;
    const baked = this.atlas.getMonsterBodySprite(m, sim.time);
    this.placePivotedSprite(
      baked,
      sx,
      bodyY,
      m.y,
      dir * splitScale,
      splitScale,
      bodyAlpha,
    );

    if (!dying && m.kind === 'root_heart') {
      const tentacleSprite = this.atlas.getBossSegmentSprite('root_tentacle', m.hitFlash > 0);
      const reach = isWindup ? 0.26 : 0;
      const swayA = Math.sin(sim.time * 4.4 + m.id) * 0.34;
      const swayB = Math.cos(sim.time * 5.1 + m.id * 1.7) * 0.32;
      this.placeRotatedSprite(tentacleSprite, sx - 10, bodyY - 21, m.y - 0.001, -0.35 + swayA - reach, -1, 1, bodyAlpha);
      this.placeRotatedSprite(tentacleSprite, sx + 10, bodyY - 21, m.y - 0.001, 0.35 - swayA + reach, 1, 1, bodyAlpha);
      this.placeRotatedSprite(tentacleSprite, sx - 11, bodyY - 12, m.y + 0.001, 0.18 + swayB - reach, -1, 1, bodyAlpha);
      this.placeRotatedSprite(tentacleSprite, sx + 11, bodyY - 12, m.y + 0.001, -0.18 - swayB + reach, 1, 1, bodyAlpha);

      if ((m.shieldTimer ?? 0) > 0) {
        const sg = this.graphicsPool.acquire(m.y + 0.0015, bodyAlpha);
        const pulse = 0.65 + 0.28 * Math.sin(sim.time * 7);
        sg.ellipse(sx, bodyY - 20, 22, 24);
        sg.fill({ color: 0x7df29d, alpha: 0.11 * pulse });
        sg.stroke({ color: 0x8cf5a6, alpha: 0.72 * pulse, width: 1.5 });
      }
    } else if (!dying && m.kind === 'ember_reaper') {
      const lanternSprite = this.atlas.getBossSegmentSprite('reaper_lantern', false);
      const lanternSwing = Math.sin(sim.time * 5.2 + m.id) * 0.26;
      this.placeRotatedSprite(
        lanternSprite,
        sx - dir * 13,
        bodyY - 19,
        m.y + 0.0008,
        lanternSwing,
        1,
        1,
        bodyAlpha,
      );

      let scytheThrown = false;
      for (let bi = 0; bi < sim.bossBoomerangs.length; bi++) {
        const bb = sim.bossBoomerangs[bi];
        if (bb.active && bb.ownerId === m.id) {
          scytheThrown = true;
          break;
        }
      }
      if (!scytheThrown) {
        const scytheSprite = this.atlas.getBossSegmentSprite('reaper_scythe', m.hitFlash > 0);
        const scytheRot =
          isWindup && m.bossAttackMode === 'boomerang_scythe'
            ? dir * -1.1
            : isWindup
              ? dir * -0.55
              : dir * (0.28 + Math.sin(sim.time * 4 + m.id) * 0.16);
        this.placeRotatedSprite(
          scytheSprite,
          sx + dir * 10,
          bodyY - 14,
          m.y + 0.0012,
          scytheRot,
          dir,
          1,
          bodyAlpha,
        );
      }
    } else if (!dying && !isMirageVanished && m.kind === 'mirage_sovereign') {
      const wingSprite = this.atlas.getBossSegmentSprite('mirage_wing', m.hitFlash > 0);
      const wingFlutter = Math.sin(sim.time * 4.5 + m.id) * 0.28 + (isWindup ? 0.24 : 0);
      this.placeRotatedSprite(wingSprite, sx - 7, bodyY - 21, m.y - 0.001, -0.25 + wingFlutter, -1, 1, bodyAlpha * 0.92);
      this.placeRotatedSprite(wingSprite, sx + 7, bodyY - 21, m.y - 0.001, 0.25 - wingFlutter, 1, 1, bodyAlpha * 0.92);

      const orbCount = m.mirageOrbs ?? 0;
      if (orbCount > 0) {
        const sg = this.graphicsPool.acquire(m.y + 0.0014, bodyAlpha);
        const pulse = 0.68 + 0.24 * Math.sin(sim.time * 6.5);
        sg.ellipse(sx, bodyY - 14, 24, 18);
        sg.stroke({ color: 0x7af5ff, alpha: 0.42 * pulse, width: 1 });

        const orbSprite = this.atlas.getBossSegmentSprite('mirage_orb_seg', m.hitFlash > 0);
        const baseOrbAng = m.mirageOrbAngle ?? 0;
        for (let oi = 0; oi < orbCount; oi++) {
          const ang = baseOrbAng + (oi * Math.PI * 2) / 5;
          const ox = sx + Math.cos(ang) * 24;
          const oy = bodyY - 14 + Math.sin(ang) * 16;
          this.placeRotatedSprite(orbSprite, ox, oy, m.y + (Math.sin(ang) >= 0 ? 0.004 : -0.002), ang, 1, 1, bodyAlpha);
        }
      }

      if ((m.mirageBeamTimer ?? 0) > 0) {
        const bg = this.graphicsPool.acquire(m.y + 0.01, bodyAlpha);
        const ang = m.mirageBeamAngle ?? m.attackAngle;
        const bx = sx + Math.cos(ang) * 148;
        const by = sy - 10 + Math.sin(ang) * 148;
        bg.moveTo(sx, sy - 10).lineTo(bx, by).stroke({ color: 0xd88cff, alpha: 0.42, width: 7 });
        bg.moveTo(sx, sy - 10).lineTo(bx, by).stroke({ color: 0x7af5ff, alpha: 0.9, width: 3.2 });
        bg.moveTo(sx, sy - 10).lineTo(bx, by).stroke({ color: 0xffffff, alpha: 0.96, width: 1.2 });
        bg.beginPath().circle(bx, by, 4.5).fill({ color: 0x7af5ff, alpha: 0.75 });
        bg.beginPath().circle(bx, by, 2).fill({ color: 0xffffff, alpha: 0.95 });
      }
    } else if (!dying && m.kind === 'mire_abomination') {
      const armSprite = this.atlas.getBossSegmentSprite('mire_arm', m.hitFlash > 0);
      const armSwing = isWindup
        ? -0.75
        : isMoving
          ? Math.sin(m.walkCycle) * 0.42
          : Math.sin(sim.time * 3 + m.id) * 0.14;
      this.placeRotatedSprite(
        armSprite,
        sx - 13 * splitScale,
        bodyY - 18 * splitScale,
        m.y + 0.001,
        0.2 + armSwing,
        -splitScale,
        splitScale,
        bodyAlpha,
      );
      this.placeRotatedSprite(
        armSprite,
        sx + 13 * splitScale,
        bodyY - 18 * splitScale,
        m.y + 0.001,
        -0.2 - armSwing,
        splitScale,
        splitScale,
        bodyAlpha,
      );

      if (m.bossAttackMode === 'mud_tongue' && (m.mudTongueDist ?? 0) > 4) {
        const tg = this.graphicsPool.acquire(m.y + 0.01, bodyAlpha);
        const tx = sx + Math.cos(m.attackAngle) * (m.mudTongueDist ?? 0);
        const ty = sy - 8 + Math.sin(m.attackAngle) * (m.mudTongueDist ?? 0);
        tg.moveTo(sx, sy - 8).lineTo(tx, ty).stroke({ color: 0x141912, alpha: 0.92, width: 6 });
        tg.moveTo(sx, sy - 8).lineTo(tx, ty).stroke({ color: 0xb84a62, alpha: 0.96, width: 3.5 });
        tg.beginPath().circle(tx, ty, 3.8).fill({ color: 0xa6ff4d, alpha: 0.95 });
        tg.stroke({ color: 0x141912, alpha: 0.9, width: 1 });
      }
    } else if (!dying && m.kind === 'glacial_titan') {
      // Articulated frontal boreal tower shield orbiting m.facingAngle
      const shieldSprite = this.atlas.getBossSegmentSprite('titan_shield', m.hitFlash > 0);
      const shieldX = sx + Math.cos(m.facingAngle) * 15;
      const shieldY = bodyY - 14 + Math.sin(m.facingAngle) * 7;
      const shieldDepth = m.y + (Math.sin(m.facingAngle) >= -0.15 ? 0.0024 : -0.0024);
      const shieldTilt = Math.sin(m.facingAngle) * 0.16;
      this.placeRotatedSprite(shieldSprite, shieldX, shieldY, shieldDepth, shieldTilt, 1, 1, bodyAlpha);

      // Subtle directional shield arc ahead of the boss so frontal block angle is super clear
      const sg = this.graphicsPool.acquire(m.y - 0.0018, bodyAlpha);
      sg.beginPath();
      sg.arc(sx, sy - 8, 22, m.facingAngle - 0.52 * Math.PI, m.facingAngle + 0.52 * Math.PI);
      sg.stroke({ color: 0x8eeaff, alpha: 0.42, width: 1.6 });

      // Articulated glacial warhammer
      const hammerSprite = this.atlas.getBossSegmentSprite('titan_hammer', m.hitFlash > 0);
      const hammerSwing =
        isWindup && m.bossAttackMode === 'titan_hammer_slam'
          ? dir * -1.3
          : m.state === 'recover' && m.bossAttackMode === 'titan_hammer_slam'
            ? dir * 0.95
            : dir * (0.28 + Math.sin(sim.time * 3.2 + m.id) * 0.12);
      this.placeRotatedSprite(
        hammerSprite,
        sx - dir * 12,
        bodyY - 15,
        m.y + 0.0014,
        hammerSwing,
        dir,
        1,
        bodyAlpha,
      );

      // Exposed back critical weakpoint telegraph when hammer misses
      if ((m.titanExposedTimer ?? 0) > 0) {
        const backAng = m.facingAngle + Math.PI;
        const pulse = 0.65 + 0.35 * Math.sin(sim.time * 14);
        const eg = this.graphicsPool.acquire(m.y + 0.0028, bodyAlpha);
        eg.beginPath();
        eg.arc(sx, sy - 8, 24, backAng - 0.85, backAng + 0.85);
        eg.stroke({ color: 0xffe066, alpha: 0.92 * pulse, width: 2.5 });
        const wx = sx + Math.cos(backAng) * 24;
        const wy = bodyY - 14 + Math.sin(backAng) * 10;
        eg.beginPath().circle(wx, wy, 3.2).fill({ color: 0xffe066, alpha: pulse });
      }
    } else if (!dying && m.kind === 'hive_queen') {
      const wingFlap = Math.sin(sim.time * 28 + m.id) * 0.45;
      const wingFore = this.atlas.getBossSegmentSprite('queen_wing_fore', m.hitFlash > 0);
      const wingHind = this.atlas.getBossSegmentSprite('queen_wing_hind', m.hitFlash > 0);
      this.placeRotatedSprite(wingHind, sx - 6, bodyY - 15, m.y - 0.0016, 0.25 - wingFlap * 0.8, -1, 1, bodyAlpha * 0.88);
      this.placeRotatedSprite(wingHind, sx + 6, bodyY - 15, m.y - 0.0016, -0.25 + wingFlap * 0.8, 1, 1, bodyAlpha * 0.88);
      this.placeRotatedSprite(wingFore, sx - 5, bodyY - 21, m.y - 0.0012, -0.28 + wingFlap, -1, 1, bodyAlpha * 0.94);
      this.placeRotatedSprite(wingFore, sx + 5, bodyY - 21, m.y - 0.0012, 0.28 - wingFlap, 1, 1, bodyAlpha * 0.94);

      const abdomen = this.atlas.getBossSegmentSprite('queen_abdomen', m.hitFlash > 0);
      const abSway = Math.sin(sim.time * 4.8 + m.id) * 0.16;
      this.placeRotatedSprite(
        abdomen,
        sx - dir * 8,
        bodyY - 11,
        m.y - 0.0005,
        dir * (0.22 + abSway),
        -dir,
        1,
        bodyAlpha,
      );

      const scepter = this.atlas.getBossSegmentSprite('queen_scepter', m.hitFlash > 0);
      const scepterRot = isWindup ? dir * 0.72 : dir * (0.24 + Math.sin(sim.time * 4 + m.id) * 0.14);
      this.placeRotatedSprite(
        scepter,
        sx + dir * 11,
        bodyY - 13,
        m.y + 0.0012,
        scepterRot,
        dir,
        1,
        bodyAlpha,
      );
    } else if (!dying && m.kind === 'sand_emperor') {
      const tailSeg = this.atlas.getBossSegmentSprite('sand_tail_seg', m.hitFlash > 0);
      const backAng = m.facingAngle + Math.PI;
      for (let ti = 1; ti <= 3; ti++) {
        const wave = Math.sin(sim.time * 5.6 + m.id - ti * 1.1) * 0.28;
        const segDist = ti * 11;
        const tx = sx + Math.cos(backAng + wave * 0.45) * segDist;
        const ty = bodyY - 8 + ti * 2.5 + Math.sin(backAng + wave * 0.45) * segDist * 0.55;
        const sc = 1 - ti * 0.14;
        this.placeRotatedSprite(tailSeg, tx, ty, m.y - ti * 0.001, backAng + wave, 1, sc, bodyAlpha);
      }

      if (isSandEmerging) {
        const eg = this.graphicsPool.acquire(m.y - 0.0025, 1);
        const pulse = 0.65 + 0.35 * Math.sin(sim.time * 28);
        eg.beginPath().ellipse(sx, sy + 1, 38, 22);
        eg.fill({ color: 0xff9238, alpha: 0.18 + pulse * 0.12 });
        eg.stroke({ color: 0xffd27d, alpha: 0.95, width: 1.8 });
      }
    }

    // 4. HP bar, windup cue, stun stars & status pips
    const topOffset = getMonsterTopOffset(m);
    const isBoss =
      m.kind === 'flash_sentinel' ||
      m.kind === 'root_heart' ||
      m.kind === 'ember_reaper' ||
      m.kind === 'mirage_sovereign' ||
      m.kind === 'mire_abomination' ||
      m.kind === 'glacial_titan' ||
      m.kind === 'hive_queen' ||
      m.kind === 'sand_emperor';
    const showHp = !dying && !isMirageVanished && (isBoss || m.hp < m.maxHp);

    if (showHp) {
      const ratio = Math.max(0, m.hp / m.maxHp);
      const isLargeBar =
        isBoss ||
        m.kind === 'elder_golem' ||
        m.kind === 'hay_behemoth' ||
        m.kind === 'meadow_wyrm' ||
        m.kind === 'moss_colossus' ||
        m.kind === 'ancient_hydra' ||
        m.kind === 'willow_colossus' ||
        m.kind === 'sylvan_leviathan';
      const halfW = isBoss ? 14 : isLargeBar ? 11 : 7;
      const barW = isBoss ? 28 : isLargeBar ? 22 : 14;
      const fillW = isBoss ? 26 : isLargeBar ? 20 : 12;
      const barY = sy - hop - topOffset - 3;
      const barColor = isBoss
        ? m.kind === 'root_heart'
          ? (m.bossPhase ?? 1) === 2
            ? 0xff7ac6
            : 0x7df29d
          : m.kind === 'ember_reaper'
            ? (m.bossPhase ?? 1) === 2
              ? 0xffe066
              : 0xff8b2b
            : m.kind === 'mirage_sovereign'
              ? (m.bossPhase ?? 1) === 2
                ? 0x7af5ff
                : 0xd88cff
              : m.kind === 'mire_abomination'
                ? (m.bossPhase ?? 1) === 2
                  ? 0xa6ff4d
                  : 0x73e06c
                : m.kind === 'glacial_titan'
                  ? (m.bossPhase ?? 1) === 2
                    ? 0xffffff
                    : 0x8eeaff
                  : m.kind === 'hive_queen'
                    ? (m.bossPhase ?? 1) === 2
                      ? 0xff66b2
                      : 0xffd447
                    : m.kind === 'sand_emperor'
                      ? (m.bossPhase ?? 1) === 2
                        ? 0xffd27d
                        : 0xff9238
                      : (m.bossPhase ?? 1) === 2
                        ? 0xffd15c
                        : 0x66ebff
        : 0xff6b78;
      this.placeEntityRect(sx - halfW, barY, barW, 3, 0x140e0e, 0.85, m.y + 0.002);
      this.placeEntityRect(
        sx - halfW + 1,
        barY + 1,
        Math.max(1, Math.round(fillW * ratio)),
        1,
        barColor,
        1,
        m.y + 0.003,
      );
    }

    if (isWindup) {
      const cueY = sy - hop - topOffset - (showHp ? 12 : 9);
      const cueCol = windupPulse ? 0xff5c4d : 0xffd95e;
      this.placeEntityRect(sx - 2, cueY - 1, 4, 8, 0x24160c, 1, m.y + 0.002);
      this.placeEntityRect(sx - 1, cueY, 2, 4, cueCol, 1, m.y + 0.003);
      this.placeEntityRect(sx - 1, cueY + 5, 2, 1, cueCol, 1, m.y + 0.003);
    }

    if (!dying && (m.stunTimer ?? 0) > 0) {
      const stunY = sy - hop - topOffset - (showHp ? 9 : 6);
      for (let i = 0; i < 3; i++) {
        const ang = sim.time * 6.5 + (i * Math.PI * 2) / 3;
        const starX = sx + Math.cos(ang) * 6;
        const starY = stunY + Math.sin(ang) * 2.2;
        this.placeEntityRect(starX - 1, starY - 1, 3, 3, 0x24160c, 1, m.y + 0.002);
        this.placeEntityRect(starX, starY, 2, 2, 0xffe55c, 1, m.y + 0.003);
      }
    }

    if (!dying && ((m.poisonTimer ?? 0) > 0 || (m.burnTimer ?? 0) > 0 || (m.slowTimer ?? 0) > 0)) {
      const statusY = sy - hop - topOffset - (showHp ? 6 : 3);
      let ox = sx - 5;
      if ((m.burnTimer ?? 0) > 0) {
        this.placeEntityRect(ox, statusY, 2, 2, 0xff6d2e, 1, m.y + 0.003);
        ox += 4;
      }
      if ((m.poisonTimer ?? 0) > 0) {
        this.placeEntityRect(ox, statusY, 2, 2, 0x5ee66b, 1, m.y + 0.003);
        ox += 4;
      }
      if ((m.slowTimer ?? 0) > 0) {
        this.placeEntityRect(ox, statusY, 2, 2, 0x6ec8ff, 1, m.y + 0.003);
      }
    }
  }

  private renderAnimal(
    a: AnimalEntity,
    sim: GameSimulation,
    camX: number,
    camY: number,
  ): void {
    const sx = a.x - camX;
    const sy = a.y - camY;
    if (sx < -28 || sx > WORLD_WIDTH + 28 || sy < -28 || sy > WORLD_HEIGHT + 28) return;

    const dir = Math.cos(a.facingAngle) >= -0.05 ? 1 : -1;
    const speed = Math.hypot(a.vx, a.vy);
    const isMoving = speed > 4;
    const bodyBob = isMoving
      ? Math.abs(Math.sin(a.walkCycle)) * 1.1
      : Math.sin(sim.time * 2.4 + a.id) * 0.25;
    const hop = Math.round(a.hopZ);

    const shadowW = getAnimalShadowWidth(a.kind);
    this.placeEntityRect(
      sx - Math.floor(shadowW / 2),
      sy + 1,
      shadowW,
      3,
      0x101610,
      0.3,
      a.y - 0.002,
    );

    const baked = this.atlas.getAnimalBodySprite(a, sim.time);
    this.placePivotedSprite(baked, sx, sy - hop - bodyBob, a.y, dir, 1, 1);

    if (a.hp < a.maxHp) {
      const ratio = Math.max(0, a.hp / a.maxHp);
      const barY =
        a.kind === 'cow' || a.kind === 'polar_bear' || a.kind === 'deer' || a.kind === 'gazelle'
          ? sy - 19 - hop
          : sy - 16 - hop;
      this.placeEntityRect(sx - 6, barY, 12, 3, 0x140e0e, 0.85, a.y + 0.002);
      this.placeEntityRect(
        sx - 5,
        barY + 1,
        Math.max(1, Math.round(10 * ratio)),
        1,
        0xffd15c,
        1,
        a.y + 0.003,
      );
    }

    if (a.tameHearts && a.tameHearts > 0) {
      const total = PET_SPECS[a.kind].tameSteps;
      const pipY = sy - 20 - hop;
      const startX = sx - Math.floor((total * 5 - 1) / 2);
      for (let i = 0; i < total; i++) {
        const filled = i < a.tameHearts;
        this.placeEntityRect(
          startX + i * 5,
          pipY,
          4,
          3,
          filled ? 0xff7ab3 : 0x1c1218,
          filled ? 1 : 0.72,
          a.y + 0.003,
        );
      }
    }
  }

  private renderBoatInternal(
    boat: GameSimulation['boats'][number],
    sim: GameSimulation,
    isRiding: boolean,
    camX: number,
    camY: number,
    sortY: number,
  ): void {
    const sx = boat.x - camX;
    const sy = boat.y - camY;
    if (sx < -24 || sx > WORLD_WIDTH + 24 || sy < -24 || sy > WORLD_HEIGHT + 24) return;

    const bob = Math.sin(sim.time * 2.6 + boat.x * 0.05) * (isRiding ? 0.45 : 0.65);
    const by = sy + bob;
    const cos = Math.cos(boat.facingAngle);
    const sin = Math.sin(boat.facingAngle);
    const horizontal = Math.abs(cos) >= Math.abs(sin);
    const speed = isRiding ? Math.hypot(sim.player.vx, sim.player.vy) : 0;
    const moving = isRiding && speed > 6;

    if (horizontal) {
      this.placeEntityRect(sx - 9, by + 2, 18, 4, 0xafeaff, 0.34, sortY - 0.0005);
    } else {
      this.placeEntityRect(sx - 7, by + 3, 14, 4, 0xafeaff, 0.34, sortY - 0.0005);
    }

    if (moving) {
      const wakePhase = (sim.time * 4.5) % 1;
      const wx = sx - cos * (8 + wakePhase * 6);
      const wy = by + 1 - sin * (7 + wakePhase * 5);
      this.placeEntityRect(
        wx - 2,
        wy,
        4,
        2,
        0xdaf8ff,
        0.58 * (1 - wakePhase),
        sortY - 0.0004,
      );
    }

    const baked = this.atlas.getBoatSprite(boat, sim, isRiding);
    this.placePivotedSprite(baked, sx, by, sortY, 1, 1, 1);
  }

  private renderPlayer(
    sim: GameSimulation,
    camX: number,
    camY: number,
    playerEq: EquipmentVisuals,
    playerVisualKey: string,
  ): void {
    const p = sim.player;

    for (const ghost of sim.dashAfterimages) {
      if (!ghost.active) continue;
      const gx = ghost.x - camX;
      const gy = ghost.y - camY;
      const a = Math.max(0.08, (ghost.life / Math.max(0.05, ghost.maxLife)) * 0.42);
      this.placeEntityRect(gx - 4, gy - 11, 8, 10, 0x9be8ff, a, p.y - 0.005);
      this.placeEntityRect(gx - 5, gy - 15, 10, 4, 0xd9f8ff, a, p.y - 0.004);
    }

    if (p.dashTimer <= 0 && p.invulnTimer > 0 && Math.floor(p.invulnTimer * 16) % 2 === 0) {
      return;
    }

    const isStarving = p.hunger <= 0 && !sim.gameOver;
    const starveBeat = isStarving && sim.starveCueTimer > 1.15;
    const sx = p.x - camX + (starveBeat ? Math.sin(sim.time * 38) * 0.65 : 0);
    const sy = p.y - camY;

    if (p.slowTimer > 0) {
      const g = this.graphicsPool.acquire(p.y - 0.003);
      g.ellipse(sx, sy + 1, 7, 3.5);
      g.stroke({ color: 0x9ef7ff, alpha: 0.82, width: 1 });
      this.placeEntityRect(sx - 6, sy - 2, 2, 3, 0xaac8e0, 0.75, p.y - 0.0029);
      this.placeEntityRect(sx + 4, sy - 3, 2, 3, 0xaac8e0, 0.75, p.y - 0.0029);
    }

    const ridingBoat =
      sim.activeZone === 'surface' && sim.ridingBoatId
        ? (sim.boats.find((b) => b.id === sim.ridingBoatId) ?? null)
        : null;

    if (isStarving) {
      const pulse = 0.45 + 0.4 * Math.sin(sim.time * 5.2);
      const g = this.graphicsPool.acquire(p.y - 0.0028);
      g.ellipse(sx, sy + 1, 8, 3.8);
      g.stroke({ color: 0xff4836, alpha: pulse, width: 1 });
    }

    if (ridingBoat) {
      this.renderBoatInternal(ridingBoat, sim, true, camX, camY, p.y - 0.002);
    } else {
      this.placeEntityRect(sx - 6, sy + 1, 12, 4, 0x121a10, 0.32, p.y - 0.001);
    }

    const charSy = ridingBoat ? sy - 2 : sy;
    const charSprite = this.atlas.getCharacterBodySprite(
      playerVisualKey,
      sim.playerAppearance,
      p.facingAngle,
      p.walkDistance,
      p.hitFlash > 0,
      p.dashTimer > 0,
      Boolean(ridingBoat),
      p.backpack.length > 0,
      playerEq,
    );
    this.placePivotedSprite(charSprite, sx, charSy, p.y, p.squashX, p.squashY, 1);

    // Held tool / weapon / swing arc (native Pixi Graphics)
    const activeSlot = p.hotbar[p.activeHotbarIndex];
    const heldItemId = p.swingPhase !== 'idle' ? p.swingItemId : (activeSlot?.itemId ?? null);
    const def = heldItemId ? ITEM_DEFINITIONS[heldItemId] : null;
    const toolKind = def?.toolKind;

    const ratios = getSwingPhaseRatios();
    const phaseDur =
      p.swingPhase !== 'idle'
        ? Math.max(0.02, p.swingPhaseDuration || ratios[p.swingPhase])
        : 0.1;
    let sweepOffset = 0;
    let thrustOffset = 0;
    let bowPull = 0;
    let reachVisual = def?.reach ?? 20;
    let showTrail = false;
    let sweepProgress = 0;
    const isSpear = def?.weaponStyle === 'spear';
    const isDagger = def?.weaponStyle === 'dagger';
    const isMace = def?.weaponStyle === 'mace';
    const isBow = toolKind === 'bow';
    const isStaff = toolKind === 'staff';

    if (p.swingPhase === 'windup') {
      const t = Math.min(1, p.swingTimer / phaseDur);
      if (isSpear) {
        thrustOffset = -4 * t;
      } else if (isBow) {
        bowPull = t;
      } else {
        sweepOffset = (isDagger ? -0.95 : -1.35) * t;
      }
    } else if (p.swingPhase === 'sweep') {
      sweepProgress = Math.min(1, p.swingTimer / phaseDur);
      if (isSpear) {
        thrustOffset = -4 + Math.sin(sweepProgress * Math.PI) * 14;
        showTrail = true;
      } else if (isBow) {
        bowPull = 1 - sweepProgress;
      } else {
        const arcSpan = isDagger ? 2.0 : 2.75;
        sweepOffset = (isDagger ? -0.95 : -1.35) + sweepProgress * arcSpan;
        showTrail = !isStaff;
      }
    } else if (p.swingPhase === 'follow') {
      const t = Math.min(1, p.swingTimer / phaseDur);
      if (isSpear) {
        thrustOffset = 3 * (1 - t);
      } else if (!isBow) {
        sweepOffset = (isDagger ? 1.05 : 1.4) + t * 0.25;
      }
    } else if (p.swingPhase === 'recover') {
      const t = Math.min(1, p.swingTimer / phaseDur);
      if (!isSpear && !isBow) {
        sweepOffset = (isDagger ? 1.3 : 1.65) * (1 - t);
      }
    } else {
      sweepOffset = isBow || isSpear ? 0.15 : 0.85;
      reachVisual = 13;
    }

    const toolAngle = p.facingAngle + sweepOffset;
    const handX = sx + Math.cos(toolAngle) * (5 + thrustOffset);
    const handY = charSy - 6 + Math.sin(toolAngle) * (4 + thrustOffset);
    const visualLen = isDagger
      ? 11
      : isSpear
        ? Math.min(27, reachVisual * 0.65) + Math.max(0, thrustOffset * 0.45)
        : Math.min(19, reachVisual * 0.62);
    const tipX = sx + Math.cos(toolAngle) * (visualLen + thrustOffset);
    const tipY = charSy - 6 + Math.sin(toolAngle) * (visualLen + thrustOffset);

    if (showTrail || toolKind) {
      const g = this.graphicsPool.acquire(p.y + 0.002);

      if (showTrail) {
        const trailColor = isMace
          ? 0xffc891
          : isDagger
            ? 0xd7f5ff
            : toolKind === 'sword'
              ? 0xfff0af
              : toolKind === 'pick'
                ? 0xbae0ff
                : toolKind === 'shovel'
                  ? 0xdbad72
                  : 0xebffd2;
        const trailAlpha = isMace || isDagger || toolKind === 'sword' ? 0.72 : 0.68;
        const trailWidth = isMace ? 3.5 : 3;
        if (isSpear) {
          g.moveTo(handX, handY);
          g.lineTo(tipX + Math.cos(toolAngle) * 5, tipY + Math.sin(toolAngle) * 5);
          g.stroke({ color: trailColor, alpha: trailAlpha, width: trailWidth });
        } else {
          const arcR = Math.min(34, reachVisual * 0.72);
          const a0 = p.facingAngle - 1.25;
          const a1 = a0 + sweepProgress * 2.5;
          g.beginPath();
          g.arc(sx, charSy - 4, arcR, a0, a1);
          g.stroke({ color: trailColor, alpha: trailAlpha, width: trailWidth });
        }
      }

      if (toolKind) {
        const tier = def?.tier ?? 1;
        const metalHex =
          def?.metalColor ??
          (heldItemId?.startsWith('copper_')
            ? '#e3884b'
            : tier >= 4 || heldItemId?.startsWith('iron_')
              ? '#dde9f5'
              : tier >= 2
                ? '#cbd6e0'
                : '#c9935b');
        const metalColor = hexToNumber(metalHex);

        if (isBow) {
          const bowX = sx + Math.cos(p.facingAngle) * 7;
          const bowY = charSy - 6 + Math.sin(p.facingAngle) * 6;
          const arcCx = bowX - Math.cos(p.facingAngle) * 3;
          const arcCy = bowY - Math.sin(p.facingAngle) * 3;
          g.beginPath();
          g.arc(arcCx, arcCy, 7, p.facingAngle - 1.05, p.facingAngle + 1.05);
          g.stroke({ color: metalColor, width: 2 });

          const topLimbX = arcCx + Math.cos(p.facingAngle - 1.05) * 7;
          const topLimbY = arcCy + Math.sin(p.facingAngle - 1.05) * 7;
          const botLimbX = arcCx + Math.cos(p.facingAngle + 1.05) * 7;
          const botLimbY = arcCy + Math.sin(p.facingAngle + 1.05) * 7;
          const notchX = bowX - Math.cos(p.facingAngle) * (2 + bowPull * 4);
          const notchY = bowY - Math.sin(p.facingAngle) * (2 + bowPull * 4);
          g.beginPath();
          g.moveTo(topLimbX, topLimbY);
          g.lineTo(notchX, notchY);
          g.lineTo(botLimbX, botLimbY);
          g.stroke({ color: 0xefe2c2, width: 1 });

          if (bowPull > 0.1) {
            g.beginPath();
            g.moveTo(notchX, notchY);
            g.lineTo(notchX + Math.cos(p.facingAngle) * 8, notchY + Math.sin(p.facingAngle) * 8);
            g.stroke({ color: 0xd9b57e, width: 1 });
          }
        } else {
          g.beginPath();
          g.moveTo(handX, handY);
          g.lineTo(tipX, tipY);
          g.stroke({ color: 0x754829, width: 2 });

          if (toolKind === 'scythe') {
            const bladeAng = toolAngle - 1.2;
            g.beginPath();
            g.moveTo(tipX, tipY);
            g.lineTo(tipX + Math.cos(bladeAng) * 7, tipY + Math.sin(bladeAng) * 7);
            g.stroke({ color: 0xe4f2f7, width: 2 });
          } else if (toolKind === 'hoe') {
            const bladeAng = toolAngle + 1.5;
            g.beginPath();
            g.moveTo(tipX, tipY);
            g.lineTo(tipX + Math.cos(bladeAng) * 5, tipY + Math.sin(bladeAng) * 5);
            g.stroke({ color: 0xcbd6e0, width: 2 });
          } else if (toolKind === 'axe') {
            g.rect(tipX - 2, tipY - 2, 5, 4);
            g.fill(metalColor);
          } else if (toolKind === 'pick') {
            const perp = toolAngle + Math.PI / 2;
            g.beginPath();
            g.moveTo(tipX - Math.cos(perp) * 4, tipY - Math.sin(perp) * 4);
            g.lineTo(tipX + Math.cos(perp) * 4, tipY + Math.sin(perp) * 4);
            g.stroke({ color: metalColor, width: 2 });
          } else if (toolKind === 'hammer') {
            const perp = toolAngle + Math.PI / 2;
            g.beginPath();
            g.moveTo(tipX - Math.cos(perp) * 3.2, tipY - Math.sin(perp) * 3.2);
            g.lineTo(tipX + Math.cos(perp) * 3.2, tipY + Math.sin(perp) * 3.2);
            g.stroke({ color: 0x24160c, width: 4 });
            g.beginPath();
            g.moveTo(tipX - Math.cos(perp) * 2.5, tipY - Math.sin(perp) * 2.5);
            g.lineTo(tipX + Math.cos(perp) * 2.5, tipY + Math.sin(perp) * 2.5);
            g.stroke({ color: metalColor, width: 2.5 });
          } else if (toolKind === 'shovel') {
            const sxTip = tipX + Math.cos(toolAngle) * 2 - 2;
            const syTip = tipY + Math.sin(toolAngle) * 2 - 2;
            g.rect(sxTip - 0.5, syTip - 0.5, 5, 5);
            g.fill(0x24160c);
            g.rect(sxTip, syTip, 4, 4);
            g.fill(metalColor);
            g.rect(sxTip, syTip, 2, 1);
            g.fill(0xfff3d6);
          } else if (isStaff) {
            const gemCore =
              def?.staffElement === 'ruby'
                ? 0xff4f6b
                : def?.staffElement === 'sapphire'
                  ? 0x52b5ff
                  : def?.staffElement === 'emerald'
                    ? 0x47e67c
                    : 0xc978ff;
            const gemHi =
              def?.staffElement === 'ruby'
                ? 0xffd4dc
                : def?.staffElement === 'sapphire'
                  ? 0xd4f2ff
                  : def?.staffElement === 'emerald'
                    ? 0xd4ffe3
                    : 0xf2d9ff;
            g.rect(tipX - 2.5, tipY - 2.5, 5, 5);
            g.fill(0x24162b);
            g.rect(tipX - 1.5, tipY - 1.5, 3, 3);
            g.fill(gemCore);
            g.rect(tipX - 0.5, tipY - 1.5, 1, 1);
            g.fill(gemHi);
          } else if (toolKind === 'sword') {
            if (isSpear) {
              g.beginPath();
              g.moveTo(tipX - Math.cos(toolAngle) * 3, tipY - Math.sin(toolAngle) * 3);
              g.lineTo(tipX + Math.cos(toolAngle) * 4, tipY + Math.sin(toolAngle) * 4);
              g.stroke({ color: metalColor, width: 2 });
            } else if (isMace) {
              g.rect(tipX - 3, tipY - 3, 6, 6);
              g.fill(0x24160c);
              g.rect(tipX - 2, tipY - 2, 4, 4);
              g.fill(metalColor);
              g.rect(tipX - 1, tipY - 1, 1, 1);
              g.fill(0xffffff);
            } else if (isDagger) {
              g.beginPath();
              g.moveTo(handX + Math.cos(toolAngle) * 2, handY + Math.sin(toolAngle) * 2);
              g.lineTo(tipX + Math.cos(toolAngle) * 3, tipY + Math.sin(toolAngle) * 3);
              g.stroke({ color: metalColor, width: 1.6 });
            } else if (heldItemId === 'battle_axe') {
              const perp = toolAngle + Math.PI / 2;
              g.beginPath();
              g.moveTo(tipX - Math.cos(perp) * 3.5, tipY - Math.sin(perp) * 3.5);
              g.lineTo(tipX + Math.cos(perp) * 3.5, tipY + Math.sin(perp) * 3.5);
              g.stroke({ color: metalColor, width: 3 });
            } else if (heldItemId === 'sun_blade') {
              g.beginPath();
              g.moveTo(handX + Math.cos(toolAngle) * 2, handY + Math.sin(toolAngle) * 2);
              g.lineTo(tipX + Math.cos(toolAngle) * 5, tipY + Math.sin(toolAngle) * 5);
              g.stroke({ color: 0xff9824, width: 2 });
              g.beginPath();
              g.moveTo(handX + Math.cos(toolAngle) * 4, handY + Math.sin(toolAngle) * 4);
              g.lineTo(tipX + Math.cos(toolAngle) * 5, tipY + Math.sin(toolAngle) * 5);
              g.stroke({ color: 0xfff59e, width: 1 });
            } else {
              g.beginPath();
              g.moveTo(handX + Math.cos(toolAngle) * 3, handY + Math.sin(toolAngle) * 3);
              g.lineTo(tipX + Math.cos(toolAngle) * 4, tipY + Math.sin(toolAngle) * 4);
              g.stroke({ color: metalColor, width: 2 });
            }
          } else if (toolKind === 'rod') {
            const rodAng = sim.fishing?.active ? p.facingAngle : toolAngle;
            const rodTipX = sx + Math.cos(rodAng) * 16;
            const rodTipY = charSy - 8 + Math.sin(rodAng) * 13;
            g.beginPath();
            g.moveTo(handX, handY);
            g.lineTo(rodTipX, rodTipY);
            g.stroke({ color: 0x99643a, width: 2 });

            g.beginPath();
            g.moveTo(rodTipX, rodTipY);
            if (sim.fishing?.active) {
              g.lineTo(sim.fishing.bobberX - camX, sim.fishing.bobberY - camY);
            } else {
              g.lineTo(rodTipX + Math.cos(rodAng) * 2, rodTipY + 6);
            }
            g.stroke({ color: 0xe6dec5, width: 1 });
          }
        }
      }
    } else if ((def?.placeKind && isTorchStructureKind(def.placeKind)) || heldItemId === 'lantern') {
      const flameMain = hexToNumber(def?.lightColor ?? '#ff9138');
      const flameCore = heldItemId === 'torch' || heldItemId === 'lantern' ? 0xffe56b : 0xffffff;
      this.placeEntityRect(handX - 1, handY - 4, 2, 5, 0x8f5934, 1, p.y + 0.002);
      this.placeEntityRect(handX - 1, handY - 6, 3, 3, flameMain, 1, p.y + 0.0021);
      this.placeEntityRect(handX, handY - 5, 1, 2, flameCore, 1, p.y + 0.0022);
    }
  }

  update(
    sim: GameSimulation,
    camX: number,
    camY: number,
    renderScale: number,
    nightGlow: number,
    atlasGeneration = 0,
  ): void {
    const snap = (v: number) => snapRenderCoord(v, renderScale);
    const inMine = sim.activeZone === 'mine';
    const windAmp = sim.weather === 'breeze' || sim.weather === 'rain' ? 1.85 : 1;

    this.entityPool.beginFrame(atlasGeneration);
    this.graphicsPool.beginFrame();
    this.textPool.beginFrame(renderScale);
    this.dropPool.beginFrame(atlasGeneration);
    this.canopyPool.beginFrame(atlasGeneration);
    this.roofPool.beginFrame(atlasGeneration);
    this.hpBarPool.beginFrame(atlasGeneration);

    this.visibleTrees.length = 0;
    this.visibleRoofs.length = 0;
    this.visiblePrimordialStones.length = 0;
    this.visibleGlowMushrooms.length = 0;
    this.visibleMineSites = [];

    const minTx = Math.floor(camX / TILE_SIZE) - 4;
    const maxTx = Math.floor((camX + WORLD_WIDTH) / TILE_SIZE) + 2;
    const minTy = Math.floor(camY / TILE_SIZE) - 3;
    const maxTy = Math.floor((camY + WORLD_HEIGHT) / TILE_SIZE) + 3;

    // 1. Surface mine portals
    if (!inMine) {
      const visibleMineSites = getWorldSitesInBounds(
        minTx,
        minTy,
        maxTx,
        maxTy,
        sim.worldSeed,
        sim.worldGenConfig,
        false,
      ).filter((s) => s.kind === 'mine');
      this.visibleMineSites = visibleMineSites;

      for (const site of visibleMineSites) {
        const wx = site.centerTx * TILE_SIZE + TILE_SIZE / 2;
        const wy = site.centerTy * TILE_SIZE + TILE_SIZE / 2;
        const sx = snap(wx - camX);
        const sy = snap(wy - camY);
        if (sx < -48 || sx > WORLD_WIDTH + 48 || sy < -48 || sy > WORLD_HEIGHT + 48) continue;

        const nearPortal = Math.hypot(wx - sim.player.x, wy + 2 - sim.player.y) <= 38;
        const portal = this.atlas.getMinePortalSprite(site, sim, nearPortal);
        this.placeEntitySprite(
          portal.texture,
          sx - portal.ox,
          sy - portal.oy,
          site.centerTy * TILE_SIZE + 6,
        );
      }

      // 2. Farm crops
      forEachTileMapInRange(sim.farmPlotsByTile, minTx, minTy, maxTx, maxTy, (plot) => {
        if (!plot.cropKind || plot.tx < minTx || plot.tx > maxTx || plot.ty < minTy || plot.ty > maxTy) {
          return;
        }
        const wx = plot.tx * TILE_SIZE + TILE_SIZE / 2;
        const wy = plot.ty * TILE_SIZE + TILE_SIZE / 2;
        const sx = snap(wx - camX);
        const sy = snap(wy - camY);
        if (sx < -12 || sx > WORLD_WIDTH + 12 || sy < -12 || sy > WORLD_HEIGHT + 12) return;

        const crop = this.atlas.getFarmCropSprite(plot, sim.time);
        this.placeEntitySprite(crop.texture, sx - crop.ox, sy - crop.oy, wy);
      });

      // 3. Grass tufts & flowers
      forEachTileMapInRange(sim.tuftsByTile, minTx, minTy, maxTx, maxTy, (tufts) => {
        const first = tufts[0];
        if (!first || first.tx < minTx || first.tx > maxTx || first.ty < minTy || first.ty > maxTy) return;
        const palette = BIOME_PALETTES[this.getCachedBiome(first.tx, first.ty, sim.worldSeed, sim.worldGenConfig)];
        for (const tuft of tufts) {
          if (!tuft.isCut && tuft.kind === 'glow_mushroom') {
            this.visibleGlowMushrooms.push(tuft);
          }
          const sx = snap(tuft.x - camX);
          const sy = snap(tuft.y - camY);
          if (sx < -16 || sx > WORLD_WIDTH + 16 || sy < -16 || sy > WORLD_HEIGHT + 16) continue;

          if (tuft.isCut) {
            const cut = this.atlas.getCutTuftSprite(palette);
            this.placeEntitySprite(cut.texture, sx - cut.ox, sy - cut.oy, tuft.y);
            continue;
          }

          const wind =
            Math.sin(
              sim.time * (windAmp > 1.3 ? 3.8 : 2.1) +
                tuft.tx * 0.55 +
                tuft.ty * 0.25 +
                tuft.phaseOffset * 0.4,
            ) *
            0.95 *
            windAmp;
          const by = snap(tuft.bendY * 1.8);
          const bxInt = Math.max(-2, Math.min(2, Math.round(tuft.bendX * 3.6 + wind)));
          const parts = this.atlas.getTuftSpriteParts(tuft, palette, bxInt, Math.round(by));
          if (parts.staticOrCombined) {
            this.placeEntitySprite(
              parts.staticOrCombined,
              sx - parts.ox,
              sy - parts.oy,
              tuft.y,
            );
          } else if (parts.base && parts.crown) {
            const bx = snap(tuft.bendX * 3.6 + wind);
            this.placeEntitySprite(parts.base, sx - parts.ox, sy - parts.oy, tuft.y);
            this.placeEntitySprite(
              parts.crown,
              sx - parts.ox + bx,
              sy - parts.oy + by,
              tuft.y + 0.001,
            );
          }
        }
      });

      // 4. Tree trunks (and collect canopies for overheadLayer)
      const treeMinTx = minTx - 3;
      const treeMaxTx = maxTx + 4;
      const treeMinTy = minTy - 2;
      const treeMaxTy = maxTy + 7;
      forEachTileMapInRange(sim.treesByTile, treeMinTx, treeMinTy, treeMaxTx, treeMaxTy, (tree) => {
        if (
          !tree ||
          tree.tx < treeMinTx ||
          tree.tx > treeMaxTx ||
          tree.ty < treeMinTy ||
          tree.ty > treeMaxTy
        ) {
          return;
        }
        if (!tree.chopped) this.visibleTrees.push(tree);
        const sx = snap(tree.x - camX);
        const sy = snap(tree.y - camY);
        if (sx < -56 || sx > WORLD_WIDTH + 56 || sy < -40 || sy > WORLD_HEIGHT + 84) return;

        const shake = !tree.chopped && tree.shakeTimer > 0 ? snap(Math.sin(tree.shakeTimer * 48) * 1.5) : 0;
        const trunk = this.atlas.getTreeTrunkSprite(tree);
        this.placeEntitySprite(trunk.texture, sx - trunk.ox + shake, sy - trunk.oy, tree.y);
      });

      // 5. Stones & boulders
      forEachTileMapInRange(sim.stonesByTile, minTx, minTy, maxTx, maxTy, (stone) => {
        if (!stone || stone.depleted || stone.tx < minTx || stone.tx > maxTx || stone.ty < minTy || stone.ty > maxTy) {
          return;
        }
        const sx = snap(stone.x - camX);
        const sy = snap(stone.y - camY);
        if (sx < -20 || sx > WORLD_WIDTH + 20 || sy < -20 || sy > WORLD_HEIGHT + 20) return;

        const palette = BIOME_PALETTES[this.getCachedBiome(stone.tx, stone.ty, sim.worldSeed, sim.worldGenConfig)];
        const baked = this.atlas.getStoneSprite(stone, palette);
        this.placeEntitySprite(baked.texture, sx - baked.ox, sy - baked.oy, stone.y);

        if (stone.hp < stone.maxHp) {
          const h = stone.size === 'medium' ? 10 : 8;
          const ratio = Math.max(0, stone.hp / stone.maxHp);
          const barColor = isGemOre(stone.oreKind)
            ? hexToNumber(GEM_ORE_VISUALS[stone.oreKind].light)
            : 0xffd15c;
          this.placeEntityRect(sx - 6, sy - h - 3, 12, 3, 0x18100a, 0.85, stone.y + 0.001);
          this.placeEntityRect(
            sx - 5,
            sy - h - 2,
            Math.max(1, Math.round(10 * ratio)),
            1,
            barColor,
            1,
            stone.y + 0.002,
          );
        }
      });

      // 6. Placed structures (surface)
      const sMinTx = minTx - 8;
      const sMinTy = minTy - 8;
      const sMaxTx = maxTx + 8;
      const sMaxTy = maxTy + 14;
      forEachTileMapInRange(sim.structuresByTile, sMinTx, sMinTy, sMaxTx, sMaxTy, (st) => {
        if (st.tx < sMinTx || st.tx > sMaxTx || st.ty < sMinTy || st.ty > sMaxTy) return;
        if (st.kind === 'primordial_stone') {
          this.visiblePrimordialStones.push(st);
        }
        const sx = snap(st.x - camX);
        const sy = snap(st.y - camY);
        if (sx < -76 || sx > WORLD_WIDTH + 76 || sy < -64 || sy > WORLD_HEIGHT + 96) return;

        const { base, windmillBlades } = this.atlas.getStructureSprite(st, sim);
        this.placeEntitySprite(base.texture, sx - base.ox, sy - base.oy, st.y);
        if (st.kind === 'primordial_stone' && isPrimordialStoneShieldActive(st.stoneIndex ?? 0, sim)) {
          const lore = getPrimordialStoneLore(st.stoneIndex ?? 0);
          const shieldCol = hexToNumber(lore.glowHex);
          const pulse = 0.72 + 0.28 * Math.sin(sim.time * 4.5 + (st.stoneIndex ?? 0));
          const sg = this.graphicsPool.acquire(st.y + 0.004, 1);
          sg.beginPath().ellipse(sx, sy - 24, 42, 46);
          sg.fill({ color: shieldCol, alpha: 0.14 * pulse });
          sg.stroke({ color: shieldCol, alpha: 0.78 * pulse, width: 1.8 });
          sg.beginPath().ellipse(sx, sy - 24, 38, 42);
          sg.stroke({ color: 0xffffff, alpha: 0.35 * pulse, width: 1 });
        }
        if (windmillBlades) {
          const blades = this.placeEntitySprite(
            windmillBlades.texture,
            sx,
            sy - 16,
            st.y + 0.001,
            1,
            true,
          );
          blades.anchor.set(0.5, 0.5);
          blades.rotation = sim.time * 1.4 + st.tx * 0.7;
        }
      });
    } else {
      const minePalette = BIOME_PALETTES.dawn_meadow;

      // Mine tufts
      forEachTileMapInRange(sim.tuftsByTile, minTx, minTy, maxTx, maxTy, (tufts) => {
        const first = tufts[0];
        if (!first || first.tx < minTx || first.tx > maxTx || first.ty < minTy || first.ty > maxTy) return;
        for (const tuft of tufts) {
          if (!tuft.isCut && tuft.kind === 'glow_mushroom') {
            this.visibleGlowMushrooms.push(tuft);
          }
          const sx = snap(tuft.x - camX);
          const sy = snap(tuft.y - camY);
          if (sx < -16 || sx > WORLD_WIDTH + 16 || sy < -16 || sy > WORLD_HEIGHT + 16) continue;

          if (tuft.isCut) {
            const cut = this.atlas.getCutTuftSprite(minePalette);
            this.placeEntitySprite(cut.texture, sx - cut.ox, sy - cut.oy, tuft.y);
            continue;
          }
          const wind =
            Math.sin(
              sim.time * (windAmp > 1.3 ? 3.8 : 2.1) +
                tuft.tx * 0.55 +
                tuft.ty * 0.25 +
                tuft.phaseOffset * 0.4,
            ) *
            0.95 *
            windAmp;
          const by = snap(tuft.bendY * 1.8);
          const bxInt = Math.max(-2, Math.min(2, Math.round(tuft.bendX * 3.6 + wind)));
          const parts = this.atlas.getTuftSpriteParts(tuft, minePalette, bxInt, Math.round(by));
          if (parts.staticOrCombined) {
            this.placeEntitySprite(
              parts.staticOrCombined,
              sx - parts.ox,
              sy - parts.oy,
              tuft.y,
            );
          } else if (parts.base && parts.crown) {
            const bx = snap(tuft.bendX * 3.6 + wind);
            this.placeEntitySprite(parts.base, sx - parts.ox, sy - parts.oy, tuft.y);
            this.placeEntitySprite(
              parts.crown,
              sx - parts.ox + bx,
              sy - parts.oy + by,
              tuft.y + 0.001,
            );
          }
        }
      });

      // Mine stones
      forEachTileMapInRange(sim.stonesByTile, minTx, minTy, maxTx, maxTy, (stone) => {
        if (!stone || stone.depleted || stone.tx < minTx || stone.tx > maxTx || stone.ty < minTy || stone.ty > maxTy) {
          return;
        }
        const sx = snap(stone.x - camX);
        const sy = snap(stone.y - camY);
        if (sx < -20 || sx > WORLD_WIDTH + 20 || sy < -20 || sy > WORLD_HEIGHT + 20) return;

        const baked = this.atlas.getStoneSprite(stone, minePalette);
        this.placeEntitySprite(baked.texture, sx - baked.ox, sy - baked.oy, stone.y);

        if (stone.hp < stone.maxHp) {
          const h = stone.size === 'medium' ? 10 : 8;
          const ratio = Math.max(0, stone.hp / stone.maxHp);
          const barColor = isGemOre(stone.oreKind)
            ? hexToNumber(GEM_ORE_VISUALS[stone.oreKind].light)
            : 0xffd15c;
          this.placeEntityRect(sx - 6, sy - h - 3, 12, 3, 0x18100a, 0.85, stone.y + 0.001);
          this.placeEntityRect(
            sx - 5,
            sy - h - 2,
            Math.max(1, Math.round(10 * ratio)),
            1,
            barColor,
            1,
            stone.y + 0.002,
          );
        }
      });

      // Mine placed structures
      forEachTileMapInRange(sim.structuresByTile, minTx, minTy, maxTx, maxTy, (st) => {
        if (st.tx < minTx || st.tx > maxTx || st.ty < minTy || st.ty > maxTy) return;
        const sx = snap(st.x - camX);
        const sy = snap(st.y - camY);
        if (sx < -76 || sx > WORLD_WIDTH + 76 || sy < -64 || sy > WORLD_HEIGHT + 96) return;

        const { base, windmillBlades } = this.atlas.getStructureSprite(st, sim);
        this.placeEntitySprite(base.texture, sx - base.ox, sy - base.oy, st.y);
        if (windmillBlades) {
          const blades = this.placeEntitySprite(
            windmillBlades.texture,
            sx,
            sy - 16,
            st.y + 0.001,
            1,
            true,
          );
          blades.anchor.set(0.5, 0.5);
          blades.rotation = sim.time * 1.4 + st.tx * 0.7;
        }
      });

      // Mine soft rocks
      if (sim.activeMineLayout) {
        const layout = sim.activeMineLayout;
        const minChunkX = minTx >> 4;
        const maxChunkX = maxTx >> 4;
        const minChunkY = minTy >> 4;
        const maxChunkY = maxTy >> 4;
        for (let cy = minChunkY; cy <= maxChunkY; cy++) {
          for (let cx = minChunkX; cx <= maxChunkX; cx++) {
            const meta = getMineChunkMeta(sim, cx, cy);
            for (const entry of meta.exposedRocks) {
              if (entry.tx < minTx || entry.tx > maxTx || entry.ty < minTy || entry.ty > maxTy) continue;
              let softRock = tileMapGet(sim.softRocksByTile, entry.tx, entry.ty);
              if (!softRock) {
                const generated = generateMineRockForTile(
                  entry.tx,
                  entry.ty,
                  layout.seed,
                  sim.carvedSoftRocks,
                  sim.worldGenConfig.mineRichness ?? 1,
                );
                if (generated) {
                  tileMapSet(sim.softRocksByTile, entry.tx, entry.ty, generated);
                  softRock = generated;
                }
              }
              if (!softRock) continue;

              const sx = snap(softRock.tx * TILE_SIZE - camX);
              const sy = snap(softRock.ty * TILE_SIZE - camY);
              if (sx < -16 || sx > WORLD_WIDTH + 16 || sy < -16 || sy > WORLD_HEIGHT + 16) continue;

              const sortY = softRock.ty * TILE_SIZE + TILE_SIZE;
              const rockSprite = this.atlas.getSoftRockSprite(softRock, sim, entry.openMask);
              this.placeEntitySprite(
                rockSprite.texture,
                sx - rockSprite.ox,
                sy - rockSprite.oy,
                sortY,
              );

              if (softRock.hp < softRock.maxHp) {
                const ratio = Math.max(0, softRock.hp / softRock.maxHp);
                const ore = softRock.oreKind ?? 'stone';
                const barColor = isGemOre(ore) ? hexToNumber(GEM_ORE_VISUALS[ore].light) : 0xffd15c;
                this.placeEntityRect(sx, sy - 5, TILE_SIZE, 2, 0x0f1218, 0.85, sortY + 0.001);
                this.placeEntityRect(
                  sx + 1,
                  sy - 5,
                  Math.max(1, Math.round((TILE_SIZE - 2) * ratio)),
                  1,
                  barColor,
                  1,
                  sortY + 0.002,
                );
              }
            }
          }
        }
      }
    }

    // 7. Village facades (surface)
    if (!inMine) {
      for (const roof of sim.villageRoofsById.values()) {
        const rLeft = roof.tx1 * TILE_SIZE - 24;
        const rRight = (roof.tx2 + 1) * TILE_SIZE + 24;
        const rTop = roof.ty1 * TILE_SIZE - 28;
        const rBottom = (roof.ty2 + 1) * TILE_SIZE + 24;
        if (rRight >= camX && rLeft <= camX + WORLD_WIDTH && rBottom >= camY && rTop <= camY + WORLD_HEIGHT) {
          this.visibleRoofs.push(roof);
          if (!isBuildingIntact(roof, sim)) continue;

          const sx1 = snap(roof.tx1 * TILE_SIZE - camX);
          const sy1 = snap(roof.ty1 * TILE_SIZE - camY);
          const facade = this.atlas.getVillageFacadeSprite(roof, sim, nightGlow);
          this.placeEntitySprite(
            facade.texture,
            sx1 - facade.ox,
            sy1 - facade.oy,
            roof.ty2 * TILE_SIZE + 10,
          );
        }
      }
    }

    // 8. Native GPU dynamic Y-sorted entities (cached body sprites + Graphics/Text overlays)
    for (const m of sim.monsters) {
      if (!m.active) continue;
      this.renderMonster(m, sim, camX, camY);
    }

    if (!inMine) {
      for (const h of sim.arenaHazards) {
        if (!h.active) continue;
        const hx = h.x - camX;
        const hy = h.y - camY;
        if (hx < -40 || hx > WORLD_WIDTH + 40 || hy < -40 || hy > WORLD_HEIGHT + 40) continue;

        if (h.kind === 'thorn_pillar') {
          this.placeEntityRect(hx - 7, hy + 1, 14, 4, 0x0f1410, 0.36, h.y - 0.002);
          const sp = this.atlas.getBossSegmentSprite('thorn_pillar', h.hitFlash > 0);
          this.placePivotedSprite(sp, hx, hy, h.y, 1, 1, 1);
          if (h.timer < 0.65) {
            const pg = this.graphicsPool.acquire(h.y - 0.001);
            pg.ellipse(hx, hy, h.radius + 4, Math.round((h.radius + 4) * 0.56));
            pg.stroke({ color: 0xff6b8b, alpha: 0.72, width: 1 });
          }
          if (h.hp < h.maxHp && h.maxHp > 0) {
            const ratio = Math.max(0, h.hp / h.maxHp);
            this.placeEntityRect(hx - 7, hy - 29, 14, 3, 0x140e0e, 0.85, h.y + 0.002);
            this.placeEntityRect(hx - 6, hy - 28, Math.max(1, Math.round(12 * ratio)), 1, 0x7df29d, 1, h.y + 0.003);
          }
        } else if (h.kind === 'healing_bud') {
          const pulse = 1 + Math.sin(sim.time * 6 + h.id) * 0.07;
          this.placeEntityRect(hx - 6, hy + 1, 12, 4, 0x0f1410, 0.34, h.y - 0.002);
          const sp = this.atlas.getBossSegmentSprite('healing_bud', h.hitFlash > 0);
          this.placePivotedSprite(sp, hx, hy, h.y, pulse, pulse, 1);
          if (h.maxHp > 0) {
            const ratio = Math.max(0, h.hp / h.maxHp);
            this.placeEntityRect(hx - 7, hy - 23, 14, 3, 0x140e0e, 0.85, h.y + 0.002);
            this.placeEntityRect(hx - 6, hy - 22, Math.max(1, Math.round(12 * ratio)), 1, 0xff7ac6, 1, h.y + 0.003);
          }
        } else if (h.kind === 'root_snare' && h.timer <= 0) {
          this.placeEntityRect(hx - 9, hy + 1, 18, 4, 0x0f1410, 0.3, h.y - 0.002);
          const sp = this.atlas.getBossSegmentSprite('root_snare', h.hitFlash > 0);
          this.placePivotedSprite(sp, hx, hy, h.y, 1, 1, Math.min(1, h.life / 0.6));
          if (h.hp < h.maxHp && h.maxHp > 0) {
            const ratio = Math.max(0, h.hp / h.maxHp);
            this.placeEntityRect(hx - 6, hy - 12, 12, 3, 0x140e0e, 0.85, h.y + 0.002);
            this.placeEntityRect(hx - 5, hy - 11, Math.max(1, Math.round(10 * ratio)), 1, 0x7df29d, 1, h.y + 0.003);
          }
        } else if (h.kind === 'pumpkin_mortar') {
          const prog = 1 - h.timer / Math.max(0.1, h.duration);
          const arc = Math.round(Math.sin(Math.max(0, Math.min(1, prog)) * Math.PI) * 34);
          this.placeEntityRect(hx - 4, hy + 1, 8, 3, 0x0e0a0c, 0.34, h.y - 0.002);
          const sp = this.atlas.getBossSegmentSprite('pumpkin_mortar', false);
          this.placeRotatedSprite(sp, hx, hy - arc, h.y + 0.01, sim.time * 9 + h.id, 1, 1, 1);
        } else if (h.kind === 'acid_bomb') {
          const prog = 1 - h.timer / Math.max(0.1, h.duration);
          const arc = Math.round(Math.sin(Math.max(0, Math.min(1, prog)) * Math.PI) * 32);
          this.placeEntityRect(hx - 4, hy + 1, 8, 3, 0x0e140c, 0.34, h.y - 0.002);
          const sp = this.atlas.getBossSegmentSprite('acid_bomb_seg', false);
          this.placeRotatedSprite(sp, hx, hy - arc, h.y + 0.01, sim.time * 8 + h.id, 1, 1, 1);
        } else if (h.kind === 'stalactite_drop' && h.timer > 0) {
          const prog = Math.max(0, Math.min(1, 1 - h.timer / Math.max(0.1, h.duration)));
          const dropZ = Math.round((1 - prog * prog) * 44);
          const shW = Math.max(4, Math.round(4 + prog * 6));
          this.placeEntityRect(hx - Math.floor(shW / 2), hy + 1, shW, 3, 0x0a1824, 0.38, h.y - 0.002);
          const sp = this.atlas.getBossSegmentSprite('stalactite_spike', h.timer < 0.16);
          this.placePivotedSprite(sp, hx, hy - dropZ, h.y + 0.012, 1, 1, 1);
        } else if (h.kind === 'honey_mine') {
          const urgent = h.timer < 0.45 && Math.sin(sim.time * 28 + h.id) > 0;
          const pulse = 1 + Math.sin(sim.time * 10 + h.id) * 0.1 + (h.timer < 0.45 ? 0.15 : 0);
          this.placeEntityRect(hx - 5, hy + 1, 10, 3, 0x24140a, 0.36, h.y - 0.002);
          const sp = this.atlas.getBossSegmentSprite('honey_mine_seg', urgent);
          this.placePivotedSprite(sp, hx, hy - 3, h.y + 0.008, pulse, pulse, 1);
        }
      }

      for (const bb of sim.bossBoomerangs) {
        if (!bb.active) continue;
        const bx = bb.x - camX;
        const by = bb.y - camY;
        if (bx < -40 || bx > WORLD_WIDTH + 40 || by < -40 || by > WORLD_HEIGHT + 40) continue;
        this.placeEntityRect(bx - 6, by + 8, 12, 4, 0x0f0c10, 0.34, bb.y - 0.002);
        const sp = this.atlas.getBossSegmentSprite('reaper_scythe', false);
        this.placeRotatedSprite(sp, bx, by, bb.y + 0.015, bb.spinAngle, 1, 1, 1);
      }
    }

    if (!inMine) {
      for (const a of sim.animals) {
        if (!a.active) continue;
        this.renderAnimal(a, sim, camX, camY);
      }

      for (const c of sim.microCritters) {
        if (c.active && c.kind === 'bird' && c.state === 'perched') {
          const sx = c.x - camX;
          const sy = c.y - c.z - camY;
          if (sx < -12 || sx > WORLD_WIDTH + 12 || sy < -12 || sy > WORLD_HEIGHT + 12) continue;

          const dir = c.vx < -0.5 ? -1 : 1;
          const hop = Math.sin(c.phase * 1.1) > 0.85;
          const birdSprite = this.atlas.getPerchedBirdSprite(c.color, hop);
          this.placePivotedSprite(birdSprite, sx, sy, c.y, dir, 1, 1);
        }
      }

      for (const boat of sim.boats) {
        if (boat.id === sim.ridingBoatId) continue;
        this.renderBoatInternal(boat, sim, false, camX, camY, boat.y);
      }

      const renderNpc = (npc: NpcEntity) => {
        const sx = npc.x - camX;
        const sy = npc.y - camY;
        if (sx < -28 || sx > WORLD_WIDTH + 28 || sy < -32 || sy > WORLD_HEIGHT + 28) return;

        const dist = Math.hypot(npc.x - sim.player.x, npc.y - sim.player.y);
        const isNear = dist <= 46;
        const isTethered = sim.tetherTarget?.kind === 'npc' && sim.tetherTarget.npcId === npc.id;

        if (npc.petrified) {
          this.placeEntityRect(sx - 7, sy + 2, 14, 4, 0x121a10, 0.34, npc.y - 0.002);
          const statue = this.atlas.getPetrifiedNpcSprite(isNear || isTethered);
          this.placePivotedSprite(statue, sx, sy, npc.y, 1, 1, 1);

          if (isNear && !isTethered) {
            this.textPool.place(
              `${npc.name} (Piedra)`,
              sx,
              sy - 21,
              0xdce6f2,
              0x1b1612,
              npc.y + 0.003,
            );
          }
        } else {
          const isShadow = npc.role === 'shadow';
          if (isShadow) {
            const pulse = Math.sin(sim.time * 4) * 0.5 + 0.5;
            const g = this.graphicsPool.acquire(npc.y - 0.0025);
            g.ellipse(sx, sy + 1, 8.5, 4);
            g.fill({ color: 0x7030b2, alpha: 0.22 + pulse * 0.14 });
          }

          if (npc.unpetrifyFlash > 0) {
            const pulse = Math.sin(sim.time * 14) * 0.5 + 0.5;
            const g = this.graphicsPool.acquire(npc.y - 0.002);
            g.ellipse(sx, sy + 1, 8, 4);
            g.stroke({
              color: isShadow ? 0xc084fc : 0xffe876,
              alpha: 0.4 + pulse * 0.45,
              width: 1,
            });
          } else if (isNear) {
            const g = this.graphicsPool.acquire(npc.y - 0.002);
            g.ellipse(sx, sy + 1, 7.5, 3.5);
            g.stroke({ color: isShadow ? 0xc084fc : 0xffeb8a, alpha: 0.8, width: 1 });
          }

          this.placeEntityRect(sx - 6, sy + 1, 12, 4, 0x121a10, 0.32, npc.y - 0.001);
          const npcSprite = this.atlas.getCharacterBodySprite(
            isShadow ? 'shadow_npc' : 'guide_npc',
            isShadow ? SHADOW_APPEARANCE : GUIDE_APPEARANCE,
            npc.facingAngle,
            npc.walkDistance,
            npc.unpetrifyFlash > 1.3,
            false,
            false,
            false,
            isShadow ? SHADOW_NPC_EQUIPMENT : GUIDE_NPC_EQUIPMENT,
          );
          this.placePivotedSprite(npcSprite, sx, sy, npc.y, 1, 1, 1);

          if (isNear) {
            this.textPool.place(
              isShadow ? `${npc.name} · Sombra` : `${npc.name} · Guía`,
              sx,
              sy - 21,
              isShadow ? 0xe2b8ff : 0xfff0a8,
              isShadow ? 0x150d24 : 0x1e140c,
              npc.y + 0.003,
            );
          }
        }
      };

      for (const npc of sim.npcs) {
        renderNpc(npc);
      }
      if (sim.shadowNpc && sim.shadowNpc.zone === 'surface') {
        renderNpc(sim.shadowNpc);
      }
    } else if (sim.mineFloor === 1 && sim.shadowNpc && sim.shadowNpc.zone === 'mine') {
      const npc = sim.shadowNpc;
      const sx = npc.x - camX;
      const sy = npc.y - camY;
      if (sx >= -28 && sx <= WORLD_WIDTH + 28 && sy >= -32 && sy <= WORLD_HEIGHT + 28) {
        const dist = Math.hypot(npc.x - sim.player.x, npc.y - sim.player.y);
        const isNear = dist <= 46;
        const pulse = Math.sin(sim.time * 4) * 0.5 + 0.5;
        const aura = this.graphicsPool.acquire(npc.y - 0.0025);
        aura.ellipse(sx, sy + 1, 8.5, 4);
        aura.fill({ color: 0x7030b2, alpha: 0.25 + pulse * 0.16 });
        if (isNear) {
          const ring = this.graphicsPool.acquire(npc.y - 0.002);
          ring.ellipse(sx, sy + 1, 7.5, 3.5);
          ring.stroke({ color: 0xc084fc, alpha: 0.85, width: 1 });
        }
        this.placeEntityRect(sx - 6, sy + 1, 12, 4, 0x090512, 0.36, npc.y - 0.001);
        const npcSprite = this.atlas.getCharacterBodySprite(
          'shadow_npc',
          SHADOW_APPEARANCE,
          npc.facingAngle,
          npc.walkDistance,
          npc.unpetrifyFlash > 1.3,
          false,
          false,
          false,
          SHADOW_NPC_EQUIPMENT,
        );
        this.placePivotedSprite(npcSprite, sx, sy, npc.y, 1, 1, 1);
        if (isNear) {
          this.textPool.place(
            `${npc.name} · Sombra`,
            sx,
            sy - 21,
            0xe2b8ff,
            0x150d24,
            npc.y + 0.003,
          );
        }
      }
    }

    for (const wb of sim.wheelbarrows) {
      const sx = wb.x - camX;
      const sy = wb.y - camY;
      if (sx < -24 || sx > WORLD_WIDTH + 24 || sy < -24 || sy > WORLD_HEIGHT + 24) continue;

      const wbSprite = this.atlas.getWheelbarrowSprite(wb, sim);
      this.placePivotedSprite(wbSprite, sx, sy, wb.y, 1, 1, 1);
    }

    for (const pet of sim.pets) {
      if (pet.mode === 'home' || pet.zone !== sim.activeZone) continue;
      const sx = pet.x - camX;
      const sy = pet.y - camY;
      if (sx < -28 || sx > WORLD_WIDTH + 28 || sy < -28 || sy > WORLD_HEIGHT + 28) continue;

      PET_RENDER_SCRATCH.kind = pet.kind;
      PET_RENDER_SCRATCH.x = pet.x;
      PET_RENDER_SCRATCH.y = pet.y;
      PET_RENDER_SCRATCH.vx = pet.vx;
      PET_RENDER_SCRATCH.vy = pet.vy;
      PET_RENDER_SCRATCH.facingAngle = pet.facingAngle;
      PET_RENDER_SCRATCH.hp = pet.maxHp;
      PET_RENDER_SCRATCH.maxHp = pet.maxHp;
      PET_RENDER_SCRATCH.state = pet.knockedOutTimer > 0 ? 'flee' : 'idle';
      PET_RENDER_SCRATCH.variant = pet.variant;
      PET_RENDER_SCRATCH.walkCycle = pet.walkCycle;
      PET_RENDER_SCRATCH.hopZ = pet.hopZ;
      PET_RENDER_SCRATCH.hopVz = pet.hopVz;
      PET_RENDER_SCRATCH.grazeAmount = 0;
      PET_RENDER_SCRATCH.tailPhase = pet.tailPhase;
      PET_RENDER_SCRATCH.hitFlash = pet.hitFlash;
      PET_RENDER_SCRATCH.sheared = pet.sheared;

      const dir = Math.cos(pet.facingAngle) >= -0.05 ? 1 : -1;
      const speed = Math.hypot(pet.vx, pet.vy);
      const isMoving = speed > 4;
      const bodyBob = isMoving ? Math.abs(Math.sin(pet.walkCycle)) * 1.1 : Math.sin(sim.time * 2.4) * 0.25;
      const hop = Math.round(pet.hopZ);
      const bodyY = sy - hop - bodyBob;

      const shadowW = getAnimalShadowWidth(pet.kind);
      this.placeEntityRect(
        sx - Math.floor(shadowW / 2),
        sy + 1,
        shadowW,
        3,
        0x101610,
        0.3,
        pet.y - 0.002,
      );

      const petSprite = this.atlas.getAnimalBodySprite(PET_RENDER_SCRATCH, sim.time);
      this.placePivotedSprite(petSprite, sx, bodyY, pet.y, dir, 1, 1);

      const isTall =
        pet.kind === 'cow' ||
        pet.kind === 'polar_bear' ||
        pet.kind === 'deer' ||
        pet.kind === 'gazelle';
      const collarX = isTall ? 4 : pet.kind === 'owl' ? -2 : 2;
      const collarY = isTall ? -8 : pet.kind === 'owl' ? -5 : -6;
      this.placeFlippedRect(sx, bodyY, dir, collarX - 1, collarY - 1, 5, 3, 0x1f1612, 1, pet.y + 0.001);
      this.placeFlippedRect(
        sx,
        bodyY,
        dir,
        collarX,
        collarY,
        3,
        2,
        hexToNumber(pet.collarColor),
        1,
        pet.y + 0.0011,
      );

      if (pet.bagSlots.length > 0) {
        const bagX = isTall ? -5 : -4;
        const bagY = isTall ? -9 : -7;
        this.placeFlippedRect(sx, bodyY, dir, bagX - 1, bagY - 1, 6, 5, 0x291a12, 1, pet.y + 0.0012);
        this.placeFlippedRect(sx, bodyY, dir, bagX, bagY, 4, 3, 0x9c6236, 1, pet.y + 0.0013);
        this.placeFlippedRect(sx, bodyY, dir, bagX + 1, bagY + 1, 2, 1, 0xe0b35e, 1, pet.y + 0.0014);
      }

      if (pet.kind === 'owl') {
        this.placeFlippedRect(sx, bodyY, dir, 1, -5, 2, 2, 0xffe585, 1, pet.y + 0.0015);
      }

      if (pet.knockedOutTimer > 0) {
        const orbit = sim.time * 4.5;
        const barY = (isTall ? sy - 19 : sy - 16) - hop;
        this.placeEntityRect(sx + Math.cos(orbit) * 5 - 1, barY, 2, 2, 0xffe570, 1, pet.y + 0.002);
        this.placeEntityRect(
          sx + Math.cos(orbit + Math.PI) * 5 - 1,
          barY - 1,
          2,
          2,
          0xffe570,
          1,
          pet.y + 0.002,
        );
      } else if (pet.hp < pet.maxHp) {
        const ratio = Math.max(0, pet.hp / pet.maxHp);
        const barY = (isTall ? sy - 19 : sy - 16) - hop;
        this.placeEntityRect(sx - 6, barY, 12, 3, 0x140e0e, 0.85, pet.y + 0.002);
        this.placeEntityRect(
          sx - 5,
          barY + 1,
          Math.max(1, Math.round(10 * ratio)),
          1,
          0x73e88c,
          1,
          pet.y + 0.003,
        );
      }
    }

    // Player (uses unified camBaseX/Y + worldRoot GPU sub-pixel shift)
    const pEq = resolveEquipmentVisuals(
      sim.player.equipment,
      sim.player.accessories,
      sim.player.backpack.length > 0,
    );
    const eqGoggles = Boolean(pEq.goggles);
    const eqBelt = Boolean(pEq.belt);
    const eqBackpack = Boolean(pEq.backpack);
    if (
      this.cachedPlayerAppearance !== sim.playerAppearance ||
      this.cachedEqHead !== pEq.head ||
      this.cachedEqChest !== pEq.chest ||
      this.cachedEqBoots !== pEq.boots ||
      this.cachedEqCape !== pEq.cape ||
      this.cachedEqScarf !== pEq.scarf ||
      this.cachedEqGoggles !== eqGoggles ||
      this.cachedEqBelt !== eqBelt ||
      this.cachedEqBackpack !== eqBackpack
    ) {
      this.cachedPlayerAppearance = sim.playerAppearance;
      this.cachedEqHead = pEq.head;
      this.cachedEqChest = pEq.chest;
      this.cachedEqBoots = pEq.boots;
      this.cachedEqCape = pEq.cape;
      this.cachedEqScarf = pEq.scarf;
      this.cachedEqGoggles = eqGoggles;
      this.cachedEqBelt = eqBelt;
      this.cachedEqBackpack = eqBackpack;
      this.cachedPlayerVisualKey = makeCharacterVisualKey(sim.playerAppearance, pEq);
    }
    this.renderPlayer(sim, camX, camY, pEq, this.cachedPlayerVisualKey);

    // 9. World Drops (Layer 4, placed in fxLayer index 0 below particles/projectiles)
    for (const drop of sim.drops) {
      if (!drop.active) continue;
      const ox = drop.x - camX;
      const oy = drop.y - drop.z - Math.sin(sim.time * 5 + drop.bobPhase) * 1.5 - camY;
      if (ox < -10 || ox > WORLD_WIDTH + 10 || oy < -10 || oy > WORLD_HEIGHT + 10) continue;

      const fadeRemain = DROP_LIFETIME_SECONDS - drop.age;
      const fadeAlpha = fadeRemain < 3 ? Math.max(0.15, fadeRemain / 3) : 1;

      this.placePooledRect(
        this.dropPool,
        ox - 2.5,
        drop.y - camY + 1,
        drop.count > 1 ? 6 : 5,
        2,
        0x141c10,
        0.28 * fadeAlpha,
      );

      const dropTex = this.atlas.getDropTexture(drop.itemId);
      if (!dropTex) continue;

      if (drop.count > 1) {
        const back = this.placePooledSprite(
          this.dropPool,
          dropTex,
          ox - 3.5 + 1.5,
          oy - 5.5 - 1,
          fadeAlpha * 0.68,
          true,
        );
        back.scale.set(7 / dropTex.orig.width, 7 / dropTex.orig.height);
      }

      const front = this.placePooledSprite(
        this.dropPool,
        dropTex,
        ox - 3.5,
        oy - 5.5,
        fadeAlpha,
        true,
      );
      front.scale.set(7 / dropTex.orig.width, 7 / dropTex.orig.height);
    }

    // 10. Overhead Layer (Layer 6: Tree Canopies -> Village Roofs -> Primordial Stone HP Bars)
    for (const tree of this.visibleTrees) {
      const sx = snap(tree.x - camX);
      const sy = snap(tree.y - camY);
      if (sx < -68 || sx > WORLD_WIDTH + 68 || sy < -48 || sy > WORLD_HEIGHT + 92) continue;

      const s = getTreeSizeVisualScale(tree.sizeTier);
      const sc = (n: number) => Math.max(1, Math.round(n * s));
      const ofs = (n: number) => Math.round(n * s);

      const fadeR = Math.max(15, Math.round(22 * s));
      const canopyMidY = tree.y - Math.round(13 * s);
      const dxP = sim.player.x - tree.x;
      const dyP = sim.player.y - canopyMidY;
      const nearPlayer =
        Math.abs(dxP) < fadeR &&
        Math.abs(dyP) < fadeR &&
        dxP * dxP + dyP * dyP < fadeR * fadeR;
      const canopyAlpha = nearPlayer ? 0.5 : 1;

      const shake = tree.shakeTimer > 0 ? Math.sin(tree.shakeTimer * 48) * 2 : 0;
      const cx = snap(sx + shake);
      const cy = sy - Math.round((tree.species === 'redwood' ? 20 : 18) * s);

      const cachedBiome = this.getCachedBiome(tree.tx, tree.ty, sim.worldSeed, sim.worldGenConfig);
      const { canopy } = this.atlas.getTreeCanopySprite(tree, sim.worldSeed, sim.time, cachedBiome, sim.worldGenConfig);
      this.placePooledSprite(
        this.canopyPool,
        canopy.texture,
        cx - canopy.ox,
        cy - canopy.oy,
        canopyAlpha,
      );

      if (tree.hasBeehive) {
        const readyToday = sim.harvestedBeehiveDays.get(tree.id) !== sim.dayNumber;
        const hive = this.atlas.getBeehiveSprite(readyToday);
        const hx = cx + ofs(7);
        const hy = cy + ofs(6);
        this.placePooledSprite(this.canopyPool, hive.texture, hx - hive.ox, hy - hive.oy, canopyAlpha);
        if (readyToday) {
          const bee1X = snap(hx + Math.cos(sim.time * 5 + tree.tx) * 4);
          const bee1Y = snap(hy + 2 + Math.sin(sim.time * 7 + tree.ty) * 2);
          this.placePooledRect(this.canopyPool, bee1X, bee1Y, 1, 1, 0xffe866, canopyAlpha);
        }
      }

      if (tree.hp < tree.maxHp) {
        const ratio = Math.max(0, tree.hp / tree.maxHp);
        const barW = Math.max(12, Math.min(26, sc(16)));
        const barY = cy - getTreeCanopyHpOffset(tree.species, s);
        const bx = cx - Math.floor(barW / 2);
        this.placePooledRect(this.canopyPool, bx, barY, barW, 3, 0x18100a, 0.85);
        this.placePooledRect(
          this.canopyPool,
          bx + 1,
          barY + 1,
          Math.max(1, Math.round((barW - 2) * ratio)),
          1,
          0x8ce86b,
          1,
        );
      }
    }

    if (!inMine) {
      for (const roof of this.visibleRoofs) {
        if (!isBuildingIntact(roof, sim)) continue;

        const wx1 = roof.tx1 * TILE_SIZE;
        const wy1 = roof.ty1 * TILE_SIZE;
        const wx2 = (roof.tx2 + 1) * TILE_SIZE;
        const wy2 = (roof.ty2 + 1) * TILE_SIZE;

        const sx1 = snap(wx1 - camX);
        const sy1 = snap(wy1 - camY);
        const sx2 = snap(wx2 - camX);
        const sy2 = snap(wy2 - camY);
        if (sx2 < -18 || sx1 > WORLD_WIDTH + 18 || sy2 < -24 || sy1 > WORLD_HEIGHT + 18) continue;

        const playerInside =
          sim.player.x >= wx1 + 3 &&
          sim.player.x <= wx2 - 3 &&
          sim.player.y >= wy1 + 3 &&
          sim.player.y <= wy2 - 3;
        const roofAlpha = playerInside ? 0.14 : 1;

        const roofSprite = this.atlas.getVillageRoofSprite(roof, sim);
        this.placePooledSprite(
          this.roofPool,
          roofSprite.texture,
          sx1 - roofSprite.ox,
          sy1 - roofSprite.oy,
          roofAlpha,
        );

        if (roof.hasChimney) {
          const hearth = getStructureAtTileFromMap(sim.structuresByTile, roof.chimneyTx, roof.chimneyTy);
          if (hearth && (hearth.kind === 'furnace' || hearth.kind === 'campfire')) {
            const ry = sy1 - 13;
            const chX = snap(roof.chimneyTx * TILE_SIZE + 1 - camX);
            const chY = snap(ry - 2);
            for (let i = 0; i < 2; i++) {
              const phase = (sim.time * 0.75 + i * 0.5 + roof.chimneyTx * 0.13) % 1;
              const puffX = snap(chX + 2 + Math.sin(phase * 5 + roof.chimneyTy) * 2.5);
              const puffY = snap(chY - 7 - phase * 11);
              const puffAlpha = 0.55 * (1 - phase) * roofAlpha;
              this.placePooledRect(this.roofPool, puffX, puffY, 3, 3, 0xe1e4e8, puffAlpha);
            }
          }
        }
      }

      for (const st of this.visiblePrimordialStones) {
        if (st.maxHp <= 0) continue;
        const hpRatio = Math.max(0, Math.min(1, st.hp / st.maxHp));
        if (hpRatio >= 0.999) continue;

        const sx = snap(st.x - camX);
        const sy = snap(st.y - camY);
        if (sx < -76 || sx > WORLD_WIDTH + 76 || sy < -64 || sy > WORLD_HEIGHT + 96) continue;

        const lore = getPrimordialStoneLore(st.stoneIndex ?? 0);
        const barW = 48;
        const fillW = Math.max(1, Math.round(barW * hpRatio));
        const bx = sx - Math.floor(barW / 2);
        const by = sy - 79;
        const fillTint = hpRatio > 0.35 ? hexToNumber(lore.runeHex) : 0xff7b54;

        this.placePooledRect(this.hpBarPool, bx - 2, by - 2, barW + 4, 7, 0x0f1318, 1);
        this.placePooledRect(this.hpBarPool, bx - 1, by - 1, barW + 2, 5, 0x737f8c, 1);
        this.placePooledRect(this.hpBarPool, bx, by, barW, 3, 0x1f262e, 1);
        this.placePooledRect(this.hpBarPool, bx, by, fillW, 3, fillTint, 1);
      }
    }

    this.entityPool.endFrame();
    this.graphicsPool.endFrame();
    this.textPool.endFrame();
    this.dropPool.endFrame();
    this.canopyPool.endFrame();
    this.roofPool.endFrame();
    this.hpBarPool.endFrame();
  }

  destroy(): void {
    this.entityPool.destroy();
    this.graphicsPool.destroy();
    this.textPool.destroy();
    this.dropPool.destroy();
    this.canopyPool.destroy();
    this.roofPool.destroy();
    this.hpBarPool.destroy();
    this.dropsContainer.destroy();
    this.canopiesContainer.destroy();
    this.roofsContainer.destroy();
    this.hpBarsContainer.destroy();
  }
}
