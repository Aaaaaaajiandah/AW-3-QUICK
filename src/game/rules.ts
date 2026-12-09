import { countryById, hasCountry, mapCountries, neighbors, practiceMap, type CountryId, type MapId } from './board.ts';
import type { Aircraft } from './normal-shop.ts';
import type { Fleet } from './sea.ts';

export const OPENING_TREASURY = 5_000_000_000;
export const DAILY_INCOME = 500_000_000;

export const catalog = {
  soldiers: { name: 'Soldiers', price: 500_000_000, description: 'Occupies linked countries. Keep at least one Soldiers army stationed to hold a country.' },
  tanks: { name: 'Tanks', price: 1_000_000_000, description: 'Armored attack and defense. Moves between countries held by your Soldiers.' },
  artillery: { name: 'Artillery', price: 1_000_000_000, description: 'Supports a friendly attack from up to two board links away.' },
  industry: { name: 'Industrial Complex', price: 2_000_000_000, description: 'Stationary structure. Adds $500M per day while the country is occupied.' },
} as const;

export type ItemId = keyof typeof catalog;
export type ArmyKind = Exclude<ItemId, 'industry'>;
export const groundStats = {
  soldiers: { attack: 2, defense: 1 },
  tanks: { attack: 3, defense: 2 },
  artillery: { attack: 0, defense: 1 },
} satisfies Record<ArmyKind, { attack: number; defense: number }>;
export const defendBonus = 1;
export const artillerySupport = { range: 2, strength: 1 };
export type ArmyOrderAction = 'move' | 'attack' | 'raid' | 'defend' | 'support';
export type RoundOrderAction = ArmyOrderAction | 'sail' | 'engage' | 'strike' | 'icbm' | 'railgun';
type GroundTerritory = { owned: boolean; soldiers: number; tanks: number; artillery?: number; industry: boolean };
export type Territory = GroundTerritory & {
  aircraft?: Partial<Record<Aircraft, number[]>>;
  airDefense?: boolean;
  hyperloop?: boolean;
  shelter?: boolean;
  railgun?: boolean;
};
export type Order<Kind = ArmyKind> = {
  id: number; from: CountryId; to: CountryId; army: Kind; action?: RoundOrderAction; targetArmy?: ArmyKind; count?: number;
};
export type GameEvent = { day: number; title: string; detail: string };
export type CommanderState = {
  automatic: boolean;
  budget: number;
  actions: number;
  log: { day: number; automatic: boolean; description: string }[];
};
export type Match<Kind = ArmyKind> = {
  version: 1;
  map?: MapId;
  day: number;
  treasury: number;
  territories: Record<CountryId, Territory>;
  fleet?: Fleet;
  inventory?: { nuke: number; icbm?: number; europePass?: boolean };
  recovery?: Partial<Record<ArmyKind, number>>;
  commander?: CommanderState | null;
  orders: Order<Kind>[];
  nextOrderId: number;
  events: GameEvent[];
};

const label = (id: CountryId) => countryById[id].name;

const releasePracticeTerritory = (territory: Territory): Territory => ({ ...territory, owned: false,
  soldiers: 0, tanks: 0, artillery: 0, aircraft: undefined });

export function restorePracticeOccupation(match: Match): Match {
  const outposts = Object.entries(match.territories).filter(([, territory]) => territory.owned && territory.soldiers === 0);
  if (!outposts.length) return match;
  return { ...match, territories: { ...match.territories, ...Object.fromEntries(outposts.map(([id, territory]) =>
    [id, releasePracticeTerritory(territory)])) } };
}

export function startMatch(home: CountryId, map: MapId = practiceMap): Match {
  if (!hasCountry(map, home)) throw new Error('Choose an available starting country.');
  const territories = Object.fromEntries(mapCountries(map).map(({ id }) => [id, {
    owned: id === home, soldiers: Number(id === home), tanks: 0, industry: false,
  }])) as Match['territories'];

  return {
    version: 1,
    map,
    day: 1,
    treasury: OPENING_TREASURY,
    territories,
    orders: [],
    nextOrderId: 1,
    events: [{ day: 1, title: `Command established in ${label(home)}`, detail: 'Received $5B and one Soldiers army.' }],
  };
}

export function dailyIncome(match: Pick<Match, 'territories'>) {
  return Object.values(match.territories).reduce((income, territory) => (
    income + (territory.owned && territory.soldiers > 0 ? DAILY_INCOME * (1 + Number(territory.industry)) : 0)
  ), 0);
}

export function availableArmies(match: Match<string>, id: CountryId, army: ArmyKind) {
  return (match.territories[id][army] ?? 0) - match.orders.filter(order => order.from === id && order.army === army).length;
}

export function purchaseProblem(match: Pick<Match, 'territories' | 'treasury'>, place: CountryId, item: ItemId) {
  const territory = match.territories[place];
  if (!territory?.owned) return 'Select a country you control.';
  if (item === 'industry' && territory.industry) return 'This country already has a complex.';
  if (match.treasury < catalog[item].price) return 'Insufficient funds.';
  return '';
}

export function purchase(match: Match, place: CountryId, item: ItemId): Match {
  const problem = purchaseProblem(match, place, item);
  if (problem) throw new Error(problem);
  const territory = { ...match.territories[place] };
  if (item === 'industry') territory.industry = true;
  else territory[item] = (territory[item] ?? 0) + 1;

  return {
    ...match,
    treasury: match.treasury - catalog[item].price,
    territories: { ...match.territories, [place]: territory },
    events: [{ day: match.day, title: `${catalog[item].name} purchased`, detail: `Placed in ${label(place)}.` }, ...match.events],
  };
}

export function queueMove(match: Match, from: CountryId, to: CountryId, army: ArmyKind): Match {
  if (!match.territories[from]?.owned || availableArmies(match, from, army) < 1) {
    throw new Error('There is no available army in this country.');
  }
  if (!neighbors(from, match.map).some(link => link.id === to)) throw new Error('Choose a linked destination.');
  if (army !== 'soldiers' && !match.territories[to].owned) throw new Error('Other armies can only move between countries you control.');

  return {
    ...match,
    nextOrderId: match.nextOrderId + 1,
    orders: [...match.orders, { id: match.nextOrderId, from, to, army }],
    events: [{ day: match.day, title: 'Movement order queued', detail: `${label(from)} to ${label(to)}.` }, ...match.events],
  };
}

export function cancelOrder(match: Match, id: number): Match {
  const order = match.orders.find(candidate => candidate.id === id);
  if (!order) return match;

  return {
    ...match,
    orders: match.orders.filter(candidate => candidate.id !== id),
    events: [{ day: match.day, title: 'Movement order canceled', detail: `${label(order.from)} to ${label(order.to)}.` }, ...match.events],
  };
}

export function resolveMove(match: Match, { from, to, army }: Order, day: number, blocked = false): Match {
  const origin = match.territories[from];
  const destination = match.territories[to];
  if (!origin?.owned || !destination || (origin[army] ?? 0) < 1 || (army !== 'soldiers' && !destination.owned)) {
    return { ...match, events: [{ day, title: `Movement to ${label(to)} canceled`, detail: 'The army or its destination is no longer available.' }, ...match.events] };
  }
  const abandoned = !blocked && army === 'soldiers' && origin.soldiers === 1;
  const territories = blocked ? match.territories : {
    ...match.territories,
    [from]: abandoned ? releasePracticeTerritory(origin) : { ...origin, [army]: (origin[army] ?? 0) - 1 },
    [to]: { ...destination, owned: true, [army]: (destination[army] ?? 0) + 1 },
  };
  const title = blocked ? `Movement to ${label(to)} blocked` : destination.owned ? `Army arrived in ${label(to)}` : `${label(to)} joined your command`;
  const detail = blocked ? `Your army stayed in ${label(from)}.` : `${catalog[army].name} moved from ${label(from)}.${abandoned ? ' Its origin lost its garrison and became neutral. Stationary structures stayed in place.' : ''}`;
  return { ...match, territories, events: [{ day, title, detail }, ...match.events] };
}

export function payDay(match: Match, day: number): Match {
  const next = { ...match, day, orders: [] };
  const income = dailyIncome(next);
  const payout = { day, title: 'Daily income received', detail: `${money(income)} added to your treasury.` };
  return { ...next, treasury: match.treasury + income, events: [payout, ...next.events] };
}

export function advanceDay(match: Match, onMove?: (order: Order) => void): Match {
  const day = match.day + 1;
  const afterOrders = match.orders.reduce((current, order) => {
    const next = resolveMove(current, order, day);
    if (next.territories !== current.territories) onMove?.(order);
    return next;
  }, match);
  return payDay(afterOrders, day);
}

export function money(amount: number) {
  if (amount >= 1_000_000_000) return `$${amount / 1_000_000_000}B`;
  if (amount >= 1_000_000) return `$${amount / 1_000_000}M`;
  return `$${amount.toLocaleString('en-US')}`;
}
