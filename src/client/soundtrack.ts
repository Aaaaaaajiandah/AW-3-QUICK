import { icon } from './icons.ts';
import type { MovementCue } from '../game/lobby.ts';

type Music = 'lobby' | 'map' | 'shop';
type Score = 'intro' | 'strike' | 'intercept' | 'revive';
type Cue = 'order' | 'purchase' | 'battle' | MovementCue;
type Track = Music | Score | Cue;
type Playback = { track: Score; foreground: boolean; offset: number; since: number | null };
type Voice = { source: AudioBufferSourceNode; gain: GainNode };

const preference = 'aw3.sound.enabled';
const preloads: Track[] = ['intro', 'strike', 'intercept', 'revive', 'march', 'tank', 'aircraft', 'ship', 'battle'];
const volumeLabels = { music: 'Music', effects: 'Sound effects' } as const;
type Volume = keyof typeof volumeLabels;
const channels = ['music', 'effects'] as const;

function savedVolume(channel: Volume) {
  try {
    const saved = localStorage.getItem(`aw3.sound.${channel}Volume`);
    if (saved !== null && /^\d{1,3}$/.test(saved)) return Math.min(100, Number(saved));
  } catch { /* Storage is optional. */ }
  return 100;
}

export function createSoundtrack() {
  const controls = new Set<HTMLDetailsElement>();
  const scenes = new Set<Playback>();
  const buffers = new Map<Track, Promise<AudioBuffer>>();
  let enabled = false;
  try { enabled = localStorage.getItem(preference) === 'true'; } catch { /* Storage is optional. */ }
  const levels = { music: savedVolume('music'), effects: savedVolume('effects') };
  let audio: { context: AudioContext; master: GainNode; music: GainNode; cinema: GainNode;
    musicVolume: GainNode; effectsVolume: GainNode } | null = null;
  let unlocking = false;
  let music: Music = 'lobby';
  let ambience: { track: Music; voice: Voice } | null = null;
  let activeScene: Playback | undefined;
  let score: Voice | null = null;
  let musicRequest = 0;
  let scoreRequest = 0;

  function syncControls() {
    for (const control of controls) {
      const summary = control.querySelector('summary')!;
      summary.dataset.soundEnabled = String(enabled);
      summary.innerHTML = icon(enabled ? 'sound' : 'mute');
      control.querySelector('button')!.textContent = enabled ? 'Mute all sound' : 'Turn on sound';
      for (const channel of channels) {
        control.querySelector<HTMLInputElement>(`[name="${channel}"]`)!.value = String(levels[channel]);
        control.querySelector(`[data-level="${channel}"]`)!.textContent = `${levels[channel]}%`;
      }
    }
  }

  function volume() {
    if (!audio) return;
    const now = audio.context.currentTime;
    audio.master.gain.setTargetAtTime(enabled && !document.hidden ? .8 : 0, now, .035);
    audio.musicVolume.gain.setTargetAtTime(levels.music / 100, now, .035);
    audio.effectsVolume.gain.setTargetAtTime(levels.effects / 100, now, .035);
  }

  function load(track: Track, context: AudioContext) {
    const existing = buffers.get(track);
    if (existing) return existing;
    const pending = fetch(new URL(`../../public/audio/${track}.mp3`, import.meta.url)).then(response => {
      if (!response.ok) throw new Error('Audio track unavailable.');
      return response.arrayBuffer();
    }).then(bytes => context.decodeAudioData(bytes)).catch((error: unknown) => {
      buffers.delete(track);
      throw error;
    });
    buffers.set(track, pending);
    return pending;
  }

  function play(context: AudioContext, lane: AudioNode, buffer: AudioBuffer, offset: number, loop = false, delay = 0): Voice {
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = loop;
    const when = context.currentTime + delay;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(1, when + (loop ? .45 : .012));
    source.connect(gain).connect(lane);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start(when, offset);
    return { source, gain };
  }

  function fade(voice: Voice | null, seconds: number) {
    if (!voice || !audio) return;
    const now = audio.context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, seconds / 5);
    voice.source.stop(now + seconds);
  }

  function syncMusic() {
    if (!audio || audio.context.state !== 'running' || ambience?.track === music) return;
    const { context, music: lane } = audio;
    const request = ++musicRequest;
    const track = music;
    void load(track, context).then(buffer => {
      if (request !== musicRequest || music !== track) return;
      fade(ambience?.voice ?? null, .5);
      ambience = { track, voice: play(context, lane, buffer, 0, true) };
    }).catch(() => {});
  }

  function syncScene(changed?: Playback) {
    const playing = Array.from(scenes);
    const next = playing.findLast(scene => scene.foreground) ?? playing.at(-1);
    if (next === activeScene && changed !== next) return;
    activeScene = next;
    const request = ++scoreRequest;
    fade(score, .06);
    score = null;
    if (!audio) return;
    const { context, music: bed, cinema } = audio;
    bed.gain.setTargetAtTime(next ? 0 : .52, context.currentTime, next ? .06 : .15);
    if (!next || next.since === null || context.state !== 'running') return;
    void load(next.track, context).then(buffer => {
      if (request !== scoreRequest || next.since === null) return;
      const offset = (next.offset + performance.now() - next.since) / 1000;
      if (offset < buffer.duration) score = play(context, cinema, buffer, offset);
    }).catch(() => {});
  }

  async function unlock() {
    if (!enabled || unlocking || audio?.context.state === 'running') return;
    unlocking = true;
    try {
      if (!audio) {
        const context = new AudioContext();
        const master = context.createGain();
        const music = context.createGain();
        const cinema = context.createGain();
        const musicVolume = context.createGain();
        const effectsVolume = context.createGain();
        master.gain.value = 0;
        cinema.gain.value = .82;
        musicVolume.gain.value = levels.music / 100;
        effectsVolume.gain.value = levels.effects / 100;
        music.connect(musicVolume);
        cinema.connect(musicVolume);
        musicVolume.connect(master);
        effectsVolume.connect(master);
        master.connect(context.destination);
        audio = { context, master, music, cinema, musicVolume, effectsVolume };
      }
      const { context } = audio;
      await context.resume();
      volume();
      syncMusic();
      syncScene(activeScene);
      for (const track of preloads) void load(track, context).catch(() => {});
    } catch {
      // Browser audio can be unavailable. The game and captions still work.
    } finally {
      unlocking = false;
    }
  }

  document.addEventListener('click', event => {
    for (const control of controls) {
      if (control.open && event.target instanceof Node && !control.contains(event.target)) control.open = false;
    }
    if (event.isTrusted) void unlock();
  });
  document.addEventListener('keydown', event => { if (event.isTrusted) void unlock(); });
  document.addEventListener('visibilitychange', volume);

  return {
    bind(control: HTMLDetailsElement) {
      control.innerHTML = `<summary class="icon-button audio-toggle" aria-label="Sound settings" title="Sound settings"></summary>
        <div class="sound-panel">
          ${channels.map(channel => `<label><span>${volumeLabels[channel]} <span data-level="${channel}" aria-hidden="true"></span></span>
            <input name="${channel}" type="range" min="0" max="100" step="1"></label>`).join('')}
          <button class="button secondary" type="button"></button>
        </div>`;
      controls.add(control);
      syncControls();
      control.querySelector('button')!.addEventListener('click', () => {
        enabled = !enabled;
        try { localStorage.setItem(preference, String(enabled)); } catch { /* Storage is optional. */ }
        syncControls();
        volume();
        if (enabled) void unlock();
      });
      for (const channel of channels) {
        const input = control.querySelector<HTMLInputElement>(`[name="${channel}"]`)!;
        input.addEventListener('input', () => {
          levels[channel] = input.valueAsNumber;
          try { localStorage.setItem(`aw3.sound.${channel}Volume`, input.value); } catch { /* Storage is optional. */ }
          syncControls();
          volume();
        });
      }
      control.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !control.open) return;
        event.preventDefault();
        control.open = false;
        control.querySelector('summary')!.focus();
      });
    },
    setMusic(track: Music) {
      if (music !== track) {
        music = track;
        syncMusic();
      }
    },
    cue(track: Cue, delay = 0) {
      if (!enabled || !levels.effects || !audio || activeScene || audio.context.state !== 'running') return;
      const { context, effectsVolume } = audio;
      void load(track, context).then(buffer => {
        if (enabled && levels.effects && !activeScene && !document.hidden) play(context, effectsVolume, buffer, 0, false, delay);
      }).catch(() => {});
    },
    scene(track: Score, foreground = false) {
      const scene: Playback = { track, foreground, offset: 0, since: null };
      return {
        play(offset = 0, paused = false) {
          scene.offset = offset;
          scene.since = paused ? null : performance.now();
          scenes.delete(scene);
          scenes.add(scene);
          syncScene(scene);
        },
        pause() {
          if (scene.since === null) return;
          scene.offset += performance.now() - scene.since;
          scene.since = null;
          syncScene(scene);
        },
        resume() {
          if (!scenes.has(scene) || scene.since !== null) return;
          scene.since = performance.now();
          syncScene(scene);
        },
        stop() {
          if (!scenes.delete(scene)) return;
          scene.since = null;
          syncScene(scene);
        },
      };
    },
  };
}

export type Soundtrack = ReturnType<typeof createSoundtrack>;
export type SceneAudio = ReturnType<Soundtrack['scene']>;
