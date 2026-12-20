import type { CountryId } from '../game/board.ts';
import { cinemaFragmentShader, cinemaVertexShader } from './cinema-shader.ts';
import { mountCinemaDynamics } from './cinema-dynamics.ts';

type GlobeShape = { id: string; path: string; disputed?: boolean };
type Scene = { kind: 'intro'; outline: string } | { kind: 'strike' | 'intercept' | 'revive'; country: CountryId; focus: readonly [number, number] };
const mode = { intro: 0, strike: 1, intercept: 2, revive: 3 };

function compile(gl: WebGLRenderingContext, kind: number, source: string) {
  const shader = gl.createShader(kind);
  if (!shader) throw new Error('Unable to allocate cinematic shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  throw new Error('Unable to compile cinematic shader');
}

function createProgram(gl: WebGLRenderingContext) {
  const program = gl.createProgram();
  if (!program) throw new Error('Unable to allocate cinematic program');
  const shaders: WebGLShader[] = [];
  try {
    shaders.push(compile(gl, gl.VERTEX_SHADER, cinemaVertexShader));
    shaders.push(compile(gl, gl.FRAGMENT_SHADER, cinemaFragmentShader));
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Unable to link cinematic shader');
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

function paintTitle(outline: string) {
  const image = document.createElement('canvas');
  image.width = 1024;
  image.height = 256;
  const ctx = image.getContext('2d');
  if (!ctx) throw new Error('Unable to paint intro title');
  ctx.translate(580, 128);
  ctx.scale(2, 2);
  const face = new Path2D(outline);
  const finish = ctx.createLinearGradient(0, -47, 0, 45);
  finish.addColorStop(0, '#f9e4be');
  finish.addColorStop(0.30, '#b79774');
  finish.addColorStop(0.51, '#685039');
  finish.addColorStop(0.68, '#a38465');
  finish.addColorStop(1, '#d5aa75');
  ctx.save();
  ctx.translate(1.8, 2.6);
  ctx.fillStyle = '#5e4028';
  ctx.fill(face, 'evenodd');
  ctx.restore();
  ctx.fillStyle = finish;
  ctx.fill(face, 'evenodd');
  ctx.strokeStyle = '#edc590';
  ctx.lineWidth = 0.65;
  ctx.lineJoin = 'round';
  ctx.stroke(face);
  return image;
}

function mountGlobe(host: HTMLElement, scene: Scene, geometry: Promise<GlobeShape[]>, refresh: () => void) {
  const canvas = document.createElement('canvas');
  canvas.className = 'cinema-render';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  const context = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
  if (!context) return null;
  const gl = context;

  let program: WebGLProgram | null = null;
  let quad: WebGLBuffer | null = null;
  const textures: WebGLTexture[] = [];

  function release() {
    for (const texture of textures) gl.deleteTexture(texture);
    if (quad) gl.deleteBuffer(quad);
    if (program) gl.deleteProgram(program);
  }

  function makeTexture(unit: number, source?: HTMLCanvasElement) {
    const texture = gl.createTexture();
    if (!texture) throw new Error('Unable to allocate cinematic texture');
    textures.push(texture);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return texture;
  }

  let size: WebGLUniformLocation | null;
  let time: WebGLUniformLocation | null;
  let land: WebGLTexture;
  try {
    program = createProgram(gl);
    quad = gl.createBuffer();
    if (!quad) throw new Error('Unable to allocate cinematic geometry');
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const vertex = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(vertex);
    gl.vertexAttribPointer(vertex, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    land = makeTexture(0);
    makeTexture(1, scene.kind === 'intro' ? paintTitle(scene.outline) : undefined);
    gl.uniform1i(gl.getUniformLocation(program, 'uLand'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'uTitle'), 1);
    gl.uniform1i(gl.getUniformLocation(program, 'uScene'), mode[scene.kind]);
    if (scene.kind !== 'intro') {
      const [longitude, latitude] = scene.focus;
      gl.uniform2f(gl.getUniformLocation(program, 'uFocus'), longitude * Math.PI / 180, latitude * Math.PI / 180);
    }
    size = gl.getUniformLocation(program, 'uSize');
    time = gl.getUniformLocation(program, 'uTime');
  } catch {
    release();
    return null;
  }

  let disposed = false;
  let landReady = false;
  function render(t: number, width: number, height: number) {
    if (disposed || !landReady) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    gl.uniform2f(size, width, height);
    gl.uniform1f(time, t);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.hidden = false;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.remove();
    release();
  }

  canvas.addEventListener('webglcontextlost', dispose, { once: true });
  host.append(canvas);
  void geometry.then(shapes => {
    if (disposed) return;
    const map = document.createElement('canvas');
    map.width = 1440;
    map.height = 720;
    const ctx = map.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, map.width, map.height);
    ctx.fillStyle = '#f00';
    for (const shape of shapes) if (!shape.disputed) ctx.fill(new Path2D(shape.path), 'evenodd');
    if (scene.kind === 'strike' || scene.kind === 'revive') {
      ctx.fillStyle = '#ff0';
      for (const shape of shapes) if (shape.id === scene.country && !shape.disputed) ctx.fill(new Path2D(shape.path), 'evenodd');
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, land);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, map);
    landReady = true;
    refresh();
  }).catch(() => {});

  return { render, dispose };
}

export function mountCinemaRenderer(camera: HTMLElement, scene: Scene, geometry: Promise<GlobeShape[]>, duration: number) {
  const globe = mountGlobe(camera.querySelector<HTMLElement>('.outcome-world') ?? camera, scene, geometry, render);
  const dynamics = mountCinemaDynamics(camera, scene.kind);
  let elapsed = duration;
  let startedAt: number | null = null;
  let frame = 0;

  function render() {
    const w = camera.clientWidth, h = camera.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio, 1.25, 1000 / w, 550 / h);
    const width = Math.round(w * ratio), height = Math.round(h * ratio);
    globe?.render(elapsed / duration, width, height);
    dynamics.render(elapsed / duration, duration, width, height);
  }

  function update(now: number) {
    if (startedAt === null) return;
    elapsed = Math.min(duration, now - startedAt);
    render();
    if (elapsed < duration) frame = requestAnimationFrame(update);
    else startedAt = null;
  }

  function play() {
    if (startedAt !== null) return;
    startedAt = performance.now() - elapsed;
    frame = requestAnimationFrame(update);
  }

  function pause() {
    if (startedAt !== null) elapsed = Math.min(duration, performance.now() - startedAt);
    startedAt = null;
    cancelAnimationFrame(frame);
  }

  const resize = new ResizeObserver(render);
  resize.observe(camera);
  return {
    start(offset = 0) { pause(); elapsed = offset; render(); play(); },
    finish() { pause(); elapsed = duration; render(); },
    pause() { pause(); render(); },
    resume: play,
    dispose() { pause(); resize.disconnect(); dynamics.dispose(); globe?.dispose(); },
  };
}
