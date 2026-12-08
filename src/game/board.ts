import { worldCoordinates, worldLinks } from './world-geography.ts';
import { worldAliases, worldRoster, type CountryId } from './world-roster.ts';

export type { CountryId } from './world-roster.ts';

export const mapNames = { world: 'World', 'asia-pacific': 'Asia Pacific' } as const;
export type MapId = keyof typeof mapNames;
export const practiceMap: MapId = 'asia-pacific';

const countryData = [
  { id: 'BGD', name: 'Bangladesh', at: [90.3, 23.8], region: 'South Asia' },
  { id: 'BTN', name: 'Bhutan', at: [90.5, 27.5], region: 'South Asia' },
  { id: 'KHM', name: 'Cambodia', at: [104.9, 12.1], region: 'Southeast Asia' },
  { id: 'CHN', name: 'China', at: [104, 35.4], region: 'East Asia' },
  { id: 'IND', name: 'India', at: [78.9, 22.8], region: 'South Asia' },
  { id: 'IDN', name: 'Indonesia', at: [114.5, -3.6], region: 'Southeast Asia' },
  { id: 'JPN', name: 'Japan', at: [138.1, 36.5], region: 'East Asia' },
  { id: 'LAO', name: 'Laos', at: [103.2, 19.3], region: 'Southeast Asia' },
  { id: 'MYS', name: 'Malaysia', at: [102, 4.2], region: 'Southeast Asia' },
  { id: 'MNG', name: 'Mongolia', at: [104.6, 47.1], region: 'East Asia' },
  { id: 'MMR', name: 'Myanmar', at: [96.3, 21.2], region: 'Southeast Asia' },
  { id: 'NPL', name: 'Nepal', at: [84.2, 28.3], region: 'South Asia' },
  { id: 'PRK', name: 'North Korea', at: [126.8, 40.3], region: 'East Asia' },
  { id: 'PHL', name: 'Philippines', at: [122.2, 12.5], region: 'Southeast Asia' },
  { id: 'SGP', name: 'Singapore', at: [103.82, 1.35], region: 'Southeast Asia', marker: true },
  { id: 'KOR', name: 'South Korea', at: [127.7, 35.9], region: 'East Asia' },
  { id: 'LKA', name: 'Sri Lanka', at: [80.7, 7.5], region: 'South Asia' },
  { id: 'THA', name: 'Thailand', at: [100.4, 15.3], region: 'Southeast Asia' },
  { id: 'VNM', name: 'Vietnam', at: [107.6, 16.3], region: 'Southeast Asia' },
] as const;

export type Country = {
  id: CountryId;
  name: string;
  at: readonly [number, number];
  region: string;
  marker?: boolean;
};

export const countries: readonly Country[] = countryData;
export const countryById = Object.fromEntries(Object.entries(worldRoster).map(([key, name]): readonly [CountryId, Country] => {
  const id = key as CountryId;
  const [longitude, latitude, region, marker] = worldCoordinates[id];
  return [id, { id, name, at: [longitude, latitude], region, marker }];
})) as Record<CountryId, Country>;
const worldCountries = Object.values(countryById).sort((first, second) => first.name.localeCompare(second.name, 'en'));
const regionalCountries = new Map<CountryId, Country>(countries.map(country => [country.id, country]));

export function mapCountries(map: MapId) {
  return map === 'world' ? worldCountries : countries;
}

export function mapCountry(map: MapId, id: CountryId) {
  return (map === 'world' ? countryById[id] : regionalCountries.get(id))!;
}

export function hasCountry(map: MapId, id: string): id is CountryId {
  return map === 'world' ? Object.hasOwn(countryById, id) : regionalCountries.has(id as CountryId);
}

function searchable(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');
}

export function findCountries(map: MapId, text: string) {
  const query = searchable(text);
  return mapCountries(map).filter(({ id, name, region }) => [id, name, region, ...(worldAliases[id] ?? [])]
    .some(value => searchable(value).includes(query)));
}

export type LinkKind = 'land' | 'sea';
export type Link = readonly [from: CountryId, to: CountryId, kind: LinkKind];

export const links: readonly Link[] = [
  ['BGD', 'IND', 'land'], ['BGD', 'MMR', 'land'], ['BTN', 'CHN', 'land'], ['BTN', 'IND', 'land'],
  ['CHN', 'IND', 'land'], ['CHN', 'LAO', 'land'], ['CHN', 'MMR', 'land'], ['CHN', 'MNG', 'land'],
  ['CHN', 'NPL', 'land'], ['CHN', 'PRK', 'land'], ['CHN', 'VNM', 'land'], ['IND', 'LKA', 'sea'],
  ['IND', 'MMR', 'land'], ['IND', 'NPL', 'land'], ['IDN', 'MYS', 'land'], ['IDN', 'PHL', 'sea'],
  ['IDN', 'SGP', 'sea'], ['JPN', 'KOR', 'sea'], ['JPN', 'PHL', 'sea'], ['KHM', 'LAO', 'land'],
  ['KHM', 'THA', 'land'], ['KHM', 'VNM', 'land'], ['KOR', 'PRK', 'land'], ['LAO', 'MMR', 'land'],
  ['LAO', 'THA', 'land'], ['LAO', 'VNM', 'land'], ['MMR', 'THA', 'land'], ['MYS', 'SGP', 'land'],
  ['MYS', 'THA', 'land'], ['PHL', 'VNM', 'sea'],
];

function indexLinks(boardLinks: readonly Link[]) {
  const index = new Map<CountryId, { id: CountryId; kind: LinkKind }[]>();
  for (const [from, to, kind] of boardLinks) {
    if (!index.has(from)) index.set(from, []);
    if (!index.has(to)) index.set(to, []);
    index.get(from)!.push({ id: to, kind });
    index.get(to)!.push({ id: from, kind });
  }
  return index;
}

const mapLinks = { world: indexLinks(worldLinks), 'asia-pacific': indexLinks(links) };

export function neighbors(id: CountryId, map: MapId = practiceMap) {
  return mapLinks[map].get(id) ?? [];
}

export function countriesWithin(origin: CountryId, map: MapId, range: number) {
  const distances = new Map<CountryId, number>();
  let frontier = [origin];
  for (let distance = 1; distance <= range && frontier.length > 0; distance += 1) {
    const next: CountryId[] = [];
    for (const country of frontier) {
      for (const { id } of neighbors(country, map)) {
        if (id === origin || distances.has(id)) continue;
        distances.set(id, distance);
        next.push(id);
      }
    }
    frontier = next;
  }
  return distances;
}
