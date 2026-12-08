import type { DatabaseSync } from 'node:sqlite';
import { hasCountry, practiceMap, type CountryId, type MapId } from '../src/game/board.ts';
import type { AccountRole, RoundAction, RoundAudit, RoundPhase, RoundStanding, RoundView } from '../src/game/lobby.ts';
import { cancelOrder, payDay, purchase, queueMove, resolveMove, startMatch, type ArmyKind, type ItemId, type Match } from '../src/game/rules.ts';
import { RequestError, transaction } from './database.ts';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const FRESH_AUTH_MS = 10 * 60 * 1000;

export type RoundActor = { id: number; display_name: string; role: AccountRole; authenticated_at: number };
export type RoundCommand =
  | { type: 'purchase'; country: CountryId; item: ItemId }
  | { type: 'move'; from: CountryId; to: CountryId; army: ArmyKind }
  | { type: 'cancel'; order: number };

type Starter = { accountId: number; displayName: string; country: CountryId };
type RoundPlayer = Starter & { match: Match };
type Round = {
  id: number;
  map: MapId;
  revision: number;
  phase: RoundPhase;
  dayMs: number;
  durationDays: number;
  completedDays: number;
  activeMs: number;
  runningSince: number | null;
  nextOrderId: number;
  players: RoundPlayer[];
};

function elapsed(round: Round, now: number) {
  const running = round.runningSince === null ? 0 : Math.max(0, now - round.runningSince);
  return Math.min(round.activeMs + running, round.durationDays * round.dayMs);
}

function owners(round: Round) {
  const result = new Map<CountryId, RoundPlayer>();
  for (const player of round.players) {
    for (const [id, territory] of Object.entries(player.match.territories)) {
      if (territory.owned) result.set(id as CountryId, player);
    }
  }
  return result;
}

function standings(round: Round): RoundStanding[] {
  const scores = round.players.map(({ displayName, match }) => ({
    displayName, countries: Object.values(match.territories).filter(territory => territory.owned).length, treasury: match.treasury,
  })).sort((a, b) => b.countries - a.countries || b.treasury - a.treasury || a.displayName.localeCompare(b.displayName));
  let rank = 0;
  return scores.map((score, index) => {
    const prior = scores[index - 1];
    if (!prior || prior.countries !== score.countries || prior.treasury !== score.treasury) rank = index + 1;
    return { rank, ...score };
  });
}

function finishDay(round: Round) {
  round.completedDays += 1;
  const day = Math.min(round.completedDays + 1, round.durationDays);
  const ownership = owners(round);
  const orders = round.players.flatMap(player => player.match.orders.map(order => ({ player, order })));
  orders.sort((a, b) => a.order.id - b.order.id);
  for (const { player, order } of orders) {
    const occupant = ownership.get(order.to);
    const blocked = occupant !== undefined && occupant.accountId !== player.accountId;
    player.match = resolveMove(player.match, order, day, blocked);
    if (!blocked) ownership.set(order.to, player);
  }
  for (const player of round.players) player.match = payDay(player.match, day);
}

export class RoundStore {
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private readonly defaultDayMs: number;

  constructor(db: DatabaseSync, now: () => number, defaultDayMs: number) {
    this.db = db;
    this.now = now;
    this.defaultDayMs = defaultDayMs;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rounds (id INTEGER PRIMARY KEY, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS round_actions (
        id INTEGER PRIMARY KEY, round_id INTEGER NOT NULL REFERENCES rounds(id),
        action TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS round_requests (
        round_id INTEGER NOT NULL REFERENCES rounds(id), account_id INTEGER NOT NULL REFERENCES accounts(id),
        request_id TEXT NOT NULL, command TEXT NOT NULL, PRIMARY KEY (round_id, account_id, request_id)
      );
    `);
    if (!this.db.prepare('SELECT id FROM rounds LIMIT 1').get()) {
      transaction(this.db, () => {
        if (!this.db.prepare('SELECT id FROM rounds LIMIT 1').get()) this.createLobby();
      });
    }
  }

  private createLobby() {
    const initial: Omit<Round, 'id'> = {
      revision: 0, map: 'world', phase: 'lobby', dayMs: this.defaultDayMs, durationDays: 30, completedDays: 0,
      activeMs: 0, runningSince: null, nextOrderId: 1, players: [],
    };
    const id = Number(this.db.prepare('INSERT INTO rounds (state) VALUES (?)').run(JSON.stringify(initial)).lastInsertRowid);
    return { ...initial, id };
  }

  private current(): Round {
    const row = this.db.prepare('SELECT id, state FROM rounds ORDER BY id DESC LIMIT 1').get() as { id: number; state: string };
    const state: Omit<Round, 'id'> = JSON.parse(row.state);
    const map = state.map ?? (state.phase === 'lobby' && !this.db.prepare('SELECT 1 FROM reservations LIMIT 1').get() ? 'world' : practiceMap);
    return { ...state, map, id: row.id };
  }

  private write(round: Round) {
    round.revision += 1;
    this.db.prepare('UPDATE rounds SET state = ? WHERE id = ?').run(JSON.stringify(round), round.id);
  }

  private record(round: Round, action: RoundAudit['action'], actor: string, now: number) {
    this.db.prepare('INSERT INTO round_actions (round_id, action, actor, at) VALUES (?, ?, ?, ?)').run(round.id, action, actor, now);
  }

  private closeRound(round: Round, now: number) {
    round.activeMs = elapsed(round, now);
    round.runningSince = null;
    round.phase = 'ended';
    for (const player of round.players) player.match.orders = [];
  }

  private settle(round: Round, now: number) {
    if (round.phase !== 'running') return false;
    const days = Math.floor(elapsed(round, now) / round.dayMs);
    if (days <= round.completedDays) return false;
    while (round.completedDays < days) finishDay(round);
    if (days === round.durationDays) {
      this.closeRound(round, now);
      this.record(round, 'time-limit', 'Round clock', now);
    }
    this.write(round);
    return true;
  }

  tick(now = this.now()) {
    const round = this.current();
    if (round.phase !== 'running' || elapsed(round, now) < (round.completedDays + 1) * round.dayMs) return false;
    return transaction(this.db, () => this.settle(this.current(), now));
  }

  touchLobby(roundId: number, country: CountryId | null) {
    const round = this.current();
    if (round.phase !== 'lobby' || round.id !== roundId) throw new RequestError(409, 'This lobby is closed to reservations.');
    if (country !== null && !hasCountry(round.map, country)) throw new RequestError(400, 'Choose a country on the current lobby map.');
    this.write(round);
  }

  view(actor: RoundActor): RoundView {
    const round = this.current();
    const audit = actor.role === 'player' ? [] : this.db.prepare(`
      SELECT action, actor, at FROM round_actions WHERE round_id = ? ORDER BY id DESC LIMIT 30
    `).all(round.id) as RoundAudit[];
    const match = round.players.find(player => player.accountId === actor.id)?.match;
    return {
      id: round.id,
      map: round.map,
      revision: round.revision,
      phase: round.phase,
      day: Math.min(round.completedDays + 1, round.durationDays),
      dayMs: round.dayMs,
      durationDays: round.durationDays,
      activeMs: elapsed(round, this.now()),
      match: match ? { ...match, events: match.events.slice(0, 30) } : null,
      owners: Object.fromEntries([...owners(round)].map(([country, player]) => [country, player.displayName])),
      standings: round.phase === 'ended' ? standings(round) : [],
      audit,
    };
  }

  administer(actor: RoundActor, expectedId: number, action: RoundAction, durationDays: number, map?: MapId) {
    if (actor.role === 'player') throw new RequestError(403, 'An owner or admin must manage this round.');
    const now = this.now();
    this.tick(now);
    transaction(this.db, () => {
      let round = this.current();
      if (round.id !== expectedId) throw new RequestError(409, 'This round has changed. Refresh and try again.');
      switch (action) {
        case 'map': {
          if (round.phase !== 'lobby' || !map) throw new RequestError(409, 'Choose a map while the lobby is open.');
          const seats = this.db.prepare('SELECT country FROM reservations').all();
          if (seats.some(seat => !hasCountry(map, String(seat.country)))) {
            throw new RequestError(409, 'Release reservations outside the new map before changing maps.');
          }
          if (round.map === map) return;
          round.map = map;
          break;
        }
        case 'start': {
          if (round.phase !== 'lobby') throw new RequestError(409, 'Only an open lobby can start.');
          const starters = this.db.prepare(`
            SELECT a.id AS accountId, a.display_name AS displayName, r.country FROM reservations r
            JOIN accounts a ON a.id = r.account_id ORDER BY a.id
          `).all() as Starter[];
          if (!starters.length) throw new RequestError(409, 'Reserve at least one country before starting.');
          // A lobby keeps its reservation history when the round starts.
          round.players = starters.map(starter => ({ ...starter, match: startMatch(starter.country, round.map) }));
          round.dayMs = this.defaultDayMs;
          round.durationDays = durationDays;
          round.phase = 'running';
          round.runningSince = now;
          break;
        }
        case 'pause':
          if (round.phase !== 'running') throw new RequestError(409, 'Only a running round can pause.');
          round.activeMs = elapsed(round, now);
          round.runningSince = null;
          round.phase = 'paused';
          break;
        case 'resume':
          if (round.phase !== 'paused') throw new RequestError(409, 'Only a paused round can resume.');
          round.runningSince = now;
          round.phase = 'running';
          break;
        case 'end':
          if (round.phase !== 'paused' && round.phase !== 'running') throw new RequestError(409, 'Only an active round can end.');
          if (now - actor.authenticated_at >= FRESH_AUTH_MS) throw new RequestError(403, 'Request a fresh sign-in link before ending the round.');
          this.closeRound(round, now);
          break;
        case 'new':
          if (round.phase !== 'ended') throw new RequestError(409, 'End the current round before opening a new lobby.');
          this.db.exec('DELETE FROM reservations');
          round = this.createLobby();
          break;
      }
      this.write(round);
      this.record(round, action, actor.display_name, now);
    });
  }

  play(actor: RoundActor, expectedId: number, requestId: string, command: RoundCommand) {
    this.tick();
    transaction(this.db, () => {
      const round = this.current();
      if (round.id !== expectedId) throw new RequestError(409, 'This round has changed. Refresh and try again.');
      const encoded = JSON.stringify(command);
      const prior = this.db.prepare('SELECT command FROM round_requests WHERE round_id = ? AND account_id = ? AND request_id = ?')
        .get(round.id, actor.id, requestId);
      if (prior) {
        if (prior.command !== encoded) throw new RequestError(409, 'This request ID already belongs to another action.');
        return;
      }
      if (round.phase !== 'running') throw new RequestError(409, 'Orders and purchases require a running round.');
      const player = round.players.find(candidate => candidate.accountId === actor.id);
      if (!player) throw new RequestError(403, 'You need a starting country to play this round.');

      try {
        if (command.type === 'purchase') player.match = purchase(player.match, command.country, command.item);
        else if (command.type === 'cancel') {
          if (!player.match.orders.some(order => order.id === command.order)) throw new Error('This order is no longer queued.');
          player.match = cancelOrder(player.match, command.order);
        } else {
          const occupant = owners(round).get(command.to);
          if (occupant && occupant.accountId !== actor.id) throw new Error('A rival controls that country.');
          player.match = queueMove({ ...player.match, nextOrderId: round.nextOrderId }, command.from, command.to, command.army);
          round.nextOrderId += 1;
        }
      } catch (error) {
        throw new RequestError(409, (error as Error).message);
      }
      this.db.prepare('INSERT INTO round_requests VALUES (?, ?, ?, ?)').run(round.id, actor.id, requestId, encoded);
      this.write(round);
    });
  }
}
