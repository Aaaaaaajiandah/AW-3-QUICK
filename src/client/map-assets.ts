import type { CountryId } from '../game/board.ts';
import type { CountryContact } from '../game/lobby.ts';
import { normalCatalog, shipName } from '../game/normal-shop.ts';
import type { Match } from '../game/rules.ts';
import { richCatalog } from '../game/rich-shop.ts';
import type { Fleet, Ship } from '../game/sea.ts';
import { iconPaths } from './icons.ts';

export type MapContacts = { land: Partial<Record<CountryId, CountryContact>>; sea: Fleet };
type Asset = { glyph: keyof typeof iconPaths; name: string; count: number };
const units = ['soldiers', 'tanks', 'artillery', 'fighter', 'ac130'] as const;
const structures = ['industry', 'airDefense', 'shelter', 'hyperloop', 'railgun'] as const;
const ships: Ship[] = ['destroyers', 'submarines', 'battleship', 'railgunBattleship'];

export function visibleAssets(id: CountryId, match: Match<string> | null, contacts?: MapContacts): Asset[] {
  const territory = match?.territories[id];
  const friendly = territory?.owned ? territory : undefined;
  const scouted = friendly ? undefined : contacts?.land[id];
  const installed = friendly ?? scouted ?? (contacts ? undefined : territory);
  const assets: Asset[] = [];
  for (const kind of units) {
    const count = friendly ? (kind === 'fighter' || kind === 'ac130' ? friendly.aircraft?.[kind]?.length : friendly[kind]) : scouted?.units[kind];
    if (count) assets.push({ glyph: kind, name: normalCatalog[kind].name, count });
  }
  for (const kind of structures) {
    if (!installed?.[kind]) continue;
    const glyph = kind === 'airDefense' ? 'aaa' : kind;
    const item = glyph === 'industry' || glyph === 'aaa' ? normalCatalog[glyph] : richCatalog[glyph];
    assets.push({ glyph, name: item.name, count: 1 });
  }
  for (const kind of ships) {
    const count = (match?.fleet?.[id]?.[kind] ?? 0) + (contacts?.sea[id]?.[kind] ?? 0);
    if (count) assets.push({ glyph: kind === 'railgunBattleship' ? 'railgun' : kind, name: `${shipName(kind)} in coastal waters`, count });
  }
  return assets;
}

export function assetPins(assets: Asset[], symbolPrefix: string, detailed: boolean) {
  const limit = detailed ? assets.length : 2;
  const excess = assets.length - limit;
  const marks = assets.slice(0, limit).map(({ glyph, count }) =>
    `<svg width="14" height="14" viewBox="0 0 24 24"><use href="#${symbolPrefix}-${glyph}"/></svg>${count > 1 ?
      `<text x="14" y="11">${count > 99 ? '99+' : count}</text>` : ''}`);
  if (excess > 0) marks.push(`<text x="10" y="11" text-anchor="middle">+${excess}</text>`);
  return marks.map((mark, index) => {
    const row = Math.floor(index / 4);
    const rowSize = Math.min(4, marks.length - row * 4);
    return `<g transform="translate(${(index % 4 - rowSize / 2) * 30}, ${-23 - row * 18})"><rect width="28" height="16" rx="4"/>${mark}</g>`;
  }).join('');
}
