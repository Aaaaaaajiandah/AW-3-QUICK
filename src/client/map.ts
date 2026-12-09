import { hasCountry, mapCountries, mapCountry, neighbors, practiceMap, type CountryId, type LinkKind, type MapId } from '../game/board.ts';
import type { Match } from '../game/rules.ts';
import { iconPaths } from './icons.ts';
import { assetPins, visibleAssets, type MapContacts } from './map-assets.ts';
import { MapCamera } from './map-camera.ts';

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
  private detailed = false;
  private readonly svg: SVGSVGElement;
  private readonly map: MapId;
  private readonly hatch = `map-disputed-${++mapCount}`;
  private readonly assetPrefix = `map-asset-${mapCount}`;
  private readonly overview: Geometry[];
  private readonly camera: MapCamera;
  private assetScale = 1;
  private detail: Geometry[] | null = null;
  private shown: Geometry[] | null = null;
  private state: { selection: CountryId | null; match: Match<string> | null; origin: CountryId | null;
    rivals?: ReadonlySet<CountryId>; targets?: ReadonlySet<CountryId>; ruined?: ReadonlySet<CountryId>; sight?: ReadonlySet<CountryId>;
    contacts?: MapContacts } | null = null;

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
        <path class="map-dispute-line" d="M0 0V5"/></pattern>${Object.entries(iconPaths).map(([name, path]) =>
          `<g id="${this.assetPrefix}-${name}" class="map-asset-glyph">${path}</g>`).join('')}</defs>
      <g class="graticule" aria-hidden="true">${createGrid(map)}</g>
      <g class="map-background" aria-hidden="true"></g>
      <g class="map-land"></g><g class="map-disputes" aria-hidden="true"></g>
      <g class="ocean-labels" aria-hidden="true">${ocean}</g>
      <g class="map-routes" aria-hidden="true"></g>
      <g class="map-assets" aria-hidden="true"></g>
      <g class="map-nodes">${mapCountries(map).map(country => {
        const [x, y] = project(map, country.at);
        const offset = map === 'world' ? worldLabels[country.id] : labels[country.id];
        const marker = country.marker ? '<rect class="node-diamond" x="-4" y="-4" width="8" height="8" transform="rotate(45)"/>' : '<circle class="node-dot" r="3"/>';
        const countryLabel = offset ? `<text class="map-label" x="${offset[0]}" y="${offset[1]}" aria-hidden="true">${mapLabel[country.id] ?? country.name}</text>` : '';
        const hit = map === 'world' ? (country.marker ? 6 : 4) : 12;
        return `<g class="map-node${country.marker ? ' place-marker' : ''}" transform="translate(${x} ${y})" data-map-id="${country.id}" role="button" tabindex="${map === 'world' && !country.marker ? -1 : 0}" aria-label="${country.name}"><title>${country.name}</title><circle class="node-hit" r="${hit}"/><circle class="node-ring" r="8"/>${marker}${countryLabel}</g>`;
      }).join('')}</g>`;
    this.camera = new MapCamera(svg, viewBoxes[map], () => this.cameraChanged());
    const resize = new ResizeObserver(() => {
      if (!svg.isConnected) resize.disconnect();
      else this.scaleAssets();
    });
    resize.observe(svg);
    this.drawGeometry();
  }

  private drawGeometry() {
    const geometry = this.detailed ? this.detail ?? this.overview : this.overview;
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
    if (state) this.update(state.selection, state.match, state.origin, state.rivals, state.targets, state.ruined, state.sight, state.contacts);
  }

  zoomBy(direction: number, selection: CountryId | null) {
    const [x, y] = selection ? project(this.map, mapCountry(this.map, selection).at) : [];
    this.camera.step(direction, selection ? { x, y } : undefined);
  }

  get canZoomIn() { return this.camera.canZoomIn; }
  get canZoomOut() { return this.camera.canZoomOut; }
  resetView() { this.camera.reset(); }

  private cameraChanged() {
    const detailed = this.camera.zoomLevel >= 1.7;
    if (this.detailed !== detailed) {
      this.detailed = detailed;
      this.svg.classList.toggle('map-zoomed', detailed);
      this.drawGeometry();
      this.drawAssets();
      if (detailed && this.map === 'world' && !this.detail) {
        void fetchGeometry('world-detail').then(geometry => {
          this.detail = geometry;
          this.drawGeometry();
        }).catch(() => {});
      }
    }
    this.scaleAssets();
    this.svg.dispatchEvent(new Event('mapviewchange'));
  }

  private scaleAssets() {
    if (!this.svg.clientWidth || !this.svg.clientHeight) return;
    const scale = this.camera.unitsPerPixel;
    if (scale === this.assetScale) return;
    this.assetScale = scale;
    for (const group of this.svg.querySelectorAll('.map-asset-icons')) group.setAttribute('transform', `scale(${scale})`);
  }

  private drawAssets() {
    const state = this.state;
    if (!state) return;
    const summaries = new Map<CountryId, string>();
    this.svg.querySelector('.map-assets')!.innerHTML = mapCountries(this.map).map(country => {
      const assets = visibleAssets(country.id, state.match, state.contacts);
      if (!assets.length) return '';
      summaries.set(country.id, assets.map(({ count, name }) => `${count} ${name}`).join(', '));
      const [x, y] = project(this.map, country.at);
      return `<g transform="translate(${x} ${y})"><g class="map-asset-icons" transform="scale(${this.assetScale})">
        ${assetPins(assets, this.assetPrefix, this.detailed || country.id === state.selection)}</g></g>`;
    }).join('');
    for (const node of this.svg.querySelectorAll<SVGElement>('.map-node')) {
      const id = node.dataset.mapId as CountryId;
      const country = mapCountry(this.map, id).name;
      const detail = summaries.get(id);
      const status = state.ruined?.has(id) ? ', ruined' : state.sight && !state.sight.has(id) ? ', unscouted' : '';
      const label = `${country}${status}${detail ? `, ${detail}` : ''}`;
      node.setAttribute('aria-label', label);
      node.querySelector('title')!.textContent = label;
    }
  }

  update(selection: CountryId | null, match: Match<string> | null, origin: CountryId | null,
    rivals?: ReadonlySet<CountryId>, targets?: ReadonlySet<CountryId>, ruined?: ReadonlySet<CountryId>, sight?: ReadonlySet<CountryId>,
    contacts?: MapContacts) {
    const selectionChanged = selection !== this.state?.selection;
    this.state = { selection, match, origin, rivals, targets, ruined, sight, contacts };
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
        if (this.map === 'world') element.setAttribute('tabindex', id === selection || element.classList.contains('place-marker') ? '0' : '-1');
      }
    }

    const routes = routeOrigin ? connections.map(({ id, kind }) => ({ from: routeOrigin, to: id, kind })) : [];
    const pendingRoutes = match?.orders.filter(order => order.from !== order.to).map(({ from, to, action }) => ({
      from, to, kind: action === 'sail' ? 'sea' as const : neighbors(from, this.map).find(link => link.id === to)?.kind ?? 'land', queued: true,
    })) ?? [];
    this.svg.querySelector('.map-routes')!.innerHTML = [...routes, ...pendingRoutes].map(route => routeLine(this.map, route)).join('');
    this.scaleAssets();
    this.drawAssets();
    if (selectionChanged && selection) {
      const [x, y] = project(this.map, mapCountry(this.map, selection).at);
      this.camera.reveal({ x, y });
    }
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
