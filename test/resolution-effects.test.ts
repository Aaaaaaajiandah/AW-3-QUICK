import assert from 'node:assert/strict';
import test from 'node:test';
import { resolutionEffects } from '../src/game/resolution-effects.ts';

const round = {
  id: 1, completedDays: 0, resolutionAudio: { march: 0, tank: 0, aircraft: 0, ship: 0, battle: 0 },
  movements: [], battleSites: [],
} satisfies Parameters<typeof resolutionEffects>[1];

test('unit sounds play once per type and include visible movement', () => {
  const effects = resolutionEffects(round, {
    ...round,
    completedDays: 1,
    resolutionAudio: { ...round.resolutionAudio, tank: 1, ship: 1 },
    movements: [
      { from: 'SGP', to: 'MYS', unit: 'soldiers', yours: false },
      { from: 'SGP', to: 'MYS', unit: 'tanks', yours: true },
      { from: 'SGP', to: 'MYS', unit: 'fighter', yours: true },
      { from: 'SGP', to: 'MYS', unit: 'ac130', yours: true },
      { from: 'SGP', to: 'MYS', unit: 'railgunBattleship', yours: true },
    ],
  });
  assert.deepEqual(effects?.audio, ['march', 'tank', 'aircraft', 'ship']);
  assert.equal(effects?.battle, false);
});

test('a day skip keeps the most recent new battle and ignores old and duplicate snapshots', () => {
  const site = { at: 'MYS', kind: 'naval', day: 2 } as const;
  const next = { ...round, completedDays: 3, resolutionAudio: { ...round.resolutionAudio, battle: 2 }, battleSites: [site] };
  assert.deepEqual(resolutionEffects(round, next), { audio: [], battle: true, battleDelay: 0, sites: [site] });
  assert.deepEqual(resolutionEffects(next, { ...next, completedDays: 4 }), { audio: [], battle: false, battleDelay: 0, sites: [] });
  assert.equal(resolutionEffects(next, next), null);
  assert.equal(resolutionEffects(null, next), null);
  assert.equal(resolutionEffects(round, { ...next, id: 2 }), null);
});
