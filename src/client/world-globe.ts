import { globeLine, globePolygon, globeProjection, globeRings, globeVector, type GlobePoint, type GlobeVector } from './globe-projection.ts';

export const globeView = { width: 980, height: 760, radius: 317 };
const radians = Math.PI / 180;
const turn = 2 * Math.PI;
const graticule = [
  ...Array.from({ length: 12 }, (_, i) => Array.from({ length: 37 }, (_, j) => globeVector(i * 30, j * 5 - 90))),
  ...Array.from({ length: 5 }, (_, i) => Array.from({ length: 73 }, (_, j) => globeVector(j * 5, i * 30 - 60))),
];
const polygons = new WeakMap<{ path: string }, GlobeVector[][]>();

const combine = (a: GlobeVector, b: GlobeVector, angle: number, radius: number): GlobeVector => {
  const cos = Math.cos(angle) * radius;
  const sin = Math.sin(angle) * radius;
  return [a[0] * cos + b[0] * sin, a[1] * cos + b[1] * sin, a[2] * cos + b[2] * sin];
};

type Orbit = { name: string; icon: 'orbital' | 'interceptor'; a: GlobeVector; b: GlobeVector; radius: number; phase: number };
type Spacecraft = Orbit['icon'];

function orbitMarker(point: GlobePoint, orbit: Orbit, prefix: string, scale: number, showLabel: boolean) {
  return `<g class="orbit-unit ${orbit.icon}" transform="translate(${point.x} ${point.y}) scale(${scale})">
    <title>${orbit.name}</title><circle r="16"/><svg x="-11" y="-11" width="22" height="22" viewBox="0 0 24 24"><use href="#${prefix}-${orbit.icon}"/></svg>
    ${showLabel ? `<text x="0" y="30" text-anchor="middle">${orbit.name}</text>` : ''}</g>`;
}

export class WorldGlobe {
  private longitude = 18;
  private latitude = 23;
  private view = globeProjection(this.longitude, this.latitude, globeView);
  private orbits: Orbit[] = [];

  face(longitude: number, latitude: number) {
    this.longitude = longitude;
    this.latitude = Math.max(-85, Math.min(85, latitude));
    this.view = globeProjection(this.longitude, this.latitude, globeView);
  }

  rotate(x: number, y: number) {
    const degreesPerUnit = 1 / (globeView.radius * radians);
    this.face(this.longitude - x * degreesPerUnit / Math.max(0.33, Math.cos(this.latitude * radians)),
      this.latitude + y * degreesPerUnit);
  }

  project(point: GlobeVector) { return this.view(point); }

  polygon(geometry: { path: string }) {
    let rings = polygons.get(geometry);
    if (!rings) {
      rings = globeRings(geometry.path);
      polygons.set(geometry, rings);
    }
    return rings.map(ring => globePolygon(ring, this.view, globeView)).join('');
  }

  line(vectors: GlobeVector[]) { return globeLine(vectors, this.view, globeView); }
  grid() { return graticule.map(arc => this.line(arc)).join(''); }

  previewOrbit(show: boolean) {
    const right = globeVector(this.longitude + 90, 0);
    const up = globeVector(this.longitude + 180, 90 - this.latitude);
    const forward = globeVector(this.longitude, this.latitude);
    const plane = (degrees: number, tilt: number) => ({ a: combine(right, up, degrees * radians, 1),
      b: combine(combine(right, up, (degrees + 90) * radians, 1), forward, tilt * radians, 1) });
    this.orbits = show ? [
      { name: 'Orbital Strike Cannon III', icon: 'orbital', ...plane(28, 75), radius: 1.20, phase: 0.69 },
      { name: 'Orbital Interceptor', icon: 'interceptor', ...plane(-25, 72), radius: 1.13, phase: 2.47 },
    ] : [];
  }

  private behind(point: GlobePoint) {
    return point.depth < 0 && Math.hypot(point.x - globeView.width / 2, point.y - globeView.height / 2) < globeView.radius;
  }

  liveOrbital(anchor: GlobeVector, kind: Spacecraft, title: string, prefix: string, scale: number, elapsed: number) {
    const cannon = kind === 'orbital';
    const longitude = Math.atan2(anchor[1], anchor[0]) / radians;
    const latitude = Math.asin(anchor[2]) / radians;
    const node = longitude + (cannon ? 34 : -32);
    const period = cannon ? 90_000 : 65_000;
    const orbit: Orbit = {
      name: title, icon: kind,
      a: globeVector(node, 0),
      b: combine(globeVector(node + 90, 0), globeVector(0, 90), (cannon ? 56 : -43) * radians, 1),
      radius: cannon ? 1.11 : 1.15,
      phase: (longitude + latitude * 2) * radians + (cannon ? 0.8 : 2.9) + (elapsed % period) / period * turn,
    };
    return this.renderOrbit(orbit, prefix, scale, false);
  }

  private renderOrbit(orbit: Orbit, prefix: string, scale: number, showLabel: boolean) {
    let path = '';
    let continuing = false;
    for (let index = 0; index <= 96; index += 1) {
      const point = this.view(combine(orbit.a, orbit.b, index / 96 * turn, orbit.radius));
      const visible = !this.behind(point);
      if (visible) path += `${continuing ? 'L' : 'M'}${point.x.toFixed(2)},${point.y.toFixed(2)}`;
      continuing = visible;
    }
    const point = this.view(combine(orbit.a, orbit.b, orbit.phase, orbit.radius));
    return `<path class="orbit-track ${orbit.icon}" d="${path}"/>` +
      (this.behind(point) ? '' : orbitMarker(point, orbit, prefix, scale, showLabel));
  }

  drawOrbit(symbolPrefix: string, unitsPerPixel: number) {
    return this.orbits.map(orbit => this.renderOrbit(orbit, symbolPrefix, unitsPerPixel, true)).join('');
  }
}
