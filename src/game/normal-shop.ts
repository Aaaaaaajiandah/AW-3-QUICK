import type { CountryId } from './board.ts';
import { catalog, purchaseProblem, type ArmyKind, type ItemId, type Match } from './rules.ts';

export const normalCatalog = {
  ...catalog,
  destroyers: { name: 'Destroyers', price: 2_500_000_000, description: 'Naval escort for countering submarines.' },
  submarines: { name: 'Submarines', price: 1_000_000_000, description: 'Stealth naval unit that can be revealed by detection.' },
  fighter: { name: 'Fighter Jet', price: 2_000_000_000, description: 'Supports a friendly attack or intercepts air support over its airfield.' },
  aaa: { name: 'Triple A guns', price: 1_000_000_000, description: 'Stops the first air support mission against this country each day.' },
  ac130: { name: 'AC-130', price: 3_000_000_000, description: 'Supports a friendly attack, then rests for one game day.' },
  battleship: { name: 'Battleship', price: 4_000_000_000, description: 'Heavy naval unit with a Railgun Turret mount slot.' },
  nuke: { name: 'Another nuke', price: 50_000_000_000, description: 'One-use item held in inventory for a later board action.' },
} as const;

export const airSupport = {
  fighter: { range: 2, strength: 1, restDays: 0 },
  ac130: { range: 3, strength: 2, restDays: 1 },
} as const;

export type Aircraft = keyof typeof airSupport;
export type RoundArmy = ArmyKind | Aircraft;
export type RoundItemId = keyof typeof normalCatalog;

export function isAircraft(item: string): item is Aircraft {
  return Object.hasOwn(airSupport, item);
}

export function roundPurchaseProblem(match: Match<RoundArmy>, place: CountryId, item: RoundItemId, hasAirfield: boolean) {
  if (Object.hasOwn(catalog, item)) return purchaseProblem(match, place, item as ItemId);
  const territory = match.territories[place];
  if (!territory?.owned) return 'Select a country you control.';
  if (isAircraft(item)) {
    if (!hasAirfield) return 'Choose an owned starting seat with an airfield.';
  } else if (item === 'aaa') {
    if (territory.airDefense) return 'This country already has Triple A guns.';
  } else if (item === 'nuke') return 'Inventory deployment is planned for a later build.';
  else return 'Port deployment is planned for a later build.';
  if (match.treasury < normalCatalog[item].price) return 'Insufficient funds.';
  return '';
}
