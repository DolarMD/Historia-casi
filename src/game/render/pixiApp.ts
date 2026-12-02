import { Application, Container, Matrix, RenderTexture, Texture, TextureStyle, Ticker } from 'pixi.js';
import { RENDER_SCALE, computeRenderCamera, getSkyTintOverlay, renderSimulation } from '../renderer';
import type { GameSimulation } from '../simulation';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../world';
import { PixiEntityLayer } from './entityLayer';
import { PixiFxAndWeatherLayer } from './fxAndWeatherLayer';
import { PixiLightingLayer } from './lightingLayer';
import { LOUPE_SRC_SIZE, PixiOverlayLayer, type TouchLoupeTarget } from './overlayLayer';
import { PixiTerrainLayer } from './terrainLayer';
import { PixiTextureAtlas } from './textureAtlas';

export type { TouchLoupeTarget };

export type RenderBackendKind = 'initializing' | 'webgl' | 'canvas2d';

export interface PixiGameLayers {
  worldRoot: Container;
  terrainLayer: Container;
  groundLayer: Container;
  entityLayer: Container;
  fxLayer: Container;
  overheadLayer: Container;
  lightingLayer: Container;
  overlayLayer: Container;
}

export interface PixiGameRendererOptions {
  canvas: HTMLCanvasElement;
  renderScale?: number;
  onReady?: () => void;
}

export class PixiGameRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly layers: PixiGameLayers;

  private app: Application | null = null;
  private backend: RenderBackendKind = 'initializing';
  private renderScale: number;
  private destroyed = false;
  private contextLost = false;
  private onReady?: () => void;

  private terrainLayerRenderer: PixiTerrainLayer;
  private atlas: PixiTextureAtlas;
  private entityLayerRenderer: PixiEntityLayer;
  private fxAndWeatherRenderer: PixiFxAndWeatherLayer;
  private lightingLayerRenderer: PixiLightingLayer;
  private overlayLayerRenderer: PixiOverlayLayer;

  private loupeRT: RenderTexture | null = null;
  private readonly loupeMatrix = new Matrix();
  private loupeWasActive = false;
  private loupeLastFocusX = Number.NaN;
  private loupeLastFocusY = Number.NaN;
  private loupeCooldown = 0;

  // Fallback 2D context used only if WebGL initialization fails completely
  private fallbackCtx: CanvasRenderingContext2D | null = null;

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
  };

  private readonly handleContextRestored = () => {
    this.contextLost = false;
    this.onReady?.();
  };

  constructor(options: PixiGameRendererOptions) {
    this.canvas = options.canvas;
    this.renderScale = Math.max(1, Math.round(options.renderScale ?? RENDER_SCALE));
    this.onReady = options.onReady;

    const worldRoot = new Container({ label: 'worldRoot' });
    const terrainLayer = new Container({ label: 'terrainLayer' });
    const groundLayer = new Container({ label: 'groundLayer' });
    const entityLayer = new Container({ label: 'entityLayer', sortableChildren: true });
    const fxLayer = new Container({ label: 'fxLayer' });
    const overheadLayer = new Container({ label: 'overheadLayer' });
    const lightingLayer = new Container({ label: 'lightingLayer' });
    const overlayLayer = new Container({ label: 'overlayLayer' });

    worldRoot.addChild(terrainLayer, groundLayer, entityLayer, fxLayer, overheadLayer);

    this.layers = {
      worldRoot,
      terrainLayer,
      groundLayer,
      entityLayer,
      fxLayer,
      overheadLayer,
      lightingLayer,
      overlayLayer,
    };

    this.terrainLayerRenderer = new PixiTerrainLayer(terrainLayer);
    this.atlas = new PixiTextureAtlas();
    this.entityLayerRenderer = new PixiEntityLayer(
      entityLayer,
      fxLayer,
      overheadLayer,
      this.atlas,
      this.renderScale,
    );
    this.fxAndWeatherRenderer = new PixiFxAndWeatherLayer(
      groundLayer,
      fxLayer,
      overheadLayer,
    );
    this.lightingLayerRenderer = new PixiLightingLayer(lightingLayer);
    this.overlayLayerRenderer = new PixiOverlayLayer(overlayLayer, this.atlas, this.renderScale);
  }

  getBackend(): RenderBackendKind {
    return this.backend;
  }

  getRenderScale(): number {
    return this.renderScale;
  }

  isReady(): boolean {
    return this.backend !== 'initializing' && !this.destroyed;
  }

  async init(): Promise<RenderBackendKind> {
    if (this.destroyed) return this.backend;

    TextureStyle.defaultOptions.scaleMode = 'nearest';

    this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    try {
      const app = new Application();
      await app.init({
        canvas: this.canvas,
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        resolution: this.renderScale,
        autoDensity: false,
        antialias: false,
        roundPixels: false,
        backgroundColor: 0x1e2d24,
        preference: 'webgl',
        powerPreference: 'high-performance',
        autoStart: false,
      });

      if (this.destroyed) {
        app.destroy(false, { children: true });
        return this.backend;
      }

      this.app = app;

      // Eliminate PixiJS v8's duplicate background requestAnimationFrame loops
      app.ticker.autoStart = false;
      app.ticker.stop();
      Ticker.shared.autoStart = false;
      Ticker.shared.stop();
      Ticker.system.autoStart = false;
      Ticker.system.stop();

      app.stage.addChild(
        this.layers.worldRoot,
        this.layers.lightingLayer,
        this.layers.overlayLayer,
      );

      this.loupeRT = RenderTexture.create({
        width: LOUPE_SRC_SIZE,
        height: LOUPE_SRC_SIZE,
        resolution: this.renderScale,
        scaleMode: 'nearest',
        antialias: false,
      });
      this.overlayLayerRenderer.setLoupeTexture(this.loupeRT);

      this.backend = 'webgl';
      this.onReady?.();
      return this.backend;
    } catch {
      if (this.destroyed) return this.backend;
      this.canvas.width = WORLD_WIDTH * this.renderScale;
      this.canvas.height = WORLD_HEIGHT * this.renderScale;
      this.fallbackCtx =
        this.canvas.getContext('2d', { alpha: false }) ?? this.canvas.getContext('2d');
      this.backend = 'canvas2d';
      this.onReady?.();
      return this.backend;
    }
  }

  setRenderScale(nextScale: number): void {
    const clamped = Math.max(1, Math.round(nextScale));
    if (clamped === this.renderScale || this.destroyed) return;
    this.renderScale = clamped;

    if (this.backend === 'webgl' && this.app) {
      this.app.renderer.resize(WORLD_WIDTH, WORLD_HEIGHT, clamped);
      if (this.loupeRT) {
        this.overlayLayerRenderer.setLoupeTexture(Texture.EMPTY);
        this.loupeRT.destroy(true);
      }
      this.loupeRT = RenderTexture.create({
        width: LOUPE_SRC_SIZE,
        height: LOUPE_SRC_SIZE,
        resolution: clamped,
        scaleMode: 'nearest',
        antialias: false,
      });
      this.overlayLayerRenderer.setLoupeTexture(this.loupeRT);
      this.onReady?.();
    } else if (this.backend === 'canvas2d') {
      this.canvas.width = WORLD_WIDTH * clamped;
      this.canvas.height = WORLD_HEIGHT * clamped;
      this.fallbackCtx =
        this.canvas.getContext('2d', { alpha: false }) ?? this.canvas.getContext('2d');
      this.onReady?.();
    }
  }

  renderFrame(
    sim: GameSimulation,
    showPrompts: boolean,
    hoverTile?: { tx: number; ty: number } | null,
    touchSmart = false,
    loupeTarget?: TouchLoupeTarget | null,
  ): boolean {
    if (this.destroyed || this.backend === 'initializing' || this.contextLost) {
      return false;
    }

    if (this.backend === 'webgl' && this.app) {
      const { camBaseX, camBaseY, subX, subY } = computeRenderCamera(sim, this.renderScale);
      const inMine = sim.activeZone === 'mine';
      const visualDayProgress = sim.sleepTransitionTimer > 1.05 ? 0.85 : sim.dayProgress;
      const nightGlow = inMine ? 1 : getSkyTintOverlay(visualDayProgress).nightGlow;

      const { staticGeneration, dynamicGeneration } = this.atlas.beginFrame();
      const atlasGen = staticGeneration * 65536 + dynamicGeneration;

      this.layers.worldRoot.position.set(subX, subY);

      this.terrainLayerRenderer.update(sim, camBaseX, camBaseY, this.renderScale, this.app.renderer);
      this.entityLayerRenderer.update(
        sim,
        camBaseX,
        camBaseY,
        this.renderScale,
        nightGlow,
        atlasGen,
      );
      const entityVis = this.entityLayerRenderer.getFrameVisibility();
      this.fxAndWeatherRenderer.update(
        sim,
        camBaseX,
        camBaseY,
        this.renderScale,
        nightGlow,
        subX,
        subY,
      );
      this.lightingLayerRenderer.update(
        this.app.renderer,
        sim,
        camBaseX,
        camBaseY,
        this.renderScale,
        entityVis,
        subX,
        subY,
      );
      this.overlayLayerRenderer.update(
        sim,
        camBaseX,
        camBaseY,
        this.renderScale,
        showPrompts,
        hoverTile,
        touchSmart,
        loupeTarget,
        subX,
        subY,
      );
      this.atlas.flushDirtyPages(this.app.renderer);
      if (this.loupeRT && this.overlayLayerRenderer.isLoupeActive()) {
        const focus = this.overlayLayerRenderer.getLoupeFocusScreen();
        const focusMoved =
          !this.loupeWasActive ||
          focus.x !== this.loupeLastFocusX ||
          focus.y !== this.loupeLastFocusY;
        if (focusMoved || this.loupeCooldown <= 0) {
          this.loupeMatrix.set(
            1,
            0,
            0,
            1,
            LOUPE_SRC_SIZE / 2 - focus.x,
            LOUPE_SRC_SIZE / 2 - focus.y,
          );
          this.app.renderer.render({
            container: this.layers.worldRoot,
            target: this.loupeRT,
            transform: this.loupeMatrix,
            clear: true,
            clearColor: [0.118, 0.176, 0.141, 1],
          });
          this.overlayLayerRenderer.prepareForLoupePass(true);
          this.app.renderer.render({
            container: this.overlayLayerRenderer.getPlacementContainer(),
            target: this.loupeRT,
            transform: this.loupeMatrix,
            clear: false,
          });
          this.overlayLayerRenderer.prepareForLoupePass(false);
          this.loupeWasActive = true;
          this.loupeLastFocusX = focus.x;
          this.loupeLastFocusY = focus.y;
          this.loupeCooldown = 2;
        } else {
          this.loupeCooldown--;
        }
      } else {
        this.loupeWasActive = false;
        this.loupeCooldown = 0;
      }
      this.app.render();
      return true;
    }

    if (this.backend === 'canvas2d' && this.fallbackCtx) {
      renderSimulation(this.fallbackCtx, sim, showPrompts, hoverTile, touchSmart);
      return true;
    }

    return false;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false);

    this.overlayLayerRenderer.destroy();
    if (this.loupeRT) {
      this.loupeRT.destroy(true);
      this.loupeRT = null;
    }
    this.fxAndWeatherRenderer.destroy();
    this.lightingLayerRenderer.destroy();
    this.terrainLayerRenderer.destroy();
    this.entityLayerRenderer.destroy();
    this.atlas.destroy();

    this.fallbackCtx = null;

    if (this.app) {
      this.app.destroy(false, { children: true });
      this.app = null;
    }
  }
}
