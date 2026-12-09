package aw3

import ujson.{Arr, Obj}

final class Admins(db: Database, now: () => Long):
  private val InviteLifetime = 7 * 24 * 60 * 60_000L
  db.schema("""
    CREATE TABLE IF NOT EXISTS admin_invitations (
      email TEXT PRIMARY KEY, account_id INTEGER REFERENCES accounts(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_access_log (
      id INTEGER PRIMARY KEY, action TEXT NOT NULL, actor_id INTEGER NOT NULL REFERENCES accounts(id), email TEXT NOT NULL, at INTEGER NOT NULL
    );
  """)

  private def invited(account: Account, at: Long): Boolean = account.role == "player" && db.one(
    "SELECT 1 FROM admin_invitations WHERE email = ? AND expires > ? AND (account_id IS NULL OR account_id = ?)",
    account.email, at, account.id)(_.getInt(1)).nonEmpty

  def access(account: Account): Obj =
    val at = now()
    Obj("role" -> account.role, "adminInvite" -> invited(account, at), "freshAuth" -> account.fresh(at))

  def record(action: String, actor: Long, email: String, at: Long): Unit =
    db.update("INSERT INTO admin_access_log (action,actor_id,email,at) VALUES (?,?,?,?)", action, actor, email, at)

  private def current(actor: Account): Account =
    db.one("SELECT email,role FROM accounts WHERE id = ?", actor.id)(row => actor.copy(email = row.getString(1), role = row.getString(2)))
      .getOrElse(throw RequestError(403, "Only the owner can manage admin access."))

  def view(actor: Account): Obj =
    if current(actor).role != "owner" then throw RequestError(403, "Only the owner can manage admin access.")
    Obj(
      "admins" -> Arr.from(db.rows("SELECT email,display_name FROM accounts WHERE role = 'admin' AND email <> ? ORDER BY display_name,email", LocalAdmin.Address) { row =>
        Obj("email" -> row.getString(1), "displayName" -> row.getString(2))
      }),
      "invitations" -> Arr.from(db.rows("SELECT email,expires FROM admin_invitations WHERE expires > ? ORDER BY expires DESC,email", now()) { row =>
        Obj("email" -> row.getString(1), "expires" -> jsonNumber(row.getLong(2)))
      }),
      "history" -> Arr.from(db.rows("""SELECT l.action,a.display_name,l.email,l.at FROM admin_access_log l
        JOIN accounts a ON a.id = l.actor_id ORDER BY l.id DESC LIMIT 30""") { row =>
        Obj("action" -> row.getString(1), "actor" -> row.getString(2), "email" -> row.getString(3), "at" -> jsonNumber(row.getLong(4)))
      })
    )

  def change(actor: Account, action: String, target: String): Unit = db.transaction {
    val account = current(actor)
    val at = now()
    if action != "accept" && account.role != "owner" then throw RequestError(403, "Only the owner can manage admin access.")
    if !account.fresh(at) then throw RequestError(403, "Request a fresh sign-in link before changing admin access.")
    db.update("DELETE FROM admin_invitations WHERE expires <= ?", at)
    val email = if action == "accept" then account.email else target
    action match
      case "accept" =>
        if !invited(account, at) then throw RequestError(409, "You have no active invitation for this verified address.")
        db.update("UPDATE accounts SET role = 'admin' WHERE id = ? AND role = 'player'", account.id)
        db.update("DELETE FROM admin_invitations WHERE email = ?", email)
      case "invite" =>
        val recipient = db.one("SELECT id,role FROM accounts WHERE email = ?", email)(row => row.getLong(1) -> row.getString(2))
        if recipient.exists(_._2 != "player") then throw RequestError(409, "This account already has elevated access.")
        if db.update("INSERT INTO admin_invitations (email,account_id,expires) VALUES (?,?,?) ON CONFLICT (email) DO NOTHING",
          email, recipient.map(row => Long.box(row._1)).orNull, at + InviteLifetime) == 0 then
          throw RequestError(409, "This address already has a pending invitation.")
      case "cancel" =>
        if db.update("DELETE FROM admin_invitations WHERE email = ?", email) == 0 then
          throw RequestError(409, "This invitation is no longer pending.")
      case "revoke" =>
        if db.update("UPDATE accounts SET role = 'player' WHERE email = ? AND role = 'admin'", email) == 0 then
          throw RequestError(409, "Only an active admin can be revoked.")
      case _ => throw RequestError(400, "Choose an admin access action.")
    record(action, account.id, email, at)
  }
