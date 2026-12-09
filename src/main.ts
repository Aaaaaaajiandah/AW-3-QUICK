import { countryById, findCountries, hasCountry, mapCountries, mapCountry, mapNames, neighbors, practiceMap, type CountryId, type MapId } from './game/board.ts';
import {
  advanceDay, availableArmies, cancelOrder, catalog, DAILY_INCOME, dailyIncome, money,
  OPENING_TREASURY, purchase, purchaseProblem, queueMove, restorePracticeOccupation, startMatch, type ArmyKind, type ItemId, type Match,
} from './game/rules.ts';
import { normalCatalog } from './game/normal-shop.ts';
import { richCatalog, type RichItemId } from './game/rich-shop.ts';
import type { Movement } from './game/lobby.ts';
import { icon, iconPaths } from './client/icons.ts';
import { loadMap } from './client/map.ts';
import { escapeHtml } from './client/dom.ts';
import { mountMultiplayer } from './client/multiplayer.ts';
import { createSceneGallery } from './client/cinematics.ts';

type Screen = 'map' | 'shop' | 'activity' | 'multiplayer';
type Draft = { origin: CountryId; army: ArmyKind; destination: CountryId | null };

const localMap: MapId = new URLSearchParams(location.search).get('map') === 'asia-pacific' ? 'asia-pacific' : 'world';
const countries = mapCountries(localMap);
const saveKey = localMap === 'world' ? 'aw3.local.world.v1' : 'aw3.local.v1';
const documentElement = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const armyKinds: ArmyKind[] = ['soldiers', 'tanks', 'artillery'];
const itemIds: ItemId[] = [...armyKinds, 'industry'];
const catalogIcons: Partial<Record<keyof typeof normalCatalog | RichItemId, keyof typeof iconPaths>> = {
  nuke: 'treasury', icbm: 'railgun', europePass: 'flag', commander: 'orders', revive: 'reset',
};
const initialCountry: CountryId = localMap === 'world' ? 'CAN' : 'JPN';
const nameOf = (id: CountryId) => countryById[id].name;
const isCountry = (id: string | undefined): id is CountryId => id !== undefined && hasCountry(localMap, id);
const mapElement = document.querySelector<SVGSVGElement>('#map')!;
const search = documentElement<HTMLInputElement>('country-search');
const countryList = documentElement('country-list');
const previousCountries = documentElement<HTMLButtonElement>('country-previous');
const nextCountries = documentElement<HTMLButtonElement>('country-next');
const zoomIn = documentElement<HTMLButtonElement>('zoom-in');
const zoomOut = documentElement<HTMLButtonElement>('zoom-out');

function readSave(): Match | null {
  try {
    const saved: Match = JSON.parse(localStorage.getItem(saveKey) ?? 'null');
    if (saved?.version === 1 && (saved.map ?? practiceMap) === localMap && Number.isSafeInteger(saved.treasury) && Number.isInteger(saved.day)
      && Array.isArray(saved.orders) && Array.isArray(saved.events)
      && countries.every(({ id }) => saved.territories?.[id])) return restorePracticeOccupation(saved);
  } catch {
    // Storage may be disabled or contain an unreadable save.
  }
  return null;
}

let match = readSave();
let selected = countries.find(({ id }) => match?.territories[id].owned)?.id ?? initialCountry;
let placement = selected;
const verification = new URLSearchParams(location.hash.slice(1)).get('verify');
let screen: Screen = verification !== null || location.hash === '#multiplayer' ? 'multiplayer' : location.hash === '#shop' ? 'shop' : 'map';
let shopMode: 'practice' | 'multiplayer' = 'multiplayer';
if (verification !== null) history.replaceState(null, '', location.pathname + location.search + '#multiplayer');
const gallery = createSceneGallery();
document.querySelector('[data-preview-scenes]')!.addEventListener('click', () => gallery.open());
const multiplayer = mountMultiplayer(documentElement('multiplayer-screen'), documentElement('multiplayer-shop'), verification, gallery, destination => {
  screen = destination;
  if (destination === 'shop') shopMode = 'multiplayer';
  render();
});
let draft: Draft | null = null;
let message = '';
let atlas: Awaited<ReturnType<typeof loadMap>> | null = null;
let mapRequested = false;
const countryPageSize = 4;
let countryPage = 0;

function announce(text: string) {
  message = text;
  documentElement('feedback').textContent = text;
}

function save(next: Match | null, confirmation: string) {
  match = next;
  try {
    if (next) localStorage.setItem(saveKey, JSON.stringify(next));
    else localStorage.removeItem(saveKey);
    announce(confirmation);
  } catch {
    announce(`${confirmation} Browser storage is unavailable.`);
  }
}

function moveDestinations(origin: CountryId, army: ArmyKind) {
  return neighbors(origin, localMap).filter(({ id }) => army === 'soldiers' || match?.territories[id].owned);
}

function selectCountry(id: CountryId) {
  if (draft && id !== draft.origin) {
    if (!moveDestinations(draft.origin, draft.army).some(link => link.id === id)) {
      announce('Choose a highlighted destination.');
      return;
    }
    draft.destination = id;
  } else if (draft) {
    draft.destination = null;
  }
  selected = id;
  message = '';
}

function updateCountryList() {
  const filtered = findCountries(localMap, search.value);
  const first = countryPage * countryPageSize;
  const page = filtered.slice(first, first + countryPageSize);
  countryList.innerHTML = page.length ? page.map(({ id, name }) => `
    <button class="country-row" type="button" data-country="${id}" aria-pressed="${id === selected}">
      <span class="country-code">${id}</span><span>${name}</span>
      ${match?.territories[id].owned ? '<span class="row-status">Yours</span>' : ''}
    </button>`).join('') : '<p class="empty-list">No countries found.</p>';
  documentElement('country-pages').hidden = filtered.length <= countryPageSize;
  documentElement('country-result-count').textContent = `${first + 1}–${first + page.length} of ${filtered.length}`;
  previousCountries.disabled = countryPage === 0;
  nextCountries.disabled = first + page.length === filtered.length;
}

function draftPanel(order: Draft) {
  const destinations = moveDestinations(order.origin, order.army);
  return `
    <p class="country-region">Movement order</p>
    <h2 id="country-heading" tabindex="-1">${order.destination ? nameOf(order.destination) : 'Choose destination'}</h2>
    <p class="country-detail">${catalog[order.army].name} from ${nameOf(order.origin)} · resolves next day.</p>
    ${order.army === 'soldiers' && match && availableArmies(match, order.origin, 'soldiers') === 1 ? '<p class="country-detail">If the last Soldiers army leaves, this country becomes neutral. Stationary structures stay behind and other stationed units are removed.</p>' : ''}
    <div class="destination-list">${destinations.map(({ id, kind }) => `
      <button class="destination-button" type="button" data-destination="${id}" aria-pressed="${id === order.destination}">
        <span>${nameOf(id)}</span><span>${kind === 'sea' ? 'Sea link' : 'Land link'}</span>
      </button>`).join('')}
    </div>
    <div class="button-pair"><button class="button secondary" data-act="cancel-draft">Cancel</button>
      <button class="button primary" data-act="queue" ${order.destination ? '' : 'disabled'}>Queue move</button></div>`;
}

function territoryPanel() {
  if (draft) return draftPanel(draft);
  const country = mapCountry(localMap, selected);
  const territory = match?.territories[selected];
  const owned = territory?.owned ?? false;
  const income = territory?.industry ? DAILY_INCOME * 2 : DAILY_INCOME;
  const countryHeader = `
    <div class="country-header"><span class="country-emblem">${icon(owned ? 'flag' : 'globe')}</span>
      <span class="country-status${owned ? ' owned-status' : ''}">${owned ? 'Your territory' : match ? 'Neutral' : 'Available'}</span></div>
    <p class="country-region">${country.region}</p><h2 id="country-heading" tabindex="-1">${country.name}</h2>`;

  if (!match) return `${countryHeader}
    <div class="country-facts"><div><span>Starting funds</span><strong>${money(OPENING_TREASURY)}</strong></div>
      <div><span>Daily income</span><strong>${money(DAILY_INCOME)}</strong></div></div>
    <button class="button primary full" data-act="start">Start in ${country.name}</button>
    <p class="country-detail">Includes one Soldiers army.</p>`;

  if (!owned) return `${countryHeader}
    <div class="country-facts"><div><span>Income if claimed</span><strong>${money(income)} / day</strong></div></div>
    ${territory?.industry ? '<p class="country-detail">Unoccupied Industrial Complex · Inactive until claimed.</p>' : ''}
    <p class="country-detail">Move Soldiers here from a linked country to claim this territory.</p>`;

  const activeMatch = match;
  return `${countryHeader}
    <div class="country-facts"><div><span>Daily income</span><strong>${money(income)}</strong></div>
      <div><span>Industrial Complex</span><strong>${territory?.industry ? 'Active' : 'Available slot'}</strong></div></div>
    <div class="army-list">${armyKinds.map(army => {
      const stationed = territory?.[army] ?? 0;
      if (!stationed) return '';
      const available = availableArmies(activeMatch, selected, army);
      const canMove = available > 0 && moveDestinations(selected, army).length > 0;
      const count = available === stationed ? `${stationed} stationed` : `${available} of ${stationed} available`;
      return `<div class="army-row"><span class="army-icon">${icon(army)}</span><div><strong>${catalog[army].name}</strong><span>${count}${army === 'soldiers' ? ' · Occupies territory' : ''}</span></div>
        <button class="button secondary" type="button" data-army="${army}" ${canMove ? '' : 'disabled'}>Move</button></div>`;
    }).join('') || '<p class="country-detail">No armies stationed here.</p>'}</div>
    <button class="button primary full" data-act="open-shop">Open shop</button>`;
}

function renderMap() {
  if (!mapRequested) {
    mapRequested = true;
    void loadMap(mapElement, localMap).then(loaded => {
      atlas = loaded;
      renderMap();
    }).catch(() => {
      mapElement.innerHTML = '<text x="480" y="300" text-anchor="middle" class="map-error">Map unavailable. Use the country list to play.</text>';
    });
  }
  documentElement('map-subtitle').textContent = match
    ? 'Select a country to inspect its territory and issue orders.'
    : 'Choose a starting country to establish your command.';
  documentElement('round-control').innerHTML = match
    ? `<span class="round-state">Day ${match.day}</span><button class="button secondary" data-act="advance">Advance day</button>`
    : `<span class="round-state">Country selection</span>`;
  documentElement('territory-content').innerHTML = territoryPanel();
  updateCountryList();
  const targets = draft ? new Set(moveDestinations(draft.origin, draft.army).map(link => link.id)) : undefined;
  atlas?.update(selected, match, draft?.origin ?? null, undefined, targets);
  updateMapZoomButtons();

  const mapNote = documentElement('map-note');
  mapNote.hidden = !draft;
  mapNote.textContent = draft ? `Choose a route from ${nameOf(draft.origin)}` : '';
  documentElement('treasury-value').textContent = money(match?.treasury ?? OPENING_TREASURY);
  documentElement('income-value').textContent = money(match ? dailyIncome(match) : DAILY_INCOME);
  documentElement('orders-value').textContent = String(match?.orders.length ?? 0);
  documentElement('summary-message').textContent = message || (match ? match.events[0]?.title : 'Your opening balance and income.');
}

function updateMapZoomButtons() {
  zoomIn.disabled = !atlas?.canZoomIn;
  zoomOut.disabled = !atlas?.canZoomOut;
}

function renderShopItem(id: string, item: { name: string; price: number; description: string }, status = '', action = '') {
  const glyph = catalogIcons[id as keyof typeof catalogIcons] ?? (Object.hasOwn(iconPaths, id) ? id as keyof typeof iconPaths : 'flag');
  return `<article class="shop-item"><span class="item-icon">${icon(glyph)}</span><div><h3>${item.name}</h3>
    <p>${item.description}</p>${status ? `<p class="unavailable">${status}</p>` : ''}</div>
    <div class="shop-buy"><strong>${money(item.price)}</strong>${action}</div></article>`;
}

function renderMultiplayerCatalog() {
  const section = (heading: string, products: typeof normalCatalog | typeof richCatalog) => `
    <section class="shop-section"><h2>${heading}</h2><div class="shop-items">
    ${Object.entries(products).map(([id, item]) => renderShopItem(id, item, '',
      `<button class="button secondary" type="button" data-shared-item="${id}" aria-label="Select ${item.name}">Select</button>`)).join('')}
    </div></section>`;
  documentElement('multiplayer-catalog').innerHTML = section('Standard items', normalCatalog) + section('Rich shop', richCatalog);
}

function renderShop() {
  documentElement('practice-shop').hidden = shopMode !== 'practice';
  documentElement('multiplayer-shop').hidden = shopMode !== 'multiplayer';
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-shop-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.shopMode === shopMode));
  }
  if (shopMode !== 'practice') return;
  const practice = match;
  const owned = countries.filter(({ id }) => match?.territories[id].owned);
  documentElement('practice-shop').innerHTML = `
    <div class="shop-content">
      <section class="shop-section" aria-labelledby="practice-items"><h2 id="practice-items">Practice items</h2>
        ${practice ? `<div class="placement"><label for="placement">Practice placement · ${money(practice.treasury)} available</label>
          <select id="placement">${owned.map(({ id, name }) => `<option value="${id}" ${placement === id ? 'selected' : ''}>${name}</option>`).join('')}</select></div>`
          : '<div class="shop-start"><p>Choose a starting country to buy items in practice.</p><button class="button secondary" type="button" data-act="return-map">Choose a country</button></div>'}
        <div class="shop-items">${itemIds.map(id => {
          const problem = practice ? purchaseProblem(practice, placement, id) : '';
          const item = catalog[id];
          const action = practice ? `<button class="button primary" type="button" data-item="${id}" aria-label="Buy ${item.name}" ${problem ? 'disabled' : ''}>Buy</button>` : '';
          return renderShopItem(id, item, problem, action);
        }).join('')}</div>${message ? `<p class="screen-feedback">${escapeHtml(message)}</p>` : ''}
      </section>
    </div>`;
}

function renderActivity() {
  documentElement('activity-screen').innerHTML = `
    <div class="screen-header"><div><h1>Activity</h1><p>Review movement orders and match events.</p></div></div>
    <div class="activity-content"><section><h2>Order queue</h2>
      ${match?.orders.length ? match.orders.map(order => `<div class="log-row"><div><strong>${nameOf(order.from)} to ${nameOf(order.to)}</strong>
        <span>${catalog[order.army].name} · resolves next day</span></div><button class="button secondary" data-order="${order.id}">Cancel</button></div>`).join('')
        : '<p class="empty-list">No movement orders queued.</p>'}</section>
      <section><h2>Event log</h2>${match?.events.length ? match.events.map(event => `<div class="log-row"><div><strong>${escapeHtml(event.title)}</strong>
        <span>${escapeHtml(event.detail)}</span></div><span>Day ${event.day}</span></div>`).join('')
        : '<p class="empty-list">Events will appear after you begin a match.</p>'}</section></div>`;
}

function render() {
  for (const name of ['map', 'shop', 'activity', 'multiplayer'] as const) documentElement(`${name}-screen`).hidden = screen !== name;
  const hash = screen === 'multiplayer' ? '#multiplayer' : screen === 'shop' && shopMode === 'multiplayer' ? '#shop' : '';
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);
  multiplayer.setView(screen === 'multiplayer' ? 'multiplayer' : screen === 'shop' && shopMode === 'multiplayer' ? 'shop' : null);
  for (const tab of document.querySelectorAll<HTMLButtonElement>('.primary-nav [data-screen]')) {
    if (tab.dataset.screen === screen) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  documentElement('reset').hidden = !match || screen === 'multiplayer';
  if (screen === 'map') renderMap();
  if (screen === 'shop') renderShop();
  if (screen === 'activity') renderActivity();
}

function openShop() {
  if (match?.territories[selected].owned) placement = selected;
  screen = 'shop';
  shopMode = 'practice';
  message = '';
}

function act(action: string) {
  switch (action) {
    case 'start':
      save(startMatch(selected, localMap), `Command established in ${nameOf(selected)}.`);
      placement = selected;
      break;
    case 'advance': {
      if (!match) break;
      const movements: Movement[] = [];
      const next = advanceDay(match, ({ from, to, army }) => movements.push({ from, to, unit: army, yours: true }));
      draft = null;
      save(next, `Day ${next.day}. ${money(next.treasury - match.treasury)} received.`);
      atlas?.animateMovements(movements);
      break;
    }
    case 'cancel-draft':
      if (draft) selected = draft.origin;
      draft = null;
      break;
    case 'queue':
      if (match && draft?.destination) {
        const destination = draft.destination;
        save(queueMove(match, draft.origin, destination, draft.army), `Movement to ${nameOf(destination)} queued.`);
        selected = draft.origin;
        draft = null;
      }
      break;
    case 'open-shop':
      openShop();
      break;
    case 'return-map':
      screen = 'map';
      break;
    case 'reset':
      if (!match || !window.confirm('Reset this playtest and clear your saved match?')) break;
      selected = initialCountry;
      placement = selected;
      draft = null;
      screen = 'map';
      search.value = '';
      countryPage = 0;
      atlas?.resetView();
      save(null, 'Playtest reset.');
      break;
  }
}

function restoreFocus(button: HTMLButtonElement) {
  if (button.isConnected && !button.disabled && !button.closest('[hidden]')) return;
  const [key, value] = Object.entries(button.dataset)[0] ?? [];
  const visible = documentElement(`${screen}-screen`);
  const replacement = key ? [...visible.querySelectorAll<HTMLButtonElement>('button')].find(candidate => (
    candidate.dataset[key] === value && !candidate.disabled
  )) : null;
  const fallback = visible.querySelector<HTMLElement>('#country-heading, select') ?? visible.querySelector('h1');
  if (fallback?.tagName === 'H1') fallback.tabIndex = -1;
  (replacement ?? fallback)?.focus({ preventScroll: true });
}

function setupControls() {
  documentElement('map-title').textContent = mapNames[localMap];
  documentElement('practice-board').setAttribute('aria-label', `${mapNames[localMap]} game map`);
  documentElement('practice-disputed').hidden = localMap !== 'world';
  document.querySelector(`[data-practice-map="${localMap}"]`)?.setAttribute('aria-current', 'page');
  const icons = {
    'search-icon': 'search', 'treasury-icon': 'treasury', 'income-icon': 'income', 'orders-icon': 'orders',
    'zoom-in': 'plus', 'zoom-out': 'minus', reset: 'reset',
    'country-previous': 'previous', 'country-next': 'next',
  } as const;
  for (const [id, name] of Object.entries(icons)) documentElement(id).innerHTML = icon(name);
  documentElement('reset').dataset.act = 'reset';
  mapElement.addEventListener('mapviewchange', updateMapZoomButtons);
  zoomIn.addEventListener('click', () => atlas?.zoomBy(1, selected));
  zoomOut.addEventListener('click', () => atlas?.zoomBy(-1, selected));
  search.addEventListener('input', () => {
    countryPage = 0;
    updateCountryList();
  });
  previousCountries.addEventListener('click', () => {
    countryPage -= 1;
    updateCountryList();
    if (previousCountries.disabled) nextCountries.focus();
  });
  nextCountries.addEventListener('click', () => {
    countryPage += 1;
    updateCountryList();
    if (nextCountries.disabled) previousCountries.focus();
  });
  document.addEventListener('change', event => {
    const input = event.target;
    if (input instanceof HTMLSelectElement && input.id === 'placement' && isCountry(input.value)) {
      placement = input.value;
      message = '';
      renderShop();
      documentElement('placement').focus();
    }
  });
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element) || event.target.closest('#multiplayer-screen, #multiplayer-shop-content')) return;
    const marker = event.target.closest<SVGElement>('[data-map-id]');
    if (isCountry(marker?.dataset.mapId)) {
      selectCountry(marker.dataset.mapId);
      renderMap();
      return;
    }
    const button = event.target.closest<HTMLButtonElement>('button');
    if (!button) return;
    const data = button.dataset;
    if (Object.keys(data).length === 0) return;
    if (data.sharedItem) {
      multiplayer.selectShopItem(data.sharedItem);
      return;
    }
    if (data.shopMode === 'practice' || data.shopMode === 'multiplayer') {
      shopMode = data.shopMode;
      render();
      return;
    }

    try {
      if (data.screen === 'shop') {
        if (screen === 'multiplayer') shopMode = 'multiplayer';
        screen = 'shop';
      }
      else if (data.screen === 'map' || data.screen === 'activity' || data.screen === 'multiplayer') screen = data.screen;
      else if (isCountry(data.country)) selectCountry(data.country);
      else if (isCountry(data.destination)) selectCountry(data.destination);
      else if (data.army === 'soldiers' || data.army === 'tanks' || data.army === 'artillery') {
        draft = { origin: selected, army: data.army, destination: null };
        message = '';
      } else if (match && itemIds.includes(data.item as ItemId)) {
        const item = data.item as ItemId;
        save(purchase(match, placement, item), `${catalog[item].name} purchased in ${nameOf(placement)}.`);
      } else if (match && data.order) {
        save(cancelOrder(match, Number(data.order)), 'Movement order canceled.');
      } else if (data.act) act(data.act);
    } catch (error) {
      announce(error instanceof Error ? error.message : 'That action could not be completed.');
    }
    render();
    if (data.screen === 'multiplayer') documentElement('multiplayer-screen').querySelector('h1')?.focus({ preventScroll: true });
    restoreFocus(button);
  });
  mapElement.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const id = (event.target as SVGElement).dataset.mapId;
    if (!isCountry(id)) return;
    event.preventDefault();
    selectCountry(id);
    renderMap();
  });
}

setupControls();
renderMultiplayerCatalog();
documentElement('loading').hidden = true;
documentElement('game').removeAttribute('aria-busy');
render();
