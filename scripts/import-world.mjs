import { readFile, writeFile } from 'node:fs/promises';
import { worldRoster } from '../src/game/world-roster.ts';
import { addedLand, boardIds, disputed, seaLinks } from './world-map-source.mjs';

// Natural Earth Admin 0 countries, 1:50m, repository tag v5.1.2.
const input = process.argv[2];
if (!input) throw new Error('Usage: node scripts/import-world.mjs <Natural Earth GeoJSON path>');
const { features } = JSON.parse(await readFile(input, 'utf8'));
const playable = id => Object.hasOwn(worldRoster, id);
const pointKey = ([x, y]) => `${x.toFixed(5)},${y.toFixed(5)}`;
const pairKey = (a, b) => [a, b].sort().join('/');
const mapped = features.filter(feature => feature.geometry).map(({ properties, geometry }) => ({
  id: boardIds[properties.ADM0_A3] ?? properties.ADM0_A3,
  properties,
  polygons: geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates,
}));

const lookup = new Map(mapped.map(feature => [feature.id, feature]));
const edgeOwners = new Map();
const sharedPoints = new Set();
const land = new Map();
const sea = new Map();
const omittedLand = new Set([pairKey('FRA', 'BRA'), pairKey('FRA', 'SUR'), pairKey('ESP', 'MAR')]);

for (const { id, polygons } of mapped) {
  for (const ring of polygons.flat()) {
    for (let index = 1; index < ring.length; index += 1) {
      const a = pointKey(ring[index - 1]);
      const b = pointKey(ring[index]);
      if (a === b) continue;
      const key = pairKey(a, b);
      const other = edgeOwners.get(key);
      if (!other) edgeOwners.set(key, id);
      else if (other !== id) {
        sharedPoints.add(a);
        sharedPoints.add(b);
        const border = pairKey(other, id);
        if (playable(id) && playable(other) && !omittedLand.has(border)) land.set(border, [other, id].sort());
      }
    }
  }
}

for (const [a, b] of addedLand) {
  if (!omittedLand.has(pairKey(a, b))) land.set(pairKey(a, b), [a, b].sort());
}
for (const [a, b] of seaLinks) {
  if (!land.has(pairKey(a, b))) sea.set(pairKey(a, b), [a, b].sort());
}
const links = [...land.values()].map(pair => [...pair, 'land']).concat([...sea.values()].map(pair => [...pair, 'sea']));
links.sort((a, b) => pairKey(a[0], a[1]).localeCompare(pairKey(b[0], b[1])));
for (const [a, b] of links) if (!playable(a) || !playable(b) || a === b) throw new Error(`Invalid World link ${a}/${b}.`);

const reached = new Set(['SGP']);
for (const id of reached) {
  for (const [a, b] of links) {
    if (a === id) reached.add(b);
    if (b === id) reached.add(a);
  }
}
const disconnected = Object.keys(worldRoster).filter(id => !reached.has(id));
if (disconnected.length) throw new Error(`World entries without a connected route: ${disconnected.join(', ')}`);

function intersections(polygon, latitude) {
  const crosses = [];
  for (const ring of polygon) {
    for (let index = 1; index < ring.length; index += 1) {
      const [a, b] = ring[index - 1];
      const [c, d] = ring[index];
      if ((latitude < b) !== (latitude < d)) crosses.push(a + (latitude - b) * (c - a) / (d - b));
    }
  }
  return crosses.sort((a, b) => a - b);
}

function pointInside([longitude, latitude], polygons) {
  return polygons.some(polygon => intersections(polygon, latitude).filter(point => point > longitude).length % 2 === 1);
}

function anchor(label, polygons) {
  if (pointInside(label, polygons)) return label;
  const candidates = [];
  for (const polygon of polygons) {
    const latitudes = polygon[0].map(point => point[1]);
    const south = Math.min(...latitudes);
    const north = Math.max(...latitudes);
    for (const latitude of [label[1], (south + north) / 2]) {
      const edges = intersections(polygon, latitude);
      for (let index = 1; index < edges.length; index += 2) {
        candidates.push([(edges[index] + edges[index - 1]) / 2, latitude]);
      }
    }
  }
  const distance = ([x, y]) => (x - label[0]) ** 2 + (y - label[1]) ** 2;
  return candidates.sort((a, b) => distance(a) - distance(b))[0];
}

const coordinates = Object.fromEntries(Object.keys(worldRoster).sort().map(id => {
  const feature = lookup.get(id);
  const p = feature?.properties;
  if (!p || !Number.isFinite(p.LABEL_X) || !Number.isFinite(p.LABEL_Y)) throw new Error(`No World geometry and anchor for ${id}.`);
  const point = anchor([p.LABEL_X, p.LABEL_Y], feature.polygons).map(value => Number(value.toFixed(4)));
  if (!pointInside(point, feature.polygons)) throw new Error(`World anchor ${id} must be within its territory.`);
  return [id, [...point, p.SUBREGION, p.TINY >= 0]];
}));

function distanceSquared([x, y], [x1, y1], [x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const fraction = dx || dy ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy))) : 0;
  return (x - x1 - fraction * dx) ** 2 + (y - y1 - fraction * dy) ** 2;
}

function simplify(ring, tolerance) {
  const keep = new Set([0, ring.length - 1]);
  for (let index = 1; index < ring.length - 1; index += 1) {
    if (sharedPoints.has(pointKey(ring[index]))) keep.add(index);
  }
  const fixed = [...keep].sort((a, b) => a - b);
  const spans = fixed.slice(1).map((end, index) => [fixed[index], end]);
  while (spans.length) {
    const [start, end] = spans.pop();
    let edge = tolerance ** 2;
    let farthest = -1;
    for (let index = start + 1; index < end; index += 1) {
      const distance = distanceSquared(ring[index], ring[start], ring[end]);
      if (distance > edge) {
        edge = distance;
        farthest = index;
      }
    }
    if (farthest < 0) continue;
    keep.add(farthest);
    spans.push([start, farthest], [farthest, end]);
  }
  const reduced = ring.filter((_, index) => keep.has(index));
  return reduced.length >= 4 ? reduced : ring;
}

function ringPath(ring, tolerance, precision) {
  const points = simplify(ring, tolerance).slice(0, -1).map(([longitude, latitude]) => (
    `${Math.round((longitude + 180) * 4 * precision) / precision},${Math.round((90 - latitude) * 4 * precision) / precision}`
  ));
  return `M${points.filter((point, index) => point !== points[index - 1]).join('L')}Z`;
}

function geometry(tolerance, precision) {
  return mapped.map(({ id, polygons }) => ({
    id,
    path: polygons.map(polygon => polygon.map(ring => ringPath(ring, tolerance, precision)).join('')).join(''),
    ...(disputed.has(id) ? { disputed: true } : {}),
  }));
}

const generated = `// Generated by scripts/import-world.mjs from Natural Earth v5.1.2.\n` +
  `export const worldCoordinates = {\n${Object.entries(coordinates).map(([id, data]) => `  ${id}: ${JSON.stringify(data)},`).join('\n')}\n} as const;\n\n` +
  `export const worldLinks = [\n${links.map(link => `  ${JSON.stringify(link)},`).join('\n')}\n] as const;\n`;

await Promise.all([
  writeFile(new URL('../public/world.json', import.meta.url), `${JSON.stringify(geometry(0.24, 1))}\n`),
  writeFile(new URL('../public/world-detail.json', import.meta.url), `${JSON.stringify(geometry(0.045, 10))}\n`),
  writeFile(new URL('../src/game/world-geography.ts', import.meta.url), generated),
]);
console.log(`Imported ${Object.keys(coordinates).length} World entries and ${links.length} movement links.`);
