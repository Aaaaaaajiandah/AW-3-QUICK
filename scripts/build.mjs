import { cp, glob, mkdir, readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapCountries, mapNames, neighbors } from '../src/game/board.ts';
import { artillerySupport, DAILY_INCOME, defendBonus, groundStats, OPENING_TREASURY } from '../src/game/rules.ts';
import { airSupport, normalCatalog } from '../src/game/normal-shop.ts';
import { hyperloopLimit, railgunRules, richCatalog, shelterRules } from '../src/game/rich-shop.ts';
import { seaNeighbors, shipStats } from '../src/game/sea.ts';
import { neutralGarrison, terrainAt, terrainRules } from '../src/game/terrain.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist');
const { version: gameVersion } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

await mkdir(output, { recursive: true });
await Promise.all([
  cp(join(root, 'index.html'), join(output, 'index.html')),
  cp(join(root, 'public'), join(output, 'public'), { recursive: true }),
]);

const maps = Object.fromEntries(Object.keys(mapNames).map(map => [map, Object.fromEntries(
  mapCountries(map).map(({ id }) => [id, neighbors(id, map).map(link => link.id)]),
)]));
const countries = Object.fromEntries(mapCountries('world').map(({ id, name }) => [id, name]));
const terrain = Object.fromEntries(mapCountries('world').map(({ id }) => [id, terrainAt(id)]));
const groundSeaLinks = Object.fromEntries(Object.keys(mapNames).map(map => [map, Object.fromEntries(
  mapCountries(map).map(({ id }) => [id, neighbors(id, map).filter(link => link.kind === 'sea').map(link => link.id)]),
)]));
const seaRoutes = Object.fromEntries(Object.keys(mapNames).map(map => [map, Object.fromEntries(
  mapCountries(map).map(({ id }) => [id, seaNeighbors(map, id)]).filter(([, lanes]) => lanes.length),
)]));
await writeFile(join(output, 'game-data.json'), JSON.stringify({
  gameVersion,
  maps, countries, catalog: { ...normalCatalog, ...richCatalog }, hyperloopLimit, shelterRules, railgunRules, groundStats, defendBonus, artillerySupport, airSupport, seaRoutes, shipStats,
  terrain, terrainRules, neutralGarrison, groundSeaLinks,
  dailyIncome: DAILY_INCOME, openingTreasury: OPENING_TREASURY,
}));

for await (const source of glob('src/**/*.{ts,css}', { cwd: root })) {
  const isScript = extname(source) === '.ts';
  const target = join(output, isScript ? source.replace(/\.ts$/, '.js') : source);
  await mkdir(dirname(target), { recursive: true });
  if (!isScript) {
    await cp(join(root, source), target);
    continue;
  }

  const code = await readFile(join(root, source), 'utf8');
  const javascript = stripTypeScriptTypes(code).replace(/(from\s+['"][^'"]+)\.ts(['"])/g, '$1.js$2');
  await writeFile(target, javascript);
}
