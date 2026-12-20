import { countryById } from '../game/board.ts';
import type { SceneCue } from '../game/lobby.ts';
import { mountCinemaRenderer } from './cinema-renderer.ts';
import { WorldGlobe, globeView } from './world-globe.ts';
import { fetchGeometry } from './map.ts';
import { escapeHtml } from './dom.ts';
import { icon } from './icons.ts';
import type { SceneAudio } from './soundtrack.ts';

type Playback = { title: string; score: SceneAudio; compact?: boolean; skip?: () => void; onEnd?: () => void; onMap?: () => void };

const timing = { strike: { duration: 8800, outcome: 4700 }, intercept: { duration: 8200, outcome: 4300 },
  revive: { duration: 8500, outcome: 5200 } };
let designCount = 0;

const aimMark = `<circle r="31"/><circle r="17"/><path d="M-56 0h23m66 0h23M0-56v23m0 66v23M-41-29v-12h12m58 0h12v12m0 58v12H29m-58 0h-12V29"/>`;

function cannon(id: string) {
  return `<path d="M-23-15h-16v30h16m46-30h16v30H23" stroke="#b7a68e" stroke-width="3"/>
    <path d="M-100-26h64l-4 53h-60zM100-26H36l4 53h60z" fill="url(#${id}-panels)" stroke="#8ea7c4" stroke-width="1.3"/>
    <path d="M-97-8h58m-58 17h57m-41-32v47m19-47v47M39-8h58M40 9h57m-35-32v47m19-47v47" fill="none" stroke="#7896b0" stroke-opacity=".62"/>
    <path d="M-20-33h40l9 19v29L13 34h-26l-16-19v-29z" fill="url(#${id}-alloy)" stroke="#c5d4df" stroke-width="1.1"/>
    <path d="M-12-29h25l6 11v28L10 22h-20l-9-12v-28z" fill="#303e49" stroke="#5f7888"/>
    <circle cy="-5" r="12" fill="#13252d" stroke="#8eafb9" stroke-width="2"/><circle cy="-5" r="7" fill="#100f15" stroke="#ecae77" stroke-width="2"/>
    <path d="M-4 25h8m-6-53 4 8" stroke="#f0bd8f" stroke-width="1.6"/>`;
}

function interceptor(id: string) {
  return `<path d="M0-47Q15-32 14 0L38 27l-19 3L8 16h-16l-11 14-19-3L-14 0Q-15-32 0-47Z" fill="url(#${id}-alloy)" stroke="#ccedf6" stroke-width="1.4"/>
    <path d="M0-37q9 13 8 23L0-9l-8-5q-1-10 8-23Z" fill="#243b57" stroke="#80e3f3"/>
    <path d="M-11 4l-12 15m34-15 12 15M-5 11h10" stroke="#638caa" fill="none"/>
    <path d="M-7 18H7L0 48Z" fill="url(#${id}-engine)"/><path d="M-4 18h8L0 35Z" fill="#d9faff"/>`;
}

function sparks() {
  return Array.from({ length: 22 }, (_, i) => {
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    const radius = 17 + (i * 23 % 106);
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius * .66;
    return `<path d="M${(x * .87).toFixed(2)} ${(y * .87).toFixed(2)}L${x.toFixed(2)} ${y.toFixed(2)}" stroke-width="${1 + i % 3}"/>`;
  }).join('');
}

function impactCloud(id: string) {
  // Overlapping, side-lit billows expand behind the sharp debris and shock front.
  return `<g class="outcome-impact-cloud" data-track fill="url(#${id}-billow)">
    <ellipse cx="-53" cy="-12" rx="65" ry="35" transform="rotate(14)"/>
    <ellipse cx="45" cy="-25" rx="70" ry="31" transform="rotate(-18)"/>
    <ellipse cx="15" cy="-47" rx="41" ry="58"/>
    <ellipse cx="-18" cy="-26" rx="54" ry="36"/>
  </g>`;
}

function effects(scene: SceneCue, id: string) {
  if (scene.kind === 'revive') return `<g transform="translate(500 235)">
    <g class="outcome-restore-column" data-track fill="url(#${id}-restore)">
      <ellipse cy="-72" rx="47" ry="126"/><ellipse cx="-14" cy="-56" rx="9" ry="97"/>
      <ellipse cx="11" cy="-101" rx="6" ry="121"/><ellipse rx="109" ry="22"/>
    </g>
    <g class="outcome-beacon" data-track><circle r="52"/><circle r="31"/><path d="M0-29V-149"/><circle cy="-149" r="3"/><path d="M-11-12 0-19 11-12v12L0 7-11 0Z"/></g>
    <g class="outcome-restore-wave" data-track><circle r="65"/><circle r="89" filter="url(#${id}-soft)"/></g>
    <circle class="outcome-restore-light" data-track r="81" fill="url(#${id}-restore)"/>
  </g>`;

  if (scene.kind === 'intercept') return `
    <path class="outcome-orbit" d="M80 376Q514 65 924 137"/>
    <g transform="translate(571 174)">
      <g class="outcome-target" data-track>${aimMark}</g>
      <g class="outcome-cannon-orbit" data-track><g transform="rotate(-13) scale(.91)">${cannon(id)}</g></g>
      ${impactCloud(id)}
      <g class="outcome-orbit-burst" data-track><circle r="108" fill="url(#${id}-impact)"/><path d="M-125 0h250M0-53v106" stroke="#ffdfac" stroke-width="1.4"/></g>
      <g class="outcome-orbit-ring" data-track><circle r="66"/><circle r="93"/></g>
      <g class="outcome-orbit-sparks" data-track>${sparks()}</g>
      <g class="outcome-debris" data-track fill="#a7b6bf" stroke="#ffd3a0" stroke-width=".7">
        <path d="M-89-21l-22 6-3-12 22-6zm116-38 14-13 7 10-12 13zm20 99 14-2 3 7-14 4zm55 11 16 7-3 8-15-7zm-135 2-16 6-4-10 19-3z"/>
      </g>
    </g>
    <path class="outcome-interceptor-trail" data-track d="M164 402Q417 286 601 154T786 36" stroke="url(#${id}-trail)"/>
    <g class="outcome-interceptor" data-track><g transform="translate(228 351) rotate(53)">${interceptor(id)}</g></g>`;

  return `
    <g transform="translate(742 110)"><g class="outcome-strike-cannon" data-track><g transform="rotate(13) scale(.67)">${cannon(id)}</g></g></g>
    <path class="outcome-strike-beam" data-track d="M722 126 500 235" stroke="url(#${id}-trail)"/>
    <path class="outcome-strike-core" data-track d="M722 126 500 235"/>
    <g transform="translate(500 235)">
      <g class="outcome-target" data-track>${aimMark}</g>
      ${impactCloud(id)}
      <g class="outcome-strike-burst" data-track><circle r="145" fill="url(#${id}-impact)"/><path d="M-182 0h364M0-63v126" stroke="#fff1be" stroke-width="1.6"/></g>
      <g class="outcome-strike-ring" data-track><ellipse rx="115" ry="62"/><ellipse rx="154" ry="83"/></g>
      <g class="outcome-strike-sparks" data-track>${sparks()}</g>
      <g class="outcome-crater" data-track><ellipse rx="49" ry="25"/><ellipse rx="64" ry="34"/></g>
    </g>`;
}

function mountArtwork(root: HTMLElement, scene: SceneCue) {
  const id = `cinematic-event-${++designCount}`;
  const globe = new WorldGlobe();
  const focus = countryById[scene.country].at;
  const orbit = scene.kind === 'intercept';
  globe.face(...(orbit ? [59, 24] as const : focus));
  const world = root.querySelector<HTMLElement>('.outcome-world')!;
  const geometry = fetchGeometry('world');
  world.innerHTML = `<svg class="outcome-flat-earth" viewBox="0 0 1000 470" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><radialGradient id="${id}-water" cx=".35" cy=".22" r=".81"><stop stop-color="#30546a"/><stop offset="1" stop-color="#081422"/></radialGradient></defs>
    <g transform="translate(${orbit ? '634 405' : '500 235'}) scale(${orbit ? 1.04 : .94}) translate(-490 -380)">
      <circle cx="490" cy="380" r="${globeView.radius}" fill="url(#${id}-water)" stroke="#63869a" stroke-width="1.4"/>
      <path class="outcome-earth-grid" d="${globe.grid()}"/><path class="outcome-land"/>
      ${orbit ? '' : '<path class="outcome-country-outline"/>'}
    </g></svg>`;
  void geometry.then(shapes => {
    if (!world.isConnected) return;
    const clean = shapes.filter(shape => !shape.disputed);
    world.querySelector('.outcome-land')!.setAttribute('d', clean.map(shape => globe.polygon(shape)).join(''));
    world.querySelector('.outcome-country-outline')?.setAttribute('d', clean.filter(shape => shape.id === scene.country).map(shape => globe.polygon(shape)).join(''));
  }).catch(() => {});

  root.insertAdjacentHTML('beforeend', `<svg class="outcome-art" viewBox="0 0 1000 470" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="${id}-alloy" x2=".84" y2="1"><stop stop-color="#d6e7ee"/><stop offset=".32" stop-color="#778a99"/><stop offset=".63" stop-color="#344453"/><stop offset="1" stop-color="#8aa6b5"/></linearGradient>
      <linearGradient id="${id}-panels" x2=".3" y2="1"><stop stop-color="#57789b"/><stop offset=".51" stop-color="#14283b"/><stop offset="1" stop-color="#6686a3"/></linearGradient>
      <linearGradient id="${id}-engine" x2="0" y2="1"><stop stop-color="#cafaff"/><stop offset=".27" stop-color="#6cdcf6"/><stop offset="1" stop-color="#55b8d9" stop-opacity="0"/></linearGradient>
      <linearGradient id="${id}-trail"><stop stop-color="#e6a86a" stop-opacity=".1"/><stop offset=".7" stop-color="#ffc984"/><stop offset="1" stop-color="#fff7d5"/></linearGradient>
      <radialGradient id="${id}-impact"><stop stop-color="#fff9d8"/><stop offset=".14" stop-color="#ffdb96"/><stop offset=".45" stop-color="#ef7745" stop-opacity=".8"/><stop offset=".73" stop-color="#af401e" stop-opacity=".23"/><stop offset="1" stop-color="#943417" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}-billow" fx=".55" fy=".77"><stop stop-color="#ffedb8" stop-opacity=".92"/><stop offset=".27" stop-color="#eea160" stop-opacity=".77"/><stop offset=".59" stop-color="#855244" stop-opacity=".70"/><stop offset=".83" stop-color="#493c43" stop-opacity=".43"/><stop offset="1" stop-color="#302d39" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}-restore"><stop stop-color="#a3ffdc" stop-opacity=".68"/><stop offset=".38" stop-color="#48daa7" stop-opacity=".32"/><stop offset="1" stop-color="#48daa7" stop-opacity="0"/></radialGradient>
      <filter id="${id}-soft"><feGaussianBlur stdDeviation="4"/></filter>
    </defs>
    ${effects(scene, id)}
  </svg>`);
  return mountCinemaRenderer(root, { ...scene, focus }, geometry, timing[scene.kind].duration);
}

function captions(scene: SceneCue): [string, string][] {
  const country = countryById[scene.country].name;
  if (scene.kind === 'strike') return [[`Target locked · ${country}`, 'The cannon lines up its strike.'], ['Country ruined', `${country} lost its stationed units, structures and income.`]];
  if (scene.kind === 'intercept') {
    const protectedNames = scene.protectedCountries?.map(id => countryById[id].name).join(', ');
    const result = protectedNames ? `The cannon was destroyed. The canceled salvo spared ${protectedNames}.`
      : 'The cannon and all of its pending strikes were removed.';
    return [['Interceptor closing in', `The cannon is based in ${country}.`], ['Salvo canceled', result]];
  }
  return [[`Restoring ${country}`, 'The former owner activated Country Revive.'], ['Country restored', `${country} regained its base income and one Soldiers army.`]];
}

export function mountOutcomeScene(root: HTMLElement, scene: SceneCue, options: Playback) {
  const { duration, outcome } = timing[scene.kind];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  root.innerHTML = `<article class="cinema outcome-cinema${options.compact ? ' cinema-compact' : ''}" data-kind="${scene.kind}" aria-label="${escapeHtml(options.title)}">
    <div class="cinema-stage"><div class="cinema-camera"><div class="outcome-world" aria-hidden="true"></div></div></div>
    <div class="cinema-body"><div class="cinema-caption" aria-live="polite" aria-atomic="true"><h2></h2><p></p></div>
      <div class="cinema-controls">
        <button class="button secondary" type="button" data-play="prev" aria-label="Previous scene">${icon('previous')}</button>
        <button class="button secondary" type="button" data-play="toggle">Pause</button>
        <button class="button secondary" type="button" data-play="next" aria-label="Next scene">${icon('next')}</button>
        ${options.onMap ? '<button class="button secondary" type="button" data-play="map" hidden>Show on map</button>' : ''}
        ${options.skip ? `<button class="button secondary cinema-skip" type="button" data-play="skip">${options.compact ? 'Dismiss' : 'Skip cutscene'}</button>` : ''}
      </div>
    </div>
    <span class="outcome-timer sr-only" data-track aria-hidden="true"></span>
    <span class="outcome-caption-cue sr-only" data-track aria-hidden="true"></span>
  </article>`;
  const article = root.querySelector('article')!;
  const stage = article.querySelector<HTMLElement>('.cinema-stage')!;
  const renderer = mountArtwork(stage.querySelector<HTMLElement>('.cinema-camera')!, scene);
  const stories = captions(scene);
  const control = (action: string) => article.querySelector<HTMLButtonElement>(`[data-play="${action}"]`)!;
  const mapButton = article.querySelector<HTMLButtonElement>('[data-play="map"]');
  let ended = false;
  let paused = false;
  article.style.setProperty('--event-length', `${duration}ms`);
  article.style.setProperty('--event-cue', `${outcome}ms`);

  function caption(result: boolean) {
    const [title, story] = stories[Number(result)];
    article.querySelector('h2')!.textContent = title;
    article.querySelector('p')!.textContent = story;
    stage.dataset.outcome = String(result);
    control('prev').disabled = !result;
    control('next').disabled = result;
    if (mapButton) mapButton.hidden = !result;
  }

  function finish() {
    ended = true;
    renderer?.finish();
    options.score.stop();
    article.classList.remove('outcome-playing', 'outcome-paused');
    control('toggle').textContent = 'Replay';
    for (const action of ['prev', 'toggle', 'next']) control(action).hidden = motion.matches;
    caption(true);
  }

  function play(offset = 0, hold = false) {
    ended = false;
    paused = hold;
    article.classList.remove('outcome-playing');
    // Restart CSS tracks at the same offset as the Earth renderer.
    void article.offsetWidth;
    article.style.setProperty('--event-offset', `${-offset}ms`);
    article.classList.add('outcome-playing');
    article.classList.toggle('outcome-paused', paused);
    renderer?.start(offset);
    if (paused) renderer?.pause();
    options.score.play(offset, paused);
    control('toggle').textContent = paused ? 'Resume' : 'Pause';
    caption(offset >= outcome);
  }

  function motionChanged() {
    if (motion.matches) finish();
    else for (const action of ['prev', 'toggle', 'next']) control(action).hidden = false;
  }

  article.querySelector('.outcome-timer')!.addEventListener('animationend', () => { finish(); options.onEnd?.(); });
  article.querySelector('.outcome-caption-cue')!.addEventListener('animationend', () => caption(true));
  article.addEventListener('click', event => {
    const action = (event.target as Element).closest<HTMLButtonElement>('[data-play]')?.dataset.play;
    if (action === 'skip') { options.score.stop(); options.skip?.(); }
    else if (action === 'map') options.onMap?.();
    else if (action === 'prev') play(0, paused && !ended);
    else if (action === 'next') play(outcome, paused && !ended);
    else if (action === 'toggle') {
      if (ended) play();
      else {
        paused = !paused;
        article.classList.toggle('outcome-paused', paused);
        if (paused) {
          renderer?.pause();
          options.score.pause();
        } else {
          renderer?.resume();
          options.score.resume();
        }
        control('toggle').textContent = paused ? 'Resume' : 'Pause';
      }
    }
  });
  motion.addEventListener('change', motionChanged);
  if (motion.matches) finish();
  else play();
  return { dispose() { options.score.stop(); renderer?.dispose(); motion.removeEventListener('change', motionChanged); } };
}
