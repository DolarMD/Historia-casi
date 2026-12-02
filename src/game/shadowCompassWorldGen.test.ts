import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COPPER_PER_GOLD,
  COPPER_PER_SILVER,
  CRAFTING_RECIPES,
  addItemToInventory,
  countItemInInventory,
  createEmptyBackpack,
  createStarterHotbar,
  getInventoryTotalCopper,
  normalizeCoinsInInventory,
  spendInventoryCoins,
} from './items';
import {
  buildMineShadowCabinEntities,
  generateMineLayout,
  getMineShadowCabinSpec,
  isMineCabinProtectedTile,
} from './mine';
import { evaluateHouseAtPosition } from './guideAndTether';
import {
  addWorldProfile,
  createDefaultProfilesState,
  parseSeedInput,
} from './profiles';
import { getPrimordialStoneSites, isConcealedPrimordialStone } from './primordialStones';
import {
  SHADOW_SHOP_OFFERS,
  assignNpcHouseAtWorldPoint,
  buyShadowShopItem,
  createSimulation,
  getHudSnapshot,
  performInteract,
  serializeSurvivalData,
  stepSimulation,
  tryCraftById,
} from './simulation';
import { DEFAULT_WORLD_GEN_CONFIG, TILE_SIZE, createRandomWorldSeed, normalizeWorldGenConfig, tileKey } from './world';

test('3-tier coin system auto-converts 100 copper -> 1 silver -> 1 gold and makes exact change', () => {
  const hotbar = createStarterHotbar();
  const backpack = createEmptyBackpack(15);

  addItemToInventory(hotbar, backpack, 'copper_coin', 150);
  normalizeCoinsInInventory(hotbar, backpack);
  assert.equal(getInventoryTotalCopper(hotbar, backpack), 150);
  assert.equal(countItemInInventory(hotbar, backpack, 'silver_coin'), 1);
  assert.equal(countItemInInventory(hotbar, backpack, 'copper_coin'), 50);

  addItemToInventory(hotbar, backpack, 'silver_coin', 99);
  normalizeCoinsInInventory(hotbar, backpack);
  assert.equal(countItemInInventory(hotbar, backpack, 'gold_coin'), 1);
  assert.equal(countItemInInventory(hotbar, backpack, 'silver_coin'), 0);
  assert.equal(countItemInInventory(hotbar, backpack, 'copper_coin'), 50);
  assert.equal(getInventoryTotalCopper(hotbar, backpack), COPPER_PER_GOLD + 50);

  const paid = spendInventoryCoins(hotbar, backpack, 1250);
  assert.equal(paid, true);
  assert.equal(getInventoryTotalCopper(hotbar, backpack), COPPER_PER_GOLD + 50 - 1250);
  assert.equal(
    countItemInInventory(hotbar, backpack, 'gold_coin') * COPPER_PER_GOLD +
      countItemInInventory(hotbar, backpack, 'silver_coin') * COPPER_PER_SILVER +
      countItemInInventory(hotbar, backpack, 'copper_coin'),
    COPPER_PER_GOLD + 50 - 1250,
  );
});

test('mine floor 1 generates distant protected gloomy shadow cabin with Shadow NPC', () => {
  const seed = 918273;
  const layout = generateMineLayout(seed, 'mine:test', 1);
  assert.ok(layout.shadowCabin, 'floor 1 should include shadowCabin');

  const cabin = layout.shadowCabin!;
  const distTiles = Math.hypot(cabin.centerTx, cabin.centerTy);
  assert.ok(distTiles >= 65 && distTiles <= 78, `expected cabin 66..77 tiles away, got ${distTiles}`);

  const spec = getMineShadowCabinSpec(layout.seed);
  assert.equal(spec.centerTx, cabin.centerTx);
  assert.equal(spec.centerTy, cabin.centerTy);

  const entities = buildMineShadowCabinEntities(cabin);
  assert.ok(entities.floors.length > 0);
  assert.ok(entities.structures.some((s) => s.kind === 'obsidian_brick_wall'));
  assert.ok(entities.structures.some((s) => s.kind === 'obsidian_gate'));
  assert.ok(entities.structures.some((s) => s.kind === 'amethyst_torch' || s.kind === 'crystal_lamp'));
  assert.ok(entities.structures.some((s) => s.kind === 'arcane_table'));
  assert.equal(isMineCabinProtectedTile(cabin.centerTx, cabin.centerTy, layout), true);
  assert.equal(isMineCabinProtectedTile(cabin.minTx - 2, cabin.minTy - 2, layout), false);

  const sim = createSimulation(null, 424242);
  assert.ok(sim.shadowNpc, 'simulation should initialize shadowNpc');
  assert.equal(sim.shadowNpc!.petrified, false);
  assert.equal(sim.shadowNpc!.zone, 'mine');
});

test('shadow NPC interaction, shop purchase, and mana_compass crafting at arcane table work', () => {
  const sim = createSimulation(null, 551122);
  assert.ok(sim.shadowNpc);
  sim.player.backpack = createEmptyBackpack(15);

  // Move to mine floor 1 near shadow NPC and interact
  sim.activeZone = 'mine';
  sim.activeMineId = 'mine:10,10';
  sim.mineFloor = 1;
  sim.player.x = sim.shadowNpc!.x;
  sim.player.y = sim.shadowNpc!.y + 10;

  const res = performInteract(sim);
  assert.equal(res, 'open_shop');
  assert.equal(sim.shadowNpc!.discovered, true);
  assert.equal(sim.openShopNpcId, sim.shadowNpc!.id);

  // Verify shadow_essence offer exists and costs copper/silver (4500 copper = 45 silver)
  const essenceOffer = SHADOW_SHOP_OFFERS.find((o) => o.itemId === 'shadow_essence');
  assert.ok(essenceOffer);
  assert.equal(buyShadowShopItem(sim, 'shadow_essence').ok, false);

  // Give player 50 silver coins and buy shadow_essence
  addItemToInventory(sim.player.hotbar, sim.player.backpack, 'silver_coin', 50);
  const bought = buyShadowShopItem(sim, 'shadow_essence');
  assert.equal(bought.ok, true);
  assert.equal(countItemInInventory(sim.player.hotbar, sim.player.backpack, 'shadow_essence'), 1);
  assert.equal(getInventoryTotalCopper(sim.player.hotbar, sim.player.backpack), 500);

  // Craft mana_compass at arcane_table
  const compassRecipe = CRAFTING_RECIPES.find((r) => r.outputId === 'mana_compass');
  assert.ok(compassRecipe);
  assert.equal(compassRecipe!.station, 'arcane_table');

  sim.activeZone = 'surface';
  sim.player.x = 0;
  sim.player.y = 0;
  sim.structuresByTile.set(tileKey(1, 0), {
    id: 'test_arcane',
    kind: 'arcane_table',
    tx: 1,
    ty: 0,
    x: 1.5 * TILE_SIZE,
    y: 0.5 * TILE_SIZE,
    hp: 100,
    maxHp: 100,
    hitFlash: 0,
    blocksMovement: true,
    lightRadius: 24,
  });
  addItemToInventory(sim.player.hotbar, sim.player.backpack, 'crystal', 4);
  addItemToInventory(sim.player.hotbar, sim.player.backpack, 'amethyst', 2);
  addItemToInventory(sim.player.hotbar, sim.player.backpack, 'gold_ingot', 2);

  const crafted = tryCraftById(sim, compassRecipe!.id);
  assert.equal(crafted, true);
  assert.equal(countItemInInventory(sim.player.hotbar, sim.player.backpack, 'mana_compass'), 1);
});

test('mana_compass spends mana and spawns directional mana_trail particles toward nearest first-8 stone', () => {
  const sim = createSimulation(null, 777333);
  sim.activeZone = 'surface';
  sim.player.mana = 30;
  sim.player.hotbar[0] = { itemId: 'mana_compass', count: 1 };
  sim.player.activeHotbarIndex = 0;
  for (const pt of sim.particles) pt.active = false;

  stepSimulation(sim, 0.016, {
    moveX: 0,
    moveY: 0,
    actionHeld: false,
    actionJustPressed: true,
  });

  assert.ok(sim.player.mana >= 18 && sim.player.mana < 19, `expected ~18 mana after 12 mana cost, got ${sim.player.mana}`);
  const trails = sim.particles.filter((p) => p.active && p.kind === 'mana_trail');
  assert.ok(trails.length >= 10, `expected mana_trail particles, got ${trails.length}`);

  const sites = getPrimordialStoneSites(sim.worldSeed, sim.worldGenConfig).filter((s) =>
    isConcealedPrimordialStone(s.index),
  );
  let nearest = sites[0];
  let bestD = Infinity;
  for (const s of sites) {
    const sx = (s.tx + s.w / 2) * TILE_SIZE;
    const sy = (s.ty + s.h / 2) * TILE_SIZE;
    const d = Math.hypot(sx - sim.player.x, sy - sim.player.y);
    if (d < bestD) {
      bestD = d;
      nearest = s;
    }
  }
  const targetAngle = Math.atan2(
    (nearest.ty + nearest.h / 2) * TILE_SIZE - sim.player.y,
    (nearest.tx + nearest.w / 2) * TILE_SIZE - sim.player.x,
  );
  const avgVx = trails.reduce((sum, p) => sum + p.vx, 0) / trails.length;
  const avgVy = trails.reduce((sum, p) => sum + p.vy, 0) / trails.length;
  const dot = Math.cos(targetAngle) * avgVx + Math.sin(targetAngle) * avgVy;
  assert.ok(dot > 0, 'average mana_trail velocity should point toward the nearest first-8 stone');
});

test('housing validation requires light only for assignment while keeping guide unpetrify compatibility', () => {
  const sim = createSimulation(null, 334455);
  assert.ok(sim.shadowNpc);
  sim.shadowNpc!.discovered = true;

  // Build an enclosed 5x5 wooden house with floor, walls, and fence_gate, WITHOUT light
  const baseTx = 10;
  const baseTy = 10;
  for (let ty = baseTy; ty <= baseTy + 4; ty++) {
    for (let tx = baseTx; tx <= baseTx + 4; tx++) {
      sim.floorsByTile.set(tileKey(tx, ty), { tx, ty, kind: 'wood_floor', hitFlash: 0 });
      const isBorder = tx === baseTx || tx === baseTx + 4 || ty === baseTy || ty === baseTy + 4;
      if (isBorder) {
        const isDoor = tx === baseTx + 2 && ty === baseTy + 4;
        sim.structuresByTile.set(tileKey(tx, ty), {
          id: `house:${tx},${ty}`,
          kind: isDoor ? 'fence_gate' : 'wood_wall',
          tx,
          ty,
          x: (tx + 0.5) * TILE_SIZE,
          y: (ty + 0.5) * TILE_SIZE,
          hp: 100,
          maxHp: 100,
          hitFlash: 0,
          blocksMovement: !isDoor,
          lightRadius: 0,
          isOpen: false,
        });
      }
    }
  }

  const centerWx = (baseTx + 2.5) * TILE_SIZE;
  const centerWy = (baseTy + 2.5) * TILE_SIZE;

  // Default evaluateHouseAtPosition (for petrified Guide statues) stays backward-compatible without light
  const guideEval = evaluateHouseAtPosition(
    {
      structuresByTile: sim.structuresByTile,
      floorsByTile: sim.floorsByTile,
      worldSeed: sim.worldSeed,
      worldGenConfig: sim.worldGenConfig,
    },
    centerWx,
    centerWy,
  );
  assert.equal(guideEval.valid, true);

  // Housing assignment with requireLight: true fails until a light source is placed inside
  const assignUnlit = assignNpcHouseAtWorldPoint(sim, sim.shadowNpc!.id, centerWx, centerWy);
  assert.equal(assignUnlit.ok, false);
  assert.ok(assignUnlit.statusText.toLowerCase().includes('luz'));

  // Place torch inside house
  sim.structuresByTile.set(tileKey(baseTx + 1, baseTy + 1), {
    id: 'house_torch',
    kind: 'torch',
    tx: baseTx + 1,
    ty: baseTy + 1,
    x: (baseTx + 1.5) * TILE_SIZE,
    y: (baseTy + 1.5) * TILE_SIZE,
    hp: 40,
    maxHp: 40,
    hitFlash: 0,
    blocksMovement: false,
    lightRadius: 72,
  });

  const assignLit = assignNpcHouseAtWorldPoint(sim, sim.shadowNpc!.id, centerWx, centerWy);
  assert.equal(assignLit.ok, true);
  assert.equal(sim.shadowNpc!.zone, 'surface');
  assert.ok(sim.shadowNpc!.homeBounds);

  const snap = getHudSnapshot(sim);
  assert.ok(snap.knownNpcs.some((n) => n.id === sim.shadowNpc!.id && n.hasHome));
});

test('world configurator seed parsing, custom WorldGenConfig, and serialization round-trip work', () => {
  const randSeed = createRandomWorldSeed();
  assert.ok(randSeed >= 100000);
  assert.equal(parseSeedInput('123456'), 123456);
  assert.equal(parseSeedInput('Pradera'), parseSeedInput('Pradera'));

  const cfg = normalizeWorldGenConfig({
    ...DEFAULT_WORLD_GEN_CONFIG,
    enabledBiomes: ['dawn_meadow', 'frost_pine'],
    biomeScale: 1.5,
    waterLevel: 0.5,
    treeDensity: 0.25,
    mineRichness: 2,
    primordialStonesEnabled: false,
    petrifiedNpcsEnabled: false,
  });

  const profiles = createDefaultProfilesState();
  const nextProfiles = addWorldProfile(profiles, 'Mundo Polar', 888999, cfg, 'Personalizado');
  assert.equal(nextProfiles.worlds.length, 2);
  const created = nextProfiles.worlds[1];
  assert.equal(created.seed, 888999);
  assert.equal(created.worldGenConfig.primordialStonesEnabled, false);

  const sim = createSimulation(null, created.seed, created.worldGenConfig);
  assert.equal(sim.worldGenConfig.biomeScale, 1.5);
  assert.equal(sim.worldGenConfig.primordialStonesEnabled, false);
  assert.equal(sim.npcs[0]?.petrified, false, 'petrifiedNpcsEnabled: false should spawn guide unpetrified');

  const raw = serializeSurvivalData(sim);
  const reloaded = createSimulation(raw, created.seed);
  assert.equal(reloaded.worldGenConfig.biomeScale, 1.5);
  assert.equal(reloaded.worldGenConfig.mineRichness, 2);
  assert.equal(reloaded.worldGenConfig.primordialStonesEnabled, false);
});
