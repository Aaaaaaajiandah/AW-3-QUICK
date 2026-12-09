import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assetPins, visibleAssets } from '../src/client/map-assets.ts';
import { findCountries, hasCountry, mapCountries, neighbors, type CountryId } from '../src/game/board.ts';
import { railgunTargets } from '../src/game/railgun.ts';
import { advanceDay, dailyIncome, queueMove, startMatch } from '../src/game/rules.ts';

test('World matches the approved roster and provides a connected playable route for every entry', () => {
  const plan = readFileSync(new URL('../plan/GAME_DESIGN.md', import.meta.url), 'utf8');
  const baseline = [...plan.matchAll(/^\| [A-Z]–[A-Z] \| (.+) \|$/gm)].flatMap(([, names]) => names.split(', '));
  assert.equal(baseline.length, 195);
  const names = baseline.map(name => name === 'Vatican City (Holy See)' ? 'Vatican City' : name);
  names.push('Cook Islands', 'Niue', 'Kosovo', 'Taiwan', 'Western Sahara');
  const countries = mapCountries('world');
  assert.deepEqual(new Set(countries.map(country => country.name)), new Set(names));
  assert.equal(countries.length, 200);

  const reached = new Set<CountryId>(['SGP']);
  for (const id of reached) for (const link of neighbors(id, 'world')) reached.add(link.id);
  assert.equal(reached.size, 200);
  for (const { id, at } of countries) {
    assert.ok(Math.abs(at[0]) <= 180 && Math.abs(at[1]) <= 90, `${id} map anchor`);
    const match = startMatch(id, 'world');
    const routes = neighbors(id, 'world');
    assert.equal(routes.length, new Set(routes.map(route => route.id)).size);
    for (const route of routes) assert.ok(neighbors(route.id, 'world').some(reverse => reverse.id === id && reverse.kind === route.kind));
    assert.equal(match.treasury, 5_000_000_000);
    assert.equal(match.territories[id].soldiers, 1);
    assert.equal(dailyIncome(match), 500_000_000);
    const destination = routes[0].id;
    const resolved = advanceDay(queueMove(match, id, destination, 'soldiers'));
    assert.equal(resolved.territories[destination].owned, true);
    assert.equal(resolved.territories[id].owned, false);
    assert.equal(resolved.treasury, 5_500_000_000);
  }
});

test('both World geometry levels cover the roster and small entries remain searchable', () => {
  for (const asset of ['world', 'world-detail']) {
    const features: { id: string; path: string; disputed?: boolean }[] = JSON.parse(
      readFileSync(new URL(`../public/${asset}.json`, import.meta.url), 'utf8'),
    );
    const byId = new Map(features.map(feature => [feature.id, feature]));
    assert.equal(features.length, byId.size);
    for (const { id } of mapCountries('world')) assert.ok(byId.get(id)?.path.startsWith('M'), `${asset}/${id}`);
    assert.ok(byId.has('ATA'));
    assert.equal(hasCountry('world', 'ATA'), false);
    for (const id of ['PSE', 'TWN', 'XKX', 'ESH']) assert.equal(byId.get(id)?.disputed, true);
  }
  for (const [alias, expected] of [['Vatican', 'VAT'], ['Holy See', 'VAT'], ['Turkey', 'TUR'], ['Cote d Ivoire', 'CIV'], ['Niue', 'NIU']]) {
    assert.deepEqual(findCountries('world', alias).map(item => item.id), [expected]);
  }
  assert.ok(mapCountries('world').find(country => country.id === 'VAT')?.marker);
  assert.deepEqual(neighbors('VAT', 'world'), [{ id: 'ITA', kind: 'land' }]);
  assert.ok(neighbors('TUV', 'world').some(link => link.id === 'WSM' && link.kind === 'sea'));
  assert.throws(() => queueMove(startMatch('SGP'), 'SGP', 'VAT', 'soldiers'), /linked destination/);
});

test('railgun previews count the coastal link, cap each stack, and filter unscouted or ruined targets', () => {
  const contact = { units: { soldiers: 6, tanks: 2, artillery: 0, fighter: 2, ac130: 0 },
    industry: false, airDefense: false, hyperloop: false, shelter: false, railgun: false };
  const contacts = { SGP: contact, MMR: contact, IND: contact, NPL: contact, THA: contact };
  for (const map of ['world', 'asia-pacific'] as const) {
    const land = railgunTargets(map, 'SGP', 'country', contacts, ['THA']);
    assert.deepEqual(new Set(land.map(shot => shot.country)), new Set(['MMR', 'IND']));
    assert.deepEqual(land.filter(shot => shot.country === 'IND'), [
      { country: 'IND', army: 'soldiers', distance: 4, count: 4 },
      { country: 'IND', army: 'tanks', distance: 4, count: 2 },
    ]);
    const naval = railgunTargets(map, 'SGP', 'battleship', contacts, ['THA']);
    assert.deepEqual(new Set(naval.map(shot => shot.country)), new Set(['MMR', 'SGP']));
    assert.equal(naval.find(shot => shot.country === 'MMR')?.distance, 4);
    assert.equal(naval.find(shot => shot.country === 'SGP')?.distance, 1);
    assert.deepEqual(railgunTargets(map, 'NPL', 'battleship', contacts, []), []);
  }
});

test('country pins display owned and scouted assets while leaving hidden armies and fleets off the map', () => {
  const match = startMatch('SGP', 'world');
  match.territories.SGP.industry = true;
  match.territories.MYS.soldiers = 40;
  match.fleet = { SGP: { battleship: 2 } };
  assert.deepEqual(visibleAssets('MYS', match), []);
  assert.deepEqual(visibleAssets('SGP', match).map(({ glyph, count }) => [glyph, count]), [
    ['soldiers', 1], ['industry', 1], ['battleship', 2],
  ]);
  const contact = { units: { soldiers: 2, tanks: 0, artillery: 0, fighter: 1, ac130: 0 },
    industry: false, airDefense: false, hyperloop: false, shelter: true, railgun: false };
  const assets = visibleAssets('MYS', match, { land: { MYS: contact }, sea: { MYS: { destroyers: 1 } } });
  assert.deepEqual(assets.map(({ glyph, count }) => [glyph, count]), [
    ['soldiers', 2], ['fighter', 1], ['shelter', 1], ['destroyers', 1],
  ]);
  assert.match(assetPins(assets, 'test', false), /\+2/);
  assert.match(assetPins(assets, 'test', true), /#test-shelter/);
});
