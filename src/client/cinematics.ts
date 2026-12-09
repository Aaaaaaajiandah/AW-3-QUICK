import { countryById, type CountryId } from '../game/board.ts';
import type { SceneCue } from '../game/lobby.ts';
import { escapeHtml } from './dom.ts';
import { globeVector } from './globe-projection.ts';
import { icon, iconPaths } from './icons.ts';
import { mountIntroRenderer } from './intro-renderer.ts';
import { fetchGeometry } from './map.ts';
import { globeView, WorldGlobe } from './world-globe.ts';

type Scene = SceneCue | { kind: 'intro' };
type Kind = Scene['kind'];
type Beat = { title: string; caption: string; seconds: number; glyph?: keyof typeof iconPaths };
type SceneOptions = { finish?: () => void; skip?: () => void; onEnd?: () => void; compact?: boolean };

export const sceneNames = {
  intro: 'AW3 intro', strike: 'Orbital strike', intercept: 'Orbital interception', revive: 'Country revival',
} satisfies Record<Kind, string>;

const sampleCountries = { strike: 'AUS', intercept: 'JPN', revive: 'CAN' } satisfies Record<SceneCue['kind'], CountryId>;
let introCount = 0;
const introDuration = 10_000;
const titleOutline = 'M-244 45-199-47h7l45 92h-8l-13-27h-55l-13 27Zm24-34h49l-24.5-51Zm87-58 25 79 26-79h7l26 79 25-79h8l-30 92h-7l-25.5-78-25.5 78h-7l-30-92ZM51-47h7v92h-7Zm59 0h7v92h-7Zm59 0h7v92h-7Z';

function storyboard(scene: SceneCue): Beat[] {
  const country = countryById[scene.country].name;
  if (scene.kind === 'strike') return [
    { title: 'Salvo resolved', caption: `An orbital strike reached ${country}.`, seconds: 3, glyph: 'orbital' },
    { title: 'Country ruined', caption: `${country} lost its stationed units, structures and income.`, seconds: 4, glyph: 'crosshair' },
  ];
  if (scene.kind === 'intercept') return [
    { title: 'Interceptor launched', caption: `The cannon above ${country} was intercepted during its response window.`, seconds: 3, glyph: 'interceptor' },
    { title: 'Salvo canceled', caption: 'The cannon and all of its pending strikes were removed.', seconds: 4, glyph: 'shelter' },
  ];
  return [
    { title: 'Restoration confirmed', caption: `${country} rejoined its former owner.`, seconds: 3, glyph: 'reset' },
    { title: 'Country restored', caption: 'One Soldiers army is stationed there and base income has resumed.', seconds: 4, glyph: 'soldiers' },
  ];
}

function drawLand(globe: WorldGlobe, land: Element) {
  void fetchGeometry('world').then(shapes => {
    if (land.isConnected) land.setAttribute('d', shapes.filter(shape => !shape.disputed).map(shape => globe.polygon(shape)).join(''));
  }).catch(() => {});
}

function mountArt(root: HTMLElement, country: CountryId) {
  const globe = new WorldGlobe();
  const focus = countryById[country].at;
  globe.face(...focus);
  const point = globe.project(globeVector(...focus));
  root.innerHTML = `<svg class="cinema-globe" viewBox="0 0 ${globeView.width} ${globeView.height}" aria-hidden="true">
    <circle class="cinema-ocean" cx="490" cy="380" r="${globeView.radius}"/>
    <path class="cinema-grid" d="${globe.grid()}"/><path class="cinema-land"/>
    <g class="cinema-location" transform="translate(${point.x} ${point.y})"><circle r="20"/><circle r="37"/><path d="M-53 0h34m38 0h34M0-53v34m0 38v34"/></g>
    <ellipse class="cinema-orbit" cx="490" cy="380" rx="432" ry="110" transform="rotate(-22 490 380)"/>
  </svg><div class="cinema-symbol" aria-hidden="true"></div>`;
  drawLand(globe, root.querySelector('.cinema-land')!);
}

function mountIntroArtwork(root: HTMLElement) {
  const id = `aw3-reveal-${++introCount}`;
  const globe = new WorldGlobe();
  globe.face(96, 25);
  root.innerHTML = `<svg class="aw3-intro-art" viewBox="0 0 1000 470" preserveAspectRatio="xMidYMid slice" role="img" aria-label="AW III rising above the planet">
    <defs>
      <radialGradient id="${id}-aura"><stop stop-color="#ffd99b" stop-opacity=".81"/><stop offset=".29" stop-color="#c77c47" stop-opacity=".64"/><stop offset=".71" stop-color="#79462c" stop-opacity=".24"/><stop offset="1" stop-color="#603626" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}-sun"><stop stop-color="#fffdf0"/><stop offset=".29" stop-color="#fff1c7"/><stop offset=".35" stop-color="#ffd287" stop-opacity=".92"/><stop offset=".58" stop-color="#f68d49" stop-opacity=".33"/><stop offset="1" stop-color="#d86e31" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}-streak"><stop stop-color="#f1a65d" stop-opacity="0"/><stop offset=".39" stop-color="#e1a46b" stop-opacity=".32"/><stop offset=".5" stop-color="#ffe1b0"/><stop offset=".61" stop-color="#e1a46b" stop-opacity=".32"/><stop offset="1" stop-color="#f1a65d" stop-opacity="0"/></linearGradient>
      <linearGradient id="${id}-sunray" x2="0" y1="0" y2="1"><stop stop-color="#ffdba2" stop-opacity="0"/><stop offset="1" stop-color="#ffc383" stop-opacity=".21"/></linearGradient>
      <radialGradient id="${id}-sea" cx=".5" cy=".06" r=".84"><stop stop-color="#263a4a"/><stop offset=".57" stop-color="#0c1b29"/><stop offset="1" stop-color="#050a11"/></radialGradient>
      <linearGradient id="${id}-shade" x2="0" y1="0" y2="1"><stop stop-color="#080d17" stop-opacity="0"/><stop offset=".66" stop-color="#070c14" stop-opacity=".45"/><stop offset="1" stop-color="#060a12" stop-opacity=".96"/></linearGradient>
      <linearGradient id="${id}-rim"><stop stop-color="#658591" stop-opacity="0"/><stop offset=".23" stop-color="#8096a8" stop-opacity=".62"/><stop offset=".48" stop-color="#ffd59a"/><stop offset=".74" stop-color="#7f9ea9" stop-opacity=".57"/><stop offset="1" stop-color="#658591" stop-opacity="0"/></linearGradient>
      <linearGradient id="${id}-metal" x2="0" y1="0" y2="1"><stop stop-color="#fff1d4"/><stop offset=".33" stop-color="#e2cbaa"/><stop offset=".53" stop-color="#ac8a65"/><stop offset=".81" stop-color="#c4a788"/><stop offset="1" stop-color="#847052"/></linearGradient>
      <linearGradient id="${id}-glint"><stop stop-color="#fff5d9" stop-opacity="0"/><stop offset=".5" stop-color="#fff5d9"/><stop offset="1" stop-color="#fff5d9" stop-opacity="0"/></linearGradient>
      <path id="${id}-letters" fill-rule="evenodd" d="${titleOutline}"/>
      <clipPath id="${id}-letter-clip"><use href="#${id}-letters"/></clipPath>
    </defs>
    <g fill="#bad4e7" aria-hidden="true">
      <circle cx="96" cy="70" r=".9" opacity=".6"/><circle cx="248" cy="116" r=".7" opacity=".58"/>
      <circle cx="355" cy="53" r="1.15" opacity=".53"/><circle cx="434" cy="139" r=".65" opacity=".47"/>
      <circle cx="578" cy="70" r=".8" opacity=".7"/><circle cx="741" cy="50" r=".75" opacity=".56"/>
      <circle cx="839" cy="123" r="1" opacity=".58"/><circle cx="921" cy="173" r=".7" opacity=".6"/>
      <circle cx="112" cy="192" r=".7" opacity=".45"/><circle cx="647" cy="111" r=".65" opacity=".42"/>
    </g>
    <g class="aw3-intro-light" aria-hidden="true">
      <ellipse cx="500" cy="270" rx="460" ry="166" fill="url(#${id}-aura)"/>
      <path fill="url(#${id}-sunray)" d="M490 274 308 116 508 270Zm2-3L524 62l-19 212Zm11 5 268-122-253 122Z"/>
      <ellipse cx="500" cy="272" rx="490" ry="3.3" fill="url(#${id}-streak)"/>
      <ellipse cx="500" cy="266" rx="360" ry="1.1" fill="url(#${id}-streak)" opacity=".5"/>
      <ellipse cx="500" cy="277" rx="420" ry="1" fill="url(#${id}-streak)" opacity=".35"/>
    </g>
    <circle class="aw3-intro-sun" cx="468" cy="275" r="142" fill="url(#${id}-sun)" aria-hidden="true"/>
    <g transform="translate(534 181)" aria-hidden="true">
      <g class="aw3-intro-title">
        <use href="#${id}-letters" transform="translate(2 3)" fill="#433021"/>
        <use href="#${id}-letters" fill="url(#${id}-metal)" stroke="#ffebc6" stroke-width=".65"/>
        <g clip-path="url(#${id}-letter-clip)"><rect class="aw3-intro-glint" x="-341" y="-49" width="90" height="96" fill="url(#${id}-glint)"/></g>
      </g>
    </g>
    <g class="aw3-intro-world" aria-hidden="true">
      <g transform="translate(500 618) scale(1.1) translate(-490 -380)">
        <circle cx="490" cy="380" r="${globeView.radius}" fill="url(#${id}-sea)"/>
        <path class="aw3-intro-grid" d="${globe.grid()}"/><path class="aw3-intro-land"/>
        <circle cx="490" cy="380" r="${globeView.radius}" fill="url(#${id}-shade)"/>
        <path class="aw3-intro-rim" d="M224 208 A317 317 0 0 1 756 208" stroke="url(#${id}-rim)"/>
      </g>
    </g>
  </svg>`;
  drawLand(globe, root.querySelector('.aw3-intro-land')!);
}

function mountTitleIntro(root: HTMLElement, options: SceneOptions) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  root.innerHTML = `<article class="cinema aw3-intro" aria-label="AW3 intro">
    <div class="aw3-intro-screen"></div>
    <div class="cinema-body"><div class="cinema-controls">
      <button class="button secondary" type="button" data-intro-playback>Pause</button>
      ${options.finish ? '<button class="button primary" type="button" data-intro-finish hidden>Enter lobby</button>' : ''}
      ${options.skip ? '<button class="button secondary cinema-skip" type="button" data-intro-skip>Skip intro</button>' : ''}
    </div></div></article>`;
  const article = root.querySelector('article')!;
  article.style.setProperty('--intro-length', `${introDuration}ms`);
  const screen = article.querySelector<HTMLElement>('.aw3-intro-screen')!;
  mountIntroArtwork(screen);
  const renderer = mountIntroRenderer(screen, titleOutline, fetchGeometry('world'), introDuration);
  const title = article.querySelector<SVGGElement>('.aw3-intro-title')!;
  const playback = article.querySelector<HTMLButtonElement>('[data-intro-playback]')!;
  const finish = article.querySelector<HTMLButtonElement>('[data-intro-finish]');
  const skip = article.querySelector<HTMLButtonElement>('[data-intro-skip]');

  function revealTitle() {
    article.classList.remove('aw3-intro-playing', 'aw3-intro-paused');
    renderer?.finish();
    playback.hidden = motion.matches;
    playback.textContent = 'Replay';
    if (finish) finish.hidden = false;
  }

  function startReel() {
    article.classList.add('aw3-intro-playing');
    renderer?.start();
    playback.hidden = false;
    playback.textContent = 'Pause';
    if (finish) finish.hidden = true;
  }

  function updateMotion() {
    if (motion.matches) revealTitle();
    else playback.hidden = false;
  }

  playback.addEventListener('click', () => {
    if (!article.classList.contains('aw3-intro-playing')) {
      startReel();
      return;
    }
    const paused = article.classList.toggle('aw3-intro-paused');
    if (paused) renderer?.pause();
    else renderer?.resume();
    playback.textContent = paused ? 'Resume' : 'Pause';
  });
  title.addEventListener('animationend', event => {
    if (event.animationName === 'aw3-title-reveal') revealTitle();
  });
  finish?.addEventListener('click', () => options.finish?.());
  skip?.addEventListener('click', () => options.skip?.());
  motion.addEventListener('change', updateMotion);
  if (motion.matches) revealTitle();
  else startReel();
  return {
    dispose() {
      motion.removeEventListener('change', updateMotion);
      renderer?.dispose();
      article.classList.remove('aw3-intro-playing', 'aw3-intro-paused');
    },
  };
}

export function mountScene(root: HTMLElement, scene: Scene, options: SceneOptions = {}) {
  if (scene.kind === 'intro') return mountTitleIntro(root, options);
  const beats = storyboard(scene);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let playing = !motion.matches;
  let disposed = false;
  root.innerHTML = `<article class="cinema ${options.compact ? 'cinema-compact' : ''}" data-kind="${scene.kind}" aria-label="${sceneNames[scene.kind]}">
    <div class="cinema-stage" aria-hidden="true"></div>
    <div class="cinema-body"><div class="cinema-caption" aria-live="polite" aria-atomic="true"><h2></h2><p></p></div>
    <div class="cinema-controls">
      <button class="button secondary" type="button" data-cinema="prev" aria-label="Previous scene">${icon('previous')}</button>
      <button class="button secondary" type="button" data-cinema="toggle"></button>
      <button class="button secondary" type="button" data-cinema="next" aria-label="Next scene">${icon('next')}</button>
      ${options.skip ? `<button class="button secondary cinema-skip" type="button" data-cinema="skip">${options.compact ? 'Dismiss' : 'Skip cutscene'}</button>` : ''}
    </div></div></article>`;
  const article = root.querySelector('article')!;
  const stage = article.querySelector<HTMLElement>('.cinema-stage')!;
  const control = (action: string) => article.querySelector<HTMLButtonElement>(`[data-cinema="${action}"]`);
  mountArt(stage, scene.country);

  function pause() {
    playing = false;
    clearTimeout(timer);
    article.classList.remove('cinema-playing');
    control('toggle')!.textContent = frame === beats.length - 1 ? 'Replay' : 'Play';
  }

  function draw() {
    clearTimeout(timer);
    const beat = beats[frame];
    const final = frame === beats.length - 1;
    stage.dataset.beat = String(frame);
    stage.querySelector('.cinema-symbol')!.innerHTML = beat.glyph ? icon(beat.glyph) : '';
    const heading = article.querySelector('h2')!;
    heading.textContent = beat.title;
    article.querySelector('.cinema-caption p')!.textContent = beat.caption;
    article.classList.toggle('cinema-playing', playing);
    control('prev')!.disabled = frame === 0;
    control('next')!.disabled = final;
    control('toggle')!.textContent = playing ? 'Pause' : final ? 'Replay' : 'Play';
    if (playing) timer = setTimeout(() => {
      if (!article.isConnected || disposed) return;
      if (final) {
        pause();
        options.onEnd?.();
      } else {
        frame += 1;
        draw();
      }
    }, beat.seconds * 1000);
  }

  article.addEventListener('click', event => {
    const action = (event.target as Element).closest<HTMLButtonElement>('[data-cinema]')?.dataset.cinema;
    if (action === 'skip') options.skip?.();
    else if (action === 'prev' || action === 'next') {
      frame += action === 'prev' ? -1 : 1;
      draw();
    } else if (action === 'toggle') {
      if (playing) pause();
      else {
        if (frame === beats.length - 1) frame = 0;
        playing = true;
        draw();
      }
    }
  });
  draw();
  return { dispose() { disposed = true; clearTimeout(timer); } };
}

export function createSceneGallery() {
  const dialog = document.createElement('dialog');
  dialog.className = 'cinema-gallery';
  dialog.setAttribute('aria-labelledby', 'cinema-gallery-title');
  dialog.innerHTML = `<header><h2 id="cinema-gallery-title">Cutscenes</h2><button class="button secondary" type="button" data-close-gallery>Close</button></header>
    <label>Choose a cutscene<select>${Object.entries(sceneNames).map(([id, label]) => `<option value="${id}">${escapeHtml(label)}</option>`).join('')}</select></label>
    <div data-gallery-view></div>`;
  document.body.append(dialog);
  const selection = dialog.querySelector('select')!;
  const screen = dialog.querySelector<HTMLElement>('[data-gallery-view]')!;
  let player: ReturnType<typeof mountScene> | null = null;
  function show(cue?: SceneCue) {
    player?.dispose();
    const kind = selection.value as Kind;
    player = mountScene(screen, cue ?? (kind === 'intro' ? { kind } : { kind, id: 'preview', country: sampleCountries[kind] }),
      { skip: () => dialog.close() });
  }
  selection.addEventListener('change', () => show());
  dialog.querySelector('[data-close-gallery]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => player?.dispose());
  return {
    open(cue?: SceneCue) {
      selection.value = cue?.kind ?? 'intro';
      if (!dialog.open) dialog.showModal();
      show(cue);
    },
    dismiss() { if (dialog.open) dialog.close(); },
  };
}
