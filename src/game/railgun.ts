import { countriesWithin, type CountryId, type MapId } from './board.ts';
import type { CountryContact } from './lobby.ts';
import { railgunRules } from './rich-shop.ts';
import { groundStats, type ArmyKind } from './rules.ts';
import { seaNeighbors } from './sea.ts';

export type RailgunMount = 'country' | 'battleship';

const groundArmies = Object.keys(groundStats) as ArmyKind[];

export function railgunTargets(map: MapId, origin: CountryId, mount: RailgunMount,
  contacts: Partial<Record<CountryId, CountryContact>>, ruined: readonly CountryId[]) {
  const coastLink = mount === 'battleship' ? 1 : 0;
  if (coastLink && seaNeighbors(map, origin).length === 0) return [];
  const distances = countriesWithin(origin, map, railgunRules.range - coastLink);
  if (coastLink) distances.set(origin, 0);
  return [...distances].flatMap(([country, distance]) => {
    const contact = contacts[country];
    if (!contact || ruined.includes(country)) return [];
    return groundArmies.filter(army => contact.units[army] > 0).map(army => ({
      country, army, distance: distance + coastLink,
      count: Math.min(railgunRules.maxArmies, contact.units[army]),
    }));
  });
}
