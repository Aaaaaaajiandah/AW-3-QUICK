import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Source: Natural Earth Admin 0 countries, 1:50m, repository tag v5.1.2.
// https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson
const input = process.argv[2];
if (!input) throw new Error('Usage: node scripts/import-map.mjs <Natural Earth GeoJSON path>');

const { features } = JSON.parse(await readFile(input, 'utf8'));
const bounds = { west: 55, south: -27, east: 175, north: 61 };

function inRegion(outline) {
  let west = 180;
  let east = -180;
  let south = 90;
  let north = -90;
  for (const [longitude, latitude] of outline) {
    west = Math.min(west, longitude);
    east = Math.max(east, longitude);
    south = Math.min(south, latitude);
    north = Math.max(north, latitude);
  }
  return east >= bounds.west && west <= bounds.east && north >= bounds.south && south <= bounds.north;
}

function ringPath(ring) {
  const points = ring.slice(0, -1).map(([longitude, latitude]) => (
    `${Math.round((longitude - 60) * 9 * 10) / 10},${Math.round((53 - latitude) * 8.8 * 10) / 10}`
  ));
  return `M${points.filter((point, index) => point !== points[index - 1]).join('L')}Z`;
}

const geometry = features.flatMap(({ properties, geometry }) => {
  if (!geometry) return [];
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const path = polygons.filter(([outline]) => inRegion(outline)).map(polygon => polygon.map(ringPath).join('')).join('');
  return path ? [{ id: properties.ADM0_A3, path }] : [];
});

const folder = new URL('../public/', import.meta.url);
await mkdir(folder, { recursive: true });
await writeFile(new URL('asia-pacific.json', folder), `${JSON.stringify(geometry)}\n`);
console.log(`Imported ${geometry.length} Natural Earth features.`);
