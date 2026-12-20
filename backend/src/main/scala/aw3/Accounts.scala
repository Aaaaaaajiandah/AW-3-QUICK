package aw3

import java.nio.charset.StandardCharsets.UTF_8
import java.security.{MessageDigest, SecureRandom}
import java.text.Normalizer
import java.util.{Base64, HexFormat, Locale}
import ujson.{Null, Obj, Value}

final case class Account(id: Long, email: String, displayName: String, intro: String, role: String, authenticatedAt: Long):
  def fresh(now: Long): Boolean = authenticatedAt > 0 && now >= authenticatedAt && now - authenticatedAt < 600_000
  def canManage: Boolean = role == "owner" || role == "admin"
  def isLocalAdmin: Boolean = email == LocalAdmin.Address

object Accounts:
  val SessionSeconds = 7 * 24 * 60 * 60
  private val SchoolDomain = "bsd48.org"
  private val LocalPart = """(?i)[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*""".r
  private val Letter = """\p{L}""".r
  private val Control = """[\p{Cc}\p{Cs}\x{202a}-\x{202e}\x{2066}-\x{2069}]""".r
  private val random = new SecureRandom()

  private def schoolAddress(input: String): Option[String] = input.strip().split("@", -1) match
    case Array(local, domain) if domain.equalsIgnoreCase(SchoolDomain) && local.length <= 64 && LocalPart.matches(local) =>
      Some(s"${local.toLowerCase(Locale.ROOT)}@$SchoolDomain")
    case _ => None

  def email(input: String): String = schoolAddress(input).getOrElse(
    throw RequestError(400, "Enter a valid school email ending in @bsd48.org."))

  def name(input: String, label: String): String =
    val value = Normalizer.normalize(input.strip(), Normalizer.Form.NFC)
    if value.codePointCount(0, value.length) > 80 || Letter.findFirstIn(value).isEmpty || Control.findFirstIn(value).nonEmpty then
      throw RequestError(400, s"Enter a $label between 1 and 80 characters.")
    value

  def token(): String =
    val bytes = new Array[Byte](32)
    random.nextBytes(bytes)
    Base64.getUrlEncoder.withoutPadding().encodeToString(bytes)

  def hash(text: String): String = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(UTF_8)))

final class Accounts(db: Database, now: () => Long, ownerEmail: Option[String], mail: Option[VerificationDispatch] = None,
    localAdmin: Option[LocalAdmin] = None):
  import Accounts.*
  private val owner = ownerEmail.filter(_.nonEmpty).map(email)
  private val LinkLifetime = 30 * 60_000L
  private val RequestWindow = 15 * 60_000L

  db.schema("""
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, real_name TEXT NOT NULL, display_name TEXT NOT NULL,
      verified_at INTEGER NOT NULL, intro TEXT NOT NULL DEFAULT 'pending' CHECK (intro IN ('pending','completed','skipped')),
      role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player','admin','owner'))
    );
    CREATE TABLE IF NOT EXISTS auth_links (
      hash TEXT PRIMARY KEY, email TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('signup','signin','change')),
      account_id INTEGER REFERENCES accounts(id), signup TEXT, browser_hash TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS development_mail (
      link_hash TEXT PRIMARY KEY REFERENCES auth_links(hash) ON DELETE CASCADE, url TEXT NOT NULL, sent_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL, authenticated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mail_limits (subject TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reservations (country TEXT PRIMARY KEY, account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id));
  """)
  db.transaction {
    if !db.rows("PRAGMA table_info(sessions)")(_.getString("name")).contains("authenticated_at") then
      db.execute("ALTER TABLE sessions ADD COLUMN authenticated_at INTEGER NOT NULL DEFAULT 0")
  }
  val admins = new Admins(db, now)
  def delivery: String = if mail.isDefined then "email" else "development"
  def localAdminAvailable: Boolean = localAdmin.nonEmpty

  private def accountByEmail(address: String): Option[Long] =
    db.one("SELECT id FROM accounts WHERE email = ?", address)(_.getLong(1))

  def session(raw: Option[String]): Option[Account] = raw.flatMap { secret =>
    db.one("""SELECT a.id, a.email, a.display_name, a.intro, a.role, s.authenticated_at
      FROM accounts a JOIN sessions s ON s.account_id = a.id WHERE s.hash = ? AND s.expires > ?
      AND a.verified_at > 0 AND (a.email <> ? OR ?)""",
      hash(secret), now(), LocalAdmin.Address, localAdminAvailable) { row =>
      Account(row.getLong(1), row.getString(2), row.getString(3), row.getString(4), row.getString(5), row.getLong(6))
    }.filter(account => if account.isLocalAdmin then localAdminAvailable else schoolAddress(account.email).isDefined)
  }

  def publicSession(account: Account): Obj =
    val data = admins.access(account)
    data("displayName") = account.displayName
    data("email") = account.email
    data("intro") = account.intro
    data("localAdmin") = account.isLocalAdmin
    data

  def logout(secret: String): Unit = db.update("DELETE FROM sessions WHERE hash = ?", hash(secret))

  def intro(account: Account, status: String): Unit =
    db.update("UPDATE accounts SET intro = ? WHERE id = ? AND intro = 'pending'", status, account.id)

  private def charge(subject: String, limit: Int, at: Long): Boolean =
    db.update("""INSERT INTO mail_limits (subject,count,expires) VALUES (?,1,?)
      ON CONFLICT (subject) DO UPDATE SET count = count + 1 WHERE count < ?""", subject, at + RequestWindow, limit) != 0

  def signInLocal(username: String, password: String, ip: String, previous: Option[String]): String =
    val admin = localAdmin.getOrElse(throw RequestError(404, "Endpoint not found."))
    val subject = s"local-admin:$ip"
    val at = now()
    val allowed = db.transaction {
      db.update("DELETE FROM mail_limits WHERE subject = ? AND expires <= ?", subject, at)
      charge(subject, 8, at)
    }
    if !allowed then throw RequestError(429, "Too many attempts. Try again in 15 minutes.")
    if !admin.accepts(username, password) then throw RequestError(401, "Incorrect username or password.")
    db.transaction {
      db.update("DELETE FROM mail_limits WHERE subject = ?", subject)
      db.update("""INSERT INTO accounts (email,real_name,display_name,verified_at,intro,role)
        VALUES (?,?,?,?,'skipped','admin') ON CONFLICT (email) DO NOTHING""", LocalAdmin.Address, "Local Admin", "Admin", at)
      issueSession(accountByEmail(LocalAdmin.Address).get, previous, at)
    }

  def issue(address: String, request: String, browser: String, origin: String, ip: String,
      account: Option[Account], signup: Option[Obj]): Unit =
    if account.exists(_.isLocalAdmin) then throw RequestError(403, "The local admin uses password sign-in.")
    val (allowed, message) = db.transaction {
      val at = now()
      db.update("DELETE FROM mail_limits WHERE expires <= ?", at)
      db.update("DELETE FROM auth_links WHERE expires <= ?", at)
      db.update("DELETE FROM sessions WHERE expires <= ?", at)
      if !charge(s"ip:$ip", 40, at) || !charge(s"mail:${hash(address)}", 5, at) then (false, None)
      else
        val existing = accountByEmail(address)
        val link = request match
          case "signup" => Some(if existing.isDefined then "signin" else "signup")
          case "signin" => existing.map(_ => "signin")
          case "email" =>
            if account.exists(_.email == address) then throw RequestError(400, "Enter a different school email.")
            if existing.isEmpty then Some("change") else None
        val outgoing = link.map { kind =>
          val target = if kind == "change" then account.map(_.id) else existing
          val raw = token()
          val digest = hash(raw)
          val names = if kind == "signup" then signup.map(ujson.write(_)).orNull else null
          db.update("INSERT INTO auth_links (hash,email,kind,account_id,signup,browser_hash,expires) VALUES (?,?,?,?,?,?,?)",
            digest, address, kind, target.map(Long.box).orNull, names, hash(browser), at + LinkLifetime)
          val message = VerificationMail(address, s"$origin/?mail=verify#verify=$raw", kind, digest)
          if mail.isEmpty then
            db.update("INSERT INTO development_mail (link_hash,url,sent_at) VALUES (?,?,?)", digest, message.url, at)
          message
        }
        (true, outgoing)
    }
    if !allowed then throw RequestError(429, "Too many email link requests. Try again in 15 minutes.")
    mail.foreach { sender =>
      try sender.submit(message)
      catch
        case error: RequestError =>
          message.foreach(link => db.update("DELETE FROM auth_links WHERE hash = ?", link.key))
          throw error
    }

  def latestMail(address: String): Option[String] =
    db.one("""SELECT m.url FROM development_mail m JOIN auth_links l ON l.hash = m.link_hash
      WHERE l.email = ? AND l.expires > ? ORDER BY m.sent_at DESC, m.rowid DESC LIMIT 1""", address, now())(_.getString(1))

  def verify(raw: String, browser: Option[String], currentSession: Option[String]): String = db.transaction {
    val at = now()
    val digest = hash(raw)
    val (address, kind, target, signup, binding) = db.one("""SELECT email,kind,account_id,signup,browser_hash
      FROM auth_links WHERE hash = ? AND expires > ?""", digest, at) { row =>
      (row.getString(1), row.getString(2), row.getLong(3), row.getString(4), row.getString(5))
    }.getOrElse(throw RequestError(400, "This link has expired or has already been used."))
    if !browser.exists(value => hash(value) == binding) then
      throw RequestError(403, "Open the link in the same browser that requested it.")
    val existing = accountByEmail(address)
    val id = kind match
      case "change" =>
        val current = session(currentSession).filter(account => account.id == target && !account.isLocalAdmin).getOrElse(throw RequestError(403,
          "Open the link in a browser signed in to the account that requested the change."))
        if existing.isDefined then throw RequestError(409, "This school email is already in use.")
        db.update("UPDATE accounts SET email = ?, verified_at = ? WHERE id = ?", address, at, current.id)
        db.update("DELETE FROM sessions WHERE account_id = ?", current.id)
        db.update("DELETE FROM auth_links WHERE account_id = ?", current.id)
        current.id
      case "signin" =>
        existing.filter(_ == target).getOrElse(throw RequestError(400, "Request a new sign-in link."))
      case "signup" => existing.getOrElse {
        val names = ujson.read(signup)
        db.update("INSERT INTO accounts (email,real_name,display_name,verified_at) VALUES (?,?,?,?)",
          address, names("realName").str, names("displayName").str, at)
        db.one("SELECT last_insert_rowid()")(_.getLong(1)).get
      }
    db.update("DELETE FROM auth_links WHERE hash = ?", digest)
    if owner.contains(address) && db.update("""UPDATE accounts SET role = 'owner' WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM accounts WHERE role = 'owner')""", id) != 0 then
      admins.record("owner", id, address, at)
    issueSession(id, currentSession, at)
  }

  private def issueSession(id: Long, previous: Option[String], at: Long): String =
    previous.foreach(logout)
    val issued = token()
    db.update("INSERT INTO sessions (hash,account_id,expires,authenticated_at) VALUES (?,?,?,?)", hash(issued), id, at + SessionSeconds * 1000L, at)
    issued

  def response(account: Option[Account]): Obj = Obj("account" -> account.fold[Value](Null)(publicSession),
    "localAdminAvailable" -> localAdminAvailable)
