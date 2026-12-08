import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CountryId } from '../src/game/board.ts';
import type { AccountSession, IntroState, LobbySnapshot } from '../src/game/lobby.ts';
import { RequestError, transaction } from './database.ts';
import { DAY_MS, RoundStore, type RoundActor } from './rounds.ts';

const LINK_LIFETIME = 30 * 60 * 1000;
export const SESSION_SECONDS = 7 * 24 * 60 * 60;
const REQUEST_WINDOW = 15 * 60 * 1000;
const SCHOOL_DOMAIN = 'bsd48.org';
const EMAIL_LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const NAME_LETTER = /\p{L}/u;
const NAME_CONTROL = /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u;

type AccountRow = Omit<RoundActor, 'authenticated_at'> & {
  email: string;
  intro: IntroState;
};
type Account = AccountRow & { authenticated_at: number };
type Signup = { realName: string; displayName: string };
type LinkKind = 'signup' | 'signin' | 'change';
type IssuedLink = {
  email: string;
  kind: LinkKind;
  account_id: number | null;
  signup: string | null;
  browser_hash: string;
  expires: number;
};

export const token = () => randomBytes(32).toString('base64url');
const hash = (input: string) => createHash('sha256').update(input).digest('hex');

export function schoolEmail(input: unknown) {
  const address = typeof input === 'string' ? input.trim() : '';
  const [local, domain, extra] = address.split('@');
  if (extra !== undefined || domain?.toLowerCase() !== SCHOOL_DOMAIN || local.length > 64 || !EMAIL_LOCAL.test(local)) {
    throw new RequestError(400, 'Enter a valid school email ending in @bsd48.org.');
  }
  return `${local.toLowerCase()}@${SCHOOL_DOMAIN}`;
}

export function playerName(input: unknown, label: string) {
  const name = typeof input === 'string' ? input.trim().normalize('NFC') : '';
  if ([...name].length > 80 || !NAME_LETTER.test(name) || NAME_CONTROL.test(name)) {
    throw new RequestError(400, `Enter a ${label} between 1 and 80 characters.`);
  }
  return name;
}

export class AccountStore {
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private readonly ownerEmail: string | null;
  readonly rounds: RoundStore;

  constructor(filename: string, now = Date.now, options: { ownerEmail?: string; dayMs?: number } = {}) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    this.now = now;
    this.ownerEmail = options.ownerEmail ? schoolEmail(options.ownerEmail) : null;
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        real_name TEXT NOT NULL,
        display_name TEXT NOT NULL,
        verified_at INTEGER NOT NULL,
        intro TEXT NOT NULL DEFAULT 'pending' CHECK (intro IN ('pending', 'completed', 'skipped')),
        role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'admin', 'owner'))
      );
      CREATE TABLE IF NOT EXISTS auth_links (
        hash TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('signup', 'signin', 'change')),
        account_id INTEGER REFERENCES accounts(id),
        signup TEXT,
        browser_hash TEXT NOT NULL,
        expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS development_mail (
        link_hash TEXT PRIMARY KEY REFERENCES auth_links(hash) ON DELETE CASCADE,
        url TEXT NOT NULL,
        sent_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        hash TEXT PRIMARY KEY,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        expires INTEGER NOT NULL,
        authenticated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mail_limits (
        subject TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reservations (
        country TEXT PRIMARY KEY,
        account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id)
      );
    `);
    transaction(this.db, () => {
      if (!this.db.prepare('PRAGMA table_info(sessions)').all().some(column => column.name === 'authenticated_at')) {
        this.db.exec('ALTER TABLE sessions ADD COLUMN authenticated_at INTEGER NOT NULL DEFAULT 0');
      }
    });
    this.rounds = new RoundStore(this.db, now, options.dayMs ?? DAY_MS);
  }

  close() { this.db.close(); }

  private byEmail(email: string) {
    return this.db.prepare('SELECT id, email, display_name, intro, role FROM accounts WHERE email = ?').get(email) as AccountRow | undefined;
  }

  private charge(subject: string, limit: number, now: number) {
    const updated = this.db.prepare(`
      INSERT INTO mail_limits (subject, count, expires) VALUES (?, 1, ?)
      ON CONFLICT (subject) DO UPDATE SET count = count + 1 WHERE count < ?
    `).run(subject, now + REQUEST_WINDOW, limit);
    return updated.changes !== 0;
  }

  private issue(email: string, ip: string, origin: string, browser: string, prepare: () => {
    kind: LinkKind; account?: AccountRow; signup?: Signup;
  } | null) {
    const allowed = transaction(this.db, () => {
      const now = this.now();
      this.db.prepare('DELETE FROM mail_limits WHERE expires <= ?').run(now);
      this.db.prepare('DELETE FROM auth_links WHERE expires <= ?').run(now);
      this.db.prepare('DELETE FROM sessions WHERE expires <= ?').run(now);
      if (!this.charge(`ip:${ip}`, 40, now) || !this.charge(`mail:${hash(email)}`, 5, now)) return false;

      const request = prepare();
      if (!request) return true;
      const secret = token();
      const secretHash = hash(secret);
      this.db.prepare('INSERT INTO auth_links VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        secretHash, email, request.kind, request.account?.id ?? null,
        request.signup ? JSON.stringify(request.signup) : null, hash(browser), now + LINK_LIFETIME,
      );
      this.db.prepare('INSERT INTO development_mail VALUES (?, ?, ?)').run(secretHash, `${origin}/?mail=verify#verify=${secret}`, now);
      return true;
    });
    if (!allowed) throw new RequestError(429, 'Too many email link requests. Try again in 15 minutes.');
  }

  requestSignup(email: string, names: Signup, ip: string, origin: string, browser: string) {
    this.issue(email, ip, origin, browser, () => {
      const account = this.byEmail(email);
      return account ? { kind: 'signin', account } : { kind: 'signup', signup: names };
    });
  }

  requestSignin(email: string, ip: string, origin: string, browser: string) {
    this.issue(email, ip, origin, browser, () => {
      const account = this.byEmail(email);
      return account ? { kind: 'signin', account } : null;
    });
  }

  requestEmailChange(account: Account, email: string, ip: string, origin: string, browser: string) {
    if (account.email === email) throw new RequestError(400, 'Enter a different school email.');
    this.issue(email, ip, origin, browser, () => this.byEmail(email) ? null : { kind: 'change', account });
  }

  latestMail(email: string) {
    const mail = this.db.prepare(`
      SELECT m.url FROM development_mail m JOIN auth_links l ON l.hash = m.link_hash
      WHERE l.email = ? AND l.expires > ? ORDER BY m.sent_at DESC, m.rowid DESC LIMIT 1
    `).get(email, this.now()) as { url: string } | undefined;
    return mail?.url;
  }

  verify(secret: string, browser: string | undefined, current: Account | undefined) {
    return transaction(this.db, () => {
      const now = this.now();
      const secretHash = hash(secret);
      const link = this.db.prepare('SELECT * FROM auth_links WHERE hash = ? AND expires > ?').get(secretHash, now) as IssuedLink | undefined;
      if (!link) throw new RequestError(400, 'This link has expired or has already been used.');
      if (!browser || hash(browser) !== link.browser_hash) {
        throw new RequestError(403, 'Open the link in the same browser that requested it.');
      }
      const existing = this.byEmail(link.email);
      if (link.kind === 'change' && (!current || current.id !== link.account_id)) {
        throw new RequestError(403, 'Open the link in a browser signed in to the account that requested the change.');
      }
      this.db.prepare('DELETE FROM auth_links WHERE hash = ?').run(secretHash);

      let accountId: number;
      if (link.kind === 'change') {
        if (!current || existing) throw new RequestError(409, 'This school email is already in use.');
        this.db.prepare('UPDATE accounts SET email = ?, verified_at = ? WHERE id = ?').run(link.email, now, current.id);
        this.db.prepare('DELETE FROM sessions WHERE account_id = ?').run(current.id);
        this.db.prepare('DELETE FROM auth_links WHERE account_id = ?').run(current.id);
        accountId = current.id;
      } else if (link.kind === 'signin') {
        if (!existing || existing.id !== link.account_id) throw new RequestError(400, 'Request a new sign-in link.');
        accountId = existing.id;
      } else if (existing) {
        accountId = existing.id;
      } else {
        const names = JSON.parse(link.signup!) as Signup;
        const inserted = this.db.prepare(`
          INSERT INTO accounts (email, real_name, display_name, verified_at) VALUES (?, ?, ?, ?)
        `).run(link.email, names.realName, names.displayName, now);
        accountId = Number(inserted.lastInsertRowid);
      }

      const session = token();
      if (link.email === this.ownerEmail) {
        this.db.prepare("UPDATE accounts SET role = 'owner' WHERE id = ? AND NOT EXISTS (SELECT 1 FROM accounts WHERE role = 'owner')").run(accountId);
      }
      this.db.prepare('INSERT INTO sessions (hash, account_id, expires, authenticated_at) VALUES (?, ?, ?, ?)')
        .run(hash(session), accountId, now + SESSION_SECONDS * 1000, now);
      return session;
    });
  }

  accountFor(session: string | undefined) {
    if (!session) return undefined;
    return this.db.prepare(`
      SELECT a.id, a.email, a.display_name, a.intro, a.role, s.authenticated_at FROM accounts a JOIN sessions s ON a.id = s.account_id
      WHERE s.hash = ? AND s.expires > ?
    `).get(hash(session), this.now()) as Account | undefined;
  }

  logout(session: string) {
    this.db.prepare('DELETE FROM sessions WHERE hash = ?').run(hash(session));
  }

  sessionInfo(account: Account): AccountSession {
    return { displayName: account.display_name, email: account.email, intro: account.intro, role: account.role };
  }

  recordIntro(account: Account, status: Exclude<IntroState, 'pending'>) {
    this.db.prepare("UPDATE accounts SET intro = ? WHERE id = ? AND intro = 'pending'").run(status, account.id);
  }

  lobby(account: Account): LobbySnapshot {
    const rows = this.db.prepare(`
      SELECT r.account_id, r.country, a.display_name FROM reservations r
      JOIN accounts a ON a.id = r.account_id ORDER BY r.country
    `).all() as { account_id: number; country: CountryId; display_name: string }[];
    return {
      yourCountry: rows.find(row => row.account_id === account.id)?.country ?? null,
      reservations: rows.map(row => ({ country: row.country, displayName: row.display_name })),
      round: this.rounds.view(account),
    };
  }

  reserve(account: Account, country: CountryId | null, roundId: number) {
    transaction(this.db, () => {
      this.rounds.touchLobby(roundId, country);
      if (country === null) {
        this.db.prepare('DELETE FROM reservations WHERE account_id = ?').run(account.id);
        return;
      }
      const seat = this.db.prepare('SELECT account_id FROM reservations WHERE country = ?').get(country);
      if (seat && seat.account_id !== account.id) throw new RequestError(409, 'Another player has reserved this country.');
      this.db.prepare(`
        INSERT INTO reservations (country, account_id) VALUES (?, ?)
        ON CONFLICT (account_id) DO UPDATE SET country = excluded.country
      `).run(country, account.id);
    });
  }
}
