import type { CountryId } from '../game/board.ts';
import type { CountryContact, OrbitalView } from '../game/lobby.ts';
import { normalCatalog, shipName } from '../game/normal-shop.ts';
import type { Match } from '../game/rules.ts';
import { richCatalog } from '../game/rich-shop.ts';
import type { Fleet, Ship } from '../game/sea.ts';
import { iconPaths } from './icons.ts';

export type MapContacts = { land: Partial<Record<CountryId, CountryContact>>; sea: Fleet;
  orbital?: Pick<OrbitalView, 'contacts' | 'interceptions' | 'warnings' | 'cannons'> };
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

type PixelBounds = { left: number; top: number; right: number; bottom: number };

export function assetPins(assets: Asset[], symbolPrefix: string, detailed: boolean, bounds?: PixelBounds) {
  let total = 0;
  const slots = assets.map(asset => ({ asset, end: total += asset.count }));
  const size = detailed ? 24 : 18;
  const gap = size + 3;
  const columns = Math.max(1, Math.min(detailed ? 12 : 8, Math.ceil(Math.sqrt(total * 1.5))));
  const startRow = bounds ? Math.max(0, Math.ceil((-26 - bounds.bottom) / gap)) : 0;
  const endRow = Math.min(Math.ceil(total / columns) - 1, bounds ? Math.floor((size - 26 - bounds.top) / gap) : Infinity);
  const result: string[] = [];
  for (let row = startRow; row <= endRow; row += 1) {
    const perRow = Math.min(columns, total - row * columns);
    for (let col = 0; col < perRow; col += 1) {
      const index = row * columns + col;
      const x = (col - perRow / 2) * gap;
      const y = -26 - row * gap;
      if (bounds && (x > bounds.right || x + size < bounds.left)) continue;
      const asset = slots.find(slot => index < slot.end)!.asset;
      const glyph = `<svg x="3" y="3" width="${size - 6}" height="${size - 6}" viewBox="0 0 24 24"><use href="#${symbolPrefix}-${asset.glyph}"/></svg>`;
      result.push(`<g transform="translate(${x},${y})"><rect width="${size}" height="${size}" rx="4"/>${glyph}</g>`);
    }
  }
  return result.join('');
}
