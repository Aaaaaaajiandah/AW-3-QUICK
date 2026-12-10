import { icon } from './icons.ts';

type Music = 'lobby' | 'map' | 'shop';
type Score = 'intro' | 'strike' | 'intercept' | 'revive';
type Cue = 'order' | 'purchase';
type Track = Music | Score | Cue;
type Playback = { track: Score; foreground: boolean; offset: number; since: number | null };
type Voice = { source: AudioBufferSourceNode; gain: GainNode };

const preference = 'aw3.sound.enabled';
const scores: Score[] = ['intro', 'strike', 'intercept', 'revive'];

export function createSoundtrack() {
  const buttons = new Set<HTMLButtonElement>();
  const scenes = new Set<Playback>();
  const buffers = new Map<Track, Promise<AudioBuffer>>();
  let enabled = false;
  try { enabled = localStorage.getItem(preference) === 'true'; } catch { /* Storage is optional. */ }
  let audio: { context: AudioContext; master: GainNode; music: GainNode; cinema: GainNode } | null = null;
  let unlocking = false;
  let music: Music = 'lobby';
  let ambience: { track: Music; voice: Voice } | null = null;
  let activeScene: Playback | undefined;
  let score: Voice | null = null;
  let musicRequest = 0;
  let scoreRequest = 0;

  function syncButtons() {
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(enabled));
      button.title = enabled ? 'Mute sound' : 'Turn on sound';
      button.innerHTML = icon(enabled ? 'sound' : 'mute');
    }
  }

  function volume() {
    if (!audio) return;
    audio.master.gain.setTargetAtTime(enabled && !document.hidden ? .8 : 0, audio.context.currentTime, .035);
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

  function play(context: AudioContext, lane: AudioNode, buffer: AudioBuffer, offset: number, loop = false): Voice {
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = loop;
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.linearRampToValueAtTime(1, context.currentTime + (loop ? .45 : .012));
    source.connect(gain).connect(lane);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start(0, offset);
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
        master.gain.value = 0;
        cinema.gain.value = .82;
        music.connect(master);
        cinema.connect(master);
        master.connect(context.destination);
        audio = { context, master, music, cinema };
      }
      const { context } = audio;
      await context.resume();
      volume();
      syncMusic();
      syncScene(activeScene);
      for (const track of scores) void load(track, context).catch(() => {});
    } catch {
      // Browser audio can be unavailable. The game and captions still work.
    } finally {
      unlocking = false;
    }
  }

  document.addEventListener('click', event => { if (event.isTrusted) void unlock(); });
  document.addEventListener('keydown', event => { if (event.isTrusted) void unlock(); });
  document.addEventListener('visibilitychange', volume);

  return {
    bind(button: HTMLButtonElement) {
      buttons.add(button);
      syncButtons();
      button.addEventListener('click', () => {
        enabled = !enabled;
        try { localStorage.setItem(preference, String(enabled)); } catch { /* Storage is optional. */ }
        syncButtons();
        volume();
        if (enabled) void unlock();
      });
    },
    setMusic(track: Music) {
      if (music !== track) {
        music = track;
        syncMusic();
      }
    },
    cue(track: Cue) {
      if (!enabled || !audio || activeScene || audio.context.state !== 'running') return;
      const { context, master } = audio;
      void load(track, context).then(buffer => {
        if (enabled && !activeScene) play(context, master, buffer, 0);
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
