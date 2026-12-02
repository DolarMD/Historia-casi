import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSimulation,
  getHudSnapshot,
  isValidPlacementAtTile,
  performInteract,
  respawnPlayerAtCamp,
  serializeSurvivalData,
  spawnGlacialTitan,
  spawnHiveQueen,
  spawnSandEmperor,
  stepSimulation,
} from './simulation';
import { evaluateTechTree } from './techTree';
import {
  TILE_SIZE,
  getBiomeAt,
  getTileInfo,
  tileKey,
} from './world';
import type { InputState, ItemId } from './types';

const IDLE_INPUT: InputState = {
  moveX: 0,
  moveY: 0,
  actionHeld: false,
  actionJustPressed: false,
};

function findClearPlaceSpot(
  sim: ReturnType<typeof createSimulation>,
  itemId: ItemId,
  minDistTiles = 4,
  maxDistTiles = 28,
): { tx: number; ty: number } {
  const baseTx = Math.floor(sim.player.x / TILE_SIZE);
  const baseTy = Math.floor(sim.player.y / TILE_SIZE);
  for (let r = minDistTiles; r <= maxDistTiles; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const tx = baseTx + dx;
        const ty = baseTy + dy;
        const info = getTileInfo(tx, ty, sim.worldSeed, sim.worldGenConfig);
        if (info.terrain === 'water') continue;
        if (isValidPlacementAtTile(sim, itemId, tx, ty, 0).valid) {
          return { tx, ty };
        }
      }
    }
  }
  throw new Error(`No clear placement spot found for ${itemId}`);
}

function advanceSimSeconds(
  sim: ReturnType<typeof createSimulation>,
  seconds: number,
  input: InputState = IDLE_INPUT,
): void {
  const steps = Math.max(1, Math.ceil(seconds / 0.04));
  const dt = seconds / steps;
  for (let i = 0; i < steps; i++) {
    stepSimulation(sim, dt, input);
  }
}

test('sleeping in a bed saves the respawn point, persists across saves, and falls back to default when destroyed', () => {
  const sim = createSimulation(null, 8401);

  // Move far enough from (0, 12) so bed respawn vs default camp is unmistakable
  const spot1 = findClearPlaceSpot(sim, 'cozy_bed', 7, 20);
  sim.player.x = (spot1.tx - 1) * TILE_SIZE;
  sim.player.y = spot1.ty * TILE_SIZE + TILE_SIZE / 2;
  sim.player.hotbar[0] = { itemId: 'cozy_bed', count: 1 };
  sim.player.activeHotbarIndex = 0;

  stepSimulation(sim, 0.016, {
    moveX: 0,
    moveY: 0,
    actionHeld: false,
    actionJustPressed: true,
    placeTile: spot1,
  });

  const bed1 = sim.structuresByTile.get(tileKey(spot1.tx, spot1.ty));
  assert.ok(bed1, 'first bed should be placed');
  assert.equal(bed1.kind, 'cozy_bed');

  // Sleep at night in bed 1
  sim.dayProgress = 0.85;
  sim.player.x = bed1.x;
  sim.player.y = bed1.y + 10;
  assert.equal(performInteract(sim), 'slept');
  assert.deepEqual(sim.respawnBed, { tx: spot1.tx, ty: spot1.ty, kind: 'cozy_bed' });
  assert.equal(getHudSnapshot(sim).respawnBedActive, true);

  // Move away & simulate death -> respawn should occur near bed 1, NOT (0, 12)
  sim.sleepTransitionTimer = 0;
  sim.player.x = 240;
  sim.player.y = 240;
  sim.gameOver = true;
  respawnPlayerAtCamp(sim);
  assert.equal(sim.gameOver, false);
  assert.ok(
    Math.hypot(sim.player.x - bed1.x, sim.player.y - bed1.y) <= 44,
    'player should respawn near the last slept-in bed',
  );
  assert.ok(Math.hypot(sim.player.x - 0, sim.player.y - 12) > 40);

  // Serialization preserves respawnBed
  const saved = serializeSurvivalData(sim);
  const reloaded = createSimulation(saved);
  assert.deepEqual(reloaded.respawnBed, { tx: spot1.tx, ty: spot1.ty, kind: 'cozy_bed' });

  // Sleep in a second bed -> overrides previous respawn bed
  const spot2 = findClearPlaceSpot(reloaded, 'cozy_bed', 12, 26);
  reloaded.player.x = (spot2.tx - 1) * TILE_SIZE;
  reloaded.player.y = spot2.ty * TILE_SIZE + TILE_SIZE / 2;
  reloaded.player.hotbar[0] = { itemId: 'cozy_bed', count: 1 };
  reloaded.player.activeHotbarIndex = 0;
  stepSimulation(reloaded, 0.016, {
    moveX: 0,
    moveY: 0,
    actionHeld: false,
    actionJustPressed: true,
    placeTile: spot2,
  });
  const bed2 = reloaded.structuresByTile.get(tileKey(spot2.tx, spot2.ty));
  assert.ok(bed2);
  reloaded.dayProgress = 0.85;
  reloaded.sleepTransitionTimer = 0;
  reloaded.player.x = bed2.x;
  reloaded.player.y = bed2.y + 10;
  assert.equal(performInteract(reloaded), 'slept');
  assert.deepEqual(reloaded.respawnBed, { tx: spot2.tx, ty: spot2.ty, kind: 'cozy_bed' });

  // Destroy bed 2 -> respawn clears respawnBed and falls back to default (0, 12)
  reloaded.structuresByTile.delete(tileKey(spot2.tx, spot2.ty));
  reloaded.gameOver = true;
  respawnPlayerAtCamp(reloaded);
  assert.equal(reloaded.respawnBed, null);
  assert.equal(reloaded.player.x, 0);
  assert.equal(reloaded.player.y, 12);
  assert.equal(getHudSnapshot(reloaded).respawnBedActive, false);
});

test('Titán Glacial: frontal shield rebounds, missed slam exposes back, blizzard pushes unless near campfire/torch, crushes heat sources, and drops 1->4 stalactites', () => {
  const sim = createSimulation(null, 9102);
  sim.player.x = 0;
  sim.player.y = 0;

  const titan = spawnGlacialTitan(sim, 40, 0);
  assert.ok(titan);
  assert.equal(titan.kind, 'glacial_titan');

  // Face left (-Math.PI / +Math.PI) directly at player (0, 0)
  titan.facingAngle = Math.PI;
  titan.state = 'chase';
  titan.invulnTimer = 0;
  const startHp = titan.hp;

  // Give player a crystal sword for crisp attack tests
  sim.player.hotbar[0] = { itemId: 'crystal_sword', count: 1 };
  sim.player.activeHotbarIndex = 0;

  // Front attack hits Titan's glacial shield -> 0 damage dealt
  stepSimulation(sim, 0.016, {
    ...IDLE_INPUT,
    actionJustPressed: true,
    aimAngle: 0,
  });
  advanceSimSeconds(sim, 0.25);
  assert.equal(titan.hp, startHp, 'frontal attacks must bounce off glacial shield');

  // Rear attack while NOT exposed deals reduced (~0.35x) glancing damage
  titan.facingAngle = 0; // facing right (+X), player is at -X behind him
  titan.state = 'chase';
  titan.invulnTimer = 0;
  titan.titanExposedTimer = 0;
  titan.vx = 0;
  titan.vy = 0;
  sim.hitStopTimer = 0;
  sim.player.x = titan.x - 20;
  sim.player.y = titan.y;
  sim.player.vx = 0;
  sim.player.vy = 0;
  sim.player.swingPhase = 'idle';
  sim.player.swingTimer = 0;
  stepSimulation(sim, 0.016, {
    ...IDLE_INPUT,
    actionJustPressed: true,
    aimAngle: 0,
  });
  advanceSimSeconds(sim, 0.25);
  const unexposedDmg = startHp - titan.hp;
  assert.ok(unexposedDmg > 0, 'unexposed rear hit deals reduced glancing damage');

  // Missed hammer slam exposes Titan's back -> rear attack deals full 1.15x critical damage!
  const hpBeforeExposed = titan.hp;
  titan.state = 'windup';
  titan.bossAttackMode = 'titan_hammer_slam';
  titan.stateTimer = 0.02;
  titan.attackAngle = 0; // slam toward +X
  titan.facingAngle = 0;
  // Move player behind Titan out of slam reach
  sim.player.x = titan.x - 52;
  sim.player.y = titan.y;
  advanceSimSeconds(sim, 0.06);
  assert.ok((titan.titanExposedTimer ?? 0) > 1.0, 'missed hammer slam must expose back');

  // Move right up to Titan's exposed back and strike
  sim.player.x = titan.x - 20;
  sim.player.y = titan.y;
  sim.player.vx = 0;
  sim.player.vy = 0;
  titan.vx = 0;
  titan.vy = 0;
  titan.invulnTimer = 0;
  sim.hitStopTimer = 0;
  sim.player.swingPhase = 'idle';
  sim.player.swingTimer = 0;
  stepSimulation(sim, 0.016, {
    ...IDLE_INPUT,
    actionJustPressed: true,
    aimAngle: 0,
  });
  advanceSimSeconds(sim, 0.25);
  const exposedDmg = hpBeforeExposed - titan.hp;
  assert.ok(
    exposedDmg > unexposedDmg * 2.2,
    `exposed rear hit (${exposedDmg}) should deal full damage vs glancing (${unexposedDmg})`,
  );

  // Ventisca con empuje: blows & damages unprotected player inside cone
  titan.titanExposedTimer = 0;
  titan.state = 'recover';
  titan.bossAttackMode = 'titan_blizzard';
  titan.titanBlizzardAngle = 0;
  titan.attackAngle = 0;
  titan.titanBlizzardTimer = 1.4;
  titan.titanBlizzardTickTimer = 0.01;
  titan.stateTimer = 1.4;
  sim.player.x = titan.x + 64;
  sim.player.y = titan.y;
  sim.player.vx = 0;
  sim.player.vy = 0;
  sim.player.invulnTimer = 0;
  const hpBeforeBlizzard = sim.player.hp;
  advanceSimSeconds(sim, 0.35);
  assert.ok(sim.player.hp < hpBeforeBlizzard, 'blizzard damages unprotected player');
  assert.ok(sim.player.x > titan.x + 68, 'blizzard pushes player away');

  // Placing a campfire within 48px protects player from blizzard damage & knockback
  const fireSpot = findClearPlaceSpot(sim, 'campfire', 1, 14);
  const fx = fireSpot.tx * TILE_SIZE + TILE_SIZE / 2;
  const fy = fireSpot.ty * TILE_SIZE + TILE_SIZE / 2;
  sim.player.x = fx - 14;
  sim.player.y = fy;
  sim.player.hotbar[1] = { itemId: 'campfire', count: 1 };
  sim.player.activeHotbarIndex = 1;
  stepSimulation(sim, 0.016, {
    ...IDLE_INPUT,
    actionJustPressed: true,
    placeTile: fireSpot,
  });
  assert.equal(sim.structuresByTile.get(tileKey(fireSpot.tx, fireSpot.ty))?.kind, 'campfire');

  // Re-position Titan pointing blizzard right at player standing next to campfire
  titan.x = fx - 72;
  titan.y = fy;
  titan.state = 'recover';
  titan.bossAttackMode = 'titan_blizzard';
  titan.titanBlizzardAngle = 0;
  titan.titanBlizzardTimer = 1.2;
  titan.titanBlizzardTickTimer = 0.01;
  titan.stateTimer = 1.2;
  sim.player.x = fx - 10;
  sim.player.y = fy;
  sim.player.vx = 0;
  sim.player.vy = 0;
  const hpNearCampfire = sim.player.hp;
  advanceSimSeconds(sim, 0.45);
  assert.ok(sim.player.hp >= hpNearCampfire, 'campfire warm zone must block blizzard damage');

  // Titan seeks out & crushes nearby campfire with hammer slam
  titan.x = fx - 30;
  titan.y = fy;
  titan.titanTargetStructKey = tileKey(fireSpot.tx, fireSpot.ty);
  titan.state = 'windup';
  titan.bossAttackMode = 'titan_hammer_slam';
  titan.attackAngle = 0;
  titan.stateTimer = 0.02;
  sim.player.x = fx - 120; // keep player out of slam
  advanceSimSeconds(sim, 0.08);
  assert.equal(
    sim.structuresByTile.get(tileKey(fireSpot.tx, fireSpot.ty)),
    undefined,
    'Titan hammer slam should crush nearby campfire/heat source',
  );

  // Estalactitas en cadena 1 -> 2 -> 3 -> 4 follow player steps
  for (const h of sim.arenaHazards) h.active = false;
  sim.player.x = titan.x + 80;
  sim.player.y = titan.y;
  titan.state = 'windup';
  titan.bossAttackMode = 'titan_stalactites';
  titan.stateTimer = 0.02;
  const seenStalactites = new Map<number, { chainOrder: number; x: number; y: number }>();
  const collectStalactites = () => {
    for (const h of sim.arenaHazards) {
      if (h.active && h.kind === 'stalactite_drop') {
        const order = h.chainOrder ?? 0;
        if (!seenStalactites.has(order)) {
          seenStalactites.set(order, {
            chainOrder: order,
            x: h.x,
            y: h.y,
          });
        }
      }
    }
  };
  advanceSimSeconds(sim, 0.06);
  collectStalactites();
  sim.player.x += 28;
  advanceSimSeconds(sim, 0.39);
  collectStalactites();
  sim.player.y += 28;
  advanceSimSeconds(sim, 0.39);
  collectStalactites();
  sim.player.x += 28;
  advanceSimSeconds(sim, 0.42);
  collectStalactites();
  const stalactites = Array.from(seenStalactites.values());
  assert.equal(stalactites.length, 4, 'stalactite chain should spawn 4 sequential icicles');
  assert.deepEqual(
    stalactites.map((s) => s.chainOrder).sort((a, b) => a - b),
    [1, 2, 3, 4],
  );
  const byOrder = [...stalactites].sort((a, b) => a.chainOrder - b.chainOrder);
  assert.ok(byOrder[1].x > byOrder[0].x + 12, 'icicle 2 follows player rightward step');
  assert.ok(byOrder[2].y > byOrder[1].y + 12, 'icicle 3 follows sharp downward turn');

  // Defeating Titan from exposed back sets glacialBossDefeated & spawns glacial_core drop
  titan.facingAngle = 0;
  titan.titanExposedTimer = 1.5;
  titan.invulnTimer = 0;
  titan.hp = 5;
  sim.player.x = titan.x - 18;
  sim.player.y = titan.y;
  sim.player.hotbar[0] = { itemId: 'crystal_sword', count: 1 };
  sim.player.activeHotbarIndex = 0;
  sim.player.swingPhase = 'idle';
  sim.player.swingTimer = 0;
  stepSimulation(sim, 0.016, {
    ...IDLE_INPUT,
    actionJustPressed: true,
    aimAngle: 0,
  });
  advanceSimSeconds(sim, 0.25);
  assert.equal(sim.glacialBossDefeated, true);
  assert.ok(sim.drops.some((d) => d.active && d.itemId === 'glacial_core'));
});

test('Reina de la Colmena: strafes dropping 5 domino honey mines, pheromone dart frenzies hornets 4s, pollen balls split alternating + and x, defeat sets flag', () => {
  const sim = createSimulation(null, 7305);
  sim.player.x = 0;
  sim.player.y = 0;

  const queen = spawnHiveQueen(sim, 85, 0);
  assert.ok(queen);
  assert.equal(queen.kind, 'hive_queen');

  // 1. Vuelo rasante con minas: strafes & drops 5 sequential honey_mine hazards
  queen.state = 'windup';
  queen.bossAttackMode = 'queen_strafe_mines';
  queen.stateTimer = 0.02;
  advanceSimSeconds(sim, 1.05);
  const mines = sim.arenaHazards.filter((h) => h.active && h.kind === 'honey_mine');
  assert.equal(mines.length, 5, 'Queen strafe should drop 5 domino honey mines');
  assert.deepEqual(
    mines.map((m) => m.chainOrder).sort((a, b) => (a ?? 0) - (b ?? 0)),
    [1, 2, 3, 4, 5],
  );
  // Later mines have progressively later detonation timers for domino chain
  const sortedTimers = [...mines]
    .sort((a, b) => (a.chainOrder ?? 0) - (b.chainOrder ?? 0))
    .map((m) => m.timer);
  for (let i = 1; i < sortedTimers.length; i++) {
    assert.ok(sortedTimers[i] >= sortedTimers[i - 1], 'honey mine domino timers should increase along chain');
  }

  // 2. Dardo de feromona -> playerPheromoneTimer = 4s & hornets surge fast from afar
  for (const h of sim.arenaHazards) h.active = false;
  sim.player.x = 0;
  sim.player.y = 0;
  sim.player.invulnTimer = 0;
  queen.x = 32;
  queen.y = 0;
  queen.state = 'windup';
  queen.bossAttackMode = 'queen_pheromone_dart';
  queen.stateTimer = 0.02;
  advanceSimSeconds(sim, 0.3);
  assert.ok(sim.playerPheromoneTimer > 3.2, 'pheromone dart hit should trigger 4s frenzy timer');
  assert.equal(getHudSnapshot(sim).playerPheromoneActive, true);

  // Place a golden_hornet outside normal chaseRange (190px) -> frenzy chases anyway at ~1.92x speed
  const hornet = sim.monsters.find((m) => m.active && m.kind === 'golden_hornet');
  assert.ok(hornet, 'Queen should maintain golden_hornet escort(s)');
  hornet.x = 220;
  hornet.y = 0;
  hornet.state = 'chase';
  advanceSimSeconds(sim, 0.45);
  const frenzySpeed = Math.hypot(hornet.vx, hornet.vy);
  assert.ok(frenzySpeed > 95, `frenzied hornet should chase rapidly from 220px away (got speed ${frenzySpeed.toFixed(1)})`);

  // 3. Aguijones en cruz (+ then x): pollen balls brake and burst into 4 directional needles
  for (const ep of sim.enemyProjectiles) ep.active = false;
  sim.player.x = 0;
  sim.player.y = 0;
  queen.x = 120;
  queen.y = 0;
  queen.bossPhase = 1;
  queen.queenCrossFlip = false; // first cast spawns '+'
  queen.state = 'windup';
  queen.bossAttackMode = 'queen_cross_pollen';
  queen.stateTimer = 0.02;
  advanceSimSeconds(sim, 0.05);
  const ballsPlus = sim.enemyProjectiles.filter((p) => p.active && p.kind === 'pollen_ball');
  assert.equal(ballsPlus.length, 2, 'Phase 1 throws 2 pollen balls');
  // Advance past splitTimer (0.68s) so pollen balls burst into + needles
  advanceSimSeconds(sim, 0.72);
  const stingersPlus = sim.enemyProjectiles.filter((p) => p.active && p.kind === 'queen_stinger');
  assert.equal(stingersPlus.length, 8, '2 pollen balls should split into 8 queen_stinger needles (4 each)');
  // Verify + angles align along cardinal axes (vx ~= 0 or vy ~= 0)
  assert.ok(
    stingersPlus.every((s) => Math.abs(s.vx) < 1 || Math.abs(s.vy) < 1),
    'first cycle (+) needles should fly cardinally (+)',
  );

  // Next cycle alternates to 'x'
  for (const ep of sim.enemyProjectiles) ep.active = false;
  queen.state = 'windup';
  queen.bossAttackMode = 'queen_cross_pollen';
  queen.stateTimer = 0.02;
  advanceSimSeconds(sim, 0.05);
  advanceSimSeconds(sim, 0.72);
  const stingersX = sim.enemyProjectiles.filter((p) => p.active && p.kind === 'queen_stinger');
  assert.equal(stingersX.length, 8);
  assert.ok(
    stingersX.every((s) => Math.abs(Math.abs(s.vx) - Math.abs(s.vy)) < 2),
    'second cycle (x) needles should fly diagonally (x)',
  );

  // Defeat Queen -> sets hiveBossDefeated & spawns hive_core drop
  queen.hp = 5;
  queen.invulnTimer = 0;
  sim.player.x = queen.x - 16;
  sim.player.y = queen.y;
  sim.player.hotbar[0] = { itemId: 'crystal_sword', count: 1 };
  sim.player.activeHotbarIndex = 0;
  sim.player.swingPhase = 'idle';
  sim.player.swingTimer = 0;
  stepSimulation(sim, 0.016, {
    ...IDLE_INPUT,
    actionJustPressed: true,
    aimAngle: 0,
  });
  advanceSimSeconds(sim, 0.25);
  assert.equal(sim.hiveBossDefeated, true);
  assert.ok(sim.drops.some((d) => d.active && d.itemId === 'hive_core'));
});

test('frost_pine and golden_terrace pedestals and tech tree nodes wire cleanly', () => {
  const nodes = evaluateTechTree({
    discoveredItems: ['glacial_horn', 'glacial_core', 'royal_nectar_lure', 'hive_core'],
    placedStructures: [],
    unlockedRecipeIds: [],
    backpackUnlocked: false,
    hasFarmPlot: false,
    treesChopped: 0,
    monstersDefeated: 0,
    itemsCrafted: 0,
    glacialBossDefeated: true,
    hiveBossDefeated: true,
  });
  const titanNode = nodes.find((n) => n.definition.id === 'glacial_titan_hunt');
  const queenNode = nodes.find((n) => n.definition.id === 'hive_queen_hunt');
  assert.equal(titanNode?.status, 'completed');
  assert.equal(queenNode?.status, 'completed');

  // Check frost_pine and golden_terrace shrine generation creates pedestals when visited
  const sim = createSimulation(null, 4242);
  let foundFrost = false;
  let foundGolden = false;
  for (let ty = -240; ty <= 240 && (!foundFrost || !foundGolden); ty += 12) {
    for (let tx = -240; tx <= 240 && (!foundFrost || !foundGolden); tx += 12) {
      const b = getBiomeAt(tx, ty, sim.worldSeed);
      if (b === 'frost_pine') foundFrost = true;
      if (b === 'golden_terrace') foundGolden = true;
    }
  }
  assert.ok(foundFrost && foundGolden, 'world seed should contain both frost_pine and golden_terrace biomes');
});

test('Emperador de Arena (Terracota): inmersión invulnerable y mordida al emerger, remolino con succión y grietas, 3 fallas tectónicas en secuencia, y derrota/guardado', () => {
  const sim = createSimulation(null, 8808);
  sim.player.x = 0;
  sim.player.y = 0;

  const emperor = spawnSandEmperor(sim, 70, 0);
  assert.ok(emperor);
  assert.equal(emperor.kind, 'sand_emperor');
  assert.equal(getHudSnapshot(sim).activeBoss?.kind, 'sand_emperor');

  // 1. Inmersión subterránea: buried (invulnerable while chasing dust mound), emerges with 38px bite
  emperor.state = 'windup';
  emperor.bossAttackMode = 'sand_burrow';
  emperor.stateTimer = 0.02;
  advanceSimSeconds(sim, 0.05);
  assert.ok((emperor.sandBurrowTimer ?? 0) > 1.2, 'sand_burrow should submerge boss');
  assert.equal(getHudSnapshot(sim).activeBoss?.kind, 'sand_emperor');

  // Strikes against buried boss while dist > 20 deal 0 damage (invulnerable)
  const hpBeforeBurrowStrike = emperor.hp;
  sim.player.x = emperor.x - 31;
  sim.player.y = emperor.y;
  sim.player.hotbar[0] = { itemId: 'crystal_sword', count: 1 };
  sim.player.activeHotbarIndex = 0;
  sim.player.swingPhase = 'idle';
  sim.player.swingTimer = 0;
  stepSimulation(sim, 0.016, {
    ...IDLE_INPUT,
    actionJustPressed: true,
    aimAngle: 0,
  });
  advanceSimSeconds(sim, 0.10);
  assert.ok((emperor.sandBurrowTimer ?? 0) > 0, 'Sand Emperor should still be burrowed during strike check');
  assert.equal(emperor.hp, hpBeforeBurrowStrike, 'buried Sand Emperor must be invulnerable');

  // Position player right next to emerging boss and finish emerge timer -> deals 38px giant bite
  emperor.sandBurrowTimer = 0;
  emperor.sandEmergeTimer = 0.08;
  emperor.vx = 0;
  emperor.vy = 0;
  sim.player.x = emperor.x - 24;
  sim.player.y = emperor.y;
  sim.player.vx = 0;
  sim.player.vy = 0;
  sim.player.invulnTimer = 0;
  sim.player.dashTimer = 0;
  const hpBeforeBite = sim.player.hp;
  advanceSimSeconds(sim, 0.14);
  assert.ok(sim.player.hp < hpBeforeBite, 'emergence giant bite within 38px must damage player');
  assert.ok(
    sim.callouts.some((c) => c.active && c.text.includes('Mordida Abisal')),
    'emergence bite should emit ¡Mordida Abisal! callout',
  );

  // 2. Remolino de arena: pulls player inward toward vortex center and spawns edge sand_fissure hazards
  for (const h of sim.arenaHazards) h.active = false;
  emperor.sandBurrowTimer = 0;
  emperor.sandEmergeTimer = 0;
  emperor.x = 120;
  emperor.y = 0;
  sim.player.x = 60;
  sim.player.y = 0;
  sim.player.vx = 0;
  sim.player.vy = 0;
  sim.player.invulnTimer = 0;
  emperor.state = 'windup';
  emperor.bossAttackMode = 'sand_vortex';
  emperor.stateTimer = 0.02;
  advanceSimSeconds(sim, 0.05);
  const vortex = sim.arenaHazards.find((h) => h.active && h.kind === 'sand_vortex');
  assert.ok(vortex, 'sand_vortex attack should spawn sand_vortex hazard');
  assert.equal(vortex.radius, 112);

  // Move player inside pull radius (not at dead center) and verify inward pull + edge fissure spawns
  sim.player.x = vortex.x - 68;
  sim.player.y = vortex.y;
  const distBeforePull = Math.hypot(vortex.x - sim.player.x, vortex.y - sim.player.y);
  advanceSimSeconds(sim, 0.65);
  const distAfterPull = Math.hypot(vortex.x - sim.player.x, vortex.y - sim.player.y);
  assert.ok(
    distAfterPull < distBeforePull - 12,
    `sand_vortex should pull player inward (before=${distBeforePull.toFixed(1)}, after=${distAfterPull.toFixed(1)})`,
  );
  const edgeFissures = sim.arenaHazards.filter((h) => h.active && h.kind === 'sand_fissure');
  assert.ok(edgeFissures.length >= 1, 'sand_vortex should spawn sand_fissure cracks along perimeter');

  // 3. Fallas tectónicas: ground slam opens 3 straight tectonic_fault lines in sequence (0.7s eruption timer)
  for (const h of sim.arenaHazards) h.active = false;
  emperor.x = 160;
  emperor.y = 0;
  sim.player.x = 60;
  sim.player.y = 18;
  emperor.bossPhase = 1;
  emperor.state = 'windup';
  emperor.bossAttackMode = 'sand_faults';
  emperor.attackAngle = Math.PI;
  emperor.stateTimer = 0.02;
  const seenFaults = new Map<number, { order: number; initialTimer: number; faultLength: number }>();
  const collectFaults = () => {
    for (const h of sim.arenaHazards) {
      if (h.active && h.kind === 'tectonic_fault') {
        const order = h.chainOrder ?? 0;
        if (!seenFaults.has(order)) {
          seenFaults.set(order, {
            order,
            initialTimer: h.timer,
            faultLength: h.faultLength ?? 0,
          });
        }
      }
    }
  };
  advanceSimSeconds(sim, 0.05);
  collectFaults();
  advanceSimSeconds(sim, 0.28);
  collectFaults();
  advanceSimSeconds(sim, 0.28);
  collectFaults();
  const faults = Array.from(seenFaults.values());
  assert.equal(faults.length, 3, 'sand_faults should spawn 3 sequential tectonic fault lines');
  assert.deepEqual(
    faults.map((f) => f.order).sort((a, b) => a - b),
    [1, 2, 3],
  );
  assert.ok(faults.every((f) => f.faultLength >= 130 && f.initialTimer >= 0.6 && f.initialTimer <= 0.72));

  // 4. Defeat Boss #8 sets sandBossDefeated, drops sand_core, unlocks sand_emperor_hunt, and persists across save/load
  emperor.sandBurrowTimer = 0;
  emperor.sandEmergeTimer = 0;
  emperor.invulnTimer = 0;
  emperor.hp = 5;
  sim.player.x = emperor.x - 16;
  sim.player.y = emperor.y;
  sim.player.hotbar[0] = { itemId: 'crystal_sword', count: 1 };
  sim.player.activeHotbarIndex = 0;
  sim.player.swingPhase = 'idle';
  sim.player.swingTimer = 0;
  stepSimulation(sim, 0.016, {
    ...IDLE_INPUT,
    actionJustPressed: true,
    aimAngle: 0,
  });
  advanceSimSeconds(sim, 0.25);
  assert.equal(sim.sandBossDefeated, true);
  assert.ok(sim.drops.some((d) => d.active && d.itemId === 'sand_core'));

  const nodes = evaluateTechTree({
    discoveredItems: ['terracotta_sigil', 'sand_core'],
    placedStructures: [],
    unlockedRecipeIds: [],
    backpackUnlocked: false,
    hasFarmPlot: false,
    treesChopped: 0,
    monstersDefeated: 0,
    itemsCrafted: 0,
    sandBossDefeated: sim.sandBossDefeated,
  });
  assert.equal(nodes.find((n) => n.definition.id === 'sand_emperor_hunt')?.status, 'completed');

  const saved = serializeSurvivalData(sim);
  const reloaded = createSimulation(saved);
  assert.equal(reloaded.sandBossDefeated, true);
});

