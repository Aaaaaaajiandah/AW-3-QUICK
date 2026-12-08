import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AccountStore, playerName, schoolEmail } from '../server/accounts.ts';
import { createAw3Server } from '../server/http.ts';
import type { LobbySnapshot } from '../src/game/lobby.ts';

test('school address validation checks the parsed domain and accepts varied names', () => {
  assert.equal(schoolEmail('  Pilot.Name+2@BSD48.ORG  '), 'pilot.name+2@bsd48.org');
  for (const address of ['a@other.org', 'a@sub.bsd48.org', 'a@bsd48.org.example', 'a@bsd48.org@bsd48.org',
    '.a@bsd48.org', 'a..b@bsd48.org', 'a@bsd48.org.', 'AW3 <a@bsd48.org>', 'a@bsd48.org,b@bsd48.org', 'a b@bsd48.org']) {
    assert.throws(() => schoolEmail(address), /valid school email/);
  }
  for (const name of ['Ṣẹ́gun', '雷', 'D’Arcy', 'Jean-Luc', 'Ana María']) {
    assert.equal(playerName(` ${name} `, 'real name'), name.normalize('NFC'));
  }
  assert.throws(() => playerName('   ', 'real name'));
});

test('development links expire and respect the per-address request limit', () => {
  let clock = 1000;
  const store = new AccountStore(':memory:', () => clock);
  try {
    const email = 'limits@bsd48.org';
    const browser = 'requesting browser';
    const origin = 'http://localhost:4173';
    const send = () => store.requestSignup(email, { realName: 'Private', displayName: 'Pilot' }, 'test', origin, browser);
    for (let index = 0; index < 5; index += 1) send();
    assert.throws(send, /Too many email link requests/);
    const link = new URL(store.latestMail(email)!);
    const secret = new URLSearchParams(link.hash.slice(1)).get('verify')!;
    clock += 30 * 60 * 1000;
    assert.equal(store.latestMail(email), undefined);
    assert.throws(() => store.verify(secret, browser, undefined), /expired/);
    send();
    assert.ok(store.latestMail(email));
  } finally {
    store.close();
  }
});

test('verified accounts can save the intro, reserve distinct seats, and reconnect', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'aw3-test-'));
  const data = join(directory, 'aw3.sqlite');
  let store = new AccountStore(data);
  let server = createAw3Server(store, 'dist');
  let origin: string;

  async function listen() {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    origin = `http://127.0.0.1:${address.port}`;
  }
  async function stop() {
    if (server.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
    store.close();
  }
  t.after(async () => {
    await stop();
    await Promise.all([data, `${data}-wal`, `${data}-shm`].map(path => rm(path, { force: true })));
    await rmdir(directory);
  });
  await listen();

  function browser() {
    const cookies = new Map<string, string>();
    return async (endpoint: string, body?: Record<string, unknown>) => {
      const headers = new Headers({ Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') });
      if (body) {
        headers.set('Content-Type', 'application/json');
        headers.set('Origin', origin);
      }
      const response = await fetch(`${origin}/api/${endpoint}`, { headers, method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined });
      for (const header of response.headers.getSetCookie()) {
        const [name, value] = header.split(';')[0].split('=');
        if (value) cookies.set(name, value);
        else cookies.delete(name);
      }
      return response;
    };
  }

  const verification = (email: string) => {
    const link = store.latestMail(email);
    assert.ok(link);
    return { token: new URLSearchParams(new URL(link).hash.slice(1)).get('verify') };
  };
  const pilot = browser();
  const wing = browser();
  assert.equal((await pilot('lobby')).status, 401);
  assert.equal((await pilot('lobby/stream')).status, 401);
  assert.equal((await pilot('lobby/reservation', { country: 'SGP', roundId: 1 })).status, 401);
  assert.equal((await pilot('signup', { email: 'pilot@bsd48.org.example', realName: 'Private Pilot', displayName: 'Pilot' })).status, 400);
  assert.equal((await pilot('signup', { email: 'PILOT@BSD48.ORG', realName: 'Private Pilot', displayName: 'Pilot' })).status, 202);
  assert.equal((await pilot('lobby')).status, 401);

  const pilotToken = verification('pilot@bsd48.org');
  assert.equal((await wing('verify', pilotToken)).status, 403);
  assert.equal((await pilot('verify', pilotToken)).status, 200);
  assert.equal((await pilot('verify', pilotToken)).status, 400);
  assert.equal((await pilot('lobby')).status, 403);
  assert.equal((await pilot('lobby/stream')).status, 403);
  assert.equal((await pilot('intro', { status: 'skipped' })).status, 200);
  assert.equal((await wing('signup', { email: 'wing@bsd48.org', realName: 'Private Wing', displayName: 'Wing' })).status, 202);
  assert.equal((await wing('verify', verification('wing@bsd48.org'))).status, 200);
  assert.equal((await wing('intro', { status: 'completed' })).status, 200);

  const stream = await wing('lobby/stream');
  assert.equal(stream.headers.get('content-type'), 'text/event-stream');
  const events = stream.body!.getReader();
  const decoder = new TextDecoder();
  assert.match(decoder.decode((await events.read()).value), /"reservations":\[\]/);

  const claims = await Promise.all([pilot('lobby/reservation', { country: 'SGP', roundId: 1 }), wing('lobby/reservation', { country: 'SGP', roundId: 1 })]);
  assert.deepEqual(claims.map(response => response.status).sort(), [200, 409]);
  const winner = claims[0].status === 200 ? 'Pilot' : 'Wing';
  const updated = decoder.decode((await events.read()).value);
  assert.match(updated, /"country":"SGP"/);
  assert.doesNotMatch(updated, /Private|@bsd48\.org/);
  await events.cancel();

  const snapshot = await (await pilot('lobby')).json() as LobbySnapshot;
  assert.deepEqual(snapshot.reservations, [{ country: 'SGP', displayName: winner }]);
  await stop();
  store = new AccountStore(data);
  server = createAw3Server(store, 'dist');
  await listen();
  assert.equal((await (await pilot('session')).json()).account.intro, 'skipped');
  assert.deepEqual(await (await pilot('lobby')).json(), snapshot);

  const newBrowser = browser();
  assert.equal((await newBrowser('signin', { email: 'pilot@bsd48.org' })).status, 202);
  assert.equal((await (await newBrowser('verify', verification('pilot@bsd48.org'))).json()).account.intro, 'skipped');
  assert.equal((await pilot('email', { email: 'pilot.new@bsd48.org' })).status, 202);
  assert.equal((await (await pilot('session')).json()).account.email, 'pilot@bsd48.org');
  assert.equal((await (await pilot('verify', verification('pilot.new@bsd48.org'))).json()).account.email, 'pilot.new@bsd48.org');
  assert.equal((await newBrowser('lobby')).status, 401);
  assert.deepEqual(await (await pilot('lobby')).json(), snapshot);
  assert.equal((await pilot('logout', {})).status, 200);
  assert.equal((await pilot('lobby/stream')).status, 401);
});
