import type { SceneCue } from '../game/lobby.ts';

type Kind = SceneCue['kind'] | 'intro';
type Point = [number, number, number];
type Mesh = { vertices: Point[]; faces: number[][] };

// Local coordinates are in artwork pixels, with positive z towards the lens.
const rock: Mesh = {
  vertices: [[-.94, -.31, 0], [-.32, -.78, -.13], [.89, -.44, .04], [.72, .49, -.12],
    [-.52, .66, .18], [.12, -.05, .65], [-.15, .12, -.58]],
  faces: [[0, 1, 5], [1, 2, 5], [2, 3, 5], [3, 4, 5], [4, 0, 5],
    [1, 0, 6], [2, 1, 6], [3, 2, 6], [4, 3, 6], [0, 4, 6]],
};
const panel: Mesh = {
  vertices: [[-1, -.48, .12], [.89, -.48, .12], [1, .4, .12], [-.86, .51, .12],
    [-1, -.48, -.12], [.89, -.48, -.12], [1, .4, -.12], [-.86, .51, -.12]],
  faces: [[0, 1, 2, 3], [7, 6, 5, 4], [1, 0, 4, 5], [2, 1, 5, 6], [3, 2, 6, 7], [0, 3, 7, 4]],
};

const cues = {
  intro: { hit: .41, kick: 1, x: 500, y: 277 },
  strike: { hit: .52, kick: .82, x: 500, y: 235 },
  intercept: { hit: .52, kick: .68, x: 571, y: 174 },
  revive: { hit: .62, kick: .38, x: 500, y: 235 },
};

function fragments(kind: Kind) {
  let seed = 3197;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  return Array.from({ length: kind === 'intro' ? 36 : 27 }, (_, i) => {
    const angle = i * 2.39996 + random() * .34;
    const speed = 54 + random() * 190;
    const vx = Math.cos(angle) * speed;
    let vy = Math.sin(angle) * speed * .75;
    if (kind === 'strike') vy = -42 - random() * 176;
    if (kind === 'intro') vy -= 36;
    return {
      vx, vy, vz: 100 + random() * 178, delay: random() * (kind === 'intro' ? .56 : .21),
      spread: kind === 'intro' ? (random() - .5) * 270 : (random() - .5) * 24,
      height: random() * 16 - 5,
      size: i % 7 === 0 ? 12 + random() * 10 : 2 + random() * 7,
      spin: (random() - .5) * 5, tilt: angle, mesh: kind === 'intercept' ? panel : rock,
    };
  });
}

function drawMesh(ctx: CanvasRenderingContext2D, mesh: Mesh, position: Point, size: number, pitch: number,
  yaw: number, tint: Point) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  const vertices: Point[] = mesh.vertices.map(([x, y, z]) => {
    const depth = y * sp + z * cp;
    return [(x * cy + depth * sy) * size, (y * cp - z * sp) * size, (depth * cy - x * sy) * size];
  });
  const projected = vertices.map(([x, y, z]) => {
    const perspective = 620 / Math.max(18, 620 - position[2] - z);
    return [500 + (position[0] + x) * perspective, 235 + (position[1] + y) * perspective];
  });
  for (const face of mesh.faces) {
    const [a, b, c] = face.map(index => vertices[index]);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nz * (620 - position[2] - a[2]) <= nx * (position[0] + a[0]) + ny * (position[1] + a[1])) continue;
    const light = Math.max(0, (-.49 * nx - .76 * ny + .42 * nz) / Math.hypot(nx, ny, nz));
    const shade = .18 + .86 * light;
    ctx.fillStyle = `rgb(${tint[0] * shade},${tint[1] * shade},${tint[2] * shade})`;
    ctx.beginPath();
    for (const [i, index] of face.entries()) {
      const [x, y] = projected[index];
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(222,226,224,${.09 + .24 * light})`;
    ctx.lineWidth = .65;
    ctx.stroke();
  }
}

export function mountCinemaDynamics(camera: HTMLElement, kind: Kind) {
  const canvas = document.createElement('canvas');
  canvas.className = 'cinema-fragments';
  canvas.setAttribute('aria-hidden', 'true');
  camera.append(canvas);
  const ctx = canvas.getContext('2d');
  const cue = cues[kind];
  const pieces = fragments(kind);
  const tint: Point = kind === 'revive' ? [130, 231, 204] : kind === 'intercept' ? [177, 195, 212] : [214, 170, 123];

  return {
    render(t: number, duration: number, width: number, height: number) {
      const seconds = (t - cue.hit) * duration / 1000;
      // An impulse drives a damped spring. Sampling absolute time also handles seeks and replay.
      const kick = seconds >= 0 && seconds < 1.8 ? cue.kick * Math.exp(-3.4 * seconds) : 0;
      if (kick > .002) {
        const x = 1.65 * kick * Math.sin(29 * seconds);
        const y = -3.2 * kick * Math.sin(22 * seconds);
        const roll = 1.4 * kick * Math.sin(18 * seconds);
        camera.style.transform = `translate(${x}%, ${y}%) rotate(${roll}deg) scale(${1 + .11 * kick * Math.min(1, seconds * 32)})`;
      } else if (camera.style.transform) camera.style.removeProperty('transform');

      const inward = kind === 'revive';
      const age = inward ? -seconds : seconds;
      const lifetime = kind === 'intro' ? 2.68 : inward ? 2.35 : 3.35;
      const visible = age > 0 && age < lifetime;
      canvas.hidden = !visible;
      if (!ctx || !visible) return;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const scale = Math.max(width / 1000, height / 470);
      ctx.setTransform(scale, 0, 0, scale, (width - 1000 * scale) / 2, (height - 470 * scale) / 2);
      const active = pieces.map(piece => {
        const flight = age - piece.delay;
        const horizon = kind === 'intro' ? 13 + piece.spread ** 2 / 750 : 0;
        const fall = kind === 'strike' ? 44 * flight * flight : 0;
        const position: Point = [
          cue.x - 500 + piece.spread + piece.vx * flight,
          cue.y - 235 + horizon + piece.height + piece.vy * flight + fall,
          piece.vz * flight,
        ];
        return { piece, flight, position };
      }).filter(({ flight, position }) => flight > 0 && position[2] < 584)
        .sort((a, b) => a.position[2] - b.position[2]);
      for (const { piece, flight, position } of active) {
        ctx.globalAlpha = Math.min(1, flight * 9, (lifetime - age) * 3, (584 - position[2]) / 55);
        drawMesh(ctx, piece.mesh, position, piece.size, piece.tilt + flight * piece.spin,
          piece.tilt * 2 + flight * (piece.spin + .7), tint);
      }
      ctx.globalAlpha = 1;
    },
    dispose() { canvas.remove(); camera.style.removeProperty('transform'); },
  };
}
