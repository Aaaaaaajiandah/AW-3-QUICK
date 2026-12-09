import { countryById, findCountries, hasCountry, mapCountries, mapNames, type CountryId, type MapId } from '../game/board.ts';
import type { LobbySnapshot } from '../game/lobby.ts';
import { escapeHtml } from './dom.ts';
import { icon } from './icons.ts';
import { loadMap, type GameMap } from './map.ts';

export function mountLobbyPicker(root: HTMLElement, map: MapId) {
  const count = mapCountries(map).length;
  let selected: CountryId | null = null;
  let yourCountry: CountryId | null = null;
  let claimed = new Map<CountryId, string>();
  let atlas: GameMap | null = null;
  let firstSnapshot = true;

  root.innerHTML = `<div class="game-layout lobby-map-layout">
    <section class="map-panel" aria-label="${mapNames[map]} starting countries">
      <div class="map-stage lobby-map-stage"><svg class="game-map" viewBox="0 0 1440 720" aria-label="Interactive country picker"></svg>
        <div class="map-tools"><button class="icon-button" type="button" data-lobby-zoom="in" aria-label="Zoom into country" disabled>${icon('plus')}</button>
        <button class="icon-button" type="button" data-lobby-zoom="out" aria-label="Zoom out to whole map" disabled>${icon('minus')}</button></div>
        <span class="map-credit">Made with Natural Earth</span></div>
      <div class="map-legend"><span><i class="legend-neutral" aria-hidden="true"></i>Available</span>
        <span><i class="legend-rival" aria-hidden="true"></i>Reserved</span><span><i class="legend-selected" aria-hidden="true"></i>Selection</span>
        ${map === 'world' ? '<span><i class="legend-disputed" aria-hidden="true"></i>Disputed area</span>' : ''}</div></section>
    <section class="account-card lobby-reservation"><h2>Starting country</h2>
      <p class="account-detail" id="seat-description"></p>
      <form class="account-form" data-form="reservation" id="reservation-form">
        <label>Search ${count} countries and territories<input type="search" placeholder="Name, code, or region" autocomplete="off"></label>
        <label>Country<select name="country" required aria-describedby="seat-description picked-country"></select></label>
        <p class="account-detail" id="picked-country" aria-live="polite"></p>
        <div class="account-actions"><button class="button primary" type="submit" disabled>Reserve country</button>
          <button class="button secondary" type="button" data-account="release" hidden>Release seat</button></div>
      </form><div class="lobby-roster"><h2>Reservations</h2><ul id="lobby-players"></ul></div></section></div>`;

  const form = root.querySelector<HTMLFormElement>('#reservation-form')!;
  const select = form.querySelector('select')!;
  const search = form.querySelector<HTMLInputElement>('input[type="search"]')!;
  const reserve = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const release = form.querySelector<HTMLButtonElement>('[data-account="release"]')!;
  const picked = form.querySelector<HTMLElement>('#picked-country')!;
  const svg = root.querySelector('svg.game-map') as SVGSVGElement;
  const zoomIn = root.querySelector<HTMLButtonElement>('[data-lobby-zoom="in"]')!;
  const zoomOut = root.querySelector<HTMLButtonElement>('[data-lobby-zoom="out"]')!;

  function updateZoomButtons() {
    zoomIn.disabled = !atlas?.canZoomIn;
    zoomOut.disabled = !atlas?.canZoomOut;
  }

  function draw() {
    const options = findCountries(map, search.value);
    const placeholder = options.length ? 'Choose a country' : 'No matching countries';
    select.innerHTML = `<option value="" disabled>${placeholder}</option>` + options.map(({ id, name }) => (
      `<option value="${id}" ${id !== yourCountry && claimed.has(id) ? 'disabled' : ''}>${name}${id === yourCountry ? ' (yours)' : claimed.has(id) ? ' (reserved)' : ''}</option>`
    )).join('');
    select.value = selected && options.some(({ id }) => id === selected) ? selected : '';
    const heldBy = selected ? claimed.get(selected) : undefined;
    reserve.disabled = !select.value || selected === yourCountry || heldBy !== undefined;
    release.hidden = yourCountry === null;
    picked.textContent = selected && heldBy && selected !== yourCountry ? `Reserved by ${heldBy}.` : '';
    root.querySelector('#seat-description')!.textContent = yourCountry
      ? `You reserved ${countryById[yourCountry].name}. You can switch to an available country.`
      : 'Pick a country on the map or search the roster.';
    root.querySelector('#lobby-players')!.innerHTML = claimed.size ? [...claimed].map(([id, displayName]) => (
      `<li><strong>${countryById[id].name}</strong><span>${escapeHtml(displayName)}</span></li>`
    )).join('') : '<li class="empty-list">No countries reserved yet.</li>';
    atlas?.update(selected, null, null, new Set(claimed.keys()));
    updateZoomButtons();
  }

  function choose(id: string | undefined) {
    if (!id || !hasCountry(map, id)) return;
    selected = id;
    if (!findCountries(map, search.value).some(country => country.id === id)) search.value = '';
    draw();
  }

  select.addEventListener('change', () => choose(select.value));
  search.addEventListener('input', () => {
    const options = findCountries(map, search.value);
    if (options.length === 1) selected = options[0].id;
    else if (!options.some(({ id }) => id === selected)) selected = null;
    draw();
  });
  svg.addEventListener('click', event => choose((event.target as Element).closest<SVGElement>('[data-map-id]')?.dataset.mapId));
  svg.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const id = (event.target as SVGElement).dataset.mapId;
    if (id) { event.preventDefault(); choose(id); }
  });
  svg.addEventListener('mapviewchange', updateZoomButtons);
  zoomIn.addEventListener('click', () => atlas?.zoomBy(1, selected ?? yourCountry));
  zoomOut.addEventListener('click', () => atlas?.zoomBy(-1, selected ?? yourCountry));
  void loadMap(svg, map).then(loaded => { atlas = loaded; draw(); }).catch(() => {
    svg.innerHTML = '<text x="480" y="300" text-anchor="middle" class="map-error">Map unavailable. Use the country selector.</text>';
  });

  return {
    update(snapshot: LobbySnapshot) {
      claimed = new Map(snapshot.reservations.map(({ country, displayName }) => [country, displayName]));
      yourCountry = snapshot.yourCountry;
      if (firstSnapshot && yourCountry !== null) selected = yourCountry;
      firstSnapshot = false;
      draw();
    },
  };
}
