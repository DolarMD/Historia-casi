import { useMemo } from 'react';
import {
  ITEM_DEFINITIONS,
  countItemInInventory,
  formatCopperParts,
  formatCopperShort,
} from '../game/items';
import { SHADOW_SHOP_OFFERS } from '../game/simulation';
import type { InventorySlot, ItemId, NpcRole } from '../game/types';
import { ItemIcon } from './PixelIcons';

interface ShadowShopModalProps {
  npc: { id: number; name: string; role: NpcRole };
  coinsCopperTotal: number;
  hotbar: Array<InventorySlot | null>;
  backpack: Array<InventorySlot | null>;
  wheelbarrowSlots: Array<InventorySlot | null> | null;
  onBuy: (itemId: ItemId) => void;
  onClose: () => void;
}

function CoinBreakdown({ totalCopper }: { totalCopper: number }) {
  const parts = formatCopperParts(totalCopper);
  return (
    <div className="flex items-center gap-2 tabular-nums text-xs font-bold">
      {parts.gold > 0 && (
        <span className="inline-flex items-center gap-1 text-[#996810]">
          <ItemIcon id="gold_coin" className="w-3.5 h-3.5 shrink-0" />
          <span>{parts.gold}</span>
        </span>
      )}
      {parts.silver > 0 && (
        <span className="inline-flex items-center gap-1 text-[#4f6073]">
          <ItemIcon id="silver_coin" className="w-3.5 h-3.5 shrink-0" />
          <span>{parts.silver}</span>
        </span>
      )}
      {(parts.copper > 0 || (parts.gold === 0 && parts.silver === 0)) && (
        <span className="inline-flex items-center gap-1 text-[#8f441c]">
          <ItemIcon id="copper_coin" className="w-3.5 h-3.5 shrink-0" />
          <span>{parts.copper}</span>
        </span>
      )}
    </div>
  );
}

export function ShadowShopModal({
  npc,
  coinsCopperTotal,
  hotbar,
  backpack,
  wheelbarrowSlots,
  onBuy,
  onClose,
}: ShadowShopModalProps) {
  const wbSlots = useMemo(() => wheelbarrowSlots ?? [], [wheelbarrowSlots]);

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-[#100b1a]/65 p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Tienda de ${npc.name}`}
      data-testid="shadow-shop-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pixel-panel w-full max-w-[400px] sm:max-w-[440px] max-h-[min(88%,480px)] flex flex-col p-3 text-[#2b1b10] overflow-hidden">
        {/* HEADER */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b-2 border-[#754f30] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 shrink-0 bg-[#2b1b42] border-2 border-[#160d24] flex items-center justify-center text-[#9efffa] font-bold text-xs shadow-[inset_0_2px_0_#593c85]">
              S
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold leading-none truncate">
                {npc.name}
              </h2>
              <p className="text-[11px] font-bold text-[#5a3b7a] truncate mt-0.5">
                Mercader de las Sombras
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="btn-close-shadow-shop"
            onClick={onClose}
            className="pixel-btn bg-[#d98c3f] text-[#24160c] min-h-[44px] px-3.5 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cerrar
          </button>
        </div>

        {/* PURSE */}
        <div
          data-testid="shadow-shop-purse"
          className="mt-2 px-2.5 py-1.5 bg-[#ead8b1] border-2 border-[#754f30] flex items-center justify-between gap-2 shrink-0"
        >
          <span className="text-xs font-bold text-[#4a301c]">Tus monedas:</span>
          <div className="flex items-center gap-2">
            <CoinBreakdown totalCopper={coinsCopperTotal} />
            <span className="text-[10px] text-[#6b492e] tabular-nums">
              ({formatCopperShort(coinsCopperTotal)})
            </span>
          </div>
        </div>

        {/* OFFERS */}
        <div className="flex-1 min-h-0 overflow-y-auto mt-2 space-y-2 pr-0.5">
          {SHADOW_SHOP_OFFERS.map((offer) => {
            const def = ITEM_DEFINITIONS[offer.itemId];
            const owned = countItemInInventory(hotbar, backpack, offer.itemId, wbSlots);
            const affordable = coinsCopperTotal >= offer.priceCopper;

            return (
              <div
                key={offer.itemId}
                data-testid={`shadow-offer-${offer.itemId}`}
                className="bg-[#fbf3df] border-2 border-[#754f30] p-2.5 flex items-center justify-between gap-2.5"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div className="w-11 h-11 shrink-0 bg-[#2b1b42] border-2 border-[#160d24] flex items-center justify-center">
                    <ItemIcon id={offer.itemId} className="w-7 h-7" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1.5 flex-wrap">
                      <span className="text-sm font-bold leading-tight truncate">
                        {def.name}
                      </span>
                      {owned > 0 && (
                        <span className="text-[10px] font-bold text-[#5c3e26] tabular-nums">
                          Tienes {owned}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#5c3e26] leading-snug mt-0.5">
                      {offer.description}
                    </p>
                    <div className="mt-1 flex items-center gap-1.5">
                      <CoinBreakdown totalCopper={offer.priceCopper} />
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid={`btn-buy-${offer.itemId}`}
                  disabled={!affordable}
                  onClick={() => onBuy(offer.itemId)}
                  className={`pixel-btn min-h-[44px] px-3 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer ${
                    affordable
                      ? 'bg-[#4d9641] text-[#fffef5]'
                      : 'bg-[#d6c5a3] text-[#7a6148]'
                  }`}
                >
                  Comprar
                </button>
              </div>
            );
          })}
        </div>

        {/* FOOTER HINT */}
        <p className="mt-2 pt-1.5 border-t border-[#c9ae81] text-[11px] text-[#5c3e26] leading-snug shrink-0">
          Construye una casa con piso, paredes, puerta y una fuente de luz en la superficie, abre el modo construcción y arrastra el retrato de Vespera para mudarla allí.
        </p>
      </div>
    </div>
  );
}
