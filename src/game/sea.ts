import { hasCountry, neighbors, type CountryId, type MapId } from './board.ts';
import type { Match } from './rules.ts';

// Port zones are named after their country. Coastal lanes extend the existing island routes.
const coastalLanes: readonly (readonly [CountryId, CountryId])[] = [
  ['SGP', 'MYS'], ['MYS', 'THA'], ['THA', 'VNM'], ['VNM', 'CHN'], ['CHN', 'KOR'],
  ['KOR', 'PRK'], ['IND', 'MMR'], ['MMR', 'THA'], ['LKA', 'IDN'],
  ['USA', 'CAN'], ['USA', 'MEX'], ['MEX', 'CUB'], ['VEN', 'BRA'], ['BRA', 'ARG'], ['ARG', 'CHL'],
  ['FRA', 'ESP'], ['ESP', 'MAR'], ['ITA', 'GRC'], ['GRC', 'TUR'], ['TUR', 'EGY'],
  ['MAR', 'SEN'], ['SEN', 'GAB'], ['GAB', 'ZAF'], ['ZAF', 'MOZ'], ['MOZ', 'KEN'],
  ['KEN', 'DJI'], ['DJI', 'YEM'], ['OMN', 'PAK'], ['PAK', 'IND'],
];

const battleshipStats = { attack: 3, defense: 3, submarineBonus: 0, support: 2 } as const;

export const shipStats = {
  destroyers: { attack: 2, defense: 2, submarineBonus: 2, support: 0 },
  submarines: { attack: 2, defense: 1, submarineBonus: 0, support: 0 },
  battleship: battleshipStats,
  railgunBattleship: battleshipStats,
} as const;

export type Ship = keyof typeof shipStats;
export type ShipCounts = Partial<Record<Ship, number>>;
export type Fleet = Partial<Record<CountryId, ShipCounts>>;

export function isShip(item: string): item is Ship {
  return Object.hasOwn(shipStats, item);
}

export function availableShips(match: Pick<Match<string>, 'fleet' | 'orders'>, zone: CountryId, kind: Ship) {
  return (match.fleet?.[zone]?.[kind] ?? 0) - match.orders.filter(order => order.from === zone && order.army === kind).length;
}

export function seaNeighbors(map: MapId, port: CountryId): CountryId[] {
  if (!hasCountry(map, port)) return [];
  const lanes = new Set(neighbors(port, map).filter(link => link.kind === 'sea').map(link => link.id));
  for (const [a, b] of coastalLanes) {
    const other = a === port ? b : b === port ? a : null;
    if (other && hasCountry(map, other)) lanes.add(other);
  }
  return [...lanes];
}
