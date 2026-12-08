import type { CountryId, MapId } from './board.ts';
import type { Match } from './rules.ts';

export type IntroState = 'pending' | 'completed' | 'skipped';
export type AccountRole = 'player' | 'admin' | 'owner';
export type AccountSession = {
  displayName: string;
  email: string;
  intro: IntroState;
  role: AccountRole;
};

export type RoundPhase = 'lobby' | 'running' | 'paused' | 'ended';
export type RoundAction = 'map' | 'start' | 'pause' | 'resume' | 'end' | 'new';
export type RoundStanding = { rank: number; displayName: string; countries: number; treasury: number };
export type RoundAudit = { action: RoundAction | 'time-limit'; actor: string; at: number };
export type RoundView = {
  id: number;
  map: MapId;
  revision: number;
  phase: RoundPhase;
  day: number;
  dayMs: number;
  durationDays: number;
  activeMs: number;
  owners: Partial<Record<CountryId, string>>;
  match: Match | null;
  standings: RoundStanding[];
  audit: RoundAudit[];
};

export type LobbySnapshot = {
  yourCountry: CountryId | null;
  reservations: { country: CountryId; displayName: string }[];
  round: RoundView;
};
