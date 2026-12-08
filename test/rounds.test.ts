import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AccountStore } from '../server/accounts.ts';

const origin = 'http://localhost:4173';
const hostEmail = 'owner@bsd48.org';
const wingEmail = 'wing@bsd48.org';
const dayMs = 60_000;

function verify(store: AccountStore, address: string) {
  const url = new URL(store.latestMail(address)!);
  const token = new URLSearchParams(url.hash.slice(1)).get('verify')!;
  return store.verify(token, address, undefined);
}

function joinRound(store: AccountStore, email: string, displayName: string) {
  store.requestSignup(email, { realName: 'Private Name', displayName }, 'test', origin, email);
  const session = verify(store, email);
  const account = store.accountFor(session)!;
  store.recordIntro(account, 'completed');
  return { account: store.accountFor(session)!, session };
}

test('shared orders, income, clock, role checks and standings survive a round restart', t => {
  let time = 1_000_000;
  const now = () => time;
  const root = mkdtempSync(join(tmpdir(), 'aw3-rounds-'));
  const filename = join(root, 'game.sqlite');
  let store = new AccountStore(filename, now, { ownerEmail: hostEmail, dayMs });
  t.after(() => {
    store.close();
    for (const path of [filename, `${filename}-wal`, `${filename}-shm`]) rmSync(path, { force: true });
    rmdirSync(root);
  });

  const host = joinRound(store, hostEmail, 'Owner');
  const wing = joinRound(store, wingEmail, 'Wing');
  assert.equal(host.account.role, 'owner');
  assert.equal(wing.account.role, 'player');
  const roundId = store.lobby(host.account).round.id;
  assert.throws(() => store.rounds.administer(wing.account, roundId, 'start', 3), /owner or admin/);
  assert.throws(() => store.rounds.administer(host.account, roundId, 'start', 3), /at least one country/);
  store.reserve(host.account, 'SGP', roundId);
  store.reserve(wing.account, 'THA', roundId);
  store.rounds.administer(host.account, roundId, 'start', 3);
  assert.throws(() => store.reserve(host.account, 'JPN', roundId), /closed to reservations/);
  assert.throws(() => store.rounds.administer(host.account, roundId, 'start', 3), /open lobby/);
  const start = store.lobby(host.account).round;
  assert.equal(start.match?.treasury, 5_000_000_000);
  assert.equal(start.match?.territories.SGP.soldiers, 1);
  assert.equal(start.match?.territories.THA.soldiers, 0);
  assert.equal(start.owners.THA, 'Wing');

  const complex = { type: 'purchase', country: 'SGP', item: 'industry' } as const;
  store.rounds.play(host.account, roundId, 'first-purchase', complex);
  store.rounds.play(host.account, roundId, 'first-purchase', complex);
  assert.equal(store.lobby(host.account).round.match?.treasury, 3_000_000_000);
  assert.throws(() => store.rounds.play(host.account, roundId, 'first-purchase', { ...complex, item: 'soldiers' }), /another action/);
  assert.throws(() => store.rounds.play(wing.account, roundId, 'invalid-claim', { type: 'purchase', country: 'SGP', item: 'tanks' }), /country you control/);
  store.rounds.play(host.account, roundId, 'owner-movement', { type: 'move', from: 'SGP', to: 'MYS', army: 'soldiers' });
  store.rounds.play(wing.account, roundId, 'wing-movement', { type: 'move', from: 'THA', to: 'MYS', army: 'soldiers' });
  assert.equal(store.lobby(host.account).round.match?.orders.length, 1);

  time += 45_000;
  store.rounds.administer(host.account, roundId, 'pause', 3);
  time += 120_000;
  assert.equal(store.rounds.tick(), false);
  const paused = store.lobby(host.account).round;
  assert.equal(paused.activeMs, 45_000);
  assert.equal(paused.match?.orders.length, 1);
  assert.throws(() => store.rounds.play(host.account, roundId, 'pause-cancel', { type: 'cancel', order: 1 }), /running round/);

  store.close();
  store = new AccountStore(filename, now, { dayMs: 5000 });
  const returning = store.accountFor(host.session)!;
  assert.deepEqual(store.lobby(returning).round, paused);
  store.rounds.administer(returning, roundId, 'resume', 3);
  time += 14_999;
  assert.equal(store.rounds.tick(), false);
  time += 1;
  assert.equal(store.rounds.tick(), true);
  assert.equal(store.rounds.tick(), false);

  const resolved = store.lobby(returning).round;
  assert.equal(resolved.day, 2);
  assert.equal(resolved.match?.treasury, 4_500_000_000);
  assert.equal(resolved.owners.MYS, 'Owner');
  assert.equal(resolved.match?.territories.MYS.soldiers, 1);
  assert.equal(resolved.match?.orders.length, 0);
  const rival = store.lobby(store.accountFor(wing.session)!).round;
  assert.equal(rival.match?.treasury, 5_500_000_000);
  assert.equal(rival.match?.territories.THA.soldiers, 1);
  assert.match(rival.match!.events[1].title, /blocked/);
  assert.equal(rival.audit.length, 0);

  store.rounds.administer(returning, roundId, 'pause', 3);
  time += 10 * 60_000;
  assert.throws(() => store.rounds.administer(returning, roundId, 'end', 3), /fresh sign-in/);
  store.requestSignin(hostEmail, 'test', origin, hostEmail);
  const refreshed = store.accountFor(verify(store, hostEmail))!;
  store.rounds.administer(refreshed, roundId, 'end', 3);
  const ended = store.lobby(refreshed).round;
  assert.equal(ended.phase, 'ended');
  assert.deepEqual(ended.standings.map(entry => [entry.rank, entry.displayName, entry.countries]), [[1, 'Owner', 2], [2, 'Wing', 1]]);
  assert.deepEqual(ended.audit.map(entry => entry.action), ['end', 'pause', 'resume', 'pause', 'start']);
  store.rounds.administer(refreshed, roundId, 'new', 3);
  const next = store.lobby(refreshed);
  assert.equal(next.round.phase, 'lobby');
  assert.equal(next.round.id, roundId + 1);
  assert.deepEqual(next.reservations, []);
  assert.throws(() => store.reserve(refreshed, 'SGP', roundId), /closed to reservations/);
});

test('an elapsed duration settles the last payout once and ends the round', () => {
  let time = 1_000_000;
  const store = new AccountStore(':memory:', () => time, { ownerEmail: hostEmail, dayMs });
  try {
    const { account } = joinRound(store, hostEmail, 'Owner');
    const roundId = store.lobby(account).round.id;
    store.reserve(account, 'SGP', roundId);
    store.rounds.administer(account, roundId, 'start', 1);
    time += dayMs * 4;
    assert.equal(store.rounds.tick(), true);
    assert.equal(store.rounds.tick(), false);
    const round = store.lobby(account).round;
    assert.equal(round.phase, 'ended');
    assert.equal(round.activeMs, dayMs);
    assert.equal(round.match?.treasury, 5_500_000_000);
    assert.equal(round.audit[0].action, 'time-limit');
  } finally {
    store.close();
  }
});

test('only the host can change maps and incompatible reservations prevent a switch', () => {
  const store = new AccountStore(':memory:', Date.now, { ownerEmail: hostEmail });
  try {
    const host = joinRound(store, hostEmail, 'Owner').account;
    const wing = joinRound(store, wingEmail, 'Wing').account;
    const original = store.lobby(host).round;
    assert.equal(original.map, 'world');
    assert.throws(() => store.rounds.administer(wing, original.id, 'map', 30, 'asia-pacific'), /owner or admin/);
    store.reserve(wing, 'VAT', original.id);
    assert.throws(() => store.rounds.administer(host, original.id, 'map', 30, 'asia-pacific'), /Release reservations/);
    assert.equal(store.lobby(wing).yourCountry, 'VAT');
    store.reserve(wing, 'JPN', original.id);
    store.rounds.administer(host, original.id, 'map', 30, 'asia-pacific');
    assert.equal(store.lobby(wing).round.map, 'asia-pacific');
    assert.equal(store.lobby(wing).yourCountry, 'JPN');
    assert.throws(() => store.reserve(host, 'VAT', original.id), /current lobby map/);
    store.rounds.administer(host, original.id, 'start', 30);
    assert.equal(Object.keys(store.lobby(wing).round.match!.territories).length, 19);
    assert.throws(() => store.rounds.administer(host, original.id, 'map', 30, 'world'), /open/);
  } finally {
    store.close();
  }
});
