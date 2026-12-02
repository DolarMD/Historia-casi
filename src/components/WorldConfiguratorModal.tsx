import { useMemo, useState } from 'react';
import { parseSeedInput } from '../game/profiles';
import type { BiomeId, WorldGenConfig, WorldSiteKind } from '../game/types';
import {
  ALL_BIOME_IDS,
  BIOME_PALETTES,
  DEFAULT_WORLD_GEN_CONFIG,
  createRandomWorldSeed,
  normalizeWorldGenConfig,
} from '../game/world';

interface WorldConfiguratorModalProps {
  defaultWorldNumber: number;
  onCreateWorld: (payload: {
    name: string;
    seed: number;
    presetLabel: string;
    worldGenConfig: WorldGenConfig;
  }) => void;
  onCancel: () => void;
}

const SITE_KIND_LABELS: Record<WorldSiteKind, { label: string; locked?: boolean }> = {
  camp: { label: 'Campamento', locked: true },
  mine: { label: 'Minas' },
  village: { label: 'Aldeas' },
  temple: { label: 'Templos' },
  ruin: { label: 'Ruinas' },
  outpost: { label: 'Puestos' },
  shrine: { label: 'Santuarios' },
};

const WORLD_PRESETS: Array<{
  id: string;
  label: string;
  config: Partial<WorldGenConfig>;
}> = [
  {
    id: 'standard',
    label: 'Estándar',
    config: DEFAULT_WORLD_GEN_CONFIG,
  },
  {
    id: 'wide_biomes',
    label: 'Biomas Amplios',
    config: {
      ...DEFAULT_WORLD_GEN_CONFIG,
      biomeScale: 1.75,
      waterLevel: 1.25,
      siteFrequency: 1.25,
    },
  },
  {
    id: 'rich_mines',
    label: 'Rico en Minas',
    config: {
      ...DEFAULT_WORLD_GEN_CONFIG,
      mineRichness: 2,
      stoneDensity: 1.5,
      siteFrequency: 1.25,
    },
  },
  {
    id: 'quiet_wild',
    label: 'Salvaje Sin Estatuas',
    config: {
      ...DEFAULT_WORLD_GEN_CONFIG,
      primordialStonesEnabled: false,
      petrifiedNpcsEnabled: false,
      treeDensity: 1.5,
    },
  },
];

function formatMultiplier(val: number): string {
  return `${Math.round(val * 100)}%`;
}

export function WorldConfiguratorModal({
  defaultWorldNumber,
  onCreateWorld,
  onCancel,
}: WorldConfiguratorModalProps) {
  const [name, setName] = useState(`Mundo ${defaultWorldNumber}`);
  const [seedInput, setSeedInput] = useState(() => String(createRandomWorldSeed()));
  const [presetLabel, setPresetLabel] = useState('Supervivencia Estándar');
  const [config, setConfig] = useState<Required<WorldGenConfig>>(() =>
    normalizeWorldGenConfig(DEFAULT_WORLD_GEN_CONFIG),
  );

  const resolvedSeed = useMemo(() => {
    const trimmed = seedInput.trim();
    if (!trimmed) return null;
    return parseSeedInput(trimmed);
  }, [seedInput]);

  const applyPreset = (preset: (typeof WORLD_PRESETS)[number]) => {
    setPresetLabel(preset.label);
    setConfig(normalizeWorldGenConfig(preset.config));
  };

  const updateConfig = (updater: (prev: Required<WorldGenConfig>) => WorldGenConfig) => {
    setPresetLabel('Personalizado');
    setConfig((prev) => normalizeWorldGenConfig(updater(prev)));
  };

  const toggleBiome = (biome: BiomeId) => {
    if (biome === 'dawn_meadow') return;
    updateConfig((prev) => {
      const exists = prev.enabledBiomes.includes(biome);
      const nextBiomes = exists
        ? prev.enabledBiomes.filter((b) => b !== biome)
        : [...prev.enabledBiomes, biome];
      return { ...prev, enabledBiomes: nextBiomes };
    });
  };

  const toggleSiteKind = (site: WorldSiteKind) => {
    if (site === 'camp') return;
    updateConfig((prev) => {
      const exists = prev.enabledSiteKinds.includes(site);
      const nextSites = exists
        ? prev.enabledSiteKinds.filter((s) => s !== site)
        : [...prev.enabledSiteKinds, site];
      return { ...prev, enabledSiteKinds: nextSites };
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalSeed = resolvedSeed ?? createRandomWorldSeed();
    onCreateWorld({
      name: name.trim() || `Mundo ${defaultWorldNumber}`,
      seed: finalSeed,
      presetLabel,
      worldGenConfig: normalizeWorldGenConfig(config),
    });
  };

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-[#18110b]/75 p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Crear nuevo mundo"
      data-testid="world-configurator-modal"
    >
      <form
        onSubmit={handleSubmit}
        className="pixel-panel w-full max-w-[680px] h-full max-h-[95%] flex flex-col p-3 sm:p-4 text-[#2b1b10] overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b-2 border-[#c89d66] shrink-0">
          <div>
            <h2 className="text-lg sm:text-2xl font-bold leading-tight">Crear Nuevo Mundo</h2>
            <p className="text-[11px] text-[#6b492e]">
              Configura la semilla, biomas, recursos y generación procedural
            </p>
          </div>
          <button
            type="button"
            data-testid="btn-world-config-cancel-top"
            onClick={onCancel}
            className="pixel-btn bg-[#e3d2ae] text-[#2b1b10] min-h-[44px] px-3 py-1 text-xs font-bold cursor-pointer shrink-0"
          >
            Volver
          </button>
        </div>

        {/* Scrollable form body */}
        <div className="flex-1 min-h-0 overflow-y-auto py-2.5 pr-1 space-y-3">
          {/* Name & Seed */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-[#ead8b1] border-2 border-[#754f30] p-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold">Nombre del mundo</span>
              <input
                type="text"
                maxLength={28}
                data-testid="input-world-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Valle Esmeralda"
                className="px-2.5 py-2 text-xs sm:text-sm bg-[#fffaf0] border-2 border-[#754f30] text-[#2b1b10] focus:outline-none focus:border-[#2b1b10]"
              />
            </label>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-bold">Semilla (número o texto)</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={32}
                  data-testid="input-world-seed"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value)}
                  placeholder="Aleatoria si queda vacía"
                  className="flex-1 min-w-0 px-2.5 py-2 text-xs sm:text-sm bg-[#fffaf0] border-2 border-[#754f30] text-[#2b1b10] tabular-nums focus:outline-none focus:border-[#2b1b10]"
                />
                <button
                  type="button"
                  data-testid="btn-randomize-seed"
                  onClick={() => setSeedInput(String(createRandomWorldSeed()))}
                  className="pixel-btn bg-[#e3a83b] text-[#24160c] min-h-[44px] px-2.5 py-1 text-xs font-bold cursor-pointer shrink-0"
                >
                  Aleatoria
                </button>
              </div>
              {resolvedSeed !== null && !/^-?\d+$/.test(seedInput.trim()) && (
                <span className="text-[10px] text-[#5c3e26] tabular-nums">
                  Código numérico: {resolvedSeed}
                </span>
              )}
            </div>
          </div>

          {/* Quick Presets */}
          <div className="bg-[#fbf3df] border-2 border-[#754f30] p-2.5">
            <div className="text-xs font-bold mb-1.5">Preajustes rápidos</div>
            <div className="flex flex-wrap gap-1.5">
              {WORLD_PRESETS.map((preset) => {
                const active = presetLabel === preset.label;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`preset-${preset.id}`}
                    onClick={() => applyPreset(preset)}
                    className={`pixel-btn min-h-[44px] px-3 py-1 text-xs font-bold cursor-pointer ${
                      active ? 'bg-[#4d9641] text-[#fffef5]' : 'bg-[#ead8b1] text-[#2b1b10]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Biomes */}
          <div className="bg-[#fbf3df] border-2 border-[#754f30] p-2.5">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-bold">Biomas disponibles</span>
              <span className="text-[10px] text-[#6b492e] tabular-nums">
                {config.enabledBiomes.length} / {ALL_BIOME_IDS.length} activos
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {ALL_BIOME_IDS.map((biomeId) => {
                const palette = BIOME_PALETTES[biomeId];
                const active = config.enabledBiomes.includes(biomeId);
                const isStarter = biomeId === 'dawn_meadow';
                return (
                  <button
                    key={biomeId}
                    type="button"
                    data-testid={`toggle-biome-${biomeId}`}
                    aria-pressed={active}
                    disabled={isStarter}
                    onClick={() => toggleBiome(biomeId)}
                    className={`border-2 min-h-[44px] px-2 py-1.5 flex items-center gap-1.5 text-left text-[11px] font-bold transition-colors ${
                      active
                        ? 'bg-[#fff7dc] border-[#2b1b10] text-[#2b1b10]'
                        : 'bg-[#e3d2ae]/70 border-[#8c643f] text-[#7a6148]'
                    } ${isStarter ? 'cursor-default' : 'cursor-pointer'}`}
                  >
                    <span
                      className="w-3 h-3 shrink-0 border border-[#24160c]"
                      style={{ backgroundColor: palette.groundBase }}
                    />
                    <span className="truncate">
                      {palette.label}
                      {isStarter ? ' (Base)' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sites & World Features */}
          <div className="bg-[#fbf3df] border-2 border-[#754f30] p-2.5 space-y-2.5">
            <div>
              <div className="text-xs font-bold mb-1.5">Sitios y estructuras del mundo</div>
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(SITE_KIND_LABELS) as WorldSiteKind[]).map((site) => {
                  const meta = SITE_KIND_LABELS[site];
                  const active = config.enabledSiteKinds.includes(site);
                  return (
                    <button
                      key={site}
                      type="button"
                      data-testid={`toggle-site-${site}`}
                      aria-pressed={active}
                      disabled={meta.locked}
                      onClick={() => toggleSiteKind(site)}
                      className={`border-2 min-h-[44px] px-2.5 py-1 text-xs font-bold ${
                        active
                          ? 'bg-[#4d9641] border-[#24160c] text-[#fffef5]'
                          : 'bg-[#e3d2ae] border-[#8c643f] text-[#6b492e]'
                      } ${meta.locked ? 'cursor-default opacity-90' : 'cursor-pointer'}`}
                    >
                      {meta.label}
                      {meta.locked ? ' (Fijo)' : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-[#d8be92]">
              <button
                type="button"
                data-testid="toggle-micro-pois"
                aria-pressed={config.microPoisEnabled}
                onClick={() =>
                  updateConfig((prev) => ({ ...prev, microPoisEnabled: !prev.microPoisEnabled }))
                }
                className={`border-2 min-h-[44px] px-2.5 py-1.5 text-xs font-bold cursor-pointer ${
                  config.microPoisEnabled
                    ? 'bg-[#4d9641] border-[#24160c] text-[#fffef5]'
                    : 'bg-[#e3d2ae] border-[#8c643f] text-[#6b492e]'
                }`}
              >
                Micro-sitios: {config.microPoisEnabled ? 'Sí' : 'No'}
              </button>

              <button
                type="button"
                data-testid="toggle-primordial-stones"
                aria-pressed={config.primordialStonesEnabled}
                onClick={() =>
                  updateConfig((prev) => ({
                    ...prev,
                    primordialStonesEnabled: !prev.primordialStonesEnabled,
                  }))
                }
                className={`border-2 min-h-[44px] px-2.5 py-1.5 text-xs font-bold cursor-pointer ${
                  config.primordialStonesEnabled
                    ? 'bg-[#4d9641] border-[#24160c] text-[#fffef5]'
                    : 'bg-[#e3d2ae] border-[#8c643f] text-[#6b492e]'
                }`}
              >
                Piedras Primordiales: {config.primordialStonesEnabled ? 'Sí' : 'No'}
              </button>

              <button
                type="button"
                data-testid="toggle-petrified-npcs"
                aria-pressed={config.petrifiedNpcsEnabled}
                onClick={() =>
                  updateConfig((prev) => ({
                    ...prev,
                    petrifiedNpcsEnabled: !prev.petrifiedNpcsEnabled,
                  }))
                }
                className={`border-2 min-h-[44px] px-2.5 py-1.5 text-xs font-bold cursor-pointer ${
                  config.petrifiedNpcsEnabled
                    ? 'bg-[#4d9641] border-[#24160c] text-[#fffef5]'
                    : 'bg-[#e3d2ae] border-[#8c643f] text-[#6b492e]'
                }`}
              >
                NPCs Petrificados: {config.petrifiedNpcsEnabled ? 'Sí' : 'No'}
              </button>
            </div>
          </div>

          {/* Numeric Generation Sliders */}
          <div className="bg-[#fbf3df] border-2 border-[#754f30] p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
            <label className="flex flex-col gap-1 text-xs">
              <div className="flex justify-between font-bold">
                <span>Tamaño de biomas</span>
                <span className="tabular-nums">{formatMultiplier(config.biomeScale)}</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={2}
                step={0.25}
                data-testid="slider-biome-scale"
                value={config.biomeScale}
                onChange={(e) =>
                  updateConfig((prev) => ({ ...prev, biomeScale: Number(e.target.value) }))
                }
                className="w-full accent-[#4d9641] cursor-pointer"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <div className="flex justify-between font-bold">
                <span>Nivel de agua y lagos</span>
                <span className="tabular-nums">{formatMultiplier(config.waterLevel)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.25}
                data-testid="slider-water-level"
                value={config.waterLevel}
                onChange={(e) =>
                  updateConfig((prev) => ({ ...prev, waterLevel: Number(e.target.value) }))
                }
                className="w-full accent-[#4d9641] cursor-pointer"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <div className="flex justify-between font-bold">
                <span>Frecuencia de sitios</span>
                <span className="tabular-nums">{formatMultiplier(config.siteFrequency)}</span>
              </div>
              <input
                type="range"
                min={0.25}
                max={2}
                step={0.25}
                data-testid="slider-site-frequency"
                value={config.siteFrequency}
                onChange={(e) =>
                  updateConfig((prev) => ({ ...prev, siteFrequency: Number(e.target.value) }))
                }
                className="w-full accent-[#4d9641] cursor-pointer"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <div className="flex justify-between font-bold">
                <span>Frecuencia de micro-sitios</span>
                <span className="tabular-nums">{formatMultiplier(config.microPoiFrequency)}</span>
              </div>
              <input
                type="range"
                min={0.25}
                max={2}
                step={0.25}
                disabled={!config.microPoisEnabled}
                data-testid="slider-micro-poi-frequency"
                value={config.microPoiFrequency}
                onChange={(e) =>
                  updateConfig((prev) => ({
                    ...prev,
                    microPoiFrequency: Number(e.target.value),
                  }))
                }
                className="w-full accent-[#4d9641] cursor-pointer disabled:opacity-50"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <div className="flex justify-between font-bold">
                <span>Densidad de árboles</span>
                <span className="tabular-nums">{formatMultiplier(config.treeDensity)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.25}
                data-testid="slider-tree-density"
                value={config.treeDensity}
                onChange={(e) =>
                  updateConfig((prev) => ({ ...prev, treeDensity: Number(e.target.value) }))
                }
                className="w-full accent-[#4d9641] cursor-pointer"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <div className="flex justify-between font-bold">
                <span>Densidad de rocas</span>
                <span className="tabular-nums">{formatMultiplier(config.stoneDensity)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.25}
                data-testid="slider-stone-density"
                value={config.stoneDensity}
                onChange={(e) =>
                  updateConfig((prev) => ({ ...prev, stoneDensity: Number(e.target.value) }))
                }
                className="w-full accent-[#4d9641] cursor-pointer"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs sm:col-span-2">
              <div className="flex justify-between font-bold">
                <span>Riqueza mineral de las minas</span>
                <span className="tabular-nums">{formatMultiplier(config.mineRichness)}</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={2}
                step={0.25}
                data-testid="slider-mine-richness"
                value={config.mineRichness}
                onChange={(e) =>
                  updateConfig((prev) => ({ ...prev, mineRichness: Number(e.target.value) }))
                }
                className="w-full accent-[#4d9641] cursor-pointer"
              />
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t-2 border-[#c89d66] shrink-0">
          <button
            type="button"
            data-testid="btn-world-config-cancel"
            onClick={onCancel}
            className="pixel-btn bg-[#e3d2ae] text-[#2b1b10] min-h-[44px] px-4 py-2 text-sm font-bold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            data-testid="btn-world-config-create"
            className="pixel-btn bg-[#4d9641] text-[#fffef5] min-h-[44px] px-5 py-2 text-sm sm:text-base font-bold cursor-pointer"
          >
            Crear Mundo
          </button>
        </div>
      </form>
    </div>
  );
}
