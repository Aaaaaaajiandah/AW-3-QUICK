package aw3

import java.text.Collator
import java.util.{Locale, UUID}
import ujson.{Arr, Null, Obj, Value}

final case class Player(accountId: Long, displayName: String, country: String, state: MatchState)
final case class Round(id: Long, map: String, revision: Long, phase: String, dayMs: Long, durationDays: Int,
    completedDays: Int, activeMs: Long, runningSince: Option[Long], nextOrderId: Long, players: Vector[Player],
    ruined: Set[String] = Set.empty, garrisons: Map[String, Int] = Map.empty, hyperloopEnabled: Boolean = false,
    shelterSeed: String = ""):
  def elapsed(at: Long): Long = math.min(activeMs + runningSince.fold(0L)(start => math.max(0L, at - start)), durationDays * dayMs)
  def day: Int = math.min(completedDays + 1, durationDays)
  def ownership: Map[String, Player] = players.iterator.flatMap(player =>
    player.state.territories.iterator.collect { case (id, territory) if territory.owned => id -> player }).toMap

final class Rounds(db: Database, game: Game, now: () => Long, defaultDayMs: Long, enableHyperloop: Boolean = false):
  db.schema("""
    CREATE TABLE IF NOT EXISTS rounds (id INTEGER PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS round_actions (
      id INTEGER PRIMARY KEY, round_id INTEGER NOT NULL REFERENCES rounds(id), action TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS round_requests (
      round_id INTEGER NOT NULL REFERENCES rounds(id), account_id INTEGER NOT NULL REFERENCES accounts(id),
      request_id TEXT NOT NULL, command TEXT NOT NULL, PRIMARY KEY (round_id, account_id, request_id)
    );
    CREATE TABLE IF NOT EXISTS round_treasury (
      id INTEGER PRIMARY KEY, round_id INTEGER NOT NULL REFERENCES rounds(id), account_id INTEGER NOT NULL REFERENCES accounts(id),
      event_key TEXT NOT NULL, day INTEGER NOT NULL, description TEXT NOT NULL, amount INTEGER NOT NULL, balance INTEGER NOT NULL,
      UNIQUE (round_id, account_id, event_key)
    );
    CREATE INDEX IF NOT EXISTS round_treasury_recent ON round_treasury (round_id, account_id, id DESC);
  """)

  db.transaction {
    if db.one("SELECT id FROM rounds LIMIT 1")(_.getLong(1)).isEmpty then createLobby()
    else
      val round = current()
      initializeTreasury(round, "Balance when ledger tracking began")
      if round.shelterSeed.isEmpty then save(round.copy(shelterSeed = UUID.randomUUID().toString))
  }

  private def initializeTreasury(round: Round, description: String): Unit =
    round.players.foreach { player =>
      val balance = player.state.treasury
      db.update("""INSERT INTO round_treasury (round_id,account_id,event_key,day,description,amount,balance)
        VALUES (?,?,'opening',?,?,?,?) ON CONFLICT (round_id,account_id,event_key) DO NOTHING""",
        round.id, player.accountId, round.day, description, balance, balance)
    }

  private def recordTreasury(roundId: Long, accountId: Long, key: String, day: Int,
      description: String, amount: Long, balance: Long): Unit =
    db.update("""INSERT INTO round_treasury (round_id,account_id,event_key,day,description,amount,balance)
      VALUES (?,?,?,?,?,?,?)""", roundId, accountId, key, day, description, amount, balance)

  private def treasuryHistory(roundId: Long, accountId: Long): Arr =
    Arr.from(db.rows("""SELECT day,description,amount,balance FROM round_treasury
      WHERE round_id = ? AND account_id = ? ORDER BY id DESC LIMIT 20""", roundId, accountId) { row =>
      Obj("day" -> row.getInt(1), "description" -> row.getString(2),
        "amount" -> jsonNumber(row.getLong(3)), "balance" -> jsonNumber(row.getLong(4)))
    })

  private def encode(round: Round): Obj = Obj(
    "id" -> jsonNumber(round.id), "map" -> round.map, "revision" -> jsonNumber(round.revision), "phase" -> round.phase, "dayMs" -> jsonNumber(round.dayMs),
    "durationDays" -> round.durationDays, "completedDays" -> round.completedDays, "activeMs" -> jsonNumber(round.activeMs),
    "runningSince" -> round.runningSince.fold[Value](Null)(jsonNumber), "nextOrderId" -> jsonNumber(round.nextOrderId),
    "ruined" -> Arr.from(round.ruined.toVector.sorted),
    "garrisons" -> Obj.from(round.garrisons.iterator.map((country, count) => country -> ujson.Num(count))),
    "hyperloopEnabled" -> round.hyperloopEnabled,
    "shelterSeed" -> round.shelterSeed,
    "players" -> Arr.from(round.players.map(player => Obj("accountId" -> jsonNumber(player.accountId),
      "displayName" -> player.displayName, "country" -> player.country, "match" -> MatchState.encode(player.state))))
  )

  private def createLobby(): Round =
    val round = Round(0, "world", 0, "lobby", defaultDayMs, 30, 0, 0, None, 1, Vector.empty,
      shelterSeed = UUID.randomUUID().toString)
    db.update("INSERT INTO rounds (state) VALUES (?)", ujson.write(encode(round)))
    round.copy(id = db.one("SELECT last_insert_rowid()")(_.getLong(1)).get)

  private def current(): Round =
    val (id, raw) = db.one("SELECT id,state FROM rounds ORDER BY id DESC LIMIT 1")(row => row.getLong(1) -> row.getString(2)).get
    val json = ujson.read(raw).obj
    val phase = json("phase").str
    val map = json.get("map").fold {
      if phase == "lobby" && db.one("SELECT 1 FROM reservations LIMIT 1")(_.getInt(1)).isEmpty then "world" else "asia-pacific"
    }(_.str)
    val players = json("players").arr.toVector.map { row =>
      Player(row("accountId").num.toLong, row("displayName").str, row("country").str, MatchState.decode(row("match"), map))
    }
    Round(id, map, json("revision").num.toLong, phase, json("dayMs").num.toLong, json("durationDays").num.toInt,
      json("completedDays").num.toInt, json("activeMs").num.toLong, json("runningSince").numOpt.map(_.toLong),
      json("nextOrderId").num.toLong, players, json.get("ruined").fold(Set.empty[String])(_.arr.iterator.map(_.str).toSet),
      json.get("garrisons").fold(Map.empty[String, Int])(_.obj.iterator.map((country, count) => country -> count.num.toInt).toMap),
      json.get("hyperloopEnabled").exists(_.bool), json.get("shelterSeed").fold("")(_.str))

  private def save(round: Round): Unit =
    db.update("UPDATE rounds SET state = ? WHERE id = ?", ujson.write(encode(round.copy(revision = round.revision + 1))), round.id)

  private def record(round: Round, action: String, actor: String, at: Long): Unit =
    db.update("INSERT INTO round_actions (round_id,action,actor,at) VALUES (?,?,?,?)", round.id, action, actor, at)

  private def ended(round: Round, at: Long): Round = round.copy(phase = "ended", runningSince = None, activeMs = round.elapsed(at),
    players = round.players.map(player => player.copy(state = player.state.copy(orders = Vector.empty))))

  def tick(at: Long = now()): Boolean =
    val due = db.one("""SELECT json_extract(state,'$.phase'), json_extract(state,'$.activeMs'), json_extract(state,'$.runningSince'),
      json_extract(state,'$.completedDays'), json_extract(state,'$.dayMs') FROM rounds ORDER BY id DESC LIMIT 1""") { row =>
      row.getString(1) == "running" && row.getLong(2) + math.max(0L, at - row.getLong(3)) >= (row.getLong(4) + 1) * row.getLong(5)
    }.contains(true)
    if !due then false
    else db.transaction {
      val round = current()
      val days = (round.elapsed(at) / round.dayMs).toInt
      if round.phase != "running" || days <= round.completedDays then false
      else
        val settled = (round.completedDays until days).foldLeft(round) { (state, _) =>
          val next = new DayOrders(state, game).resolve()
          val priorBalances = state.players.iterator.map(p => p.accountId -> p.state.treasury).toMap
          next.players.foreach { player =>
            val balance = player.state.treasury
            recordTreasury(round.id, player.accountId, s"income:${next.completedDays}", next.completedDays,
              "Daily income", balance - priorBalances(player.accountId), balance)
          }
          next
        }
        if days == settled.durationDays then
          save(ended(settled, at))
          record(settled, "time-limit", "Round clock", at)
        else save(settled)
        true
    }

  def reserve(account: Account, expected: Long, country: Option[String]): Unit = db.transaction {
    val round = current()
    if round.id != expected || round.phase != "lobby" then throw RequestError(409, "This lobby is closed to reservations.")
    country match
      case Some(id) =>
        if !game.data.hasCountry(round.map, id) then throw RequestError(400, "Choose a country on the current lobby map.")
        if db.one("SELECT account_id FROM reservations WHERE country = ?", id)(_.getLong(1)).exists(_ != account.id) then
          throw RequestError(409, "Another player has reserved this country.")
        db.update("""INSERT INTO reservations (country,account_id) VALUES (?,?)
          ON CONFLICT (account_id) DO UPDATE SET country = excluded.country""", id, account.id)
      case None => db.update("DELETE FROM reservations WHERE account_id = ?", account.id)
    save(round)
  }

  private def standings(round: Round): Arr =
    val collator = Collator.getInstance(Locale.ENGLISH)
    val scores = round.players.map(player => (player.displayName, player.state.territories.valuesIterator.count(_.owned), player.state.treasury))
      .sortWith { (a, b) =>
        if a._2 != b._2 then a._2 > b._2 else if a._3 != b._3 then a._3 > b._3 else collator.compare(a._1, b._1) < 0
      }
    var rank = 0
    Arr.from(scores.zipWithIndex.map { (score, index) =>
      if index == 0 || (scores(index - 1)._2, scores(index - 1)._3) != (score._2, score._3) then rank = index + 1
      Obj("rank" -> rank, "displayName" -> score._1, "countries" -> score._2, "treasury" -> jsonNumber(score._3))
    })

  def lobby(account: Account): Obj =
    val round = current()
    val visibility = new RoundVisibility(round, account.id, game.data)
    val seats = db.rows("""SELECT r.account_id,r.country,a.display_name FROM reservations r JOIN accounts a
      ON a.id = r.account_id ORDER BY r.country""")(row => (row.getLong(1), row.getString(2), row.getString(3)))
    val audit = if !account.canManage then Arr() else Arr.from(db.rows(
      "SELECT action,actor,at FROM round_actions WHERE round_id = ? ORDER BY id DESC LIMIT 30", round.id) { row =>
      Obj("action" -> row.getString(1), "actor" -> row.getString(2), "at" -> jsonNumber(row.getLong(3)))
    })
    Obj(
      "yourCountry" -> seats.find(_._1 == account.id).fold[Value](Null)(seat => ujson.Str(seat._2)),
      "reservations" -> Arr.from(seats.map((_, country, name) => Obj("country" -> country, "displayName" -> name))),
      "round" -> Obj(
        "id" -> jsonNumber(round.id), "map" -> round.map, "revision" -> jsonNumber(round.revision), "phase" -> round.phase,
        "day" -> round.day, "dayMs" -> jsonNumber(round.dayMs), "durationDays" -> round.durationDays, "activeMs" -> jsonNumber(round.elapsed(now())),
        "match" -> visibility.viewer.fold[Value](Null)(state => MatchState.encode(state.copy(events = state.events.take(30)))),
        "hyperloopEnabled" -> round.hyperloopEnabled,
        "income" -> visibility.viewer.fold[Value](Null) { state =>
          val (base, stations, payout) = game.income(state, round.hyperloopEnabled)
          Obj("base" -> jsonNumber(base), "activeStations" -> stations, "payout" -> jsonNumber(payout))
        },
        "airfields" -> Arr.from(round.players.map(_.country)),
        "ruined" -> Arr.from(round.ruined.toVector.sorted),
        "visibility" -> Obj("land" -> Arr.from(visibility.land.toVector.sorted), "sea" -> Arr.from(visibility.sea.toVector.sorted)),
        "countryContacts" -> visibility.countryContacts,
        "garrisons" -> visibility.garrisons,
        "seaContacts" -> MatchState.encodeFleet(visibility.seaContacts),
        "treasuryHistory" -> treasuryHistory(round.id, account.id),
        "owners" -> Obj.from(round.ownership.iterator.map((country, player) => country -> ujson.Str(player.displayName))),
        "standings" -> (if round.phase == "ended" then standings(round) else Arr()), "audit" -> audit
      )
    )

  private def checkRound(round: Round, expected: Long): Unit =
    if round.id != expected then throw RequestError(409, "This round has changed. Refresh and try again.")

  private def scoutedRivalArmies(round: Round, accountId: Long, country: String, army: String): Int =
    val visible = new RoundVisibility(round, accountId, game.data).land.contains(country)
    if !visible || !game.data.groundStats.contains(army) || round.ruined.contains(country) then 0
    else round.ownership.get(country).filter(_.accountId != accountId).fold(0)(_.state.territories(country).armies(army))

  def manage(account: Account, expected: Long, action: String, duration: Int, map: String): Unit =
    val at = now()
    tick(at)
    db.transaction {
      val role = db.one("SELECT role FROM accounts WHERE id = ?", account.id)(_.getString(1))
      if !role.exists(value => value == "owner" || value == "admin") then
        throw RequestError(403, "An owner or admin must manage this round.")
      val round = current()
      checkRound(round, expected)
      val updated = action match
        case "map" =>
          if round.phase != "lobby" then throw RequestError(409, "Choose a map while the lobby is open.")
          if db.rows("SELECT country FROM reservations")(_.getString(1)).exists(id => !game.data.hasCountry(map, id)) then
            throw RequestError(409, "Release reservations outside the new map before changing maps.")
          round.copy(map = map)
        case "start" =>
          if round.phase != "lobby" then throw RequestError(409, "Only an open lobby can start.")
          val players = db.rows("""SELECT a.id,a.display_name,r.country FROM reservations r JOIN accounts a
            ON a.id = r.account_id ORDER BY a.id""") { row =>
            val country = row.getString(3)
            Player(row.getLong(1), row.getString(2), country, game.start(country, round.map))
          }
          if players.isEmpty then throw RequestError(409, "Reserve at least one country before starting.")
          round.copy(phase = "running", dayMs = defaultDayMs, durationDays = duration, runningSince = Some(at), players = players,
            hyperloopEnabled = enableHyperloop)
        case "pause" =>
          if round.phase != "running" then throw RequestError(409, "Only a running round can pause.")
          round.copy(phase = "paused", activeMs = round.elapsed(at), runningSince = None)
        case "resume" =>
          if round.phase != "paused" then throw RequestError(409, "Only a paused round can resume.")
          round.copy(phase = "running", runningSince = Some(at))
        case "end" =>
          if round.phase != "paused" && round.phase != "running" then throw RequestError(409, "Only an active round can end.")
          if !account.fresh(at) then throw RequestError(403, "Request a fresh sign-in link before ending the round.")
          ended(round, at)
        case "new" =>
          if round.phase != "ended" then throw RequestError(409, "End the current round before opening a new lobby.")
          db.update("DELETE FROM reservations")
          createLobby()
        case _ => throw RequestError(400, "Choose a round control.")
      if updated != round then
        if action == "start" then initializeTreasury(updated, "Opening treasury")
        save(updated)
        record(updated, action, account.displayName, at)
    }

  def play(account: Account, expected: Long, requestId: String, command: Obj): Unit =
    tick()
    db.transaction {
      val round = current()
      checkRound(round, expected)
      val prior = db.one("SELECT command FROM round_requests WHERE round_id = ? AND account_id = ? AND request_id = ?",
        round.id, account.id, requestId)(_.getString(1))
      prior match
        case Some(raw) => if ujson.read(raw) != command then throw RequestError(409, "This request ID already belongs to another action.")
        case None =>
          if round.phase != "running" then throw RequestError(409, "Orders and purchases require a running round.")
          val player = round.players.find(_.accountId == account.id).getOrElse(throw RequestError(403, "You need a starting country to play this round."))
          val (state, nextOrder) = command("type").str match
            case "purchase" =>
              val item = command("item").str
              val (purchased, placement) =
                if Game.inventoryItems.contains(item) then (game.purchaseInventory(player.state, item), "Inventory")
                else
                  val country = command("country").str
                  if item == "railgun" && command.obj.get("mount").exists(_.str == "battleship") then
                    (game.mountRailgun(player.state, country), game.data.zone(country))
                  else (game.purchase(player.state, country, item, round.players.exists(_.country == country), round.hyperloopEnabled),
                    game.data.label(country))
              val description = s"${game.data.catalog(item).name} · $placement"
              recordTreasury(round.id, account.id, s"purchase:$requestId", round.day, description,
                purchased.treasury - player.state.treasury, purchased.treasury)
              (purchased, round.nextOrderId)
            case "cancel" => (game.cancel(player.state, command("order").num.toLong), round.nextOrderId)
            case "redeploy" =>
              val country = command("country").str
              if round.ruined.contains(country) then throw RequestError(409, "Choose an intact country you control.")
              (game.redeploy(player.state, country, command("army").str, command("count").num.toInt), round.nextOrderId)
            case "strike" =>
              val target = command("to").str
              if round.ruined.contains(target) || !round.ownership.get(target).exists(_.accountId != account.id) then
                throw RequestError(409, "Choose an intact country held by another player.")
              (game.queueStrike(player.state, round.nextOrderId, target), round.nextOrderId + 1)
            case "icbm" =>
              val target = command("to").str
              val army = command("army").str
              if scoutedRivalArmies(round, account.id, target, army) == 0 then throw RequestError(409, "Choose a scouted rival ground stack.")
              (game.queueIcbm(player.state, round.nextOrderId, target, army), round.nextOrderId + 1)
            case "railgun" =>
              val army = command("army").str
              val target = command("to").str
              val targets = scoutedRivalArmies(round, account.id, target, army)
              if targets == 0 then throw RequestError(409, "Choose a scouted rival ground stack.")
              val mount = if command("mount").str == "battleship" then Game.RailgunBattleship else "railgun"
              val order = Order(round.nextOrderId, command("from").str, target, mount, "railgun", Some(army), command("count").num.toInt)
              (game.queueRailgun(player.state, order, targets), round.nextOrderId + 1)
            case action @ ("move" | "attack" | "defend" | "support" | "sail" | "engage") =>
              val origin = command("from").str
              val destination = if action == "defend" || action == "engage" then origin else command("to").str
              val rival = round.ownership.get(destination).exists(_.accountId != account.id)
              if (action == "move" || action == "attack" || action == "support") && round.ruined.contains(destination) then
                throw RequestError(409, "This country is ruined.")
              if action == "move" && rival then throw RequestError(409, "A rival controls that country. Choose Attack to contest it.")
              if action == "attack" && !rival then throw RequestError(409, "Choose a country held by a rival to attack.")
              if action == "support" && player.state.territories.get(destination).exists(_.owned) then
                throw RequestError(409, "Choose a country outside your control for support.")
              val order = Order(round.nextOrderId, origin, destination, command("army").str, action)
              val updated =
                if game.data.shipStats.contains(order.army) then
                  if action == "engage" && !new RoundVisibility(round, account.id, game.data).seaContacts.contains(origin) then
                    throw RequestError(409, "There is no visible opposing ship in this sea zone.")
                  game.queueFleet(player.state, order)
                else game.queue(player.state, order)
              (updated, round.nextOrderId + 1)
          db.update("INSERT INTO round_requests (round_id,account_id,request_id,command) VALUES (?,?,?,?)",
            round.id, account.id, requestId, ujson.write(command))
          save(round.copy(nextOrderId = nextOrder, players = round.players.map(p => if p.accountId == account.id then p.copy(state = state) else p)))
    }
