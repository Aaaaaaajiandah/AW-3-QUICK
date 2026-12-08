import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { countryById, mapNames, type CountryId, type MapId } from '../src/game/board.ts';
import type { RoundAction } from '../src/game/lobby.ts';
import { catalog, type ItemId } from '../src/game/rules.ts';
import { AccountStore, playerName, schoolEmail, SESSION_SECONDS, token } from './accounts.ts';
import { RequestError } from './database.ts';
import type { RoundCommand } from './rounds.ts';

const SESSION = 'aw3_session';
const MAIL_BROWSER = 'aw3_mail_browser';
const TOKEN_FORMAT = /^[a-zA-Z0-9_-]{43}$/;
const ROUND_ACTIONS: readonly RoundAction[] = ['map', 'start', 'pause', 'resume', 'end', 'new'];
const mimeTypes: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' };

function cookieValue(request: IncomingMessage, name: string) {
  const pair = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(name + '='));
  const value = pair?.slice(name.length + 1);
  return value && TOKEN_FORMAT.test(value) ? value : undefined;
}

function setCookie(response: ServerResponse, name: string, value: string, lifetime: number) {
  response.setHeader('Set-Cookie', [name + '=' + value, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=' + lifetime].join('; '));
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
}

async function json(request: IncomingMessage) {
  if (request.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
    throw new RequestError(415, 'Send a JSON request.');
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  if (Number(request.headers['content-length']) > 8192) throw new RequestError(413, 'Request too large.');
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += data.length;
    if (bytes > 8192) throw new RequestError(413, 'Request too large.');
    chunks.push(data);
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new RequestError(400, 'Send a valid JSON object.');
  }
}

function localOrigin(request: IncomingMessage) {
  const host = request.headers.host;
  if (!host || !/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/i.test(host)) {
    throw new RequestError(403, 'Open AW3 from its localhost address.');
  }
  return 'http://' + host;
}

function countryId(value: unknown): CountryId {
  if (typeof value !== 'string' || !Object.hasOwn(countryById, value)) throw new RequestError(400, 'Choose a country on the round map.');
  return value as CountryId;
}

function positiveInteger(value: unknown, label: string, maximum = Number.MAX_SAFE_INTEGER) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1 || number > maximum) {
    throw new RequestError(400, maximum === Number.MAX_SAFE_INTEGER ? `Invalid ${label}.` : `Enter a ${label} from 1 to ${maximum}.`);
  }
  return number;
}

function roundCommand(body: Record<string, unknown>): RoundCommand {
  if (body.type === 'purchase' && typeof body.item === 'string' && Object.hasOwn(catalog, body.item)) {
    return { type: 'purchase', country: countryId(body.country), item: body.item as ItemId };
  }
  if (body.type === 'move' && (body.army === 'soldiers' || body.army === 'tanks')) {
    return { type: 'move', from: countryId(body.from), to: countryId(body.to), army: body.army };
  }
  if (body.type === 'cancel') return { type: 'cancel', order: positiveInteger(body.order, 'order ID') };
  throw new RequestError(400, 'Choose an available round action.');
}

export function createAw3Server(store: AccountStore, staticRoot: string) {
  const root = resolve(staticRoot);
  const streams = new Map<ServerResponse, string>();

  function updateStream(response: ServerResponse, session: string, snapshot: boolean) {
    const account = store.accountFor(session);
    if (!account || account.intro === 'pending') {
      response.end();
      return;
    }
    const frame = snapshot ? 'event: lobby\ndata: ' + JSON.stringify(store.lobby(account)) + '\n\n' : ': heartbeat\n\n';
    if (response.writableLength > 512_000) response.end();
    else response.write(frame);
  }

  function publishLobby() {
    for (const [response, session] of streams) updateStream(response, session, true);
  }

  const heartbeat = setInterval(() => {
    for (const [response, session] of streams) updateStream(response, session, false);
  }, 15_000);
  heartbeat.unref();
  const clock = setInterval(() => { if (store.rounds.tick()) publishLobby(); }, 1_000);
  clock.unref();

  async function api(request: IncomingMessage, response: ServerResponse, path: string, origin: string) {
    const session = cookieValue(request, SESSION);
    const readAccount = () => store.accountFor(session);

    if (request.method === 'GET' && path === '/api/session') {
      const account = readAccount();
      send(response, 200, { account: account ? store.sessionInfo(account) : null });
      return;
    }
    if (request.method === 'GET' && (path === '/api/lobby' || path === '/api/lobby/stream')) {
      const account = readAccount();
      if (!account || !session) throw new RequestError(401, 'Verify your school account to continue.');
      if (account.intro === 'pending') throw new RequestError(403, 'Finish or skip the intro first.');
      if (store.rounds.tick()) publishLobby();
      if (path === '/api/lobby') {
        send(response, 200, store.lobby(account));
      } else {
        response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
        streams.set(response, session);
        response.on('close', () => { streams.delete(response); });
        updateStream(response, session, true);
      }
      return;
    }
    if (request.method !== 'POST') throw new RequestError(404, 'Endpoint not found.');
    if (request.headers.origin !== origin) throw new RequestError(403, 'Send requests from the AW3 page.');
    const body = await json(request);
    const account = readAccount();

    if (path === '/api/verify') {
      if (typeof body.token !== 'string' || !TOKEN_FORMAT.test(body.token)) throw new RequestError(400, 'Invalid verification link.');
      const issued = store.verify(body.token, cookieValue(request, MAIL_BROWSER), account);
      if (session) store.logout(session);
      setCookie(response, SESSION, issued, SESSION_SECONDS);
      publishLobby();
      send(response, 200, { account: store.sessionInfo(store.accountFor(issued)!) });
      return;
    }
    if (path === '/api/signup' || path === '/api/signin' || path === '/api/email') {
      const email = schoolEmail(body.email);
      const ip = request.socket.remoteAddress ?? 'local';
      const browser = cookieValue(request, MAIL_BROWSER) ?? token();
      if (path === '/api/signup') {
        const names = { realName: playerName(body.realName, 'real name'), displayName: playerName(body.displayName, 'display name') };
        store.requestSignup(email, names, ip, origin, browser);
      } else if (path === '/api/signin') {
        store.requestSignin(email, ip, origin, browser);
      } else {
        if (!account) throw new RequestError(401, 'Verify your school account to continue.');
        store.requestEmailChange(account, email, ip, origin, browser);
      }
      setCookie(response, MAIL_BROWSER, browser, 3600);
      send(response, 202, { ok: true });
      return;
    }

    if (!account || !session) throw new RequestError(401, 'Verify your school account to continue.');
    if (path === '/api/logout') {
      store.logout(session);
      setCookie(response, SESSION, '', 0);
      publishLobby();
      send(response, 200, { ok: true });
    } else if (path === '/api/intro') {
      if (body.status !== 'completed' && body.status !== 'skipped') throw new RequestError(400, 'Choose how to finish the intro.');
      store.recordIntro(account, body.status);
      send(response, 200, { account: store.sessionInfo(store.accountFor(session)!) });
    } else if (path === '/api/lobby/reservation' || path === '/api/round/admin' || path === '/api/round/command') {
      if (account.intro === 'pending') throw new RequestError(403, 'Finish or skip the intro first.');
      const roundId = positiveInteger(body.roundId, 'round ID');
      if (store.rounds.tick()) publishLobby();
      if (path === '/api/lobby/reservation') {
        store.reserve(account, body.country === null ? null : countryId(body.country), roundId);
      } else if (path === '/api/round/admin') {
        const action = body.action as RoundAction;
        if (!ROUND_ACTIONS.includes(action)) throw new RequestError(400, 'Choose a round control.');
        if (action === 'end' && body.confirm !== 'end') throw new RequestError(400, 'Confirm that you want to end the round.');
        const duration = action === 'start' ? positiveInteger(body.durationDays, 'round duration', 365) : 30;
        const map = body.map;
        if (action === 'map' && (typeof map !== 'string' || !Object.hasOwn(mapNames, map))) throw new RequestError(400, 'Choose an available map.');
        store.rounds.administer(account, roundId, action, duration, action === 'map' ? map as MapId : undefined);
      } else {
        if (typeof body.requestId !== 'string' || !/^[a-z0-9-]{16,64}$/i.test(body.requestId)) {
          throw new RequestError(400, 'Invalid request ID.');
        }
        store.rounds.play(account, roundId, body.requestId, roundCommand(body));
      }
      publishLobby();
      send(response, 200, store.lobby(account));
    } else {
      throw new RequestError(404, 'Endpoint not found.');
    }
  }

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const origin = localOrigin(request);
      const path = decodeURIComponent(new URL(request.url ?? '/', origin).pathname);
      if (path.startsWith('/api/')) {
        await api(request, response, path, origin);
        return;
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new RequestError(405, 'Method not allowed.');
      if (path !== '/' && !path.startsWith('/src/') && !path.startsWith('/public/')) throw new RequestError(404, 'File unavailable.');
      const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
      const mimeType = mimeTypes[extname(file)];
      if (!file.startsWith(root + sep) || !mimeType) throw new RequestError(404, 'File unavailable.');
      const body = await readFile(file);
      response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'");
      response.writeHead(200, { 'Content-Type': mimeType + '; charset=utf-8' }).end(body);
    } catch (error) {
      if (response.headersSent) {
        response.end();
        return;
      }
      if (error instanceof RequestError) send(response, error.status, { error: error.message });
      else if (error instanceof URIError) send(response, 400, { error: 'Invalid URL.' });
      else if ((error as NodeJS.ErrnoException).code === 'ENOENT') send(response, 404, { error: 'File unavailable.' });
      else send(response, 500, { error: 'The server could not complete the request.' });
    }
  });
  server.on('close', () => {
    clearInterval(heartbeat);
    clearInterval(clock);
  });
  return server;
}
