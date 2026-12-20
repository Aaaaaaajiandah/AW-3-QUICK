import { hasCountry, mapCountries, mapCountry, neighbors, practiceMap, type CountryId, type LinkKind, type MapId } from '../game/board.ts';
import type { Match } from '../game/rules.ts';
import type { BattleSite, Movement } from '../game/lobby.ts';
import { isAircraft } from '../game/normal-shop.ts';
import { escapeHtml } from './dom.ts';
import { icon, iconPaths } from './icons.ts';
import { assetPins, visibleAssets, type MapContacts } from './map-assets.ts';
import { MapCamera } from './map-camera.ts';
import { globeRoute, globeVector } from './globe-projection.ts';
import { globeView, WorldGlobe } from './world-globe.ts';

type Geometry = { id: string; path: string; disputed?: boolean };
type Route = { from: CountryId; to: CountryId; kind: LinkKind; queued?: boolean };
type MovingPin = { unit: keyof typeof iconPaths; from: CountryId; to: CountryId; arc: ReturnType<typeof globeRoute>;
  offset: number; yours: boolean; air: boolean };
const battleLabels = { ground: 'BATTLE', naval: 'NAVAL BATTLE', strike: 'STRIKE' } as const;

const viewBoxes = { 'asia-pacific': { width: 960, height: 600 }, world: { width: 1440, height: 720 } };
const globeCenter = `cx="${globeView.width / 2}" cy="${globeView.height / 2}"`;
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
  private readonly globe = new WorldGlobe();
  private readonly orbitLayer: SVGElement;
  private readonly orbitInset: HTMLElement;
  private readonly insetSvg: SVGSVGElement;
  private readonly insetOrbitLayer: SVGElement;
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private globeMode = false;
  private globeDirty = true;
  private orbitPreview = false;
  private orbitalTime = 0;
  private frame = 0;
  private movementFrame = 0;
  private movementStarted = 0;
  private moving: MovingPin[] = [];
  private battleTimer = 0;
  private battles: { site: BattleSite; marker: SVGGElement }[] = [];
  private aimTargets: ReadonlySet<CountryId> | null = null;
  private aimFocus: CountryId | null = null;
  private shapes: SVGPathElement[] = [];
  private anchors = new Map<CountryId, ReturnType<typeof globeVector>>();
  private assets = new Map<CountryId, ReturnType<typeof visibleAssets>>();
  private routes: Route[] = [];
  private nodes: SVGElement[] = [];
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
          `<g id="${this.assetPrefix}-${name}" class="map-asset-glyph">${path}</g>`).join('')}
        <radialGradient id="${this.hatch}-ocean" cx="34%" cy="29%" r="73%"><stop offset="0" stop-color="#244563"/>
          <stop offset=".72" stop-color="#142b40"/><stop offset="1" stop-color="#0d1929"/></radialGradient>
        <radialGradient id="${this.hatch}-shade" cx="34%" cy="29%" r="73%"><stop offset=".5" stop-color="#030910" stop-opacity="0"/>
          <stop offset="1" stop-color="#030910" stop-opacity=".48"/></radialGradient></defs>
      <g class="globe-shell" aria-hidden="true"><circle ${globeCenter} r="${globeView.radius + 7}" class="globe-halo"/>
        <circle ${globeCenter} r="${globeView.radius}" fill="url(#${this.hatch}-ocean)" class="globe-ocean"/></g>
      <g class="graticule" aria-hidden="true">${createGrid(map)}</g>
      <g class="map-background" aria-hidden="true"></g>
      <g class="map-land"></g><g class="map-disputes" aria-hidden="true"></g>
      <circle class="globe-shade" ${globeCenter} r="${globeView.radius}" fill="url(#${this.hatch}-shade)" aria-hidden="true"/>
      <g class="ocean-labels" aria-hidden="true">${ocean}</g>
      <g class="map-routes" aria-hidden="true"></g>
      <g class="map-assets" aria-hidden="true"></g>
      <g class="map-movements" aria-hidden="true"></g>
      <g class="map-nodes">${mapCountries(map).map(country => {
        const [x, y] = project(map, country.at);
        const offset = map === 'world' ? worldLabels[country.id] : labels[country.id];
        const marker = country.marker ? '<rect class="node-diamond" x="-4" y="-4" width="8" height="8" transform="rotate(45)"/>' : '<circle class="node-dot" r="3"/>';
        this.anchors.set(country.id, globeVector(...country.at));
        const countryLabel = offset ? `<text class="map-label" x="${offset[0]}" y="${offset[1]}" aria-hidden="true">${mapLabel[country.id] ?? country.name}</text>` : '';
        const hit = map === 'world' ? (country.marker ? 6 : 4) : 12;
        return `<g class="map-node${country.marker ? ' place-marker' : ''}" transform="translate(${x} ${y})" data-map-id="${country.id}" role="button" tabindex="${map === 'world' && !country.marker ? -1 : 0}" aria-label="${country.name}"><title>${country.name}</title><circle class="node-hit" r="${hit}"/><circle class="node-ring" r="8"/>${marker}
          <path class="node-state node-owned-mark" d="M-5 0l3 3 7-7"/>
          <rect class="node-state node-rival-mark" x="-4.5" y="-4.5" width="9" height="9"/>
          <path class="node-state node-ruin-mark" d="M-4-4l8 8m0-8-8 8"/>
          <g class="node-danger" transform="translate(10 -10)"><path d="M0-7 7 5H-7Z"/><path d="M0-3v3m0 2v1"/></g>
          ${countryLabel}<svg class="map-reticle" x="-13" y="-13" width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">${iconPaths.crosshair}</svg></g>`;
      }).join('')}</g><g class="map-battles" aria-hidden="true"></g><g class="globe-orbits" aria-hidden="true"></g>`;
    this.orbitLayer = this.svg.querySelector('.globe-orbits')!;
    this.orbitInset = document.createElement('div');
    this.orbitInset.className = 'map-orbit-inset';
    this.orbitInset.hidden = true;
    this.orbitInset.innerHTML = `<span>Orbit</span><svg role="img" aria-label="Live orbital assets"
      viewBox="0 0 ${globeView.width} ${globeView.height}"><circle ${globeCenter} r="${globeView.radius}"
      fill="url(#${this.hatch}-ocean)"/><g class="globe-orbits"></g></svg>`;
    this.insetSvg = this.orbitInset.querySelector('svg')!;
    this.insetOrbitLayer = this.insetSvg.querySelector('.globe-orbits')!;
    this.svg.after(this.orbitInset);
    this.nodes = [...this.svg.querySelectorAll<SVGElement>('.map-node')];
    this.camera = new MapCamera(svg, viewBoxes[map], () => this.cameraChanged());
    const resize = new ResizeObserver(() => {
      if (!svg.isConnected) resize.disconnect();
      else this.scheduleFrame();
    });
    resize.observe(svg);
    if (map === 'world') this.mountWorldControls();
    else {
      this.globe.face(112, 16);
      this.drawGeometry();
    }
  }

  private mountWorldControls() {
    const tools = this.svg.parentElement?.querySelector('.map-tools');
    if (!tools) { this.setGlobe(true); return; }
    const projection = document.createElement('button');
    const orbit = document.createElement('button');
    const note = document.createElement('p');
    for (const button of [projection, orbit]) {
      button.type = 'button';
      button.className = 'icon-button';
      tools.append(button);
    }
    orbit.innerHTML = icon('orbital');
    orbit.title = 'Orbit view';
    orbit.setAttribute('aria-label', 'Orbit view');
    note.className = 'orbit-note';
    note.textContent = 'Orbit view';
    this.svg.parentElement!.append(note);
    const sync = () => {
      const label = this.globeMode ? 'Switch to flat map' : 'Switch to globe';
      projection.innerHTML = icon(this.globeMode ? 'flatMap' : 'globe');
      projection.title = label;
      projection.setAttribute('aria-label', label);
      orbit.setAttribute('aria-pressed', String(this.orbitPreview));
      note.hidden = !this.orbitPreview;
    };
    projection.addEventListener('click', () => { this.setGlobe(!this.globeMode); sync(); });
    orbit.addEventListener('click', () => {
      if (!this.globeMode) this.setGlobe(true);
      this.orbitPreview = !this.orbitPreview;
      this.globe.previewOrbit(this.orbitPreview);
      if (this.orbitPreview) this.camera.reset();
      this.scheduleFrame();
      sync();
    });
    this.setGlobe(true);
    sync();
  }

  private setGlobe(active: boolean) {
    this.globeMode = active;
    this.orbitPreview = false;
    this.globe.previewOrbit(false);
    this.globeDirty = true;
    this.shown = null;
    this.svg.classList.toggle('world-globe', active);
    const focus = this.aimFocus && this.aimTargets?.has(this.aimFocus) ? this.aimFocus : this.state?.selection;
    if (active && focus) this.globe.face(...mapCountry('world', focus).at);
    this.camera.setProjection(active ? globeView : viewBoxes.world, active ? (x, y) => {
      this.globe.rotate(x, y);
      this.globeDirty = true;
    } : undefined);
    if (!active) this.svg.querySelector('.graticule')!.innerHTML = createGrid('world');
    this.drawGeometry();
    this.scheduleFrame();
  }

  private drawGeometry() {
    const geometry = this.detailed ? this.detail ?? this.overview : this.overview;
    if (geometry === this.shown) return;
    this.shown = geometry;
    const background: string[] = [];
    const playable: string[] = [];
    const disputes: string[] = [];
    geometry.forEach(({ id, path, disputed }, index) => {
      const outline = `d="${this.globeMode ? '' : path}" data-outline="${index}"`;
      if (hasCountry(this.map, id)) playable.push(`<path class="territory-shape" ${outline} data-map-id="${id}" aria-hidden="true"/>`);
      else background.push(`<path ${outline}/>`);
      if (disputed) disputes.push(`<path ${outline} fill="url(#${this.hatch})"/>`);
    });
    this.svg.querySelector('.map-background')!.innerHTML = background.join('');
    this.svg.querySelector('.map-land')!.innerHTML = playable.join('');
    this.svg.querySelector('.map-disputes')!.innerHTML = disputes.join('');
    this.shapes = [...this.svg.querySelectorAll<SVGPathElement>('[data-outline]')];
    this.globeDirty = true;
    const state = this.state;
    if (state) this.update(state.selection, state.match, state.origin, state.rivals, state.targets, state.ruined, state.sight, state.contacts);
  }

  zoomBy(direction: number, selection: CountryId | null) {
    if (this.globeMode) {
      if (selection && direction > 0) {
        this.globe.face(...mapCountry(this.map, selection).at);
        this.globeDirty = true;
      }
      this.camera.step(direction);
      return;
    }
    const [x, y] = selection ? project(this.map, mapCountry(this.map, selection).at) : [];
    this.camera.step(direction, selection ? { x, y } : undefined);
  }

  get canZoomIn() { return this.camera.canZoomIn; }
  get canZoomOut() { return this.camera.canZoomOut; }
  resetView() { this.camera.reset(); }

  focusCountry(country: CountryId) {
    if (!hasCountry(this.map, country)) return;
    if (this.aimTargets?.has(country)) this.aimFocus = country;
    if (this.globeMode) {
      this.globe.face(...mapCountry(this.map, country).at);
      this.globeDirty = true;
      this.scheduleFrame();
    } else {
      const point = this.position(country);
      if (point) this.camera.reveal(point);
    }
  }

  setAimTargets(targets: ReadonlySet<CountryId> | null) {
    const previous = this.aimTargets;
    this.aimTargets = targets;
    if (this.aimFocus && !targets?.has(this.aimFocus)) this.aimFocus = null;
    this.svg.classList.toggle('map-aiming', targets !== null);
    this.markAimTargets();
    if (!targets?.size) return;
    const choices = [...targets];
    if (previous && choices.some(id => previous.has(id))) return;
    const [first] = choices;
    const view = this.camera.viewport;
    const visible = choices.some(id => {
      const point = this.position(id);
      return point && point.x >= view.x && point.x <= view.x + view.width && point.y >= view.y && point.y <= view.y + view.height;
    });
    if (visible) return;
    this.focusCountry(first);
  }

  private markAimTargets() {
    for (const element of this.svg.querySelectorAll<SVGElement>('[data-map-id]')) {
      const id = element.dataset.mapId as CountryId;
      const eligible = this.aimTargets?.has(id) ?? false;
      element.classList.toggle('aim-target', eligible);
      if (element.getAttribute('role') === 'button') {
        const tab = this.aimTargets ? eligible : this.map !== 'world' || id === this.state?.selection || element.classList.contains('place-marker');
        element.setAttribute('tabindex', tab ? '0' : '-1');
      }
    }
  }

  animateMovements(movements: Movement[]) {
    cancelAnimationFrame(this.movementFrame);
    this.svg.querySelector('.map-movements')!.replaceChildren();
    if (!movements.length || this.reducedMotion.matches) return;
    this.movementStarted = performance.now();
    this.moving = movements.flatMap(({ from, to, unit, yours }, index) => {
      const start = this.anchors.get(from);
      const end = this.anchors.get(to);
      const glyph = unit === 'railgunBattleship' ? 'battleship' : unit;
      if (!start || !end || !Object.hasOwn(iconPaths, glyph)) return [];
      return [{ from, to, unit: glyph, arc: globeRoute(start, end), offset: index % 9 * 36, yours,
        air: isAircraft(unit) }];
    });
    const frame = (now: number) => {
      if (!this.svg.isConnected) return;
      this.drawMovements(now);
      if (now - this.movementStarted < 1500) this.movementFrame = requestAnimationFrame(frame);
    };
    this.movementFrame = requestAnimationFrame(frame);
  }

  private drawMovements(now: number) {
    const duration = 1140;
    const elapsed = now - this.movementStarted;
    const scale = this.camera.unitsPerPixel;
    this.svg.querySelector('.map-movements')!.innerHTML = this.moving.map(movement => {
      const time = (elapsed - movement.offset) / duration;
      if (time < 0 || time > 1) return '';
      const leg = movement.air ? 1 - Math.abs(1 - 2 * time) : time;
      const progress = leg * leg * (3 - 2 * leg);
      let x: number;
      let y: number;
      if (this.globeMode) {
        const position = progress * (movement.arc.length - 1);
        const index = Math.min(Math.floor(position), movement.arc.length - 2);
        const start = movement.arc[index];
        const end = movement.arc[index + 1];
        const part = position - index;
        const point = this.globe.project([start[0] + (end[0] - start[0]) * part, start[1] + (end[1] - start[1]) * part,
          start[2] + (end[2] - start[2]) * part]);
        if (point.depth < 0) return '';
        ({ x, y } = point);
      } else {
        const [x1, y1] = project(this.map, mapCountry(this.map, movement.from).at);
        const [x2, y2] = project(this.map, mapCountry(this.map, movement.to).at);
        const width = viewBoxes[this.map].width;
        const dx = x2 - x1;
        const distance = this.map === 'world' && Math.abs(dx) > width / 2 ? dx - Math.sign(dx) * width : dx;
        x = x1 + distance * progress;
        if (this.map === 'world') x = (x + width) % width;
        y = y1 + (y2 - y1) * progress;
      }
      if (movement.air) {
        if (movement.from === movement.to) x += Math.sin(time * Math.PI * 2) * 12 * scale;
        y -= Math.sin(time * Math.PI) * 25 * scale;
      }
      return `<g class="${movement.yours ? 'owned' : 'rival'}${movement.air ? ' airborne' : ''}" transform="translate(${x} ${y}) scale(${scale})" opacity="${Math.min(1, (1 - time) * 9)}"><circle r="13"/><svg x="-10" y="-10" width="20" height="20" viewBox="0 0 24 24"><use href="#${this.assetPrefix}-${movement.unit}"/></svg></g>`;
    }).join('');
  }

  animateBattles(sites: BattleSite[], delay = 0) {
    window.clearTimeout(this.battleTimer);
    const layer = this.svg.querySelector('.map-battles')!;
    const markers = new Map<CountryId, BattleSite>();
    for (const site of sites) {
      if (!this.anchors.has(site.at) || !Object.hasOwn(battleLabels, site.kind)) continue;
      const other = markers.get(site.at);
      if (!other || site.kind === 'strike') markers.set(site.at, site);
    }
    this.battles = [...markers.values()].map((site, index) => {
      const marker = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      const label = battleLabels[site.kind];
      marker.dataset.battleKind = site.kind;
      marker.dataset.battleSite = site.at;
      marker.style.setProperty('--battle-delay', `${delay + index % 5 * .11}s`);
      marker.innerHTML = `<circle class="battle-glow" r="15"/><circle class="battle-wave" r="29"/>
        <path class="battle-sparks" d="M0-22v-9 M17-14l7-5 M21 5l9 2 M-16 8l-8 6 M-19-11l-7-5"/>
        <g class="battle-badge" transform="translate(0 -30)"><rect x="${-label.length * 3.45 - 7}" y="-10"
          width="${label.length * 6.9 + 14}" height="20" rx="5"/><text text-anchor="middle" y="3.5">${label}</text></g>`;
      return { site, marker };
    });
    layer.replaceChildren(...this.battles.map(({ marker }) => marker));
    if (!this.battles.length) return;
    this.drawBattles(this.camera.unitsPerPixel);
    this.battleTimer = window.setTimeout(() => this.animateBattles([]), 3000 + delay * 1000);
  }

  private drawBattles(scale: number) {
    for (const { site, marker } of this.battles) {
      const point = this.position(site.at);
      marker.toggleAttribute('hidden', !point);
      if (point) {
        const y = point.y + (site.kind === 'naval' ? 18 * scale : 0);
        marker.setAttribute('transform', `translate(${point.x} ${y}) scale(${scale})`);
      }
    }
  }

  private cameraChanged() {
    const detailed = this.camera.zoomLevel >= 1.7;
    if (this.detailed !== detailed) {
      this.detailed = detailed;
      this.svg.classList.toggle('map-zoomed', detailed);
      this.drawGeometry();
      if (detailed && this.map === 'world' && !this.detail) {
        void fetchGeometry('world-detail').then(geometry => {
          this.detail = geometry;
          this.drawGeometry();
        }).catch(() => {});
      }
    }
    this.scheduleFrame();
    this.svg.dispatchEvent(new Event('mapviewchange'));
  }

  private scheduleFrame() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.svg.isConnected) this.drawFrame();
    });
  }

  private drawFrame() {
    const scale = this.camera.unitsPerPixel;
    if (this.globeMode && this.globeDirty && this.shown) {
      const outlines = this.shown.map(geometry => this.globe.polygon(geometry));
      for (const path of this.shapes) path.setAttribute('d', outlines[Number(path.dataset.outline)]);
      this.svg.querySelector('.graticule path')!.setAttribute('d', this.globe.grid());
      this.drawRoutes();
      this.globeDirty = false;
    }
    for (const node of this.nodes) {
      const point = this.position(node.dataset.mapId as CountryId);
      node.toggleAttribute('hidden', point === null);
      if (point) node.setAttribute('transform', `translate(${point.x} ${point.y}) scale(${scale})`);
    }
    this.drawAssets(scale);
    this.drawBattles(scale);
    this.drawOrbit(scale);
  }

  private drawOrbit(scale: number) {
    const state = this.state?.contacts?.orbital;
    const interceptions = state?.interceptions.filter(shot => shot.expiresAt > this.orbitalTime) ?? [];
    const contacts = state?.contacts ?? [];
    const hasAssets = contacts.length > 0 || interceptions.length > 0;
    this.orbitInset.hidden = this.globeMode || !hasAssets;
    const layer = this.globeMode ? this.orbitLayer : this.insetOrbitLayer;
    const inactiveLayer = this.globeMode ? this.insetOrbitLayer : this.orbitLayer;
    if (inactiveLayer.hasChildNodes()) inactiveLayer.replaceChildren();
    if (!hasAssets) {
      layer.innerHTML = this.orbitPreview ? this.globe.drawOrbit(this.assetPrefix, scale) : '';
      return;
    }
    const markerScale = this.globeMode ? scale : globeView.width / Math.max(1, this.insetSvg.clientWidth) * 0.5;
    const elapsed = this.reducedMotion.matches ? 0 : this.orbitalTime;
    const marker = (base: CountryId, kind: 'orbital' | 'interceptor', title: string) => {
      const anchor = this.anchors.get(base);
      if (!anchor) return '';
      return this.globe.liveOrbital(anchor, kind, title, this.assetPrefix, markerScale, elapsed);
    };
    const cannons = contacts.map(({ base, yours }) => marker(base, 'orbital',
      `${yours ? 'Your ' : ''}Orbital Strike Cannon III · ${escapeHtml(mapCountry(this.map, base).name)} base`)).join('');
    const interceptors = interceptions.map(({ base }) => marker(base, 'interceptor', 'Orbital Interceptor')).join('');
    layer.innerHTML = cannons + interceptors;
  }

  updateOrbitTime(elapsed: number) {
    if (elapsed === this.orbitalTime) return;
    const state = this.state?.contacts?.orbital;
    const expired = state?.interceptions.some(shot =>
      (shot.expiresAt > elapsed) !== (shot.expiresAt > this.orbitalTime));
    const active = state && (state.contacts.length > 0 || state.interceptions.some(shot => shot.expiresAt > elapsed));
    this.orbitalTime = elapsed;
    if ((expired || (active && !this.reducedMotion.matches)) && this.svg.clientWidth > 0) {
      this.drawOrbit(this.camera.unitsPerPixel);
    }
  }

  private position(country: CountryId) {
    if (this.globeMode) {
      const point = this.globe.project(this.anchors.get(country)!);
      return point.depth >= 0.025 ? point : null;
    }
    const [x, y] = project(this.map, mapCountry(this.map, country).at);
    return { x, y };
  }

  private drawRoutes() {
    this.svg.querySelector('.map-routes')!.innerHTML = this.routes.map(route => {
      if (!this.globeMode) return routeLine(this.map, route);
      const line = globeRoute(this.anchors.get(route.from)!, this.anchors.get(route.to)!);
      return `<path class="map-route${route.queued ? ' queued' : ''}" d="${this.globe.line(line)}"/>`;
    }).join('');
  }

  private drawAssets(scale: number) {
    const view = this.camera.viewport;
    this.svg.querySelector('.map-assets')!.innerHTML = [...this.assets].map(([id, assets]) => {
      const point = this.position(id);
      if (!point) return '';
      const { x, y } = point;
      const bounds = { left: (view.x - x) / scale, right: (view.x + view.width - x) / scale,
        top: (view.y - y) / scale, bottom: (view.y + view.height - y) / scale };
      const pins = assetPins(assets, this.assetPrefix, this.detailed || id === this.state?.selection, bounds);
      return pins ? `<g transform="translate(${x} ${y}) scale(${scale})">${pins}</g>` : '';
    }).join('');
  }

  private updateAssets() {
    const state = this.state;
    if (!state) return;
    this.assets.clear();
    for (const node of this.nodes) {
      const id = node.dataset.mapId as CountryId;
      const country = mapCountry(this.map, id).name;
      const assets = visibleAssets(id, state.match, state.contacts);
      if (assets.length) this.assets.set(id, assets);
      const details = assets.map(({ count, name }) => `${count} ${name}`);
      const detail = details.join(', ');
      const control = state.ruined?.has(id) ? 'ruined' : state.match?.territories[id]?.owned ? 'your territory'
        : state.rivals?.has(id) ? (state.contacts ? 'held by another player' : 'reserved') : state.contacts ? 'neutral' : 'available';
      const scouting = state.sight && !state.sight.has(id) && !state.ruined?.has(id) ? ', unscouted' : '';
      const danger = node.classList.contains('danger') ? ', pending strike' : '';
      const label = `${country}, ${control}${scouting}${danger}${detail ? `, ${detail}` : ''}`;
      node.setAttribute('aria-label', label);
      node.querySelector('title')!.textContent = label;
    }
  }

  update(selection: CountryId | null, match: Match<string> | null, origin: CountryId | null,
    rivals?: ReadonlySet<CountryId>, targets?: ReadonlySet<CountryId>, ruined?: ReadonlySet<CountryId>, sight?: ReadonlySet<CountryId>,
    contacts?: MapContacts) {
    const priorSelection = this.state?.selection;
    const selectionChanged = selection !== priorSelection;
    this.state = { selection, match, origin, rivals, targets, ruined, sight, contacts };
    const routeOrigin = origin ?? selection;
    const adjacent = routeOrigin ? neighbors(routeOrigin, this.map) : [];
    const connections = targets ? [...targets].map(id => adjacent.find(link => link.id === id) ?? { id, kind: 'land' as const }) : adjacent;
    const threatened = new Set<CountryId>(match?.orders.filter(order => order.action === 'strike' ||
      order.action === 'icbm' || order.action === 'railgun').map(order => order.to));
    for (const shot of [...(contacts?.orbital?.warnings ?? []), ...(contacts?.orbital?.cannons ?? [])]) {
      for (const target of shot.targets) threatened.add(target);
    }
    for (const element of this.svg.querySelectorAll<SVGElement>('[data-map-id]')) {
      const id = element.dataset.mapId as CountryId;
      const crater = ruined?.has(id) ?? false;
      const unscouted = Boolean(sight && !sight.has(id) && !crater);
      element.classList.toggle('selected', id === selection);
      element.classList.toggle('owned', match?.territories[id]?.owned ?? false);
      element.classList.toggle('rival', rivals?.has(id) ?? false);
      element.classList.toggle('ruined', crater);
      element.classList.toggle('danger', threatened.has(id));
      element.classList.toggle('unscouted', unscouted);
      element.classList.toggle('destination', origin !== null && connections.some(link => link.id === id));
      if (element.getAttribute('role') === 'button') {
        element.setAttribute('aria-pressed', String(id === selection));
      }
    }
    this.markAimTargets();

    const routes = routeOrigin ? connections.map(({ id, kind }) => ({ from: routeOrigin, to: id, kind })) : [];
    const pendingRoutes = match?.orders.filter(order => order.from !== order.to).map(({ from, to, action }) => ({
      from, to, kind: action === 'sail' ? 'sea' as const : neighbors(from, this.map).find(link => link.id === to)?.kind ?? 'land', queued: true,
    })) ?? [];
    this.routes = [...routes, ...pendingRoutes];
    this.drawRoutes();
    this.updateAssets();
    if (selectionChanged && selection) {
      const point = this.position(selection);
      const view = this.camera.viewport;
      if (this.globeMode && (!priorSelection || !point || point.x < view.x || point.x > view.x + view.width ||
        point.y < view.y || point.y > view.y + view.height)) {
        this.globe.face(...mapCountry(this.map, selection).at);
        this.globeDirty = true;
      } else if (point && !this.globeMode) this.camera.reveal(point);
    }
    this.scheduleFrame();
  }
}

export function fetchGeometry(asset: MapId | 'world-detail') {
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
