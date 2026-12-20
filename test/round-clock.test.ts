import assert from 'node:assert/strict';
import test from 'node:test';
import { projectedActiveTime } from '../src/game/lobby.ts';

test('active time advances while running and remains fixed during pause, lobby and final standings', () => {
  const running = { phase: 'running', activeMs: 45_000, durationDays: 3, dayMs: 60_000 } as const;
  assert.equal(projectedActiveTime(running, 10_000), 55_000);
  assert.equal(projectedActiveTime(running, -500), 45_000);
  assert.equal(projectedActiveTime(running, 1_000_000), 180_000);
  assert.equal(projectedActiveTime({ ...running, phase: 'paused' }, 60_000), 45_000);
  assert.equal(projectedActiveTime({ ...running, phase: 'ended' }, 60_000), 45_000);
  assert.equal(projectedActiveTime({ ...running, phase: 'lobby', activeMs: 0 }, 60_000), 0);
});
