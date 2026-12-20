import type { CountryId, MapId } from './board.ts';
import type { Match } from './rules.ts';
import type { RoundArmy, RoundOrderItem } from './normal-shop.ts';
import type { Fleet, Ship } from './sea.ts';

export type IntroState = 'pending' | 'completed' | 'skipped';
export type AccountRole = 'player' | 'admin' | 'owner';
export type AccountAccess = {
  role: AccountRole;
  adminInvite: boolean;
  freshAuth: boolean;
};
export type AccountSession = AccountAccess & {
  displayName: string;
  email: string;
  intro: IntroState;
  localAdmin: boolean;
};

export type AdminAction = 'invite' | 'cancel' | 'revoke' | 'accept';
export type AdminAccess = {
  admins: { email: string; displayName: string }[];
  invitations: { email: string; expires: number }[];
  history: { action: AdminAction | 'owner'; actor: string; email: string; at: number }[];
};

export type RoundPhase = 'lobby' | 'running' | 'paused' | 'ended';
export type Movement = { from: CountryId; to: CountryId; unit: RoundArmy | Ship; yours: boolean };
export type MovementCue = 'march' | 'tank' | 'aircraft' | 'ship';
export type BattleSite = { at: CountryId; kind: 'ground' | 'naval' | 'strike'; day: number };
export type SceneCue = {
  id: string; kind: 'strike' | 'intercept' | 'revive'; country: CountryId; protectedCountries?: CountryId[];
};
export type RoundAction = 'map' | 'start' | 'pause' | 'resume' | 'end' | 'new' | 'skip-days';
export type RoundStanding = { rank: number; displayName: string; countries: number; treasury: number };
export type RoundAudit = { action: RoundAction | 'time-limit'; actor: string; at: number };
export type TreasuryEntry = { day: number; description: string; amount: number; balance: number };
export type CountryContact = {
  units: Record<RoundArmy, number>; industry: boolean; airDefense: boolean; hyperloop: boolean; shelter: boolean; railgun: boolean;
};
export type OrbitalView = {
  capacity: number;
  chargeDays: number;
  responseMs: number;
  contacts: { base: CountryId; yours: boolean }[];
  cannons: { id: number; base: CountryId; phase: 'charging' | 'charged' | 'resolving' | 'reloading';
    charges: number; readyAt: number; chargesOnReady: number; dueAt: number | null; targets: CountryId[] }[];
  warnings: { id: number; base: CountryId; dueAt: number; targets: CountryId[]; eligible: boolean }[];
  interceptions: { base: CountryId; expiresAt: number }[];
};
export type RoundView = {
  id: number;
  map: MapId;
  revision: number;
  phase: RoundPhase;
  gameVersion: string;
  playerCount: number;
  availableSeats: number;
  day: number;
  dayMs: number;
  durationDays: number;
  activeMs: number;
  completedDays: number;
  resolutionAudio: Record<MovementCue | 'battle', number>;
  battleSites: BattleSite[];
  movements: Movement[];
  scenes: SceneCue[];
  orbital: OrbitalView;
  revivals: { country: CountryId; loss: number; qualified: boolean }[];
  owners: Partial<Record<CountryId, string>>;
  match: Match<RoundOrderItem> | null;
  hyperloopEnabled: boolean;
  income: { base: number; activeStations: number; payout: number } | null;
  airfields: CountryId[];
  ruined: CountryId[];
  visibility: { land: CountryId[]; sea: CountryId[] };
  countryContacts: Partial<Record<CountryId, CountryContact>>;
  garrisons: Partial<Record<CountryId, number>>;
  seaContacts: Fleet;
  commanderProposals: { id: string; description: string; cost: number }[];
  treasuryHistory: TreasuryEntry[];
  standings: RoundStanding[];
  audit: RoundAudit[];
};

export type LobbySnapshot = {
  yourCountry: CountryId | null;
  reservations: { country: CountryId; displayName: string }[];
  round: RoundView;
};

export function projectedActiveTime(round: Pick<RoundView, 'phase' | 'activeMs' | 'durationDays' | 'dayMs'>, elapsedSinceSnapshot: number) {
  const elapsed = round.phase === 'running' ? Math.max(0, elapsedSinceSnapshot) : 0;
  return Math.min(round.durationDays * round.dayMs, round.activeMs + elapsed);
}
