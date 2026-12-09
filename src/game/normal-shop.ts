import type { CountryId, MapId } from './board.ts';
import { catalog, purchaseProblem, type ArmyKind, type ItemId, type Match } from './rules.ts';
import { isShip, seaNeighbors, type Ship } from './sea.ts';

export const normalCatalog = {
  ...catalog,
  destroyers: { name: 'Destroyers', price: 2_500_000_000, description: 'Deploys in an owned port. Reveals submarines and gains +2 against them in its sea zone.' },
  submarines: { name: 'Submarines', price: 1_000_000_000, description: 'Deploys in an owned port. An opposing Destroyer in the same sea zone can reveal it.' },
  fighter: { name: 'Fighter Jet', price: 2_000_000_000, description: 'Supports a friendly attack or intercepts air support over its airfield.' },
  aaa: { name: 'Triple A guns', price: 1_000_000_000, description: 'Stationary defenses that stop the first air support mission against this occupied country each day.' },
  ac130: { name: 'AC-130', price: 3_000_000_000, description: 'Supports a friendly attack, then rests for one game day.' },
  battleship: { name: 'Battleship', price: 4_000_000_000, description: 'Deploys in an owned port and can add +2 to an attack on the country bordering its sea zone.' },
  nuke: { name: 'Another nuke', price: 50_000_000_000, description: 'Adds one item to your inventory. A successful strike ruins one rival country.' },
} as const;

export const airSupport = {
  fighter: { range: 2, strength: 1, restDays: 0 },
  ac130: { range: 3, strength: 2, restDays: 1 },
} as const;

export type Aircraft = keyof typeof airSupport;
export type RoundArmy = ArmyKind | Aircraft;
export type RoundOrderItem = RoundArmy | Ship | 'nuke' | 'railgun';
export type RoundItemId = keyof typeof normalCatalog;

export function shipName(kind: Ship): string {
  return kind === 'railgunBattleship' ? 'Railgun Battleship' : normalCatalog[kind].name;
}

export function isAircraft(item: string): item is Aircraft {
  return Object.hasOwn(airSupport, item);
}

export function roundPurchaseProblem(match: Match<RoundOrderItem>, map: MapId, place: CountryId, item: RoundItemId, hasAirfield: boolean) {
  if (item === 'nuke') return match.treasury < normalCatalog.nuke.price ? 'Insufficient funds.' : '';
  if (Object.hasOwn(catalog, item)) return purchaseProblem(match, place, item as ItemId);
  const territory = match.territories[place];
  if (!territory?.owned) return 'Select a country you control.';
  if (isAircraft(item)) {
    if (!hasAirfield) return 'Choose an owned starting seat with an airfield.';
  } else if (item === 'aaa') {
    if (territory.airDefense) return 'This country already has Triple A guns.';
  } else if (isShip(item)) {
    if (seaNeighbors(map, place).length === 0) return 'Choose an owned country with a port.';
  }
  if (match.treasury < normalCatalog[item].price) return 'Insufficient funds.';
  return '';
}
