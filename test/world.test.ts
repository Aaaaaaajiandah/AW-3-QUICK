import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assetPins, visibleAssets } from '../src/client/map-assets.ts';
import { iconPaths } from '../src/client/icons.ts';
import { globePolygon, globeProjection, globeRings, globeVector } from '../src/client/globe-projection.ts';
import { WorldGlobe, globeView } from '../src/client/world-globe.ts';
import { findCountries, hasCountry, mapCountries, neighbors, type CountryId } from '../src/game/board.ts';
import { railgunTargets } from '../src/game/railgun.ts';
import { normalCatalog } from '../src/game/normal-shop.ts';
import { richCatalog } from '../src/game/rich-shop.ts';
import { seaNeighbors } from '../src/game/sea.ts';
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
    assert.ok(findCountries('world', id).some(entry => entry.id === id), `${id} picker search`);
    assert.deepEqual(visibleAssets(id, match).map(asset => asset.glyph), ['soldiers']);
    assert.equal(dailyIncome(match), 500_000_000);
    const destination = routes[0].id;
    const resolved = advanceDay(queueMove(match, id, destination, 'soldiers'));
    assert.equal(resolved.territories[destination].owned, true);
    assert.equal(resolved.territories[id].owned, false);
    assert.equal(resolved.treasury, 5_500_000_000);
  }
});

test('all shop entries use original distinct item glyphs and sea lanes are paired on each map', () => {
  const ids = [...Object.keys(normalCatalog), ...Object.keys(richCatalog)] as (keyof typeof iconPaths)[];
  const glyphs = ids.map(id => iconPaths[id]);
  assert.equal(glyphs.length, 20);
  assert.ok(glyphs.every(Boolean));
  assert.equal(new Set(glyphs).size, 20);
  for (const map of ['world', 'asia-pacific'] as const) {
    for (const { id } of mapCountries(map)) {
      for (const destination of seaNeighbors(map, id)) {
        assert.ok(hasCountry(map, destination));
        assert.ok(seaNeighbors(map, destination).includes(id));
      }
    }
    assert.deepEqual(seaNeighbors(map, 'NPL'), []);
  }
  assert.deepEqual(seaNeighbors('world', 'VAT'), []);
  assert.ok(seaNeighbors('world', 'NIU').length);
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
  const pins = assetPins(assets, 'test', true);
  assert.equal([...pins.matchAll(/<use /g)].length, 5);
  assert.equal([...pins.matchAll(/#test-soldiers/g)].length, 2);
  assert.match(pins, /#test-shelter/);
  assert.doesNotMatch(pins, /<text/);
  const dozen = assetPins([{ glyph: 'soldiers', name: 'Soldiers', count: 12 }], 'test', false);
  assert.equal([...dozen.matchAll(/<use /g)].length, 12);
  assert.doesNotMatch(dozen, /<text/);
  assert.equal(assetPins(assets, 'test', true, { left: 1000, right: 1100, top: 0, bottom: 40 }), '');
});

test('the World globe rotates the visible hemisphere and clips countries at its rim', () => {
  const facing = globeProjection(0, 0, globeView);
  assert.equal(facing(globeVector(0, 0)).depth, 1);
  assert.equal(facing(globeVector(180, 0)).depth, -1);
  assert.equal(facing(globeVector(90, 0)).x, globeView.width / 2 + globeView.radius);
  const ring = [globeVector(80, -8), globeVector(100, -8), globeVector(100, 8), globeVector(80, 8)];
  assert.match(globePolygon(ring, facing, globeView), /A317,317/);
  assert.equal(globePolygon(ring, globeProjection(-90, 0, globeView), globeView), '');
  const [west] = globeRings('M720,360L724,360L724,364Z');
  assert.equal(facing(west[0]).x, globeView.width / 2);
  assert.ok(facing(west[1]).x > globeView.width / 2);
});

test('the orbit preview draws both spacecraft on their tracks', () => {
  const globe = new WorldGlobe();
  globe.previewOrbit(true);
  const orbit = globe.drawOrbit('fixture', 1);
  assert.match(orbit, /#fixture-orbital/);
  assert.match(orbit, /#fixture-interceptor/);
  assert.equal([...orbit.matchAll(/class="orbit-track /g)].length, 2);
  globe.previewOrbit(false);
  assert.equal(globe.drawOrbit('fixture', 1), '');
});

test('live spacecraft follow their own tracks at a fixed screen size and pass behind Earth', () => {
  const globe = new WorldGlobe();
  globe.face(0, 0);
  const base = globeVector(0, 0);
  const cannon = globe.liveOrbital(base, 'orbital', 'Cannon', 'fixture', 0.25, 0);
  const later = globe.liveOrbital(base, 'orbital', 'Cannon', 'fixture', 0.25, 4_000);
  const path = (markup: string) => markup.match(/d="([^"]+)"/)?.[1];
  assert.match(cannon, /<path class="orbit-track orbital"/);
  assert.ok((path(cannon)?.match(/L/g)?.length ?? 0) > 30);
  assert.equal(path(cannon), path(later));
  assert.notEqual(cannon.match(/translate([^)]+)/)?.[0], later.match(/translate([^)]+)/)?.[0]);
  assert.match(cannon, /scale\(0.25\)/);
  assert.match(cannon, /#fixture-orbital/);
  assert.match(later, /#fixture-orbital/);
  const interceptor = globe.liveOrbital(base, 'interceptor', 'Interceptor', 'fixture', 1, 32_500);
  assert.match(interceptor, /#fixture-interceptor/);
  assert.notEqual(path(interceptor), path(cannon));
  globe.face(64, 36);
  assert.match(globe.liveOrbital(base, 'orbital', 'Cannon', 'fixture', 1, 0), /#fixture-orbital/);
  const behind = globe.liveOrbital(base, 'orbital', 'Cannon', 'fixture', 1, 45_000);
  assert.match(behind, /<path class="orbit-track orbital"/);
  assert.doesNotMatch(behind, /#fixture-orbital/);
});
