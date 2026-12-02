import { CanvasSource, Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { isHeatSourceStructureKind, type GameSimulation } from '../simulation';
import { forEachTileMapInRange } from '../spatialMap';
import { BIOME_PALETTES, TILE_SIZE, WORLD_HEIGHT, WORLD_WIDTH, getBiomeAt, hash2D } from '../world';

const hexCache = new Map<string, number>();

function hexToNumber(hex: string): number {
  const cached = hexCache.get(hex);
  if (cached !== undefined) return cached;
  const clean = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
  const parsed = Number.parseInt(clean, 16);
  const val = Number.isFinite(parsed) ? parsed : 0xffffff;
  if (hexCache.size < 512) {
    hexCache.set(hex, val);
  }
  return val;
}

const WHITE_W = Texture.WHITE.orig.width || 16;
const WHITE_H = Texture.WHITE.orig.height || 16;
const GLOW_TEX_RADIUS = 7;

function createGlowCircleTexture(): Texture {
  const size = GLOW_TEX_RADIUS * 2 + 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, GLOW_TEX_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      scaleMode: 'linear',
      resolution: 1,
      antialias: true,
    }),
  });
}

function createRainTileTexture(): Texture {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#bae0ff';
  // 16 diagonally staggered pixel streaks wrapped seamlessly modulo 96
  for (let i = 0; i < 16; i++) {
    const sx = (i * 29 + 7) % size;
    const sy = (i * 19 + 11) % size;
    for (let dy = 0; dy < 7; dy++) {
      const px = (sx - (dy < 2 ? 0 : dy < 4 ? 1 : 2) + size) % size;
      const py = (sy + dy) % size;
      ctx.fillRect(px, py, 1, 1);
    }
  }
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      scaleMode: 'nearest',
      resolution: 1,
      antialias: false,
    }),
  });
}

function createSnowTileTexture(): Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < 24; i++) {
    const sx = (i * 43 + 17) % size;
    const sy = (i * 31 + 13) % size;
    const sz = i % 4 === 0 ? 2 : 1;
    ctx.fillStyle = i % 3 === 0 ? '#ffffff' : '#cceeff';
    ctx.fillRect(sx, sy, sz, sz);
  }
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      scaleMode: 'nearest',
      resolution: 1,
      antialias: false,
    }),
  });
}

interface PooledRectEntry {
  sprite: Sprite;
  tint: number;
  alpha: number;
}

class RectSpritePool {
  readonly container: Container;
  private readonly entries: PooledRectEntry[] = [];
  private cursor = 0;

  constructor(container: Container) {
    this.container = container;
  }

  beginFrame(): void {
    this.cursor = 0;
  }

  place(x: number, y: number, w: number, h: number, color: number, alpha = 1): void {
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    let entry: PooledRectEntry;
    if (this.cursor < this.entries.length) {
      entry = this.entries[this.cursor++];
      if (!entry.sprite.visible) entry.sprite.visible = true;
    } else {
      const sprite = new Sprite(Texture.WHITE);
      sprite.anchor.set(0, 0);
      this.container.addChild(sprite);
      entry = { sprite, tint: 0xffffff, alpha: 1 };
      this.entries.push(entry);
      this.cursor++;
    }
    const sprite = entry.sprite;
    sprite.position.set(x, y);
    sprite.scale.set(w / WHITE_W, h / WHITE_H);
    if (entry.tint !== color) {
      sprite.tint = color;
      entry.tint = color;
    }
    if (entry.alpha !== alpha) {
      sprite.alpha = alpha;
      entry.alpha = alpha;
    }
  }

  endFrame(): void {
    for (let i = this.cursor; i < this.entries.length; i++) {
      const s = this.entries[i].sprite;
      if (s.visible) s.visible = false;
    }
  }

  destroy(): void {
    for (const e of this.entries) {
      e.sprite.destroy();
    }
    this.entries.length = 0;
  }
}

class GlowSpritePool {
  readonly container: Container;
  private readonly texture: Texture;
  private readonly entries: PooledRectEntry[] = [];
  private cursor = 0;

  constructor(container: Container, texture: Texture) {
    this.container = container;
    this.texture = texture;
  }

  beginFrame(): void {
    this.cursor = 0;
  }

  place(cx: number, cy: number, radius: number, color: number, alpha: number): void {
    if (radius <= 0 || alpha <= 0) return;
    let entry: PooledRectEntry;
    if (this.cursor < this.entries.length) {
      entry = this.entries[this.cursor++];
      if (!entry.sprite.visible) entry.sprite.visible = true;
    } else {
      const sprite = new Sprite(this.texture);
      sprite.anchor.set(0.5, 0.5);
      this.container.addChild(sprite);
      entry = { sprite, tint: 0xffffff, alpha: 1 };
      this.entries.push(entry);
      this.cursor++;
    }
    const sprite = entry.sprite;
    sprite.position.set(cx, cy);
    const s = radius / GLOW_TEX_RADIUS;
    sprite.scale.set(s, s);
    if (entry.tint !== color) {
      sprite.tint = color;
      entry.tint = color;
    }
    if (entry.alpha !== alpha) {
      sprite.alpha = alpha;
      entry.alpha = alpha;
    }
  }

  endFrame(): void {
    for (let i = this.cursor; i < this.entries.length; i++) {
      const s = this.entries[i].sprite;
      if (s.visible) s.visible = false;
    }
  }

  destroy(): void {
    for (const e of this.entries) {
      e.sprite.destroy();
    }
    this.entries.length = 0;
  }
}

export class PixiFxAndWeatherLayer {
  private readonly groundContainer: Container;
  private readonly preDropsContainer: Container;
  private readonly postDropsContainer: Container;
  private readonly overheadFxContainer: Container;

  private readonly groundRectPool: RectSpritePool;
  private readonly groundGraphics: Graphics;
  private prevHasGroundGraphics = false;

  private readonly preDropsRectPool: RectSpritePool;
  private readonly preDropsGraphics: Graphics;
  private prevHasPreGraphics = false;

  private readonly glowTexture: Texture;
  private readonly postGlowPool: GlowSpritePool;
  private readonly postDropsRectPool: RectSpritePool;
  private readonly postDropsGraphics: Graphics;
  private prevHasPostGraphics = false;

  private readonly overheadRectPool: RectSpritePool;
  private readonly overheadGraphics: Graphics;
  private prevHasOverheadGraphics = false;
  private rainTexture: Texture | null = null;
  private snowTexture: Texture | null = null;
  private rainTilingSprite: TilingSprite | null = null;
  private snowTilingSprite: TilingSprite | null = null;

  private cachedPlayerBiomeSeed = Number.NaN;
  private cachedPlayerBiomeTx = 0x7fffffff;
  private cachedPlayerBiomeTy = 0x7fffffff;
  private cachedPlayerBiome: ReturnType<typeof getBiomeAt> = 'dawn_meadow';

  constructor(groundLayer: Container, fxLayer: Container, overheadLayer: Container) {
    this.groundContainer = new Container({ label: 'groundFx' });
    groundLayer.addChild(this.groundContainer);

    this.groundGraphics = new Graphics();
    const groundSprites = new Container({ label: 'groundSprites' });
    this.groundContainer.addChild(groundSprites, this.groundGraphics);
    this.groundRectPool = new RectSpritePool(groundSprites);

    // Pre-drop FX (tether rope, bobber, boss summon beam) sit below dropsContainer
    this.preDropsContainer = new Container({ label: 'preDropsFx' });
    fxLayer.addChildAt(this.preDropsContainer, 0);
    this.preDropsGraphics = new Graphics();
    const preSprites = new Container({ label: 'preDropsSprites' });
    this.preDropsContainer.addChild(this.preDropsGraphics, preSprites);
    this.preDropsRectPool = new RectSpritePool(preSprites);

    // Post-drop FX (projectiles, particles) sit above dropsContainer
    this.postDropsContainer = new Container({ label: 'postDropsFx' });
    fxLayer.addChild(this.postDropsContainer);
    this.glowTexture = createGlowCircleTexture();
    const postGlows = new Container({ label: 'postDropsGlows' });
    this.postDropsGraphics = new Graphics();
    const postSprites = new Container({ label: 'postDropsSprites' });
    this.postDropsContainer.addChild(postGlows, this.postDropsGraphics, postSprites);
    this.postGlowPool = new GlowSpritePool(postGlows, this.glowTexture);
    this.postDropsRectPool = new RectSpritePool(postSprites);

    // Overhead FX (flying critters, ambient pollen, parallax grass, weather) sit above roofs & HP bars
    this.overheadFxContainer = new Container({ label: 'overheadFx' });
    overheadLayer.addChild(this.overheadFxContainer);
    const overheadSprites = new Container({ label: 'overheadSprites' });
    this.overheadGraphics = new Graphics();
    this.overheadFxContainer.addChild(overheadSprites, this.overheadGraphics);
    this.overheadRectPool = new RectSpritePool(overheadSprites);
  }

  update(
    sim: GameSimulation,
    camX: number,
    camY: number,
    _renderScale: number,
    nightGlow: number,
    subX = 0,
    subY = 0,
  ): void {
    const snap = (v: number) => v;
    const inMine = sim.activeZone === 'mine';

    // 1. Ground layer: swimming fish & ground spiderwebs (surface only)
    this.groundRectPool.beginFrame();
    if (this.prevHasGroundGraphics) {
      this.groundGraphics.clear();
      this.prevHasGroundGraphics = false;
    }
    if (!inMine) {
      for (const c of sim.microCritters) {
        if (!c.active || c.kind !== 'fish') continue;
        const sx = snap(c.x - camX);
        const sy = snap(c.y - c.z - camY);
        if (sx < -12 || sx > WORLD_WIDTH + 12 || sy < -12 || sy > WORLD_HEIGHT + 12) continue;
        const wiggle = Math.round(Math.sin(c.phase * 2) * 1);
        const dir = c.vx >= 0 ? 1 : -1;
        if (Math.sin(sim.time * 2 + c.id) > 0.65) {
          this.groundRectPool.place(sx - 3, sy - 2, 6, 1, 0xd0f5ff, 0.35);
          this.groundRectPool.place(sx - 3, sy + 2, 6, 1, 0xd0f5ff, 0.35);
        }
        const col = hexToNumber(c.color);
        this.groundRectPool.place(sx - 2, sy - 1, 4, 2, col);
        this.groundRectPool.place(sx - dir * 3, sy - 1 + wiggle, 2, 2, col);
      }

      let hasGroundFx = false;
      for (const wp of sim.webPatches) {
        if (!wp.active) continue;
        const sx = snap(wp.x - camX);
        const sy = snap(wp.y - camY);
        if (sx < -24 || sx > WORLD_WIDTH + 24 || sy < -24 || sy > WORLD_HEIGHT + 24) continue;
        const alpha = Math.min(0.75, (wp.life / 1.5) * 0.75);
        const r = wp.radius;
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 4;
          const dx = Math.round(Math.cos(a) * r);
          const dy = Math.round(Math.sin(a) * r * 0.68);
          this.groundGraphics.moveTo(sx - dx, sy - dy).lineTo(sx + dx, sy + dy);
        }
        this.groundGraphics.stroke({ color: 0xe0f5e8, alpha, width: 1 });
        this.groundGraphics
          .beginPath()
          .ellipse(sx, sy, Math.round(r * 0.55), Math.round(r * 0.36))
          .stroke({ color: 0xe0f5e8, alpha, width: 1 });
        this.groundGraphics
          .beginPath()
          .ellipse(sx, sy, Math.round(r * 0.92), Math.round(r * 0.62))
          .stroke({ color: 0xe0f5e8, alpha, width: 1 });
        hasGroundFx = true;
      }

      for (const h of sim.arenaHazards) {
        if (!h.active) continue;
        if (h.kind === 'fire_pool') {
          const sx = snap(h.x - camX);
          const sy = snap(h.y - camY);
          if (sx < -24 || sx > WORLD_WIDTH + 24 || sy < -24 || sy > WORLD_HEIGHT + 24) continue;
          const fade = Math.min(1, h.life / 0.9);
          const flicker = 0.8 + 0.2 * Math.sin(sim.time * 12 + h.id);
          this.groundGraphics
            .beginPath()
            .ellipse(sx, sy, h.radius, Math.round(h.radius * 0.62))
            .fill({ color: 0xd94816, alpha: 0.45 * fade * flicker })
            .stroke({ color: 0xff9438, alpha: 0.78 * fade, width: 1 });
          this.groundGraphics
            .beginPath()
            .ellipse(sx, sy, Math.round(h.radius * 0.55), Math.round(h.radius * 0.34))
            .fill({ color: 0xffe066, alpha: 0.52 * fade * flicker });
          hasGroundFx = true;
        } else if (h.kind === 'root_snare' && h.timer > 0) {
          const sx = snap(h.x - camX);
          const sy = snap(h.y - camY);
          if (sx < -24 || sx > WORLD_WIDTH + 24 || sy < -24 || sy > WORLD_HEIGHT + 24) continue;
          const prog = 1 - h.timer / Math.max(0.1, h.duration);
          this.groundGraphics
            .beginPath()
            .ellipse(sx, sy, h.radius, Math.round(h.radius * 0.6))
            .fill({ color: 0x66ff99, alpha: 0.14 + prog * 0.2 })
            .stroke({ color: 0xff7ac6, alpha: 0.78, width: 1 });
          hasGroundFx = true;
        } else if (h.kind === 'pumpkin_mortar') {
          const tx = snap(h.targetX - camX);
          const ty = snap(h.targetY - camY);
          if (tx < -28 || tx > WORLD_WIDTH + 28 || ty < -28 || ty > WORLD_HEIGHT + 28) continue;
          const prog = Math.max(0, Math.min(1, 1 - h.timer / Math.max(0.1, h.duration)));
          this.groundGraphics
            .beginPath()
            .ellipse(tx, ty, h.radius, Math.round(h.radius * 0.6))
            .fill({ color: 0xff7824, alpha: 0.12 + prog * 0.25 })
            .stroke({ color: 0xffe066, alpha: 0.85, width: 1 });
          const innerR = Math.max(2, Math.round(h.radius * prog));
          this.groundGraphics
            .beginPath()
            .ellipse(tx, ty, innerR, Math.round(innerR * 0.6))
            .stroke({ color: 0xff9438, alpha: 0.72, width: 1 });
          hasGroundFx = true;
        } else if (h.kind === 'mud_puddle') {
          const sx = snap(h.x - camX);
          const sy = snap(h.y - camY);
          if (sx < -28 || sx > WORLD_WIDTH + 28 || sy < -28 || sy > WORLD_HEIGHT + 28) continue;
          const fade = Math.min(1, h.life / 1.1);
          const bubble = 0.85 + 0.15 * Math.sin(sim.time * 6 + h.id);
          this.groundGraphics
            .beginPath()
            .ellipse(sx, sy, h.radius, Math.round(h.radius * 0.62))
            .fill({ color: 0x3d2e1e, alpha: 0.64 * fade })
            .stroke({ color: 0x5e4931, alpha: 0.78 * fade, width: 1 });
          this.groundGraphics
            .beginPath()
            .ellipse(sx - 2, sy - 1, Math.round(h.radius * 0.54), Math.round(h.radius * 0.32))
            .fill({ color: 0x73e06c, alpha: 0.38 * fade * bubble });
          hasGroundFx = true;
        } else if (h.kind === 'acid_bomb') {
          const tx = snap(h.targetX - camX);
          const ty = snap(h.targetY - camY);
          if (tx < -28 || tx > WORLD_WIDTH + 28 || ty < -28 || ty > WORLD_HEIGHT + 28) continue;
          const prog = Math.max(0, Math.min(1, 1 - h.timer / Math.max(0.1, h.duration)));
          this.groundGraphics
            .beginPath()
            .ellipse(tx, ty, h.radius, Math.round(h.radius * 0.6))
            .fill({ color: 0x4da635, alpha: 0.14 + prog * 0.24 })
            .stroke({ color: 0xa6ff4d, alpha: 0.86, width: 1 });
          const innerR = Math.max(2, Math.round(h.radius * prog));
          this.groundGraphics
            .beginPath()
            .ellipse(tx, ty, innerR, Math.round(innerR * 0.6))
            .stroke({ color: 0x73e06c, alpha: 0.74, width: 1 });
          hasGroundFx = true;
        } else if (h.kind === 'stalactite_drop') {
          const tx = snap(h.x - camX);
          const ty = snap(h.y - camY);
          if (tx < -28 || tx > WORLD_WIDTH + 28 || ty < -28 || ty > WORLD_HEIGHT + 28) continue;
          if (h.timer > 0) {
            const prog = Math.max(0, Math.min(1, 1 - h.timer / Math.max(0.1, h.duration)));
            this.groundGraphics
              .beginPath()
              .ellipse(tx, ty, h.radius, Math.round(h.radius * 0.6))
              .fill({ color: 0x52d6ff, alpha: 0.14 + prog * 0.28 })
              .stroke({ color: 0xb8f4ff, alpha: 0.9, width: 1.2 });
            const innerR = Math.max(2, Math.round(h.radius * prog));
            this.groundGraphics
              .beginPath()
              .ellipse(tx, ty, innerR, Math.round(innerR * 0.6))
              .stroke({ color: 0xffffff, alpha: 0.78, width: 1 });
            // Crisp sequence indicator dots (1..4) so player reads the 1 -> 2 -> 3 -> 4 chain
            const order = Math.max(1, Math.min(4, h.chainOrder ?? 1));
            const startX = tx - Math.floor((order * 3 - 1) / 2);
            for (let oi = 0; oi < order; oi++) {
              this.groundRectPool.place(startX + oi * 3, ty - 1, 2, 2, 0xffffff, 0.95);
            }
          } else {
            const fade = Math.min(1, h.life / 0.5);
            this.groundGraphics
              .beginPath()
              .ellipse(tx, ty, Math.round(h.radius * 0.78), Math.round(h.radius * 0.48))
              .fill({ color: 0x8eeaff, alpha: 0.34 * fade })
              .stroke({ color: 0xffffff, alpha: 0.65 * fade, width: 1 });
          }
          hasGroundFx = true;
        } else if (h.kind === 'honey_mine') {
          const tx = snap(h.x - camX);
          const ty = snap(h.y - camY);
          if (tx < -28 || tx > WORLD_WIDTH + 28 || ty < -28 || ty > WORLD_HEIGHT + 28) continue;
          const prog = Math.max(0, Math.min(1, 1 - h.timer / Math.max(0.1, h.duration)));
          const urgent = h.timer < 0.45 && Math.sin(sim.time * 24 + h.id) > 0;
          this.groundGraphics
            .beginPath()
            .ellipse(tx, ty, h.radius, Math.round(h.radius * 0.62))
            .fill({ color: urgent ? 0xff66b2 : 0xe8951c, alpha: 0.16 + prog * 0.24 })
            .stroke({ color: urgent ? 0xffffff : 0xffd447, alpha: 0.88, width: 1.2 });
          const innerR = Math.max(3, Math.round(h.radius * prog));
          this.groundGraphics
            .beginPath()
            .ellipse(tx, ty, innerR, Math.round(innerR * 0.62))
            .stroke({ color: 0xff66b2, alpha: 0.72, width: 1 });
          hasGroundFx = true;
        } else if (h.kind === 'sand_vortex') {
          const tx = snap(h.x - camX);
          const ty = snap(h.y - camY);
          if (tx < -130 || tx > WORLD_WIDTH + 130 || ty < -130 || ty > WORLD_HEIGHT + 130) continue;
          const fade = Math.min(1, h.life / 0.6);
          const spin = sim.time * 5.2;
          this.groundGraphics
            .beginPath()
            .ellipse(tx, ty, h.radius, Math.round(h.radius * 0.58))
            .fill({ color: 0xd97236, alpha: 0.1 * fade })
            .stroke({ color: 0xe0a96d, alpha: 0.65 * fade, width: 1.2 });
          for (let ri = 1; ri <= 3; ri++) {
            const frac = 0.22 + ri * 0.22 - ((sim.time * 0.75 + ri * 0.25) % 0.24);
            const rr = Math.max(8, Math.round(h.radius * frac));
            this.groundGraphics
              .beginPath()
              .ellipse(tx, ty, rr, Math.round(rr * 0.58))
              .stroke({ color: ri === 1 ? 0xffd27d : 0xff9238, alpha: 0.62 * fade, width: 1.2 });
          }
          for (let si = 0; si < 6; si++) {
            const a = spin + (si * Math.PI * 2) / 6;
            const rOut = h.radius * 0.85;
            const rIn = 12;
            this.groundGraphics
              .moveTo(tx + Math.cos(a) * rOut, ty + Math.sin(a) * rOut * 0.58)
              .lineTo(tx + Math.cos(a + 0.55) * rIn, ty + Math.sin(a + 0.55) * rIn * 0.58)
              .stroke({ color: 0xffd27d, alpha: 0.52 * fade, width: 1 });
          }
          this.groundGraphics
            .beginPath()
            .ellipse(tx, ty, 14, 8)
            .fill({ color: 0x3d190d, alpha: 0.68 * fade })
            .stroke({ color: 0xff9238, alpha: 0.9 * fade, width: 1.4 });
          hasGroundFx = true;
        } else if (h.kind === 'sand_fissure') {
          const tx = snap(h.x - camX);
          const ty = snap(h.y - camY);
          if (tx < -28 || tx > WORLD_WIDTH + 28 || ty < -28 || ty > WORLD_HEIGHT + 28) continue;
          if (h.timer > 0) {
            const prog = Math.max(0, Math.min(1, 1 - h.timer / 0.6));
            this.groundGraphics
              .beginPath()
              .ellipse(tx, ty, h.radius, Math.round(h.radius * 0.6))
              .fill({ color: 0xff9238, alpha: 0.14 + prog * 0.26 })
              .stroke({ color: 0xffd27d, alpha: 0.88, width: 1.2 });
            const innerR = Math.max(2, Math.round(h.radius * prog));
            this.groundGraphics
              .beginPath()
              .ellipse(tx, ty, innerR, Math.round(innerR * 0.6))
              .stroke({ color: 0xff9238, alpha: 0.82, width: 1 });
          } else {
            const fade = Math.min(1, h.life / 0.35);
            this.groundGraphics
              .beginPath()
              .ellipse(tx, ty, h.radius, Math.round(h.radius * 0.6))
              .fill({ color: 0x3b170b, alpha: 0.72 * fade })
              .stroke({ color: 0xff9238, alpha: 0.85 * fade, width: 1.4 });
          }
          hasGroundFx = true;
        } else if (h.kind === 'tectonic_fault') {
          const sx = snap(h.x - camX);
          const sy = snap(h.y - camY);
          const ang = h.faultAngle ?? 0;
          const len = h.faultLength ?? 138;
          const ex = snap(h.x + Math.cos(ang) * len - camX);
          const ey = snap(h.y + Math.sin(ang) * len - camY);
          const nx = -Math.sin(ang) * (h.radius * 0.78);
          const ny = Math.cos(ang) * (h.radius * 0.78);
          if (h.timer > 0) {
            const prog = Math.max(0, Math.min(1, 1 - h.timer / 0.7));
            const pulse = h.timer < 0.24 && Math.sin(sim.time * 28 + h.id) > 0;
            this.groundGraphics
              .beginPath()
              .moveTo(sx + nx, sy + ny)
              .lineTo(ex + nx, ey + ny)
              .lineTo(ex - nx, ey - ny)
              .lineTo(sx - nx, sy - ny)
              .closePath()
              .fill({ color: 0xff9238, alpha: 0.14 + prog * 0.28 })
              .stroke({ color: pulse ? 0xffffff : 0xffd27d, alpha: 0.92, width: 1.3 });
            this.groundGraphics
              .moveTo(sx, sy)
              .lineTo(sx + (ex - sx) * prog, sy + (ey - sy) * prog)
              .stroke({ color: 0xff9238, alpha: 0.92, width: 2.2 });
            const order = Math.max(1, Math.min(3, h.chainOrder ?? 1));
            const mx = Math.round(sx + (ex - sx) * 0.28);
            const my = Math.round(sy + (ey - sy) * 0.28);
            for (let oi = 0; oi < order; oi++) {
              this.groundRectPool.place(mx - Math.floor((order * 3 - 1) / 2) + oi * 3, my - 1, 2, 2, 0xffffff, 0.95);
            }
          } else {
            const fade = Math.min(1, h.life / 0.35);
            this.groundGraphics
              .moveTo(sx, sy)
              .lineTo(ex, ey)
              .stroke({ color: 0x3b170b, alpha: 0.85 * fade, width: 8 });
            this.groundGraphics
              .moveTo(sx, sy)
              .lineTo(ex, ey)
              .stroke({ color: 0xff9238, alpha: 0.88 * fade, width: 3.5 });
            this.groundGraphics
              .moveTo(sx, sy)
              .lineTo(ex, ey)
              .stroke({ color: 0xffd27d, alpha: 0.9 * fade, width: 1.2 });
          }
          hasGroundFx = true;
        }
      }

      // Active Glacial Titan thermal safe-zone rings (48px around placed heat sources) & blizzard frost gust
      for (const m of sim.monsters) {
        if (!m.active || m.dyingTimer > 0) continue;
        if (m.kind === 'glacial_titan') {
          forEachTileMapInRange(
            sim.structuresByTile,
            Math.floor((m.x - 260) / TILE_SIZE),
            Math.floor((m.y - 260) / TILE_SIZE),
            Math.floor((m.x + 260) / TILE_SIZE),
            Math.floor((m.y + 260) / TILE_SIZE),
            (st) => {
              if (!isHeatSourceStructureKind(st)) return;
              const sx = snap(st.x - camX);
              const sy = snap(st.y - camY);
              if (sx < -60 || sx > WORLD_WIDTH + 60 || sy < -60 || sy > WORLD_HEIGHT + 60) return;
              const pulse = 0.65 + 0.35 * Math.sin(sim.time * 5 + st.tx);
              this.groundGraphics
                .beginPath()
                .ellipse(sx, sy, 48, 30)
                .fill({ color: 0xff9d3b, alpha: 0.08 * pulse })
                .stroke({ color: 0xffb85c, alpha: 0.62 * pulse, width: 1.2 });
              hasGroundFx = true;
            },
          );
          if (m.bossAttackMode === 'titan_blizzard' && (m.state === 'windup' || m.state === 'recover')) {
            const bx = snap(m.x - camX);
            const by = snap(m.y - 8 - camY);
            const activeBlow = m.state === 'recover';
            this.groundGraphics
              .beginPath()
              .moveTo(bx, by)
              .arc(bx, by, 138, m.attackAngle - 0.58, m.attackAngle + 0.58)
              .closePath()
              .fill({ color: activeBlow ? 0xb8f4ff : 0x6ec8ff, alpha: activeBlow ? 0.22 : 0.1 })
              .stroke({ color: 0xffffff, alpha: activeBlow ? 0.72 : 0.45, width: 1 });
            hasGroundFx = true;
          }
        } else if (m.kind === 'golden_hornet' && sim.playerPheromoneTimer > 0) {
          const hx = snap(m.x - camX);
          const hy = snap(m.y - camY);
          const pulse = 0.65 + 0.35 * Math.sin(sim.time * 16 + m.id);
          this.groundGraphics
            .beginPath()
            .ellipse(hx, hy + 1, 10, 6)
            .stroke({ color: 0xff66b2, alpha: 0.85 * pulse, width: 1.4 });
          hasGroundFx = true;
        }
      }

      // Pheromone frenzy aura around player when hit by Reina de la Colmena's dart
      if (sim.playerPheromoneTimer > 0) {
        const px = snap(sim.player.x - camX);
        const py = snap(sim.player.y - camY);
        const pulse = 0.6 + 0.4 * Math.sin(sim.time * 14);
        this.groundGraphics
          .beginPath()
          .ellipse(px, py + 1, 14, 9)
          .fill({ color: 0xff66b2, alpha: 0.16 * pulse })
          .stroke({ color: 0xff94ce, alpha: 0.9 * pulse, width: 1.4 });
        hasGroundFx = true;
      }

      if (this.groundGraphics.visible !== hasGroundFx) {
        this.groundGraphics.visible = hasGroundFx;
      }
      this.prevHasGroundGraphics = hasGroundFx;
    } else if (this.groundGraphics.visible) {
      this.groundGraphics.visible = false;
    }
    this.groundRectPool.endFrame();

    // 2. Pre-drops FX: tether rope, fishing bobber, boss summon beam
    this.preDropsRectPool.beginFrame();
    if (this.prevHasPreGraphics) {
      this.preDropsGraphics.clear();
      this.prevHasPreGraphics = false;
    }
    let hasPreGraphics = false;

    if (sim.tetherTarget && !inMine) {
      const t = sim.tetherTarget;
      let tx = 0;
      let ty = 0;
      let found = false;
      if (t.kind === 'npc') {
        const npc = sim.npcs.find((n) => n.id === t.npcId);
        if (npc) {
          tx = npc.x;
          ty = npc.y - 5;
          found = true;
        }
      } else {
        const a = sim.animals.find((an) => an.active && an.id === t.animalId);
        if (a) {
          tx = a.x;
          ty = a.y - 3;
          found = true;
        }
      }
      if (found) {
        const p = sim.player;
        const x1 = snap(p.x + Math.cos(p.facingAngle) * 3 - camX);
        const y1 = snap(p.y - 5 + Math.sin(p.facingAngle) * 2 - camY);
        const x2 = snap(tx - camX);
        const y2 = snap(ty - camY);
        const mx = snap((x1 + x2) * 0.5);
        const sag = Math.max(2, 7 - Math.hypot(x2 - x1, y2 - y1) * 0.08);
        const my = snap((y1 + y2) * 0.5 + sag);

        this.preDropsGraphics.moveTo(x1, y1).quadraticCurveTo(mx, my, x2, y2).stroke({ color: 0x3b2412, width: 2 });
        this.preDropsGraphics.moveTo(x1, y1).quadraticCurveTo(mx, my, x2, y2).stroke({ color: 0xd9b06a, width: 1 });
        this.preDropsRectPool.place(x2 - 1, y2 - 1, 2, 2, 0xffe59e);
        hasPreGraphics = true;
      }
    }

    if (sim.fishing?.active) {
      const bx = snap(sim.fishing.bobberX - camX);
      const by = snap(sim.fishing.bobberY - camY);
      const biting = sim.fishing.biteWindow > 0;
      const bob = biting ? Math.round(Math.sin(sim.time * 22) * 2) : Math.round(Math.sin(sim.time * 4) * 0.8);
      const ripplePhase = (sim.time * (biting ? 3.2 : 1.1)) % 1;
      const rad = 2 + Math.round(ripplePhase * (biting ? 7 : 4));

      this.preDropsGraphics
        .rect(bx - rad, by - Math.round(rad * 0.6), rad * 2, Math.max(2, Math.round(rad * 1.2)))
        .stroke({ color: biting ? 0xfff5a5 : 0xcdf5ff, alpha: biting ? 0.78 : 0.45, width: 1 });
      hasPreGraphics = true;

      this.preDropsRectPool.place(bx - 1, by - 3 + bob, 3, 2, 0xffffff);
      this.preDropsRectPool.place(bx - 1, by - 1 + bob, 3, 2, 0xe84a4a);

      if (biting) {
        this.preDropsRectPool.place(bx - 2, by - 14, 5, 8, 0x24160c);
        this.preDropsRectPool.place(bx - 1, by - 13, 2, 4, 0xffe55c);
        this.preDropsRectPool.place(bx - 1, by - 8, 2, 1, 0xffe55c);
      }
    }

    if (!inMine) {
      for (const h of sim.arenaHazards) {
        if (!h.active || h.kind !== 'healing_bud') continue;
        const owner = sim.monsters.find((m) => m.active && m.id === h.ownerId && m.dyingTimer <= 0);
        if (!owner) continue;
        const x1 = snap(h.x - camX);
        const y1 = snap(h.y - 10 - camY);
        const x2 = snap(owner.x - camX);
        const y2 = snap(owner.y - 18 - camY);
        const pulseAlpha = 0.55 + 0.3 * Math.sin(sim.time * 8 + h.id);
        this.preDropsGraphics.moveTo(x1, y1).lineTo(x2, y2).stroke({ color: 0x66ff99, alpha: pulseAlpha, width: 2.5 });
        this.preDropsGraphics.moveTo(x1, y1).lineTo(x2, y2).stroke({ color: 0xff7ac6, alpha: pulseAlpha, width: 1 });
        hasPreGraphics = true;
      }
    }

    if (sim.bossSummon && !inMine) {
      const bsx = snap(sim.bossSummon.x - camX);
      const bsy = snap(sim.bossSummon.y - camY);
      const prog = Math.max(
        0,
        Math.min(1, 1 - sim.bossSummon.timer / Math.max(0.1, sim.bossSummon.duration)),
      );
      const beamW = Math.max(4, Math.round(6 + Math.sin(sim.time * 18) * 2 + prog * 10));
      const bKind = sim.bossSummon.bossKind ?? 'flash_sentinel';
      const ringCol =
        bKind === 'root_heart'
          ? 0x7df29d
          : bKind === 'ember_reaper'
            ? 0xff8b2b
            : bKind === 'mirage_sovereign'
              ? 0xd88cff
              : bKind === 'mire_abomination'
                ? 0x73e06c
                : bKind === 'glacial_titan'
                  ? 0x8eeaff
                  : bKind === 'hive_queen'
                    ? 0xffd447
                    : bKind === 'sand_emperor'
                      ? 0xff9238
                      : 0x8bf5ff;
      const outerCol =
        bKind === 'root_heart'
          ? 0x66ff99
          : bKind === 'ember_reaper'
            ? 0xff7828
            : bKind === 'mirage_sovereign'
              ? 0xa855f7
              : bKind === 'mire_abomination'
                ? 0x4da635
                : bKind === 'glacial_titan'
                  ? 0x5cd6ff
                  : bKind === 'hive_queen'
                    ? 0xff66b2
                    : bKind === 'sand_emperor'
                      ? 0xe07828
                      : 0x7af5ff;
      const coreCol =
        bKind === 'root_heart'
          ? 0xffa0d2
          : bKind === 'ember_reaper'
            ? 0xffe066
            : bKind === 'mirage_sovereign'
              ? 0x7af5ff
              : bKind === 'mire_abomination'
                ? 0xa6ff4d
                : bKind === 'glacial_titan'
                  ? 0xebfcff
                  : bKind === 'hive_queen'
                    ? 0xfff6b3
                    : bKind === 'sand_emperor'
                      ? 0xffd27d
                      : 0xfff5b8;
      this.preDropsGraphics
        .beginPath()
        .ellipse(bsx, bsy + 2, Math.round(14 + prog * 18), Math.round(8 + prog * 9))
        .stroke({ color: ringCol, alpha: 0.85, width: 1.5 });
      hasPreGraphics = true;

      this.preDropsRectPool.place(bsx - Math.floor(beamW / 2), 0, beamW, bsy + 2, outerCol, 0.18 + prog * 0.25);
      this.preDropsRectPool.place(bsx - 2, 0, 4, bsy + 2, coreCol, 0.3 + prog * 0.45);
    }

    if (this.preDropsGraphics.visible !== hasPreGraphics) {
      this.preDropsGraphics.visible = hasPreGraphics;
    }
    this.prevHasPreGraphics = hasPreGraphics;
    this.preDropsRectPool.endFrame();

    // 3. Post-drops FX: player projectiles, enemy projectiles, particles
    this.postGlowPool.beginFrame();
    this.postDropsRectPool.beginFrame();
    if (this.prevHasPostGraphics) {
      this.postDropsGraphics.clear();
      this.prevHasPostGraphics = false;
    }
    let hasPostGraphics = false;

    for (const proj of sim.playerProjectiles) {
      if (!proj.active) continue;
      const px = snap(proj.x - camX);
      const py = snap(proj.y - camY);
      if (px < -16 || px > WORLD_WIDTH + 16 || py < -16 || py > WORLD_HEIGHT + 16) continue;
      const col = hexToNumber(proj.color);
      if (proj.kind === 'magic_bolt') {
        this.postGlowPool.place(px, py, 5, col, 0x55 / 255);
        this.postDropsRectPool.place(px - 2, py - 2, 5, 5, 0x1b1124);
        this.postDropsRectPool.place(px - 1, py - 1, 3, 3, col);
        this.postDropsRectPool.place(px, py, 1, 1, 0xffffff);
      } else {
        const ang = Math.atan2(proj.vy, proj.vx);
        const tx = px + Math.cos(ang) * 5;
        const ty = py + Math.sin(ang) * 5;
        const bx = px - Math.cos(ang) * 5;
        const by = py - Math.sin(ang) * 5;
        this.postDropsGraphics.moveTo(bx, by).lineTo(tx, ty).stroke({ color: 0x754829, width: 1.5 });
        hasPostGraphics = true;
        this.postDropsRectPool.place(snap(tx - 1), snap(ty - 1), 2, 2, col);
        this.postDropsRectPool.place(snap(bx - 1), snap(by - 1), 2, 2, 0xf4ebd4);
      }
    }

    for (const proj of sim.enemyProjectiles) {
      if (!proj.active) continue;
      const px = snap(proj.x - camX);
      const py = snap(proj.y - camY);
      if (px < -16 || px > WORLD_WIDTH + 16 || py < -16 || py > WORLD_HEIGHT + 16) continue;
      if (proj.kind === 'boulder') {
        const progress = Math.min(1, Math.max(0, 1 - proj.life / Math.max(0.01, proj.maxLife)));
        const arc = Math.round(Math.sin(progress * Math.PI) * 9);
        const ry = py - arc;
        this.postDropsRectPool.place(px - 3, py + 2, 7, 3, 0x0c1012, 0.36);
        this.postDropsRectPool.place(px - 4, ry - 4, 8, 8, 0x181c24);
        this.postDropsRectPool.place(px - 3, ry - 3, 6, 6, 0x5c687a);
        const spin = Math.floor(proj.life * 10) % 2;
        this.postDropsRectPool.place(px - 2 + spin, ry - 3, 4, 3, 0x8fa0b8);
        this.postDropsRectPool.place(px - 2 + spin, ry - 2, 2, 2, 0xc6d4e6);
      } else if (proj.kind === 'flash_shard') {
        this.postGlowPool.place(px, py, 5, 0x8bf5ff, 0.44);
        this.postDropsRectPool.place(px - 2, py - 2, 5, 5, 0x143a4d);
        this.postDropsRectPool.place(px - 1, py - 1, 3, 3, hexToNumber(proj.color));
        this.postDropsRectPool.place(px, py, 1, 1, 0xffffff);
      } else if (proj.kind === 'root_thorn') {
        this.postGlowPool.place(px, py, 5, 0x7df29d, 0.4);
        this.postDropsRectPool.place(px - 2, py - 2, 5, 5, 0x17331b);
        this.postDropsRectPool.place(px - 1, py - 1, 3, 3, hexToNumber(proj.color));
        this.postDropsRectPool.place(px, py, 1, 1, 0xff9ce6);
      } else if (proj.kind === 'ember_cinder') {
        this.postGlowPool.place(px, py, 5, 0xff8b2b, 0.44);
        this.postDropsRectPool.place(px - 2, py - 2, 5, 5, 0x3b140d);
        this.postDropsRectPool.place(px - 1, py - 1, 3, 3, hexToNumber(proj.color));
        this.postDropsRectPool.place(px, py, 1, 1, 0xffe670);
      } else if (proj.kind === 'mirage_orb') {
        this.postGlowPool.place(px, py, 5.5, 0x7af5ff, 0.42);
        this.postDropsRectPool.place(px - 2, py - 2, 5, 5, 0x24133b);
        this.postDropsRectPool.place(px - 1, py - 1, 3, 3, 0xd88cff);
        this.postDropsRectPool.place(px, py, 1, 1, 0x7af5ff);
      } else if (proj.kind === 'pollen_ball') {
        this.postGlowPool.place(px, py, 6.5, 0xffd447, 0.42);
        this.postDropsRectPool.place(px - 3, py - 3, 7, 7, 0x2b160a);
        this.postDropsRectPool.place(px - 2, py - 2, 5, 5, 0xffd447);
        const isDiag = proj.splitPattern === 'x';
        this.postDropsRectPool.place(px, py, 1, 1, isDiag ? 0xff66b2 : 0xffffff);
        if (isDiag) {
          this.postDropsRectPool.place(px - 2, py - 2, 1, 1, 0xff66b2);
          this.postDropsRectPool.place(px + 2, py - 2, 1, 1, 0xff66b2);
          this.postDropsRectPool.place(px - 2, py + 2, 1, 1, 0xff66b2);
          this.postDropsRectPool.place(px + 2, py + 2, 1, 1, 0xff66b2);
        } else {
          this.postDropsRectPool.place(px - 2, py, 1, 1, 0xffffff);
          this.postDropsRectPool.place(px + 2, py, 1, 1, 0xffffff);
          this.postDropsRectPool.place(px, py - 2, 1, 1, 0xffffff);
          this.postDropsRectPool.place(px, py + 2, 1, 1, 0xffffff);
        }
      } else if (proj.kind === 'queen_stinger') {
        const ang = Math.atan2(proj.vy, proj.vx);
        const tx = px + Math.cos(ang) * 4;
        const ty = py + Math.sin(ang) * 4;
        const bx = px - Math.cos(ang) * 4;
        const by = py - Math.sin(ang) * 4;
        this.postDropsGraphics.moveTo(bx, by).lineTo(tx, ty).stroke({ color: 0x2b160a, width: 2.5 });
        this.postDropsGraphics.moveTo(bx, by).lineTo(tx, ty).stroke({ color: 0xffd447, width: 1.2 });
        hasPostGraphics = true;
        this.postDropsRectPool.place(snap(tx), snap(ty), 1, 1, 0xffffff);
      } else if (proj.kind === 'pheromone_dart') {
        this.postGlowPool.place(px, py, 5.5, 0xff66b2, 0.46);
        this.postDropsRectPool.place(px - 2, py - 2, 5, 5, 0x380e24);
        this.postDropsRectPool.place(px - 1, py - 1, 3, 3, 0xff66b2);
        this.postDropsRectPool.place(px, py, 1, 1, 0xfff0f8);
      } else {
        const glowColor =
          proj.kind === 'sun_bolt'
            ? 0xffb238
            : proj.kind === 'ember_bolt'
              ? 0xff7634
              : proj.kind === 'frost_shard'
                ? 0x8eeaff
                : proj.kind === 'thorn_bolt'
                  ? 0x8ef06e
                  : proj.kind === 'moss_bolt'
                    ? 0x5effb8
                    : proj.kind === 'twilight_bolt'
                      ? 0xe598ff
                      : 0xd294ff;
        const glowAlpha =
          proj.kind === 'sun_bolt' || proj.kind === 'wisp_orb'
            ? 0.34
            : proj.kind === 'thorn_bolt'
              ? 0.36
              : proj.kind === 'twilight_bolt'
                ? 0.4
                : 0.38;
        const glowRad = proj.kind === 'sun_bolt' || proj.kind === 'ember_bolt' ? 5 : 4.5;
        this.postGlowPool.place(px, py, glowRad, glowColor, glowAlpha);

        const borderColor =
          proj.kind === 'frost_shard'
            ? 0x1b4761
            : proj.kind === 'thorn_bolt'
              ? 0x1c3b17
              : proj.kind === 'moss_bolt'
                ? 0x143b2a
                : proj.kind === 'twilight_bolt'
                  ? 0x2d1445
                  : 0x241326;
        this.postDropsRectPool.place(px - 2, py - 2, 5, 5, borderColor);
        this.postDropsRectPool.place(px - 1, py - 1, 3, 3, hexToNumber(proj.color));
        this.postDropsRectPool.place(px, py, 1, 1, 0xffffff);
      }
    }

    for (const pt of sim.particles) {
      if (!pt.active) continue;
      const px = snap(pt.x - camX);
      const py = snap(pt.y - pt.z - camY);
      if (px < -8 || px > WORLD_WIDTH + 8 || py < -8 || py > WORLD_HEIGHT + 8) continue;
      const alpha = Math.min(1, pt.life / Math.max(0.25, pt.maxLife * 0.4));
      if (pt.kind === 'mana_trail') {
        this.postDropsRectPool.place(px - 1, py - 1, pt.size + 2, pt.size + 2, hexToNumber(pt.color), alpha * 0.35);
        this.postDropsRectPool.place(px, py, Math.max(1, pt.size - 1), Math.max(1, pt.size - 1), 0xffffff, alpha);
      } else {
        this.postDropsRectPool.place(px, py, pt.size, pt.size, hexToNumber(pt.color), alpha);
      }
    }

    if (this.postDropsGraphics.visible !== hasPostGraphics) {
      this.postDropsGraphics.visible = hasPostGraphics;
    }
    this.prevHasPostGraphics = hasPostGraphics;
    this.postGlowPool.endFrame();
    this.postDropsRectPool.endFrame();

    // 4. Overhead FX: flying micro-critters, ambient pollen, parallax grass, weather
    this.overheadRectPool.beginFrame();
    if (this.prevHasOverheadGraphics) {
      this.overheadGraphics.clear();
      this.prevHasOverheadGraphics = false;
    }
    let hasOverheadGraphics = false;
    if (this.rainTilingSprite) this.rainTilingSprite.visible = false;
    if (this.snowTilingSprite) this.snowTilingSprite.visible = false;

    if (!inMine) {
      for (const c of sim.microCritters) {
        if (!c.active || c.kind === 'fish' || c.kind === 'cave_beetle') continue;
        if (c.kind === 'bird' && c.state === 'perched') continue;
        const sx = snap(c.x - camX);
        const sy = snap(c.y - c.z - camY);
        if (sx < -12 || sx > WORLD_WIDTH + 12 || sy < -12 || sy > WORLD_HEIGHT + 12) continue;

        if (c.kind === 'firefly') {
          const pulse = 0.45 + 0.55 * Math.abs(Math.sin(c.phase));
          this.overheadRectPool.place(sx - 2, sy - 2, 5, 5, 0xe8ff78, pulse * 0.45);
          this.overheadRectPool.place(sx, sy, 2, 2, 0xfffcd4, Math.min(1, pulse + 0.25));
        } else if (c.kind === 'bee') {
          const wing = Math.sin(c.phase * 2.5) > 0 ? 1 : 0;
          this.overheadRectPool.place(sx - 1, sy, 3, 2, 0x241812);
          this.overheadRectPool.place(sx, sy, 1, 2, 0xffd43b);
          this.overheadRectPool.place(sx, sy - 1 - wing, 2, 1, 0xf2fcff);
        } else if (c.kind === 'butterfly') {
          const wingSpan = Math.sin(c.phase * 2.2) > 0 ? 2 : 1;
          const col = hexToNumber(c.color);
          this.overheadRectPool.place(sx, sy - 1, 1, 2, 0x2b1b10);
          this.overheadRectPool.place(sx - wingSpan, sy - 1, wingSpan, 2, col);
          this.overheadRectPool.place(sx + 1, sy - 1, wingSpan, 2, col);
        } else {
          // Flying bird
          this.overheadRectPool.place(sx - 2, snap(c.y - camY) + 1, 4, 2, 0x101610, 0.22);
          const flap = Math.sin(c.phase * 2.5) > 0 ? -2 : 1;
          const col = hexToNumber(c.color);
          this.overheadRectPool.place(sx - 2, sy - 2, 4, 2, col);
          this.overheadRectPool.place(sx - 3, sy - 2 + flap, 2, 2, col);
          this.overheadRectPool.place(sx + 1, sy - 2 + flap, 2, 2, col);
        }
      }
    } else {
      for (const c of sim.microCritters) {
        if (!c.active || c.kind !== 'cave_beetle') continue;
        const sx = snap(c.x - camX);
        const sy = snap(c.y - c.z - camY);
        if (sx < -12 || sx > WORLD_WIDTH + 12 || sy < -12 || sy > WORLD_HEIGHT + 12) continue;
        const scurry = Math.sin(c.phase * 2.4) > 0 ? 1 : 0;
        this.overheadRectPool.place(sx - 2, sy - 1, 4, 3, 0x18242b);
        this.overheadRectPool.place(sx - 1, sy - 1, 2, 2, 0x384e5c);
        this.overheadRectPool.place(sx, sy, 1, 1, hexToNumber(c.color));
        this.overheadRectPool.place(sx - 2, sy + scurry, 1, 1, 0x18242b);
        this.overheadRectPool.place(sx + 2, sy + (1 - scurry), 1, 1, 0x18242b);
      }
    }

    const ptx = Math.floor(sim.player.x / TILE_SIZE);
    const pty = Math.floor(sim.player.y / TILE_SIZE);
    if (
      this.cachedPlayerBiomeSeed !== sim.worldSeed ||
      this.cachedPlayerBiomeTx !== ptx ||
      this.cachedPlayerBiomeTy !== pty
    ) {
      this.cachedPlayerBiomeSeed = sim.worldSeed;
      this.cachedPlayerBiomeTx = ptx;
      this.cachedPlayerBiomeTy = pty;
      this.cachedPlayerBiome = getBiomeAt(ptx, pty, sim.worldSeed, sim.worldGenConfig);
    }
    const pBiome = this.cachedPlayerBiome;
    const playerPalette = BIOME_PALETTES[pBiome];

    // Ambient Pollen, Fireflies, or Subterranean Motes (screen-space compensated for worldRoot shift)
    const ambientColor = hexToNumber(playerPalette.ambientParticle);
    for (const pol of sim.ambientPollen) {
      const px = pol.x - subX;
      const py = pol.y - subY;
      if (inMine) {
        const pulse = 0.25 + 0.45 * Math.abs(Math.sin(sim.time * 2.2 + pol.phase));
        this.overheadRectPool.place(px, py, 1, 1, 0x89d4ff, pulse);
      } else if (nightGlow > 0.35) {
        const pulse = 0.4 + 0.6 * Math.abs(Math.sin(sim.time * 3.5 + pol.phase));
        this.overheadRectPool.place(px, py, 2, 2, 0xe8ff85, nightGlow * pulse);
      } else {
        this.overheadRectPool.place(px, py, pol.size, pol.size, ambientColor, 0.55);
      }
    }

    // Foreground 1.16x Parallax Grass + Weather Overlay (surface only)
    if (!inMine) {
      const span = 64;
      const pxOffset = (camX - subX) * 1.16;
      const pyShift = Math.sin((camY - subY) * 0.025) * 2;
      const firstSlot = Math.floor((pxOffset - 32) / span);
      const windAmp = sim.weather === 'breeze' || sim.weather === 'rain' ? 1.85 : 1;
      const bladeBase = hexToNumber(playerPalette.bladeBase);
      const bladeMid = hexToNumber(playerPalette.bladeMid);
      const bladeTip = hexToNumber(playerPalette.bladeTip);

      for (let s = firstSlot; s <= firstSlot + Math.ceil(WORLD_WIDTH / span) + 2; s++) {
        const r = hash2D(s * 37, 91);
        if (r < 0.25) continue;
        const fx = s * span - pxOffset - subX;
        const fy = WORLD_HEIGHT + pyShift - subY;
        const sway = Math.sin(sim.time * (windAmp > 1.3 ? 3.4 : 1.9) + s) * 1.8 * windAmp;

        this.overheadRectPool.place(fx - 4, fy - 11, 3, 12, bladeBase);
        this.overheadRectPool.place(fx + 2, fy - 9, 3, 10, bladeBase);
        this.overheadRectPool.place(fx - 3 + sway, fy - 14, 2, 7, bladeMid);
        this.overheadRectPool.place(fx + 3 + sway, fy - 12, 2, 6, bladeMid);
        this.overheadRectPool.place(fx - 3 + sway, fy - 15, 2, 3, bladeTip);
      }

      // Weather Overlay
      if (sim.weather === 'breeze') {
        const leafColors =
          pBiome === 'autumn_maple'
            ? [0xe65b2c, 0xf59c36, 0xc43b24]
            : pBiome === 'frost_pine'
              ? [0xe8f8ff, 0xb8e8ff, 0xffffff]
              : pBiome === 'red_canyon'
                ? [0xe8a668, 0xd47c44, 0xf2cf88]
                : [0x78c958, 0xe3a84f, 0xc96f4b];
        const w = pBiome === 'frost_pine' ? 1 : 2;
        for (let i = 0; i < 18; i++) {
          const seedX = (i * 97 + 13) % (WORLD_WIDTH + 40);
          const seedY = (i * 67 + 29) % WORLD_HEIGHT;
          const x = ((seedX + sim.time * (38 + (i % 3) * 10)) % (WORLD_WIDTH + 40)) - 20;
          const y = (seedY + sim.time * (14 + (i % 2) * 5) + Math.sin(sim.time * 3.2 + i) * 6) % WORLD_HEIGHT;
          this.overheadRectPool.place(x - subX, y - subY, w, 1, leafColors[i % leafColors.length]);
        }
      } else if (sim.weather === 'rain') {
        if (pBiome === 'frost_pine') {
          this.overheadRectPool.place(-2, -2, WORLD_WIDTH + 4, WORLD_HEIGHT + 4, 0xdaf0fc, 0.1);
          if (!this.snowTilingSprite) {
            this.snowTexture = createSnowTileTexture();
            this.snowTilingSprite = new TilingSprite({
              texture: this.snowTexture,
              width: WORLD_WIDTH + 4,
              height: WORLD_HEIGHT + 4,
            });
            this.snowTilingSprite.position.set(-2, -2);
            this.overheadFxContainer.addChild(this.snowTilingSprite);
          }
          this.snowTilingSprite.visible = true;
          this.snowTilingSprite.tilePosition.set(
            Math.sin(sim.time * 1.4) * 10 + sim.time * 18 - subX,
            sim.time * 52 - subY,
          );
        } else {
          this.overheadRectPool.place(-2, -2, WORLD_WIDTH + 4, WORLD_HEIGHT + 4, 0x1a304a, 0.14);
          if (!this.rainTilingSprite) {
            this.rainTexture = createRainTileTexture();
            this.rainTilingSprite = new TilingSprite({
              texture: this.rainTexture,
              width: WORLD_WIDTH + 4,
              height: WORLD_HEIGHT + 4,
            });
            this.rainTilingSprite.position.set(-2, -2);
            this.rainTilingSprite.alpha = 0.52;
            this.overheadFxContainer.addChild(this.rainTilingSprite);
          }
          this.rainTilingSprite.visible = true;
          this.rainTilingSprite.tilePosition.set(-sim.time * 135 - subX, sim.time * 265 - subY);

          for (let i = 0; i < 8; i++) {
            const phase = (sim.time * 4 + i * 0.37) % 1;
            if (phase < 0.35) {
              const sx = (i * 97 + Math.floor(sim.time * 2) * 41) % WORLD_WIDTH;
              const sy = (i * 61 + Math.floor(sim.time * 2) * 29) % WORLD_HEIGHT;
              this.overheadRectPool.place(sx, sy, 2, 1, 0xd2f0ff, 0.45);
            }
          }
        }
      } else if (sim.weather === 'mist') {
        for (let i = 0; i < 6; i++) {
          const bandX =
            (((i * 110 - sim.time * (9 + (i % 3) * 3)) % (WORLD_WIDTH + 160)) + WORLD_WIDTH + 160) %
              (WORLD_WIDTH + 160) -
              100 -
            subX;
          const bandY = 18 + i * 42 - subY;
          const col = i % 2 === 0 ? 0xdceeeb : 0xcde4e2;
          const alpha = i % 2 === 0 ? 0.12 : 0.09;
          this.overheadRectPool.place(bandX, bandY, 130, 20, col, alpha);
          this.overheadRectPool.place(bandX + 18, bandY - 5, 90, 8, col, alpha);
        }
      }
    }

    if (this.overheadGraphics.visible !== hasOverheadGraphics) {
      this.overheadGraphics.visible = hasOverheadGraphics;
    }
    this.prevHasOverheadGraphics = hasOverheadGraphics;
    this.overheadRectPool.endFrame();
  }

  destroy(): void {
    this.groundRectPool.destroy();
    this.groundGraphics.destroy();
    this.groundContainer.destroy({ children: true });

    this.preDropsRectPool.destroy();
    this.preDropsGraphics.destroy();
    this.preDropsContainer.destroy({ children: true });

    this.postGlowPool.destroy();
    this.glowTexture.destroy(true);
    this.postDropsRectPool.destroy();
    this.postDropsGraphics.destroy();
    this.postDropsContainer.destroy({ children: true });

    this.rainTilingSprite?.destroy();
    this.snowTilingSprite?.destroy();
    this.rainTexture?.destroy(true);
    this.snowTexture?.destroy(true);
    this.overheadRectPool.destroy();
    this.overheadGraphics.destroy();
    this.overheadFxContainer.destroy({ children: true });
  }
}
