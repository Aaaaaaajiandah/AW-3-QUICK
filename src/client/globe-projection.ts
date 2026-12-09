export type GlobeVector = readonly [number, number, number];
export type GlobePoint = { x: number; y: number; depth: number };
export type GlobeView = { width: number; height: number; radius: number };

const radians = Math.PI / 180;

export function globeVector(longitude: number, latitude: number): GlobeVector {
  const lon = longitude * radians;
  const lat = latitude * radians;
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}

function dot(a: GlobeVector, b: GlobeVector) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

export function globeRings(path: string): GlobeVector[][] {
  return path.split('M').slice(1).map(ring => ring.replace(/Z$/, '').split('L').map(coordinate => {
    const [x, y] = coordinate.split(',').map(Number);
    return globeVector(x / 4 - 180, 90 - y / 4);
  }));
}

export type GlobeProject = (vector: GlobeVector) => GlobePoint;

export function globeProjection(longitude: number, latitude: number, view: GlobeView): GlobeProject {
  const right = globeVector(longitude + 90, 0);
  const up = globeVector(longitude + 180, 90 - latitude);
  const forward = globeVector(longitude, latitude);
  return vector => ({ x: view.width / 2 + view.radius * dot(vector, right),
    y: view.height / 2 - view.radius * dot(vector, up), depth: dot(vector, forward) });
}

const coordinate = (point: GlobePoint) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`;

function limb(from: GlobePoint, to: GlobePoint, view: GlobeView): GlobePoint {
  const portion = from.depth / (from.depth - to.depth);
  const x = from.x + (to.x - from.x) * portion - view.width / 2;
  const y = from.y + (to.y - from.y) * portion - view.height / 2;
  const angle = Math.atan2(y, x);
  return { x: view.width / 2 + Math.cos(angle) * view.radius, y: view.height / 2 + Math.sin(angle) * view.radius, depth: 0 };
}

export function globePolygon(ring: GlobeVector[], project: GlobeProject, view: GlobeView) {
  const points = ring.map(project);
  const first = points.findIndex(point => point.depth >= 0);
  if (first < 0 || points.length < 3) return '';
  const start = points[first];
  let outline = `M${coordinate(start)}`;
  let previous = start;
  let exit: GlobePoint | null = null;
  for (let offset = 1; offset <= points.length; offset += 1) {
    const point = points[(first + offset) % points.length];
    if (previous.depth >= 0 && point.depth < 0) {
      exit = limb(previous, point, view);
      outline += `L${coordinate(exit)}`;
    } else if (previous.depth < 0 && point.depth >= 0 && exit) {
      const enter = limb(previous, point, view);
      const sweep = (exit.x - view.width / 2) * (enter.y - view.height / 2) - (exit.y - view.height / 2) * (enter.x - view.width / 2) >= 0 ? 1 : 0;
      outline += `A${view.radius},${view.radius} 0 0 ${sweep} ${coordinate(enter)}`;
      exit = null;
    }
    if (point.depth >= 0) outline += `L${coordinate(point)}`;
    previous = point;
  }
  return `${outline}Z`;
}

export function globeLine(line: GlobeVector[], project: GlobeProject, view: GlobeView) {
  let path = '';
  let previous: GlobePoint | null = null;
  for (const vector of line) {
    const point = project(vector);
    if (point.depth >= 0) {
      if (previous && previous.depth < 0) path += `M${coordinate(limb(previous, point, view))}`;
      path += `${previous ? 'L' : 'M'}${coordinate(point)}`;
    } else if (previous && previous.depth >= 0) path += `L${coordinate(limb(previous, point, view))}`;
    previous = point;
  }
  return path;
}

export function globeRoute(a: GlobeVector, b: GlobeVector): GlobeVector[] {
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  const length = Math.sin(angle);
  if (length < 0.00001) return [a, b];
  return Array.from({ length: 25 }, (_, index) => {
    const t = index / 24;
    const from = Math.sin((1 - t) * angle) / length;
    const to = Math.sin(t * angle) / length;
    return [a[0] * from + b[0] * to, a[1] * from + b[1] * to, a[2] * from + b[2] * to];
  });
}
