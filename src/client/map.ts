import { hasCountry, mapCountries, mapCountry, neighbors, practiceMap, type CountryId, type LinkKind, type MapId } from '../game/board.ts';
import type { Match } from '../game/rules.ts';

type Geometry = { id: string; path: string; disputed?: boolean };
type Route = { from: CountryId; to: CountryId; kind: LinkKind; queued?: boolean };

const viewBoxes = { 'asia-pacific': { width: 960, height: 600 }, world: { width: 1440, height: 720 } };
const geometryCache = new Map<string, Promise<Geometry[]>>();
let mapCount = 0;

const project = (map: MapId, [longitude, latitude]: readonly [number, number]) => map === 'world'
  ? [(longitude + 180) * 4, (90 - latitude) * 4]
  : [(longitude - 60) * 9, (53 - latitude) * 8.8];

const labels: Partial<Record<CountryId, readonly [number, number]>> = {
  CHN: [0, 13], IND: [-12, 13], IDN: [24, 27], JPN: [29, 10], MNG: [0, 7],
  MMR: [-14, 13], PHL: [25, 12], KOR: [-23, 14], SGP: [-29, 25], THA: [-5, 15], VNM: [22, -1],
};

const worldLabels: Partial<Record<CountryId, readonly [number, number]>> = {
  AUS: [0, 15], BRA: [0, 15], CAN: [0, 15], CHN: [0, 15], COD: [0, 15], EGY: [-10, 10], IND: [0, 15],
  JPN: [0, 15], MEX: [0, 15], MNG: [0, 15], NGA: [0, 15], RUS: [0, 15], SAU: [15, 23], USA: [0, 15], ZAF: [0, 15],
};
const mapLabel: Partial<Record<CountryId, string>> = { COD: 'DR Congo', USA: 'United States' };

function routeLine(map: MapId, { from, to, kind, queued }: Route) {
  const [x1, y1] = project(map, mapCountry(map, from).at);
  const [x2, y2] = project(map, mapCountry(map, to).at);
  const width = viewBoxes[map].width;
  const shift = map === 'world' && Math.abs(x2 - x1) > width / 2 ? (x2 > x1 ? -width : width) : 0;
  const end = x2 + shift;
  const curve = kind === 'sea' ? Math.min(28, Math.hypot(end - x1, y2 - y1) / 4) : 0;
  const direction = end < x1 ? -1 : 1;
  return (shift ? [0, -shift] : [0]).map(offset => {
    const d = `M${x1 + offset} ${y1} Q${(x1 + end) / 2 + curve * direction + offset} ${(y1 + y2) / 2 - curve} ${end + offset} ${y2}`;
    return `<path class="map-route${queued ? ' queued' : ''}" d="${d}"/>`;
  }).join('');
}

function createGrid(map: MapId) {
  if (map === 'world') {
    const longitudeLines = Array.from({ length: 13 }, (_, index) => `M${index * 120},0 V720`);
    const latitudeLines = Array.from({ length: 7 }, (_, index) => `M0,${index * 120} H1440`);
    return `<path d="${[...longitudeLines, ...latitudeLines].join(' ')}"/>`;
  }
  const longitudeLines = Array.from({ length: 11 }, (_, index) => `M${index * 90},0 V600`);
  const latitudeLines = Array.from({ length: 7 }, (_, index) => `M0,${26.4 + index * 88} H960`);
  return `<path d="${[...longitudeLines, ...latitudeLines].join(' ')}"/>`;
}

export class GameMap {
  private zoomed = false;
  private readonly svg: SVGSVGElement;
  private readonly map: MapId;
  private readonly hatch = `map-disputed-${++mapCount}`;
  private readonly overview: Geometry[];
  private detail: Geometry[] | null = null;
  private shown: Geometry[] | null = null;
  private state: { selection: CountryId | null; match: Match<string> | null; origin: CountryId | null;
    rivals?: ReadonlySet<CountryId>; targets?: ReadonlySet<CountryId>; ruined?: ReadonlySet<CountryId>; sight?: ReadonlySet<CountryId> } | null = null;

  constructor(svg: SVGSVGElement, geometry: Geometry[], map: MapId) {
    this.svg = svg;
    this.map = map;
    this.overview = geometry;
    svg.classList.toggle('world-map', map === 'world');
    const ocean = map === 'world'
      ? '<text x="170" y="284">Pacific Ocean</text><text x="575" y="318">Atlantic Ocean</text><text x="1040" y="451">Indian Ocean</text>'
      : '<text x="111" y="415">Indian Ocean</text><text x="823" y="329">Pacific Ocean</text><text x="523" y="383">South China Sea</text>';
    this.svg.innerHTML = `
      <defs><pattern id="${this.hatch}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <path class="map-dispute-line" d="M0 0V5"/></pattern></defs>
      <g class="graticule" aria-hidden="true">${createGrid(map)}</g>
      <g class="map-background" aria-hidden="true"></g>
      <g class="map-land"></g><g class="map-disputes" aria-hidden="true"></g>
      <g class="ocean-labels" aria-hidden="true">${ocean}</g>
      <g class="map-routes" aria-hidden="true"></g>
      <g class="map-nodes">${mapCountries(map).map(country => {
        const [x, y] = project(map, country.at);
        const offset = map === 'world' ? worldLabels[country.id] : labels[country.id];
        const marker = country.marker ? '<rect class="node-diamond" x="-4" y="-4" width="8" height="8" transform="rotate(45)"/>' : '<circle class="node-dot" r="3"/>';
        const countryLabel = offset ? `<text class="map-label" x="${offset[0]}" y="${offset[1]}" aria-hidden="true">${mapLabel[country.id] ?? country.name}</text>` : '';
        const hit = map === 'world' ? (country.marker ? 6 : 4) : 12;
        return `<g class="map-node${country.marker ? ' place-marker' : ''}" transform="translate(${x} ${y})" data-map-id="${country.id}" role="button" tabindex="${map === 'world' && !country.marker ? -1 : 0}" aria-label="${country.name}"><title>${country.name}</title><circle class="node-hit" r="${hit}"/><circle class="node-ring" r="8"/>${marker}${countryLabel}</g>`;
      }).join('')}</g>`;
    this.drawGeometry();
  }

  private drawGeometry() {
    const geometry = this.zoomed ? this.detail ?? this.overview : this.overview;
    if (geometry === this.shown) return;
    this.shown = geometry;
    const background: string[] = [];
    const playable: string[] = [];
    const disputes: string[] = [];
    for (const { id, path, disputed } of geometry) {
      if (hasCountry(this.map, id)) playable.push(`<path class="territory-shape" d="${path}" data-map-id="${id}" aria-hidden="true"/>`);
      else background.push(`<path d="${path}"/>`);
      if (disputed) disputes.push(`<path d="${path}" fill="url(#${this.hatch})"/>`);
    }
    this.svg.querySelector('.map-background')!.innerHTML = background.join('');
    this.svg.querySelector('.map-land')!.innerHTML = playable.join('');
    this.svg.querySelector('.map-disputes')!.innerHTML = disputes.join('');
    const state = this.state;
    if (state) this.update(state.selection, state.match, state.origin, state.rivals, state.targets, state.ruined, state.sight);
  }

  setZoom(zoomed: boolean, selection: CountryId) {
    this.zoomed = zoomed;
    this.svg.classList.toggle('map-zoomed', zoomed);
    this.drawGeometry();
    this.updateView(selection);
    if (zoomed && this.map === 'world' && !this.detail) {
      void fetchGeometry('world-detail').then(geometry => {
        this.detail = geometry;
        this.drawGeometry();
      }).catch(() => {});
    }
  }

  get isZoomed() { return this.zoomed; }

  private updateView(selection: CountryId) {
    const viewBox = viewBoxes[this.map];
    if (!this.zoomed) {
      this.svg.setAttribute('viewBox', `0 0 ${viewBox.width} ${viewBox.height}`);
      return;
    }

    const width = this.map === 'world' ? 360 : 560;
    const height = this.map === 'world' ? 190 : 350;
    const [x, y] = project(this.map, mapCountry(this.map, selection).at);
    const left = Math.max(0, Math.min(x - width / 2, viewBox.width - width));
    const top = Math.max(0, Math.min(y - height / 2, viewBox.height - height));
    this.svg.setAttribute('viewBox', `${left} ${top} ${width} ${height}`);
  }

  update(selection: CountryId | null, match: Match<string> | null, origin: CountryId | null,
    rivals?: ReadonlySet<CountryId>, targets?: ReadonlySet<CountryId>, ruined?: ReadonlySet<CountryId>, sight?: ReadonlySet<CountryId>) {
    this.state = { selection, match, origin, rivals, targets, ruined, sight };
    const routeOrigin = origin ?? selection;
    const adjacent = routeOrigin ? neighbors(routeOrigin, this.map) : [];
    const connections = targets ? [...targets].map(id => adjacent.find(link => link.id === id) ?? { id, kind: 'land' as const }) : adjacent;
    for (const element of this.svg.querySelectorAll<SVGElement>('[data-map-id]')) {
      const id = element.dataset.mapId as CountryId;
      const crater = ruined?.has(id) ?? false;
      const unscouted = Boolean(sight && !sight.has(id) && !crater);
      element.classList.toggle('selected', id === selection);
      element.classList.toggle('owned', match?.territories[id]?.owned ?? false);
      element.classList.toggle('rival', rivals?.has(id) ?? false);
      element.classList.toggle('ruined', crater);
      element.classList.toggle('unscouted', unscouted);
      element.classList.toggle('destination', origin !== null && connections.some(link => link.id === id));
      if (element.getAttribute('role') === 'button') {
        element.setAttribute('aria-pressed', String(id === selection));
        if (sight || ruined) element.setAttribute('aria-label', mapCountry(this.map, id).name + (crater ? ', ruined' : unscouted ? ', unscouted' : ''));
        if (this.map === 'world') element.setAttribute('tabindex', id === selection || element.classList.contains('place-marker') ? '0' : '-1');
      }
    }

    const routes = routeOrigin ? connections.map(({ id, kind }) => ({ from: routeOrigin, to: id, kind })) : [];
    const pendingRoutes = match?.orders.filter(order => order.from !== order.to).map(({ from, to, action }) => ({
      from, to, kind: action === 'sail' ? 'sea' as const : neighbors(from, this.map).find(link => link.id === to)?.kind ?? 'land', queued: true,
    })) ?? [];
    this.svg.querySelector('.map-routes')!.innerHTML = [...routes, ...pendingRoutes].map(route => routeLine(this.map, route)).join('');
    this.updateView(selection ?? 'JPN');
  }
}

function fetchGeometry(asset: MapId | 'world-detail') {
  const pending = geometryCache.get(asset);
  if (pending) return pending;
  const request = fetch(new URL(`../../public/${asset}.json`, import.meta.url)).then(response => {
    if (!response.ok) throw new Error('The map file could not be loaded.');
    return response.json() as Promise<Geometry[]>;
  }).catch(error => {
    geometryCache.delete(asset);
    throw error;
  });
  geometryCache.set(asset, request);
  return request;
}

export async function loadMap(svg: SVGSVGElement, map: MapId = practiceMap) {
  return new GameMap(svg, await fetchGeometry(map), map);
}
