import type { CountryId } from './board.ts';

// These playtest tags describe how a country plays on the board.
const ruggedCountries = new Set<CountryId>([
  'AFG', 'AND', 'ARM', 'AUT', 'BOL', 'BTN', 'CHE', 'ETH', 'GEO', 'ISL',
  'KGZ', 'LAO', 'LSO', 'NPL', 'PER', 'PNG', 'TJK',
]);

export const terrainRules = {
  open: { name: 'Open', defenseBonus: 0, tankPenalty: 0, tankSeaEntry: true },
  rugged: { name: 'Rugged', defenseBonus: 1, tankPenalty: 1, tankSeaEntry: false },
} as const;

export const neutralGarrison = 1;

export function terrainAt(country: CountryId) {
  return ruggedCountries.has(country) ? 'rugged' : 'open';
}
