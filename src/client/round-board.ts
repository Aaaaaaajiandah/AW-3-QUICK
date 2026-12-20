import { countriesWithin, countryById, findCountries, hasCountry, mapCountries, mapCountry, neighbors, type CountryId, type MapId } from '../game/board.ts';
import { type RoundView } from '../game/lobby.ts';
import { resolutionEffects } from '../game/resolution-effects.ts';
import { airSupport, isAircraft, normalCatalog, roundPurchaseProblem, shipName, type RoundArmy, type RoundItemId } from '../game/normal-shop.ts';
import { hyperloopLimit, richCatalog, shelterRules, type RichItemId } from '../game/rich-shop.ts';
import { artillerySupport, availableArmies, defendBonus, groundStats, money,
  type ArmyKind, type ArmyOrderAction, type RoundOrderAction } from '../game/rules.ts';
import { availableShips, isShip } from '../game/sea.ts';
import { terrainAt, terrainRules } from '../game/terrain.ts';
import { mountCommanderPanel } from './commander-panel.ts';
import { escapeHtml, timeLabel } from './dom.ts';
import { mountFleetPanel } from './fleet-panel.ts';
import { icon } from './icons.ts';
import { loadMap, type GameMap } from './map.ts';
import { mountOrbitalPanel } from './orbital-panel.ts';
import { mountRailgunPanel } from './railgun-panel.ts';

const items = Object.keys(normalCatalog) as RoundItemId[];
const groundArmies = Object.keys(groundStats) as ArmyKind[];
const aircraft = Object.keys(airSupport) as (keyof typeof airSupport)[];
const armies: RoundArmy[] = [...groundArmies, ...aircraft];
const actionNames: Record<ArmyOrderAction, string> = {
  move: 'Move / claim neutral', attack: 'Occupy rival country', raid: 'Attack only', defend: 'Defend', support: 'Support',
};
const contestsRival = (action: string | undefined) => action === 'attack' || action === 'raid';
const orderNames: Record<RoundOrderAction, string> = { ...actionNames, sail: 'Sail', engage: 'Engage', strike: 'Strike', icbm: 'ICBM strike', railgun: 'Railgun shot' };
const name = (id: CountryId) => countryById[id].name;
const countryPlacements = new Set<RichItemId>(['hyperloop', 'shelter', 'railgun', 'orbital', 'revive']);
type AimMode = { action: string; cannon?: string; salvo?: string; first?: CountryId };
type AimChoices = { form: HTMLFormElement; targets: Map<CountryId, string>; field?: HTMLSelectElement };

export function mountRoundBoard(root: HTMLElement, moves: HTMLElement, shop: HTMLElement, map: MapId,
  onFire: (fields: Record<string, string>) => Promise<void>, openShop: (item: string) => void,
  navigate: (screen: 'map' | 'moves' | 'shop') => void) {
  let selection: CountryId | null = null;
  let richPlacement: CountryId | null = null;
  let round: RoundView | null = null;
  let activeTime = 0;
  let atlas: GameMap | null = null;
  let pendingEffects: { next: RoundView; effects: NonNullable<ReturnType<typeof resolutionEffects>>; expires: number } | null = null;
  let rivals = new Set<CountryId>();
  let ruined = new Set<CountryId>();
  let sight = new Set<CountryId>();
  let aiming: AimMode | null = null;
  let firing = false;

  const countryOptions = mapCountries(map).map(({ id, name: label }) => `<option value="${id}">${escapeHtml(label)}</option>`).join('');
  root.innerHTML = `<div class="game-layout shared-layout">
    <section class="map-panel" aria-label="Shared round map">
      <div class="map-aim-toolbar" hidden><p role="status"></p>
        <div class="map-aim-picker" hidden><label>Eligible target<select data-aim-country></select></label>
          <button class="button primary" type="button" data-confirm-aim disabled>Select target</button></div>
        <button class="button secondary" type="button" data-cancel-aim>Cancel aim</button></div>
      <section class="map-strike-timers" aria-label="Strike countdowns" hidden></section>
      <div class="map-stage"><svg class="game-map" viewBox="0 0 960 600" aria-label="Interactive shared country map"></svg>
        <div class="map-tools" aria-label="Shared map controls">
          <button class="icon-button" type="button" data-round-zoom="in" aria-label="Zoom into selection" disabled>${icon('plus')}</button>
          <button class="icon-button" type="button" data-round-zoom="out" aria-label="Zoom out to region" disabled>${icon('minus')}</button>
        </div><span class="map-credit">Made with Natural Earth</span>
      </div>
      <div class="map-legend"><span><i class="legend-neutral" aria-hidden="true"></i>Neutral</span>
        <span><i class="legend-owned" aria-hidden="true"></i>Your territory</span>
        <span><i class="legend-rival" aria-hidden="true"></i>Other player</span>
        <span><i class="legend-selected" aria-hidden="true"></i>Selection</span>
        <span><i class="legend-unscouted" aria-hidden="true"></i>Unscouted</span>
        <span><i class="legend-ruined" aria-hidden="true"></i>Ruined</span>
        <span><i class="legend-danger" aria-hidden="true">!</i>Pending strike</span>${map === 'world' ? '<span><i class="legend-disputed" aria-hidden="true"></i>Disputed area</span>' : ''}</div>
    </section>
    <aside class="country-panel" aria-label="Shared country controls"><div class="territory-content">
      <div class="country-lookup">${map === 'world' ? '<label>Find a country<input type="search" placeholder="Name, code, or region" autocomplete="off"></label>' : ''}
      <label class="shared-selector">Inspect country<select>${countryOptions}</select></label>
      <label class="owned-picker" hidden>Your countries<select></select></label></div>
      <div class="shared-country"></div>
    </div></aside></div>
    <div class="summary shared-summary" aria-label="Shared match overview"></div>`;

  moves.innerHTML = `<section class="orbital-warnings" aria-label="Orbital warnings"><p class="sr-only" role="status"></p><div></div></section>
    <section class="round-admin-card">
      <div class="admin-panel-header"><h2>Country orders</h2>
        <label class="shared-selector">Country or sea zone<select data-move-origin>${countryOptions}</select></label></div>
      <div class="moves-order-grid">
        <div data-ground-orders></div>
        <section class="fleet-panel" aria-label="Naval zone" hidden></section>
      </div>
      <details class="fleet-panel railgun-panel" hidden></details>
    </section>
    <details class="round-inventory" data-normal-inventory open hidden>
      <summary>Inventory</summary>
      <div class="round-inventory-content"></div>
    </details>
    <details class="round-inventory" data-icbm-inventory hidden>
      <summary>ICBM inventory</summary>
      <div class="round-inventory-content"></div>
    </details>
    <details class="round-inventory" data-orbital-console hidden>
      <summary>Orbital Strike Cannon III</summary>
      <div class="round-inventory-content"></div>
    </details>
    <details class="round-inventory" data-commander hidden>
      <summary>Auto-commander</summary>
      <div class="round-inventory-content"></div>
    </details>
    <details class="round-inventory" data-recovery hidden>
      <summary>Recovery pool</summary>
      <div class="round-inventory-content"></div>
    </details>
    <details class="treasury-ledger" hidden>
      <summary>Treasury ledger</summary>
      <p class="account-detail" data-income-calculation hidden></p>
      <table aria-label="Last 20 treasury transactions">
        <thead><tr><th scope="col">Transaction</th><th scope="col">Change</th><th scope="col">Balance</th></tr></thead>
        <tbody></tbody>
      </table>
    </details>
    <div class="activity-content shared-activity" aria-label="Shared match activity"></div>`;

  shop.innerHTML = `<div class="round-admin-card">
    <div class="shop-checkout-header"><h2>Round purchases</h2><strong data-shop-budget></strong></div>
    <div class="shop-checkout-forms"><section data-normal-shop></section><section data-rich-shop></section></div>
    </div>`;
  const svg = root.querySelector('svg.game-map') as SVGSVGElement;
  const zoomIn = root.querySelector<HTMLButtonElement>('[data-round-zoom="in"]')!;
  const zoomOut = root.querySelector<HTMLButtonElement>('[data-round-zoom="out"]')!;
  const select = root.querySelector<HTMLSelectElement>('.shared-selector select')!;
  const ownedPicker = root.querySelector<HTMLSelectElement>('.owned-picker select')!;
  const search = root.querySelector<HTMLInputElement>('.country-lookup input');
  const panel = root.querySelector<HTMLElement>('.shared-country')!;
  const moveOrigin = moves.querySelector<HTMLSelectElement>('[data-move-origin]')!;
  const groundOrders = moves.querySelector<HTMLElement>('[data-ground-orders]')!;
  const fleet = mountFleetPanel(moves.querySelector<HTMLElement>('.fleet-panel[aria-label="Naval zone"]')!, map);
  const railgun = mountRailgunPanel(moves.querySelector<HTMLDetailsElement>('.railgun-panel')!, map, mapSelection);
  const inventory = moves.querySelector<HTMLDetailsElement>('[data-normal-inventory]')!;
  const inventoryContent = inventory.querySelector<HTMLElement>('.round-inventory-content')!;
  const normalContent = shop.querySelector<HTMLElement>('[data-normal-shop]')!;
  const richContent = shop.querySelector<HTMLElement>('[data-rich-shop]')!;
  const icbmInventory = moves.querySelector<HTMLDetailsElement>('[data-icbm-inventory]')!;
  const icbmContent = icbmInventory.querySelector<HTMLElement>('.round-inventory-content')!;
  const orbital = mountOrbitalPanel(moves.querySelector<HTMLElement>('.orbital-warnings')!,
    moves.querySelector<HTMLDetailsElement>('[data-orbital-console]')!);
  const commander = mountCommanderPanel(moves.querySelector<HTMLDetailsElement>('[data-commander]')!);
  const recovery = moves.querySelector<HTMLDetailsElement>('[data-recovery]')!;
  const recoveryContent = recovery.querySelector<HTMLElement>('.round-inventory-content')!;
  const ledger = moves.querySelector<HTMLDetailsElement>('.treasury-ledger')!;
  const transactions = ledger.querySelector<HTMLTableSectionElement>('tbody')!;
  const incomeCalculation = ledger.querySelector<HTMLElement>('[data-income-calculation]')!;
  const aimToolbar = root.querySelector<HTMLElement>('.map-aim-toolbar')!;
  const aimStatus = aimToolbar.querySelector('p')!;
  const cancelAimButton = aimToolbar.querySelector<HTMLButtonElement>('[data-cancel-aim]')!;
  const aimPicker = aimToolbar.querySelector<HTMLElement>('.map-aim-picker')!;
  const aimCountry = aimPicker.querySelector<HTMLSelectElement>('select')!;
  const confirmAim = aimPicker.querySelector<HTMLButtonElement>('button')!;
  const strikeTimers = root.querySelector<HTMLElement>('.map-strike-timers')!;

  function mapSelection() {
    if (!round || !selection || !atlas) return;
    const action = aiming?.action === 'ground' ? fieldValue('type') as ArmyOrderAction : undefined;
    const army = fieldValue('army') as RoundArmy | undefined;
    const railgunTargets = aiming?.action === 'railgun' ? railgun.destinations() : undefined;
    const targets = railgunTargets ?? (action ? new Set(legalTargets(selection, action, army).map(link => link.id)) : undefined);
    svg.classList.toggle('railgun-aim', Boolean(railgunTargets));
    atlas.update(selection, round.match, action || railgunTargets ? selection : null, rivals, targets, ruined, sight,
      { land: round.countryContacts, sea: round.seaContacts, orbital: round.orbital });
    refreshAim();
    updateZoomButtons();
  }

  function updateZoomButtons() {
    zoomIn.disabled = !atlas?.canZoomIn;
    zoomOut.disabled = !atlas?.canZoomOut;
  }

  function fieldValue(field: string) {
    return groundOrders.querySelector<HTMLSelectElement>(`select[name="${field}"]`)?.value;
  }

  function legalTargets(origin: CountryId, action: ArmyOrderAction, army?: RoundArmy) {
    if (action === 'defend') return [];
    if (action === 'support') {
      if (!army) return [];
      const range = isAircraft(army) ? airSupport[army].range : artillerySupport.range;
      return [...countriesWithin(origin, map, range)].filter(([id]) => !ruined.has(id) && !round?.match?.territories[id]?.owned)
        .map(([id, distance]) => ({ id, description: `${distance} ${distance === 1 ? 'link' : 'links'}` }));
    }
    return neighbors(origin, map).filter(({ id, kind }) => {
      if (ruined.has(id)) return false;
      if (id === 'TUR' && !round?.match?.territories[id]?.owned && !round?.match?.inventory?.europePass) return false;
      if (army === 'tanks' && kind === 'sea' && !terrainRules[terrainAt(id)].tankSeaEntry) return false;
      if (action === 'attack') return rivals.has(id);
      if (action === 'raid') return rivals.has(id) || (round?.garrisons[id] ?? 0) > 0;
      if (army && army !== 'soldiers') return round?.match?.territories[id]?.owned;
      return !rivals.has(id);
    }).map(({ id, kind }) => ({ id, description: kind }));
  }

  function loadArmyOptions(form: HTMLFormElement, previous?: string) {
    const origin = selection;
    const match = round?.match;
    if (!origin || !match) return;
    const action = fieldValue('type');
    const available = armies.filter(army => {
      if (isAircraft(army)) {
        if (action !== 'support' && (action !== 'defend' || army !== 'fighter')) return false;
        const ready = match.territories[origin].aircraft?.[army]?.filter(day => day <= match.day).length ?? 0;
        return ready > match.orders.filter(order => order.from === origin && order.army === army).length;
      }
      if (action === 'attack' && army !== 'soldiers') return false;
      if (action === 'support' && army !== 'artillery' || contestsRival(action) && army === 'artillery') return false;
      return availableArmies(match, origin, army) > 0;
    });
    const label = (army: RoundArmy) => {
      const item = normalCatalog[army].name;
      if (isAircraft(army)) return action === 'defend' ? `${item} (intercept)` : `${item} (+${airSupport[army].strength} support)`;
      return army === 'artillery' ? `${item} (+${artillerySupport.strength} support, ${groundStats[army].defense} defense)`
        : army === 'soldiers' ? `${item} (occupies territory)`
        : `${item} (${groundStats[army].attack} attack, ${groundStats[army].defense} defense)`;
    };
    form.querySelector<HTMLSelectElement>('[name="army"]')!.innerHTML = available.length
      ? available.map(army => `<option value="${army}" ${army === previous ? 'selected' : ''}>${label(army)}</option>`).join('')
      : '<option value="">No unit available</option>';
  }

  function updateOrderForm(form: HTMLFormElement, rebuildTargets: boolean, previous?: string) {
    if (!selection) return;
    const action = form.querySelector<HTMLSelectElement>('[name="type"]')!.value as ArmyOrderAction;
    const army = form.querySelector<HTMLSelectElement>('[name="army"]')!.value as RoundArmy | '';
    const destination = form.querySelector<HTMLSelectElement>('[name="to"]')!;
    const defending = action === 'defend';
    if (rebuildTargets) {
      const choices = legalTargets(selection, action, army || undefined);
      const stale = previous !== undefined && !choices.some(link => link.id === previous);
      destination.innerHTML = choices.length ? (stale ? '<option value="" selected disabled>Choose a new destination</option>' : '') + choices.map(link =>
        `<option value="${link.id}" ${link.id === previous ? 'selected' : ''}>${name(link.id)} (${link.description})</option>`).join('')
        : `<option value="">${action === 'support' ? 'No eligible country in range' : action === 'attack' ? 'No linked rival' : action === 'raid' ? 'No linked rival or neutral garrison' : 'No open route'}</option>`;
    }
    destination.disabled = defending;
    destination.closest('label')!.hidden = defending;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    button.textContent = action === 'attack' ? 'Review occupation' : action === 'raid' ? 'Review attack only' : `Queue ${action}`;
    button.disabled = !army || (!defending && !destination.value);
    const aim = form.querySelector<HTMLButtonElement>('[data-map-aim]')!;
    aim.hidden = defending;
    aim.disabled = !army || !Array.from(destination.options).some(option => option.value && !option.disabled);
    const preview = form.querySelector<HTMLElement>('[data-order-preview]')!;
    const target = destination.value as CountryId | '';
    const terrain = target ? terrainRules[terrainAt(target)] : terrainRules.open;
    if (!army) preview.textContent = 'Station an eligible, ready unit here to issue an order.';
    else if (isAircraft(army)) {
      const { range, strength, restDays } = airSupport[army];
      preview.textContent = defending ? 'Intercepts one air support mission against this airfield at the next resolution.'
        : `Adds ${strength} to an attack or neutral advance within ${range} links if it gets through air defenses. Returns here.${restDays ? ' Rests for one game day.' : ''}`;
    } else if (action === 'support') {
      preview.textContent = `Adds ${artillerySupport.strength} to one attack or neutral advance within ${artillerySupport.range} links. Artillery stays here.`;
    } else if (defending) preview.textContent = `Adds ${defendBonus} defense to this army for the next resolution.`;
    else if (contestsRival(action)) {
      const outcome = action === 'raid' ? 'A win removes one defending ground army and your army returns.' : 'A win moves your army in and transfers control.';
      preview.textContent = target
        ? `${outcome} Attack strength ${groundStats[army].attack - (army === 'tanks' ? terrain.tankPenalty : 0)} before support.${terrain.defenseBonus ? ` Defenders get +${terrain.defenseBonus} from ${terrain.name.toLowerCase()} terrain.` : ''}`
        : action === 'raid' ? 'Choose a linked rival country or neutral garrison.' : 'Choose a linked country held by another player.';
    }
    else if (target && !round?.match?.territories[target]?.owned) {
      const garrison = round?.garrisons[target] ?? 0;
      const defense = garrison * groundStats.soldiers.defense + (garrison ? terrain.defenseBonus : 0);
      const attack = groundStats[army].attack - (army === 'tanks' ? terrain.tankPenalty : 0);
      preview.textContent = garrison ? `Neutral advance. Attack ${attack} vs garrison defense ${defense} before support. Capture requires a higher score.`
        : 'Move into this neutral country to claim it at the day boundary.';
    }
    else preview.textContent = army === 'artillery' ? 'Artillery moves between countries you control.'
      : 'Moves to the selected country at the next day boundary.';
    const match = round?.match;
    if (army === 'soldiers' && match && (action === 'move' || contestsRival(action)) &&
      (match.territories[selection].soldiers === 1 || availableArmies(match, selection, 'soldiers') === 1)) {
      preview.textContent += ' If the last Soldiers army leaves or is lost, this country becomes neutral and the other stationed units are removed.';
    }
  }

  function updatePurchaseForm(form: HTMLFormElement) {
    if (!round?.match) return;
    const { match, phase, airfields } = round;
    const item = form.querySelector<HTMLSelectElement>('[name="item"]')!.value as RoundItemId;
    const place = form.querySelector<HTMLSelectElement>('[name="country"]')!;
    place.disabled = item === 'nuke';
    place.closest('label')!.hidden = place.disabled;
    const country = place.value as CountryId;
    const problem = phase !== 'running' ? 'Purchases require a running round.'
      : item !== 'nuke' && !country ? 'Hold a country with Soldiers to deploy this item.'
        : roundPurchaseProblem(match, map, country, item, airfields.includes(country));
    const product = normalCatalog[item];
    form.querySelector<HTMLElement>('[data-shop-preview]')!.textContent =
      `${product.description} Cost: $${product.price.toLocaleString('en-US')}.${problem ? ` ${problem}` : ''}`;
    form.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled = Boolean(problem);
    const aim = form.querySelector<HTMLButtonElement>('[data-map-aim]')!;
    aim.hidden = item === 'nuke';
    aim.disabled = phase !== 'running' || !Array.from(place.options).some(option => {
      const id = option.value;
      return hasCountry(map, id) && !roundPurchaseProblem(match, map, id, item, airfields.includes(id));
    });
  }

  function drawNormalShop(view: RoundView) {
    const previous = normalContent.querySelector<HTMLSelectElement>('[name="item"]')?.value;
    const held = mapCountries(map).filter(({ id }) => view.match?.territories[id]?.owned);
    const previousPlace = normalContent.querySelector<HTMLSelectElement>('[name="country"]')?.value;
    const place = held.some(({ id }) => id === previousPlace) ? previousPlace : selection;
    normalContent.innerHTML = `<h3>Standard purchase</h3><form class="account-form compact-form" data-form="round-command">
      <input type="hidden" name="type" value="purchase">
      <label>Item<select name="item">${items.map(item => `<option value="${item}" ${item === previous ? 'selected' : ''}>${normalCatalog[item].name} · ${money(normalCatalog[item].price)}</option>`).join('')}</select></label>
      <label>Deploy to<select name="country">${held.map(({ id, name: label }) =>
        `<option value="${id}" ${id === place ? 'selected' : ''}>${label}</option>`).join('') || '<option value="">No countries held</option>'}</select></label>
      <p class="account-detail" data-shop-preview aria-live="polite"></p>
      <div class="account-actions"><button class="button primary" type="submit" disabled>Buy standard item</button>
      <button class="button secondary" type="button" data-map-aim="standard-place">Place on map</button></div></form>`;
    updatePurchaseForm(normalContent.querySelector('form')!);
  }

  function drawCountry() {
    if (!round || !selection) return;
    const country = mapCountry(map, selection);
    const territory = round.match?.territories[selection];
    const own = territory?.owned ?? false;
    const owner = round.owners[selection];
    const status = ruined.has(selection) ? 'Ruined · No income' : own ? 'Your territory' : owner ? `Held by ${escapeHtml(owner)}` : 'Neutral';
    const terrain = terrainRules[terrainAt(selection)];
    const terrainHint = terrain.defenseBonus
      ? ` ${terrain.name} gives defenders +${terrain.defenseBonus}, lowers Tank attack by ${terrain.tankPenalty}, and blocks Tank landings by sea.` : '';
    const passHint = selection === 'TUR' && round.match && !own && !ruined.has(selection) && !round.match.inventory?.europePass
      ? '<p class="account-detail">Ground entry requires the Europe Pass from the Rich shop.</p>' : '';
    const heading = `<p class="country-region">${country.region}</p><h2>${country.name}</h2><p class="country-detail">${status}</p>
      <p class="account-detail">Terrain · ${terrain.name}.${terrainHint}</p>${passHint}`;
    if (!round.match || !own || !territory) {
      const contact = round.countryContacts[selection];
      if (ruined.has(selection)) {
        const claim = round.revivals.find(entry => entry.country === selection);
        panel.innerHTML = heading + (claim && round.phase === 'running'
          ? '<button class="button secondary" type="button" data-round-shop="revive">Open Country Revive</button>'
          : '<p class="country-detail">Country Revive is restricted to the qualifying former owner.</p>');
      }
      else if (contact) panel.innerHTML = heading + `${owner ? '' : '<p class="country-detail">Stationary structures can be claimed by incoming Soldiers.</p>'}<section class="country-facts" aria-label="Scouted assets">${owner ? armies.map(kind =>
        `<div><span>${normalCatalog[kind].name}</span><strong>${contact.units[kind]}</strong></div>`).join('') : ''}
        ${contact.industry ? `<div><span>Industrial Complex</span><strong>${owner ? 'Active' : 'Unoccupied'}</strong></div>` : ''}
        ${contact.airDefense ? `<div><span>Triple A guns</span><strong>${owner ? 'Active' : 'Unoccupied'}</strong></div>` : ''}
        ${contact.hyperloop ? '<div><span>Hyperloop Station</span><strong>Installed</strong></div>' : ''}
        ${contact.shelter ? '<div><span>Fallout Shelter</span><strong>Installed</strong></div>' : ''}
        ${contact.railgun ? '<div><span>Railgun Turret</span><strong>Installed</strong></div>' : ''}</section>`;
      else if (!sight.has(selection)) panel.innerHTML = heading + '<p class="country-detail">Unscouted · Stationed forces and structures are hidden.</p>';
      else panel.innerHTML = heading + `<p class="country-detail">Neutral garrison · ${round.garrisons[selection] ?? 0}</p>`;
      return;
    }

    const { match } = round;
    const open = round.phase === 'running';
    const hasAirfield = round.airfields.includes(country.id);
    const sheltered = Math.min(shelterRules.capacity, groundArmies.reduce((count, kind) => count + (territory[kind] ?? 0), 0));
    const aircraftFacts = aircraft.map(kind => {
      const days = territory.aircraft?.[kind] ?? [];
      const resting = days.filter(day => day > match.day).length;
      return `<div><span>${normalCatalog[kind].name}</span><strong>${days.length}${resting ? ` · ${resting} resting` : ''}</strong></div>`;
    }).join('');

    panel.innerHTML = `${heading}
      <div class="country-facts"><div><span>Occupying Soldiers</span><strong>${territory.soldiers}</strong></div>
        <div><span>Tanks</span><strong>${territory.tanks}</strong></div>
        <div><span>Artillery</span><strong>${territory.artillery ?? 0}</strong></div>
        <div><span>Industrial Complex</span><strong>${territory.industry ? 'Active' : 'Available slot'}</strong></div>
        <div><span>Triple A guns</span><strong>${territory.airDefense ? 'Active' : 'Available slot'}</strong></div>
        ${territory.hyperloop ? '<div><span>Hyperloop Station</span><strong>Installed</strong></div>' : ''}
        ${territory.shelter ? `<div><span>Fallout Shelter</span><strong>${sheltered} / ${shelterRules.capacity} sheltered</strong></div>` : ''}
        ${territory.railgun ? '<div><span>Railgun Turret</span><strong>Installed</strong></div>' : ''}
        ${hasAirfield ? `<div><span>Airfield</span><strong>Active</strong></div>${aircraftFacts}` : ''}</div>
      <p class="country-detail">Keep at least one Soldiers army stationed to hold this territory.</p>
      ${open ? `<div class="account-actions">
        <button class="button primary" type="button" data-open-moves="orders">Open Moves</button>
        <button class="button secondary" type="button" data-round-shop="soldiers">Open shop</button></div>` : ''}`;
  }

  function drawOrders(preserve: boolean) {
    if (!round || !selection) return;
    moveOrigin.value = selection;
    fleet.update(round, selection);
    railgun.update(round, selection);
    const heading = '<h3>Army orders</h3>';
    if (!round.match?.territories[selection]?.owned) {
      groundOrders.innerHTML = heading + '<p class="account-detail">Select a country you control to issue army orders.</p>';
      return;
    }
    if (round.phase !== 'running') {
      groundOrders.innerHTML = heading + `<p class="account-detail">${round.phase === 'paused' ? 'This round is paused.' : 'This round has ended.'}</p>`;
      return;
    }
    const selectedArmy = preserve ? fieldValue('army') : undefined;
    const selectedDestination = preserve ? fieldValue('to') : undefined;
    const action = preserve ? fieldValue('type') : 'move';
    groundOrders.innerHTML = heading + `<form class="account-form compact-form" data-form="round-command" data-order-form>
      <input type="hidden" name="from" value="${selection}">
      <label>Order<select name="type">${Object.entries(actionNames).map(([id, label]) =>
        `<option value="${id}" ${id === action ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label>Available unit<select name="army" required></select></label>
      <label>Destination<select name="to" required></select></label>
      <p class="account-detail" data-order-preview aria-live="polite"></p>
      <div class="account-actions"><button class="button primary" type="submit" disabled>Queue move</button>
        <button class="button secondary" type="button" data-map-aim="ground">Choose on map</button></div></form>`;
    const order = groundOrders.querySelector<HTMLFormElement>('[data-order-form]')!;
    loadArmyOptions(order, selectedArmy);
    updateOrderForm(order, true, selectedDestination);
  }

  function drawInventory(view: RoundView) {
    const { match, phase } = view;
    inventory.hidden = !match;
    if (!match) return;
    const count = match.inventory?.nuke ?? 0;
    const queued = match.orders.filter(order => order.action === 'strike').length;
    const selected = inventoryContent.querySelector<HTMLSelectElement>('[name="to"]')?.value;
    const running = phase === 'running';
    const targets = mapCountries(map).filter(({ id }) => rivals.has(id) && !ruined.has(id) &&
      !match.orders.some(order => order.action === 'strike' && order.to === id));
    inventoryContent.innerHTML = `<p class="account-detail">${normalCatalog.nuke.name} · ${count - queued} available · ${queued} queued</p>
      ${running && count > queued && targets.length ? `<form class="account-form compact-form" data-form="round-command" data-inventory-strike>
        <input type="hidden" name="type" value="strike">
        <label>Rival country<select name="to" required>
          <option value="">Choose a target</option>${targets.map(({ id, name: label }) =>
            `<option value="${id}" ${id === selected ? 'selected' : ''}>${label}</option>`).join('')}
        </select></label>
        <button class="button secondary" type="button" data-map-aim="nuke">Aim on map</button>
        <p class="account-detail">At the next day boundary, a successful strike ruins the country and destroys its structures. Ground armies in a Fallout Shelter can survive.</p>
        <button class="button primary" type="submit">Review strike</button>
      </form>` : running && count > queued ? '<p class="account-detail">No eligible rival countries.</p>' : ''}`;
  }

  function placementProblem(view: RoundView, id: CountryId | null, item: RichItemId, mount: string) {
    if (!view.match) return 'Join the round to place items.';
    if (item === 'revive') {
      const claim = view.revivals.find(entry => entry.country === id);
      if (!claim) return view.revivals.length ? 'Choose one of your ruined countries.' : 'You have no ruined countries with recorded losses.';
      return claim.qualified ? '' : 'Your treasury was below the required balance when you lost this country.';
    }
    if (item === 'railgun' && mount === 'battleship') {
      return id && availableShips(view.match, id, 'battleship') > 0 ? '' : 'Select waters with an available unmounted Battleship.';
    }
    const territory = id && view.match.territories[id];
    if (item === 'hyperloop' && !view.hyperloopEnabled) return 'Disabled for this round.';
    if (!territory?.owned || territory.soldiers < 1) return 'Select a country you control.';
    if (item === 'shelter' && territory.shelter) return 'This country already has a Fallout Shelter.';
    if (item === 'railgun' && territory.railgun) return 'This country already has a Railgun Turret.';
    if (item === 'orbital' && view.orbital.cannons.some(cannon => cannon.base === id)) return 'This country already hosts an orbital cannon.';
    if (item === 'orbital' && activeTime + view.orbital.chargeDays * view.dayMs + view.orbital.responseMs >= view.durationDays * view.dayMs)
      return 'There is too little time left to charge a cannon.';
    if (item === 'hyperloop' && territory.hyperloop) return 'This country already has a Hyperloop Station.';
    if (item === 'hyperloop' && view.income && view.income.activeStations >= hyperloopLimit) return `Limit of ${hyperloopLimit} active stations reached.`;
    return '';
  }

  function updateRichPurchase(form: HTMLFormElement) {
    if (!round?.match) return;
    const item = form.querySelector<HTMLSelectElement>('[name="item"]')!.value as RichItemId;
    const product = richCatalog[item];
    const place = form.querySelector<HTMLSelectElement>('[name="country"]')!;
    const loss = form.querySelector<HTMLInputElement>('[name="loss"]')!;
    const mount = form.querySelector<HTMLSelectElement>('[name="mount"]')!;
    const { match } = round;
    let problem = '';
    let placement = '';
    mount.disabled = item !== 'railgun';
    mount.closest('label')!.hidden = mount.disabled;
    loss.disabled = item !== 'revive';
    const needsSite = countryPlacements.has(item);
    place.disabled = !needsSite;
    place.closest('label')!.hidden = !needsSite;
    const aim = form.querySelector<HTMLButtonElement>('[data-map-aim]')!;
    aim.hidden = !needsSite;
    aim.disabled = round.phase !== 'running';
    aim.textContent = item === 'revive' ? 'Choose crater on map' : 'Place on map';
    if (needsSite) {
      const sites = item === 'revive' ? round.revivals.map(claim => claim.country)
        : mapCountries(map).filter(({ id }) => item === 'railgun' && mount.value === 'battleship'
          ? availableShips(match, id, 'battleship') > 0 : match.territories[id]?.owned).map(({ id }) => id);
      const options = '<option value="">Choose a country</option>' +
        sites.map(id => `<option value="${id}">${escapeHtml(name(id))}</option>`).join('');
      if (place.innerHTML !== options) place.innerHTML = options;
      const site = richPlacement && sites.includes(richPlacement) ? richPlacement : null;
      place.value = site ?? '';
      problem = placementProblem(round, site, item, mount.value);
      if (item === 'revive') {
        const claim = round.revivals.find(entry => entry.country === site);
        loss.value = claim ? String(claim.loss) : '';
      }
      if (!problem && site) placement = item === 'revive' ? ` Restore ${name(site)} with one Soldiers army.` :
        item === 'railgun' && mount.value === 'battleship' ? ` Mount in ${name(site)} waters.` : ` Placement in ${name(site)}.`;
    } else if (item === 'europePass') {
      if (!hasCountry(map, 'TUR')) problem = 'Türkiye is outside this round’s map.';
      else if (match.inventory?.europePass) problem = 'You already have a pass for this round.';
    } else if (item === 'commander') {
      if (match.commander) problem = 'The auto-commander is already unlocked for this round.';
    } else if (item === 'interceptor') {
      problem = round.orbital.warnings.length ? 'Activate from the incoming strike warning above the map.' : 'Available only while you have an incoming strike warning.';
    }
    if (!problem && round.phase !== 'running') problem = 'Purchases require a running round.';
    if (!problem && match.treasury < product.price) problem = 'Insufficient funds.';
    const preview = form.querySelector<HTMLElement>('[data-rich-preview]')!;
    const detail = `${product.description}${placement}${problem ? ` ${problem}` : ''}`;
    if (preview.textContent !== detail) preview.textContent = detail;
    const buy = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    buy.hidden = item === 'interceptor';
    buy.disabled = Boolean(problem);
    const warning = form.querySelector<HTMLButtonElement>('[data-shop-warning]')!;
    warning.hidden = item !== 'interceptor' || !round.orbital.warnings.length;
  }

  function updateRecoveryCount(form: HTMLFormElement) {
    const army = form.querySelector<HTMLSelectElement>('[name="army"]')!.value as ArmyKind;
    const field = form.querySelector<HTMLInputElement>('[name="count"]')!;
    const available = round?.match?.recovery?.[army] ?? 0;
    field.max = String(available);
    field.value = String(Math.min(available, Number(field.value) || 1));
  }

  function drawRecovery(view: RoundView) {
    const pool = view.match?.recovery;
    const available = groundArmies.filter(kind => (pool?.[kind] ?? 0) > 0);
    recovery.hidden = available.length === 0;
    if (recovery.hidden) {
      recoveryContent.replaceChildren();
      return;
    }
    const total = available.reduce((count, kind) => count + (pool?.[kind] ?? 0), 0);
    recovery.querySelector('summary')!.textContent = `Recovery pool · ${total}`;
    const owned = mapCountries(map).filter(({ id }) => view.match?.territories[id]?.owned && !ruined.has(id));
    const previousArmy = recoveryContent.querySelector<HTMLSelectElement>('[name="army"]')?.value;
    const previousCountry = recoveryContent.querySelector<HTMLSelectElement>('[name="country"]')?.value ?? selection;
    const previousCount = recoveryContent.querySelector<HTMLInputElement>('[name="count"]')?.valueAsNumber || 1;
    recoveryContent.innerHTML = `<p class="account-detail">${available.map(kind => `${normalCatalog[kind].name} · ${pool?.[kind]}`).join(' · ')}</p>
      ${owned.length === 0 ? '<p class="account-detail">An intact country under your control is required to redeploy these armies.</p>' : ''}
      ${view.phase === 'running' && owned.length > 0 ? `<form class="account-form compact-form" data-form="round-command">
        <input type="hidden" name="type" value="redeploy">
        <label>Army type<select name="army">${available.map(kind =>
          `<option value="${kind}" ${kind === previousArmy ? 'selected' : ''}>${normalCatalog[kind].name} (${pool?.[kind]})</option>`).join('')}</select></label>
        <label>Armies to redeploy<input type="number" name="count" min="1" step="1" value="${previousCount}" required></label>
        <label>Redeploy to<select name="country">${owned.map(({ id, name: label }) =>
          `<option value="${id}" ${id === previousCountry ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <button class="button primary" type="submit">Redeploy armies</button>
      </form>` : ''}`;
    const form = recoveryContent.querySelector('form');
    if (form) updateRecoveryCount(form);
  }

  function drawRichShop(view: RoundView) {
    if (!view.match) return;
    const previousItem = richContent.querySelector<HTMLSelectElement>('[name="item"]')?.value;
    const previousMount = richContent.querySelector<HTMLSelectElement>('[name="mount"]')?.value;
    richContent.innerHTML = `<h3>Rich purchase</h3><form class="account-form compact-form" data-form="round-command" data-rich-purchase>
      <input type="hidden" name="type" value="purchase"><input type="hidden" name="loss" disabled>
      <label>Rich item<select name="item">${Object.entries(richCatalog).map(([id, product]) =>
        `<option value="${id}" ${id === previousItem ? 'selected' : ''}>${product.name} — ${money(product.price)}</option>`).join('')}</select></label>
      <label hidden>Railgun mount<select name="mount" disabled>
        <option value="country">Country turret</option>
        <option value="battleship" ${previousMount === 'battleship' ? 'selected' : ''}>Battleship turret</option>
      </select></label>
      <label hidden>Placement<select name="country" required disabled></select></label>
      <p class="account-detail" data-rich-preview aria-live="polite"></p>
      <button class="button secondary" type="button" data-map-aim="place" hidden>Place on map</button>
      <button class="button secondary" type="button" data-shop-warning hidden>View incoming strike</button>
      <button class="button primary" type="submit" disabled>Buy rich item</button>
    </form>`;
    updateRichPurchase(richContent.querySelector<HTMLFormElement>('form')!);
  }

  function drawIcbmInventory(view: RoundView) {
    const { match, phase, countryContacts } = view;
    icbmInventory.hidden = !match;
    if (!match) return;
    const previousTarget = icbmContent.querySelector<HTMLSelectElement>('[name="target"]')?.value;
    const pending = match.orders.filter(order => order.action === 'icbm');
    const count = (match.inventory?.icbm ?? 0) - pending.length;
    const targets = mapCountries(map).flatMap(({ id, name: label }) => {
      const contact = countryContacts[id];
      if (!contact) return [];
      return groundArmies.filter(army => contact.units[army] > 0 && !pending.some(order => order.to === id && order.army === army))
        .map(army => ({ value: `${id}/${army}`, label: `${label} · ${normalCatalog[army].name} (${contact.units[army]})` }));
    });
    icbmContent.innerHTML = `<p class="account-detail">ICBM · ${count} available · ${pending.length} queued${map === 'world' ? ` · Europe Pass ${match.inventory?.europePass ? 'active' : 'none'}` : ''}</p>
    ${phase === 'running' && count > 0 && targets.length ? `<form class="account-form compact-form" data-form="round-command">
      <input type="hidden" name="type" value="icbm">
      <label>Scouted rival ground stack<select name="target" required>
        <option value="">Choose a target</option>${targets.map(({ value, label }) =>
          `<option value="${value}" ${value === previousTarget ? 'selected' : ''}>${label}</option>`).join('')}
      </select></label>
      <button class="button secondary" type="button" data-map-aim="icbm">Aim ICBM on map</button>
      <p class="account-detail">A successful order removes the selected stack at the next day boundary.</p>
      <button class="button secondary" type="submit">Review ICBM order</button>
    </form>` : phase === 'running' && count > 0 ? '<p class="account-detail">No eligible scouted ground stacks.</p>' : ''}`;
  }

  function drawActivity() {
    if (!round) return;
    const { match, phase, treasuryHistory, income } = round;
    const summary = root.querySelector<HTMLElement>('.shared-summary')!;
    const activity = moves.querySelector<HTMLElement>('.shared-activity')!;
    summary.hidden = !match;
    ledger.hidden = treasuryHistory.length === 0;
    activity.hidden = !match;
    drawInventory(round);
    drawIcbmInventory(round);
    commander.update(round);
    drawRecovery(round);
    if (!match || !income) return;
    const territoryCount = Object.values(match.territories).filter(territory => territory.owned).length;
    const stats = [['flag', 'Countries held', String(territoryCount)], ['treasury', 'Treasury', money(match.treasury)],
      ['income', 'Daily income', money(income.payout)], ['orders', 'Orders queued', String(match.orders.length)]] as const;
    summary.innerHTML = stats.map(([key, label, value]) => `<div class="summary-stat"><span>${icon(key)}</span><div><span>${label}</span><strong>${value}</strong></div></div>`).join('');
    incomeCalculation.hidden = !round.hyperloopEnabled;
    incomeCalculation.textContent = `Daily income ${money(income.base)} × 1.1^${income.activeStations} = ${money(income.payout)} (${income.activeStations} active ${income.activeStations === 1 ? 'station' : 'stations'}).`;
    transactions.innerHTML = treasuryHistory.map(({ day, description, amount, balance }) => {
      const sign = amount < 0 ? '−' : amount > 0 ? '+' : '';
      return `<tr><td>${escapeHtml(description)}<span>Day ${day}</span></td>
        <td>${sign}${money(Math.abs(amount))}</td><td>${money(balance)}</td></tr>`;
    }).join('');
    activity.innerHTML = `<section><h2>Order queue</h2>${match.orders.length ? match.orders.map(order => {
      const origin = name(order.from) + (isShip(order.army) ? ' waters' : '');
      const destination = name(order.to) + (order.action === 'sail' ? ' waters' : '');
      const route = order.from === order.to && order.action !== 'railgun' ? origin : `${origin} to ${destination}`;
      const unit = order.targetArmy ? `${order.count} × ${normalCatalog[order.targetArmy].name}`
        : isShip(order.army) ? shipName(order.army) : order.army === 'railgun' ? richCatalog.railgun.name : normalCatalog[order.army].name;
      return `<div class="log-row"><div><strong>${route}</strong><span>${orderNames[order.action ?? 'move']} · ${unit} · Next day</span></div>
        ${phase === 'running' ? `<button data-round-cancel="${order.id}" class="button secondary" type="button">Cancel</button>` : ''}</div>`;
    }).join('')
      : '<p class="empty-list">No orders queued.</p>'}</section><section><h2>Recent activity</h2>
      ${match.events.slice(0, 8).map(event => `<div class="log-row"><div><strong>${escapeHtml(event.title)}</strong><span>${escapeHtml(event.detail)}</span></div><span>Day ${event.day}</span></div>`).join('')}</section>`;
  }

  function aimButton(mode: AimMode) {
    const scope = mode.action === 'place' ? richContent : mode.action === 'standard-place' ? normalContent : mode.salvo ? moves.querySelector(`[data-salvo="${mode.salvo}"]`) :
      mode.cannon ? moves.querySelector(`[data-cannon="${mode.cannon}"]`) : moves;
    return scope?.querySelector<HTMLButtonElement>(`[data-map-aim="${mode.action}"]`) ?? null;
  }

  function aimChoices(mode: AimMode): AimChoices | null {
    const button = aimButton(mode);
    const form = button?.form;
    if (!form || button.disabled || button.hidden || !round || round.phase !== 'running') return null;
    if (mode.action === 'standard-place') {
      const item = (form.elements.namedItem('item') as HTMLSelectElement).value as RoundItemId;
      const { match, airfields } = round;
      if (!match || item === 'nuke') return null;
      const targets = mapCountries(map).filter(({ id }) => !roundPurchaseProblem(match, map, id, item, airfields.includes(id)));
      return { form, targets: new Map(targets.map(({ id }) => [id, id])) };
    }
    if (mode.action === 'place') {
      const item = (form.elements.namedItem('item') as HTMLSelectElement).value as RichItemId;
      const mount = (form.elements.namedItem('mount') as HTMLSelectElement).value;
      if (!countryPlacements.has(item)) return null;
      const targets = mapCountries(map).filter(({ id }) => !placementProblem(round!, id, item, mount));
      return { form, targets: new Map(targets.map(({ id }) => [id, id])) };
    }
    if (mode.action === 'orbital-intercept') {
      const warning = round.orbital.warnings.find(w => String(w.id) === mode.salvo);
      return warning?.eligible && activeTime <= warning.dueAt ? { form, targets: new Map([[warning.base, warning.base]]) } : null;
    }
    const fieldName = ['nuke', 'ground', 'fleet'].includes(mode.action) ? 'to' : 'target';
    const field = form.querySelector<HTMLSelectElement>(`select[name="${fieldName}"]`);
    if (!field || field.disabled) return null;
    const targets = new Map<CountryId, string>();
    const preferred = field.value.split('/')[1];
    for (const option of field.options) {
      const [country, stack] = option.value.split('/');
      if (!hasCountry(map, country) || option.disabled) continue;
      if (!targets.has(country) || stack === preferred) targets.set(country, option.value);
    }
    if (mode.first && !targets.has(mode.first)) mode.first = undefined;
    if (mode.first) targets.delete(mode.first);
    return { form, targets, field };
  }

  function cancelAim(restoreFocus = false) {
    const trigger = aiming && aimButton(aiming);
    const fromShop = aiming?.action === 'place' || aiming?.action === 'standard-place';
    aiming = null;
    aimToolbar.hidden = true;
    aimPicker.hidden = true;
    aimCountry.replaceChildren();
    atlas?.setAimTargets(null);
    if (round && selection) mapSelection();
    if (restoreFocus) {
      if (trigger) {
        navigate(fromShop ? 'shop' : 'moves');
        trigger.focus();
      }
    }
  }

  function refreshAim() {
    if (!aiming) return;
    const choices = aimChoices(aiming);
    if (!choices) {
      cancelAim();
      return;
    }
    atlas?.setAimTargets(new Set(choices.targets.keys()));
    const current = aimCountry.value;
    const targets = [...choices.targets.keys()];
    const key = targets.join(',');
    if (aimCountry.dataset.targets !== key || !aimCountry.options.length) {
      aimCountry.dataset.targets = key;
      aimCountry.innerHTML = '<option value="">Choose a country</option>' + targets.map(id =>
        `<option value="${id}">${escapeHtml(name(id))}</option>`).join('');
      aimCountry.value = targets.includes(current as CountryId) ? current : '';
    }
    aimPicker.hidden = targets.length === 0;
    confirmAim.disabled = !aimCountry.value;
    let instruction = 'No eligible countries for this action.';
    if (choices.targets.size) {
      if (aiming.action === 'place' || aiming.action === 'standard-place') instruction = 'Choose a highlighted place or select a country to review the purchase.';
      else if (aiming.action === 'ground' || aiming.action === 'fleet') instruction = 'Choose a highlighted destination to review the order in Moves.';
      else if (aiming.action === 'orbital-intercept') instruction = `Click the highlighted cannon’s country to intercept for ${money(richCatalog.interceptor.price)}.`;
      else if (aiming.action === 'orbital-salvo') instruction = aiming.first ?
        `${name(aiming.first)} locked. Click a second country to launch both shots.` : 'Click the first of two countries. The second click launches the salvo.';
      else instruction = 'Click a highlighted country to fire and start the countdown.';
    }
    if (aimStatus.textContent !== instruction) aimStatus.textContent = instruction;
  }

  async function fireAimedOrder(form: HTMLFormElement, target: CountryId) {
    const fields = Object.fromEntries(new FormData(form).entries()) as Record<string, string>;
    cancelAim();
    firing = true;
    aimToolbar.hidden = false;
    cancelAimButton.hidden = true;
    aimStatus.textContent = `Locking ${name(target)}…`;
    try {
      await onFire(fields);
      aimToolbar.hidden = true;
    } catch (error) {
      aimStatus.textContent = error instanceof Error ? error.message : 'Could not fire. Aim again to retry.';
      cancelAimButton.textContent = 'Dismiss';
      cancelAimButton.hidden = false;
    } finally {
      firing = false;
    }
  }

  function chooseFromMap(id: CountryId) {
    if (firing) return;
    if (aiming) {
      const mode = aiming;
      const choices = aimChoices(mode);
      const value = choices?.targets.get(id);
      if (!choices || !value) {
        aimStatus.textContent = `${name(id)} is outside the eligible area.`;
        return;
      }
      if (mode.action === 'place' || mode.action === 'standard-place') {
        cancelAim();
        choose(id);
        openShop((choices.form.elements.namedItem('item') as HTMLSelectElement).value);
        const buy = choices.form.querySelector<HTMLButtonElement>('button[type="submit"]');
        if (buy && !buy.disabled) buy.focus();
        return;
      }
      if (mode.action === 'ground' || mode.action === 'fleet') {
        cancelAim();
        choices.field!.value = value;
        if (mode.action === 'ground') updateOrderForm(choices.form, false);
        navigate('moves');
        choices.form.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
        return;
      }
      if (mode.action === 'orbital-salvo' && !mode.first) {
        mode.first = id;
        refreshAim();
        return;
      }
      if (choices.field) choices.field.value = mode.first ?? value;
      if (mode.cannon) {
        choices.field!.dispatchEvent(new Event('change', { bubbles: true }));
        choices.form.querySelector<HTMLSelectElement>('[name="secondTarget"]')!.value = mode.first ? value : '';
      } else if (mode.action === 'railgun') {
        choices.field!.dispatchEvent(new Event('change', { bubbles: true }));
      }
      void fireAimedOrder(choices.form, id);
      return;
    }
    choose(id);
  }

  function choose(id: CountryId) {
    if (!hasCountry(map, id)) return;
    selection = id;
    richPlacement = id;
    if (![...select.options].some(option => option.value === id)) {
      if (search) search.value = '';
      updateOptions();
    }
    select.value = id;
    ownedPicker.value = round?.match?.territories[id]?.owned ? id : '';
    drawCountry();
    drawOrders(false);
    const richPurchase = richContent.querySelector<HTMLFormElement>('[data-rich-purchase]');
    if (richPurchase) updateRichPurchase(richPurchase);
    mapSelection();
  }

  function updateOptions() {
    const options = findCountries(map, search?.value ?? '');
    select.innerHTML = (options.length ? '<option value="" disabled>Select a country</option>' : '<option value="">No countries found</option>')
      + options.map(({ id, name: label }) => `<option value="${id}">${escapeHtml(label)}</option>`).join('');
    select.value = selection && options.some(({ id }) => id === selection) ? selection : '';
  }

  select.addEventListener('change', () => choose(select.value as CountryId));
  ownedPicker.addEventListener('change', () => choose(ownedPicker.value as CountryId));
  moveOrigin.addEventListener('change', () => choose(moveOrigin.value as CountryId));
  normalContent.addEventListener('change', event => {
    const field = event.target;
    if (field instanceof HTMLSelectElement && field.form) updatePurchaseForm(field.form);
  });
  normalContent.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-map-aim]');
    if (button && !firing) beginAim({ action: 'standard-place' });
  });
  aimCountry.addEventListener('change', () => {
    confirmAim.disabled = !aimCountry.value;
    if (aimCountry.value) atlas?.focusCountry(aimCountry.value as CountryId);
  });
  confirmAim.addEventListener('click', () => {
    if (aimCountry.value) chooseFromMap(aimCountry.value as CountryId);
  });
  richContent.addEventListener('change', event => {
    const field = event.target;
    if (!(field instanceof HTMLSelectElement) || !field.form) return;
    if (field.name === 'item' || field.name === 'mount') {
      updateRichPurchase(field.form);
      refreshAim();
    }
    if (field.name === 'country') {
      richPlacement = field.value ? field.value as CountryId : null;
      updateRichPurchase(field.form);
    }
  });
  recoveryContent.addEventListener('change', event => {
    const field = event.target;
    if (field instanceof HTMLSelectElement && field.name === 'army' && field.form) updateRecoveryCount(field.form);
  });
  groundOrders.addEventListener('change', event => {
    const field = event.target;
    if (!(field instanceof HTMLSelectElement) || !field.form) return;
    if (!field.form.hasAttribute('data-order-form')) return;
    if (field.name === 'type') loadArmyOptions(field.form, fieldValue('army'));
    const changedOrder = field.name === 'type' || field.name === 'army';
    updateOrderForm(field.form, changedOrder, field.name === 'type' ? undefined : fieldValue('to'));
    if (changedOrder) mapSelection();
  });
  richContent.addEventListener('click', event => {
    const trigger = (event.target as Element).closest<HTMLButtonElement>('[data-map-aim], [data-shop-warning]');
    if (!trigger || firing) return;
    if (trigger.hasAttribute('data-shop-warning')) {
      navigate('moves');
      orbital.focusWarning();
    }
    else beginAim({ action: 'place' });
  });
  root.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-round-shop], [data-open-moves], [data-cancel-aim]');
    if (!button || firing) return;
    if (button.dataset.roundShop) openShop(button.dataset.roundShop);
    else if (button.dataset.openMoves) {
      navigate('moves');
      if (button.dataset.openMoves === 'warning') orbital.focusWarning();
      else moveOrigin.focus();
    } else cancelAim(true);
  });
  moves.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-map-aim]');
    if (!button?.dataset.mapAim || firing) return;
    beginAim({ action: button.dataset.mapAim, cannon: button.closest<HTMLElement>('[data-cannon]')?.dataset.cannon,
      salvo: button.closest<HTMLElement>('[data-salvo]')?.dataset.salvo });
  });

  function beginAim(mode: AimMode) {
    navigate('map');
    aiming = mode;
    cancelAimButton.hidden = false;
    cancelAimButton.textContent = 'Cancel aim';
    aimToolbar.hidden = false;
    if (atlas) mapSelection();
    else refreshAim();
    if (aiming) {
      aimToolbar.scrollIntoView({ block: 'nearest' });
      (aimPicker.hidden ? svg : aimCountry).focus({ preventScroll: true });
    }
  }
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && aiming) cancelAim(true);
  });
  search?.addEventListener('input', updateOptions);
  svg.addEventListener('mapviewchange', updateZoomButtons);
  zoomIn.addEventListener('click', () => atlas?.zoomBy(1, selection));
  zoomOut.addEventListener('click', () => atlas?.zoomBy(-1, selection));
  svg.addEventListener('click', event => {
    const id = (event.target as Element).closest<SVGElement>('[data-map-id]')?.dataset.mapId;
    if (id) chooseFromMap(id as CountryId);
  });
  svg.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const id = (event.target as SVGElement).dataset.mapId;
    if (id) {
      event.preventDefault();
      chooseFromMap(id as CountryId);
    }
  });
  void loadMap(svg, map).then(loaded => {
    atlas = loaded;
    mapSelection();
    if (pendingEffects && round?.id === pendingEffects.next.id && performance.now() < pendingEffects.expires) {
      const { next, effects } = pendingEffects;
      atlas.animateMovements(next.movements);
      atlas.animateBattles(effects.sites, effects.battleDelay);
    }
    pendingEffects = null;
  }).catch(() => {
    svg.innerHTML = '<text x="480" y="300" text-anchor="middle" class="map-error">Map unavailable. Use the country selector.</text>';
  });

  function openRichShop(item: string) {
    const field = richContent.querySelector<HTMLSelectElement>('[name="item"]')!;
    field.value = item;
    updateRichPurchase(field.form!);
    field.focus();
  }

  function updateStrikeCountdowns() {
    const paused = round?.phase === 'paused';
    for (const timer of strikeTimers.querySelectorAll<HTMLElement>('[data-impact-at]')) {
      const remaining = Number(timer.dataset.impactAt) - activeTime;
      timer.textContent = remaining < 0 ? 'Awaiting resolution' : `${timeLabel(remaining)} to impact${paused ? ' · Paused' : ''}`;
    }
  }

  function drawStrikeTimers(view: RoundView) {
    const dayBoundary = (view.completedDays + 1) * view.dayMs;
    const timers = view.match?.orders.flatMap(order => order.action === 'strike' || order.action === 'icbm' || order.action === 'railgun' ?
      [{ label: `${orderNames[order.action]} · ${name(order.to)}`, dueAt: dayBoundary }] : []) ?? [];
    for (const cannon of view.orbital.cannons) {
      if (cannon.dueAt !== null) timers.push({ label: `Orbital strike · ${cannon.targets.map(name).join(', ')}`, dueAt: cannon.dueAt });
    }
    for (const warning of view.orbital.warnings) {
      timers.push({ label: `Incoming orbital strike · ${warning.targets.map(name).join(', ')}`, dueAt: warning.dueAt });
    }
    strikeTimers.hidden = timers.length === 0;
    strikeTimers.innerHTML = timers.map(({ label, dueAt }) =>
      `<div><strong>${escapeHtml(label)}</strong><span data-impact-at="${dueAt}"></span></div>`).join('') +
      (view.orbital.warnings.length ? '<button class="button secondary" type="button" data-open-moves="warning">View warnings in Moves</button>' : '');
    updateStrikeCountdowns();
  }

  return {
    leaveMap() {
      if (aiming) cancelAim();
    },
    inspectCountry(country: CountryId) {
      choose(country);
      select.focus();
    },
    selectShopItem(item: string, useMapSelection = false) {
      if (!round?.match) return false;
      if (Object.hasOwn(richCatalog, item)) {
        if (item === 'orbital' && (!richPlacement || !round.match.territories[richPlacement]?.owned)) {
          const placement = mapCountries(map).find(({ id }) => round?.match?.territories[id]?.owned);
          if (placement) richPlacement = placement.id;
        }
        if (item === 'revive' && !round.revivals.some(claim => claim.country === richPlacement)) {
          const claim = round.revivals.find(entry => entry.qualified) ?? round.revivals[0];
          if (claim) richPlacement = claim.country;
        }
        openRichShop(item);
        return true;
      }
      if (!Object.hasOwn(normalCatalog, item)) return false;
      const form = normalContent.querySelector<HTMLFormElement>('form')!;
      const field = form.querySelector<HTMLSelectElement>('[name="item"]')!;
      field.value = item;
      if (useMapSelection && selection && round.match.territories[selection]?.owned) {
        form.querySelector<HTMLSelectElement>('[name="country"]')!.value = selection;
      }
      updatePurchaseForm(form);
      field.focus();
      return true;
    },
    updateClock(activeMs: number) {
      activeTime = activeMs;
      updateStrikeCountdowns();
      orbital.updateClock(activeMs);
      atlas?.updateOrbitTime(activeMs);
      const item = richContent.querySelector<HTMLSelectElement>('[name="item"]');
      if (!shop.closest('[hidden]') && item?.value === 'orbital' && item.form) updateRichPurchase(item.form);
      if (aiming?.action.startsWith('orbital')) refreshAim();
    },
    update(next: RoundView, home: CountryId | null) {
      if (round?.id === next.id && round.revision === next.revision) return;
      const newRound = round?.id !== next.id;
      const effects = resolutionEffects(round, next);
      if (newRound) {
        cancelAim();
        pendingEffects = null;
        atlas?.animateBattles([]);
      }
      round = next;
      activeTime = next.activeMs;
      rivals = new Set(Object.keys(next.owners).filter(id => !next.match?.territories[id as CountryId]?.owned) as CountryId[]);
      ruined = new Set(next.ruined);
      sight = new Set(next.visibility.land);
      if (newRound || !selection) {
        selection = home ?? 'JPN';
        richPlacement = selection;
      }
      select.value = selection;
      ownedPicker.closest('label')!.hidden = !next.match;
      const held = mapCountries(map).filter(({ id }) => next.match?.territories[id]?.owned);
      ownedPicker.innerHTML = held.length ? '<option value="">Select an owned country</option>' + held.map(({ id, name: label }) =>
        `<option value="${id}">${label}</option>`).join('') : '<option value="">No countries held</option>';
      ownedPicker.disabled = held.length === 0;
      ownedPicker.value = next.match?.territories[selection]?.owned ? selection : '';
      drawCountry();
      drawOrders(!newRound);
      drawActivity();
      shop.firstElementChild!.toggleAttribute('hidden', !next.match);
      if (next.match) {
        shop.querySelector('[data-shop-budget]')!.textContent = `${money(next.match.treasury)} available`;
        drawNormalShop(next);
        drawRichShop(next);
      }
      orbital.update(next, rivals);
      drawStrikeTimers(next);
      atlas?.updateOrbitTime(next.activeMs);
      mapSelection();
      if (effects) {
        if (atlas) {
          atlas.animateMovements(next.movements);
          atlas.animateBattles(effects.sites, effects.battleDelay);
        } else pendingEffects = { next, effects, expires: performance.now() + 2500 };
      }
    },
  };
}
