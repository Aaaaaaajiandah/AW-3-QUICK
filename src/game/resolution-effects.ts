import type { Movement, MovementCue, RoundView } from './lobby.ts';
import { isAircraft } from './normal-shop.ts';
import { isShip } from './sea.ts';

const movementCues: MovementCue[] = ['march', 'tank', 'aircraft', 'ship'];

function movementCue({ unit }: Movement): MovementCue | undefined {
  if (unit === 'soldiers') return 'march';
  if (unit === 'tanks') return 'tank';
  if (isAircraft(unit)) return 'aircraft';
  if (isShip(unit)) return 'ship';
}

type Resolution = Pick<RoundView, 'id' | 'completedDays' | 'resolutionAudio' | 'movements' | 'battleSites'>;

export function resolutionEffects(previous: Resolution | null | undefined, next: Resolution) {
  if (previous?.id !== next.id || next.completedDays <= previous.completedDays) return null;
  const day = previous.completedDays;
  const visible = new Set(next.movements.map(movementCue));
  const audio = movementCues.filter(cue => visible.has(cue) || (next.resolutionAudio?.[cue] ?? 0) > day);
  return {
    audio,
    battle: (next.resolutionAudio?.battle ?? 0) > day,
    battleDelay: audio.length ? .35 : 0,
    sites: (next.battleSites ?? []).filter(site => site.day > day),
  };
}
