import { countryById, findCountries, hasCountry, mapCountries, mapCountry, neighbors, type CountryId, type MapId } from '../game/board.ts';
import { type RoundView } from '../game/lobby.ts';
import { availableArmies, catalog, dailyIncome, defendBonus, groundStats, money, purchaseProblem,
  type ArmyKind, type ArmyOrderAction, type ItemId } from '../game/rules.ts';
import { escapeHtml } from './dom.ts';
import { icon } from './icons.ts';
import { loadMap, type GameMap } from './map.ts';

const items = Object.keys(catalog) as ItemId[];
const armies = Object.keys(groundStats) as ArmyKind[];
const actionNames: Record<ArmyOrderAction, string> = { move: 'Move', attack: 'Attack', defend: 'Defend' };
const name = (id: CountryId) => countryById[id].name;

export function mountRoundBoard(root: HTMLElement, map: MapId) {
  let selection: CountryId | null = null;
  let round: RoundView | null = null;
  let atlas: GameMap | null = null;
  let rivals = new Set<CountryId>();

  root.innerHTML = `<div class="game-layout shared-layout">
    <section class="map-panel" aria-label="Shared round map">
      <div class="map-stage"><svg class="game-map" viewBox="0 0 960 600" aria-label="Interactive shared country map"></svg>
        <div class="map-tools" aria-label="Shared map controls">
          <button class="icon-button" type="button" data-round-zoom="in" aria-label="Zoom into selection" disabled>${icon('plus')}</button>
          <button class="icon-button" type="button" data-round-zoom="out" aria-label="Zoom out to region" disabled>${icon('minus')}</button>
        </div><span class="map-credit">Made with Natural Earth</span>
      </div>
      <div class="map-legend"><span><i class="legend-neutral" aria-hidden="true"></i>Neutral</span>
        <span><i class="legend-owned" aria-hidden="true"></i>Your territory</span>
        <span><i class="legend-rival" aria-hidden="true"></i>Other player</span>
        <span><i class="legend-selected" aria-hidden="true"></i>Selection</span>${map === 'world' ? '<span><i class="legend-disputed" aria-hidden="true"></i>Disputed area</span>' : ''}</div>
    </section>
    <aside class="country-panel" aria-label="Shared country controls"><div class="territory-content">
      <div class="country-lookup">${map === 'world' ? '<label>Find a country<input type="search" placeholder="Name, code, or region" autocomplete="off"></label>' : ''}
      <label class="shared-selector">Inspect country<select>${mapCountries(map).map(({ id, name: label }) => `<option value="${id}">${label}</option>`).join('')}</select></label></div>
      <div class="shared-country"></div>
    </div></aside></div>
    <div class="summary shared-summary" aria-label="Shared match overview"></div>
    <div class="activity-content shared-activity" aria-label="Shared match activity"></div>`;

  const svg = root.querySelector('svg.game-map') as SVGSVGElement;
  const zoomIn = root.querySelector<HTMLButtonElement>('[data-round-zoom="in"]')!;
  const zoomOut = root.querySelector<HTMLButtonElement>('[data-round-zoom="out"]')!;
  const select = root.querySelector<HTMLSelectElement>('.shared-selector select')!;
  const search = root.querySelector<HTMLInputElement>('.country-lookup input');
  const panel = root.querySelector<HTMLElement>('.shared-country')!;

  function mapSelection() {
    if (!round || !selection || !atlas) return;
    const action = fieldValue('type') as ArmyOrderAction | undefined;
    const targets = action ? new Set(legalTargets(selection, action).map(link => link.id)) : undefined;
    atlas.update(selection, round.match, action ? selection : null, rivals, targets);
    zoomIn.disabled = atlas.isZoomed;
    zoomOut.disabled = !atlas.isZoomed;
  }

  function fieldValue(field: string) {
    return panel.querySelector<HTMLSelectElement>(`select[name="${field}"]`)?.value;
  }

  function legalTargets(origin: CountryId, action: ArmyOrderAction) {
    if (action === 'defend') return [];
    return neighbors(origin, map).filter(link => action === 'attack' ? rivals.has(link.id) : !rivals.has(link.id));
  }

  function updateOrderForm(form: HTMLFormElement, rebuildTargets: boolean, previous?: string) {
    if (!selection) return;
    const action = form.querySelector<HTMLSelectElement>('[name="type"]')!.value as ArmyOrderAction;
    const army = form.querySelector<HTMLSelectElement>('[name="army"]')!.value as ArmyKind | '';
    const destination = form.querySelector<HTMLSelectElement>('[name="to"]')!;
    const defending = action === 'defend';
    if (rebuildTargets) {
      const choices = legalTargets(selection, action);
      destination.innerHTML = choices.length ? choices.map(link =>
        `<option value="${link.id}" ${link.id === previous ? 'selected' : ''}>${name(link.id)} (${link.kind})</option>`).join('')
        : `<option value="">${action === 'attack' ? 'No linked rival' : 'No open route'}</option>`;
    }
    destination.disabled = defending;
    destination.closest('label')!.hidden = defending;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    button.textContent = `Queue ${action.toLowerCase()}`;
    button.disabled = !army || (!defending && !destination.value);
    const stats = army === '' ? null : groundStats[army];
    const preview = form.querySelector<HTMLElement>('[data-order-preview]')!;
    preview.textContent = !stats ? 'Station an available army here to issue an order.'
      : defending ? `Adds ${defendBonus} defense to this army for the next resolution.`
        : action === 'attack' ? destination.value
          ? `Attack strength ${stats.attack}. Capture requires exceeding the defense at resolution.`
          : 'Attack requires a linked country held by another player.'
        : 'Moves to the selected country at the next day boundary.';
  }

  function drawCountry(preserve: boolean) {
    if (!round || !selection) return;
    const country = mapCountry(map, selection);
    const territory = round.match?.territories[selection];
    const own = territory?.owned ?? false;
    const owner = round.owners[selection];
    const status = own ? 'Your territory' : owner ? `Held by ${escapeHtml(owner)}` : 'Neutral';
    const heading = `<p class="country-region">${country.region}</p><h2>${country.name}</h2><p class="country-detail">${status}</p>`;
    if (!round.match || !own || !territory) {
      panel.innerHTML = heading + '<p class="country-detail">Orders can be issued from countries you control.</p>';
      return;
    }

    const selectedItem = preserve ? fieldValue('item') : undefined;
    const selectedArmy = preserve ? fieldValue('army') : undefined;
    const selectedDestination = preserve ? fieldValue('to') : undefined;
    const action = preserve ? fieldValue('type') : 'move';
    const { match } = round;
    const open = round.phase === 'running';
    const available = armies.filter(army => availableArmies(match, country.id, army) > 0);
    const affordable = items.filter(item => !purchaseProblem(match, country.id, item));
    const itemOptions = items.map(item => `<option value="${item}" ${!affordable.includes(item) ? 'disabled' : ''} ${item === selectedItem && affordable.includes(item) ? 'selected' : ''}>${catalog[item].name} — ${money(catalog[item].price)}</option>`).join('');

    panel.innerHTML = `${heading}
      <div class="country-facts"><div><span>Soldiers</span><strong>${territory.soldiers}</strong></div>
        <div><span>Tanks</span><strong>${territory.tanks}</strong></div>
        <div><span>Industrial Complex</span><strong>${territory.industry ? 'Active' : 'Available slot'}</strong></div></div>
      ${open ? `<form class="account-form compact-form" data-form="round-command">
        <input type="hidden" name="type" value="purchase"><input type="hidden" name="country" value="${country.id}">
        <label>Shop item<select name="item" required>${itemOptions}</select></label>
        <button class="button primary" type="submit" ${affordable.length ? '' : 'disabled'}>Buy item</button></form>
        <form class="account-form compact-form" data-form="round-command" data-order-form>
          <input type="hidden" name="from" value="${country.id}">
          <label>Order<select name="type">${Object.entries(actionNames).map(([id, label]) =>
            `<option value="${id}" ${id === action ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
          <label>Available army<select name="army" required>${available.length ? available.map(army => `<option value="${army}" ${army === selectedArmy ? 'selected' : ''}>${catalog[army].name} (${groundStats[army].attack} attack, ${groundStats[army].defense} defense)</option>`).join('') : '<option value="">No army available</option>'}</select></label>
          <label>Destination<select name="to" required></select></label>
          <p class="account-detail" data-order-preview aria-live="polite"></p>
          <button class="button secondary" type="submit" disabled>Queue move</button></form>`
        : `<p class="country-detail">${round.phase === 'paused' ? 'This round is paused.' : 'This round has ended.'}</p>`}`;
    const order = panel.querySelector<HTMLFormElement>('[data-order-form]');
    if (order) updateOrderForm(order, true, selectedDestination);
  }

  function drawActivity() {
    if (!round) return;
    const { match, phase } = round;
    const summary = root.querySelector<HTMLElement>('.shared-summary')!;
    const activity = root.querySelector<HTMLElement>('.shared-activity')!;
    summary.hidden = !match;
    activity.hidden = !match;
    if (!match) return;
    const stats = [['treasury', 'Treasury', money(match.treasury)], ['income', 'Daily income', money(dailyIncome(match))], ['orders', 'Orders queued', String(match.orders.length)]] as const;
    summary.innerHTML = stats.map(([key, label, value]) => `<div class="summary-stat"><span>${icon(key)}</span><div><span>${label}</span><strong>${value}</strong></div></div>`).join('');
    activity.innerHTML = `<section><h2>Order queue</h2>${match.orders.length ? match.orders.map(order => `<div class="log-row">
      <div><strong>${order.action === 'defend' ? name(order.from) : `${name(order.from)} to ${name(order.to)}`}</strong><span>${actionNames[order.action ?? 'move']} · ${catalog[order.army].name} · Next day</span></div>
      ${phase === 'running' ? `<button data-round-cancel="${order.id}" class="button secondary" type="button">Cancel</button>` : ''}</div>`).join('')
      : '<p class="empty-list">No orders queued.</p>'}</section><section><h2>Recent activity</h2>
      ${match.events.slice(0, 8).map(event => `<div class="log-row"><div><strong>${escapeHtml(event.title)}</strong><span>${escapeHtml(event.detail)}</span></div><span>Day ${event.day}</span></div>`).join('')}</section>`;
  }

  function chooseFromMap(id: CountryId) {
    const form = panel.querySelector<HTMLFormElement>('[data-order-form]');
    if (selection && form && fieldValue('type') === 'attack' && legalTargets(selection, 'attack').some(link => link.id === id)) {
      const destination = form.querySelector<HTMLSelectElement>('[name="to"]')!;
      destination.value = id;
      updateOrderForm(form, false);
      return;
    }
    choose(id);
  }

  function choose(id: CountryId) {
    if (!hasCountry(map, id)) return;
    selection = id;
    if (![...select.options].some(option => option.value === id)) {
      if (search) search.value = '';
      updateOptions();
    }
    select.value = id;
    drawCountry(false);
    mapSelection();
  }

  function updateOptions() {
    const options = findCountries(map, search?.value ?? '');
    select.innerHTML = (options.length ? '<option value="" disabled>Select a country</option>' : '<option value="">No countries found</option>')
      + options.map(({ id, name: label }) => `<option value="${id}">${label}</option>`).join('');
    select.value = selection && options.some(({ id }) => id === selection) ? selection : '';
  }

  select.addEventListener('change', () => choose(select.value as CountryId));
  panel.addEventListener('change', event => {
    const field = event.target;
    if (!(field instanceof HTMLSelectElement) || !field.form?.hasAttribute('data-order-form')) return;
    updateOrderForm(field.form, field.name === 'type');
    if (field.name === 'type') mapSelection();
  });
  search?.addEventListener('input', updateOptions);
  zoomIn.addEventListener('click', () => { if (selection) atlas?.setZoom(true, selection); mapSelection(); zoomOut.focus(); });
  zoomOut.addEventListener('click', () => { if (selection) atlas?.setZoom(false, selection); mapSelection(); zoomIn.focus(); });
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
  void loadMap(svg, map).then(loaded => { atlas = loaded; mapSelection(); }).catch(() => {
    svg.innerHTML = '<text x="480" y="300" text-anchor="middle" class="map-error">Map unavailable. Use the country selector.</text>';
  });

  return {
    update(next: RoundView, home: CountryId | null) {
      if (round?.id === next.id && round.revision === next.revision) return;
      const newRound = round?.id !== next.id;
      round = next;
      rivals = new Set(Object.keys(next.owners).filter(id => !next.match?.territories[id as CountryId].owned) as CountryId[]);
      if (newRound || !selection) selection = home ?? 'JPN';
      select.value = selection;
      drawCountry(!newRound);
      drawActivity();
      mapSelection();
    },
  };
}
