import assert from 'node:assert/strict';
import test from 'node:test';
import { countries, neighbors, type CountryId } from '../src/game/board.ts';
import { advanceDay, availableArmies, cancelOrder, dailyIncome, purchase, queueMove, startMatch } from '../src/game/rules.ts';

test('all prototype countries can start and reach the rest of the board', () => {
  for (const { id } of countries) {
    const match = startMatch(id);
    assert.equal(match.treasury, 5_000_000_000);
    assert.equal(match.territories[id].soldiers, 1);
    assert.equal(dailyIncome(match), 500_000_000);
  }

  const reached = new Set<CountryId>(['SGP']);
  for (const country of reached) {
    for (const { id } of neighbors(country)) reached.add(id);
  }
  assert.equal(reached.size, countries.length);
});

test('one industrial complex doubles a country’s payout and can be bought only once', () => {
  const opening = startMatch('JPN');
  const equipped = purchase(opening, 'JPN', 'industry');
  assert.equal(equipped.treasury, 3_000_000_000);
  assert.equal(dailyIncome(equipped), 1_000_000_000);
  assert.throws(() => purchase(equipped, 'JPN', 'industry'), /already has a complex/);
  assert.throws(() => purchase(equipped, 'KOR', 'industry'), /country you control/);
  assert.equal(advanceDay(equipped).treasury, 4_000_000_000);
  assert.equal(opening.treasury, 5_000_000_000);
  assert.equal(opening.territories.JPN.industry, false);
});

test('a queued army is reserved, can be released, and claims territory before payout', () => {
  const opening = startMatch('SGP');
  assert.throws(() => queueMove(opening, 'SGP', 'JPN', 'soldiers'), /linked destination/);
  const queued = queueMove(opening, 'SGP', 'MYS', 'soldiers');
  assert.equal(availableArmies(queued, 'SGP', 'soldiers'), 0);
  assert.throws(() => queueMove(queued, 'SGP', 'IDN', 'soldiers'), /no available army/);
  assert.equal(availableArmies(cancelOrder(queued, 1), 'SGP', 'soldiers'), 1);

  const resolved = advanceDay(queued);
  assert.equal(resolved.day, 2);
  assert.deepEqual(resolved.orders, []);
  assert.equal(resolved.territories.SGP.soldiers, 0);
  assert.equal(resolved.territories.MYS.soldiers, 1);
  assert.equal(resolved.territories.MYS.owned, true);
  assert.equal(resolved.treasury, 6_000_000_000);
  assert.equal(queued.orders.length, 1);
});
