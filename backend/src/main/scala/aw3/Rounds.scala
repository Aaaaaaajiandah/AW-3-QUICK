package aw3

import java.text.Collator
import java.util.{Locale, UUID}
import ujson.{Arr, Null, Obj, Value}

final case class Player(accountId: Long, displayName: String, country: String, state: MatchState,
    resolutionAudio: ResolutionAudio = ResolutionAudio(), battleSites: Vector[BattleSite] = Vector.empty)
final case class Round(id: Long, map: String, revision: Long, phase: String, dayMs: Long, durationDays: Int,
    completedDays: Int, activeMs: Long, runningSince: Option[Long], nextOrderId: Long, players: Vector[Player],
    ruined: Set[String] = Set.empty, garrisons: Map[String, Int] = Map.empty, hyperloopEnabled: Boolean = false,
    shelterSeed: String = "", unoccupiedInstallations: Map[String, Installations] = Map.empty,
    cannons: Vector[OrbitalCannon] = Vector.empty, interceptions: Vector[OrbitalInterception] = Vector.empty,
    losses: Map[String, CountryLoss] = Map.empty, movements: Vector[Movement] = Vector.empty,
    scenes: Vector[SceneCue] = Vector.empty):
  def elapsed(at: Long): Long = math.min(activeMs + runningSince.fold(0L)(start => math.max(0L, at - start)), durationDays * dayMs)
  def day: Int = math.min(completedDays + 1, durationDays)
  def ownership: Map[String, Player] = players.iterator.flatMap(player =>
    player.state.territories.iterator.collect { case (id, territory) if territory.occupied => id -> player }).toMap
  def recordScene(scene: SceneCue): Round = copy(scenes = (scenes :+ scene).takeRight(40))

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
      val updated = restoreOccupation(round)
      val seeded = if updated.shelterSeed.isEmpty then updated.copy(shelterSeed = UUID.randomUUID().toString) else updated
      if seeded != round then save(seeded)
  }

  private def restoreOccupation(round: Round): Round =
    var abandoned = round.unoccupiedInstallations
    var garrisons = round.garrisons
    val players = round.players.map { player =>
      val territories = player.state.territories.map { (id, territory) =>
        if territory.owned && !territory.occupied then
          if territory.installations.nonEmpty then abandoned = abandoned.updated(id, territory.installations)
          garrisons = garrisons.updated(id, 0)
          id -> Territory(false, 0, 0, false)
        else id -> territory
      }
      player.copy(state = player.state.copy(territories = territories))
    }
    round.copy(players = players, garrisons = garrisons, unoccupiedInstallations = abandoned)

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
    "unoccupiedInstallations" -> Obj.from(round.unoccupiedInstallations.iterator.map((country, assets) => country -> assets.encode)),
    "hyperloopEnabled" -> round.hyperloopEnabled,
    "shelterSeed" -> round.shelterSeed,
    "cannons" -> Arr.from(round.cannons.map(_.encode)), "interceptions" -> Arr.from(round.interceptions.map(_.encode)),
    "losses" -> Obj.from(round.losses.iterator.map((country, loss) => country -> loss.encode)),
    "movements" -> Arr.from(round.movements.map(_.encode)), "scenes" -> Arr.from(round.scenes.map(_.encode)),
    "players" -> Arr.from(round.players.map(player => Obj("accountId" -> jsonNumber(player.accountId),
      "displayName" -> player.displayName, "country" -> player.country, "match" -> MatchState.encode(player.state),
      "resolutionAudio" -> player.resolutionAudio.encode, "battleSites" -> Arr.from(player.battleSites.map(_.encode)))))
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
      Player(row("accountId").num.toLong, row("displayName").str, row("country").str, MatchState.decode(row("match"), map),
        row.obj.get("resolutionAudio").fold(ResolutionAudio())(ResolutionAudio.decode),
        row.obj.get("battleSites").toVector.flatMap(_.arr.map(BattleSite.decode)))
    }
    val installations = json.get("unoccupiedInstallations").toVector.flatMap(_.obj.iterator.map { (country, assets) =>
      country -> Installations.decode(assets)
    }).toMap
    Round(id, map, json("revision").num.toLong, phase, json("dayMs").num.toLong, json("durationDays").num.toInt,
      json("completedDays").num.toInt, json("activeMs").num.toLong, json("runningSince").numOpt.map(_.toLong),
      json("nextOrderId").num.toLong, players, json.get("ruined").fold(Set.empty[String])(_.arr.iterator.map(_.str).toSet),
      json.get("garrisons").fold(Map.empty[String, Int])(_.obj.iterator.map((country, count) => country -> count.num.toInt).toMap),
      json.get("hyperloopEnabled").exists(_.bool), json.get("shelterSeed").fold("")(_.str), installations,
      json.get("cannons").toVector.flatMap(_.arr.map(OrbitalCannon.decode)),
      json.get("interceptions").toVector.flatMap(_.arr.map(OrbitalInterception.decode)),
      json.get("losses").fold(Map.empty[String, CountryLoss])(_.obj.iterator.map((country, loss) => country -> CountryLoss.decode(loss)).toMap),
      json.get("movements").toVector.flatMap(_.arr.map(Movement.decode)), json.get("scenes").toVector.flatMap(_.arr.map(SceneCue.decode)))

  private def save(round: Round): Unit =
    db.update("UPDATE rounds SET state = ? WHERE id = ?", ujson.write(encode(round.copy(revision = round.revision + 1))), round.id)

  private def record(round: Round, action: String, actor: String, at: Long): Unit =
    db.update("INSERT INTO round_actions (round_id,action,actor,at) VALUES (?,?,?,?)", round.id, action, actor, at)

  private def ended(round: Round, at: Long): Round = round.copy(phase = "ended", runningSince = None, activeMs = round.elapsed(at),
    cannons = round.cannons.map(_.copy(salvo = None)), interceptions = Vector.empty,
    players = round.players.map(player => player.copy(state = player.state.copy(orders = Vector.empty,
      commander = player.state.commander.map(_.copy(automatic = false))))))

  def tick(at: Long = now()): Boolean = db.locked {
    val due = db.one("""SELECT json_extract(state,'$.phase'), json_extract(state,'$.activeMs'), json_extract(state,'$.runningSince'),
      json_extract(state,'$.completedDays'), json_extract(state,'$.dayMs'),
      (SELECT min(json_extract(value,'$.salvo.dueAt')) FROM json_each(state,'$.cannons'))
      FROM rounds ORDER BY id DESC LIMIT 1""") { row =>
      val elapsed = row.getLong(2) + math.max(0L, at - row.getLong(3))
      val impactAt = row.getLong(6)
      row.getString(1) == "running" && (elapsed >= (row.getLong(4) + 1) * row.getLong(5) || (impactAt > 0 && impactAt < elapsed))
    }.contains(true)
    if !due then false
    else db.transaction {
      val round = current()
      save(finishAtLimit(resolveThrough(round, round.elapsed(at)), at))
      true
    }
  }

  private def resolveThrough(round: Round, elapsed: Long): Round =
    // Apply overdue impacts before a later day pays income.
    @scala.annotation.tailrec
    def settle(state: Round): Round =
      val nextDay = (state.completedDays + 1L) * state.dayMs
      val nextImpact = state.cannons.flatMap(_.salvo.map(_.dueAt)).minOption.getOrElse(Long.MaxValue)
      if nextDay <= elapsed && nextDay <= nextImpact then settle(completeDay(state))
      // A reply at the exact deadline wins. Commit only after that instant.
      else if nextImpact < elapsed then settle(Orbital.resolve(state, nextImpact, game.data))
      else state
    settle(round).copy(interceptions = round.interceptions.filter(_.expiresAt > elapsed))

  private def finishAtLimit(round: Round, at: Long): Round =
    if round.completedDays == round.durationDays then
      record(round, "time-limit", "Round clock", at)
      ended(round, at)
    else round

  private def completeDay(round: Round): Round =
    val scheduled = runCommanders(round)
    val next = new DayOrders(scheduled, game).resolve()
    val priorBalances = scheduled.players.iterator.map(p => p.accountId -> p.state.treasury).toMap
    next.players.foreach { player =>
      val balance = player.state.treasury
      recordTreasury(round.id, player.accountId, s"income:${next.completedDays}", next.completedDays,
        "Daily income", balance - priorBalances(player.accountId), balance)
    }
    next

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
    val scores = round.players.map(player => (player.displayName, player.state.territories.valuesIterator.count(_.occupied), player.state.treasury))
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
    val player = round.players.find(_.accountId == account.id)
    val elapsed = round.elapsed(now())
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
        "gameVersion" -> game.data.gameVersion,
        "playerCount" -> (if round.phase == "lobby" then seats.size else round.players.size),
        "availableSeats" -> (if round.phase == "lobby" then game.data.maps(round.map).size - seats.size else 0),
        "day" -> round.day, "dayMs" -> jsonNumber(round.dayMs), "durationDays" -> round.durationDays, "activeMs" -> jsonNumber(elapsed),
        "completedDays" -> round.completedDays,
        "resolutionAudio" -> player.fold(ResolutionAudio())(_.resolutionAudio).encode,
        "battleSites" -> Arr.from(player.toVector.flatMap(_.battleSites).map(_.encode)),
        "movements" -> Arr.from(round.movements.filter(move => move.owner == account.id ||
          (!move.naval && !game.data.airSupport.contains(move.unit) &&
            visibility.land(move.from) && visibility.land(move.to))).take(80).map(_.view(account.id))),
        "scenes" -> Arr.from(round.scenes.filter(_.recipients(account.id)).map(_.view(account.id))),
        "orbital" -> Orbital.view(round, account.id, visibility.land, elapsed),
        "revivals" -> CountryRevive.view(round, account.id, game.data.catalog("revive").price),
        "match" -> visibility.viewer.fold[Value](Null)(state => MatchState.encode(state.copy(events = state.events.take(30)))),
        "hyperloopEnabled" -> round.hyperloopEnabled,
        "income" -> visibility.viewer.fold[Value](Null) { state =>
          val (base, stations, payout) = game.income(state, round.hyperloopEnabled)
          Obj("base" -> jsonNumber(base), "activeStations" -> stations, "payout" -> jsonNumber(payout))
        },
        "airfields" -> Arr.from(round.players.map(_.country)),
        "commanderProposals" -> Arr.from(visibility.viewer.toVector.filter(state => state.commander.nonEmpty && round.phase == "running")
          .flatMap(state => Commander.proposals(round, state, game).take(3).map(_.encode))),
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

  private def queueOrder(round: Round, player: Player, order: Order): MatchState =
    val controller = round.ownership.get(order.to)
    val rival = controller.exists(_.accountId != player.accountId)
    val contests = order.action == "attack" || order.action == "raid"
    if (order.action == "move" || contests || order.action == "support") && round.ruined.contains(order.to) then
      throw RequestError(409, "This country is ruined.")
    if order.action == "move" && rival then throw RequestError(409, "A rival controls that country. Choose Occupy or Attack only.")
    if order.action == "attack" && !rival then throw RequestError(409, "Choose a country held by a rival to occupy.")
    if order.action == "raid" && !rival && (controller.nonEmpty || round.garrisons.getOrElse(order.to, game.data.neutralGarrison) == 0) then
      throw RequestError(409, "Choose a rival country or a neutral garrison to attack.")
    if order.action == "support" && player.state.territories.get(order.to).exists(_.occupied) then
      throw RequestError(409, "Choose a country outside your control for support.")
    if game.data.shipStats.contains(order.army) then
      if order.action == "engage" && !new RoundVisibility(round, player.accountId, game.data).seaContacts.contains(order.from) then
        throw RequestError(409, "There is no visible opposing ship in this sea zone.")
      game.queueFleet(player.state, order)
    else game.queue(player.state, order)

  private def commanderState(state: MatchState): CommanderState =
    state.commander.getOrElse(throw RequestError(409, "Unlock the auto-commander in the Rich shop first."))

  private def applyProposal(round: Round, player: Player, proposal: CommanderProposal, automatic: Boolean,
      eventKey: String): (MatchState, Long) =
    val commander = commanderState(player.state)
    val (updated, nextOrder) = if proposal.action == "purchase" then
      val purchased = game.purchase(player.state, proposal.from, proposal.kind)
      val description = s"${game.data.unitName(proposal.kind)} · ${game.data.label(proposal.from)} · Auto-commander"
      recordTreasury(round.id, player.accountId, eventKey, round.day, description,
        purchased.treasury - player.state.treasury, purchased.treasury)
      (purchased, round.nextOrderId)
    else
      val order = Order(round.nextOrderId, proposal.from, proposal.to, proposal.kind, proposal.action)
      (queueOrder(round, player, order), round.nextOrderId + 1)
    (updated.copy(commander = Some(commander.record(round.day, automatic, proposal.description))), nextOrder)

  private def runCommanders(round: Round): Round =
    var scheduled = round
    for player <- round.players; settings <- player.state.commander if settings.automatic do
      var remaining = settings.budget
      var index = 0
      var active = true
      while active && index < settings.actions do
        val currentPlayer = scheduled.players.find(_.accountId == player.accountId).get
        Commander.proposals(scheduled, currentPlayer.state, game).find(_.cost <= remaining) match
          case None => active = false
          case Some(proposal) =>
            val (updated, nextOrder) = applyProposal(scheduled, currentPlayer, proposal, true,
              s"commander:${round.day}:$index")
            scheduled = scheduled.copy(nextOrderId = nextOrder,
              players = scheduled.players.map(p => if p.accountId == player.accountId then p.copy(state = updated) else p))
            remaining -= proposal.cost
            index += 1
    scheduled

  private def requireManager(account: Account): Unit =
    val role = db.one("SELECT role FROM accounts WHERE id = ?", account.id)(_.getString(1))
    if !role.exists(value => value == "owner" || value == "admin") then
      throw RequestError(403, "An owner or admin must manage this round.")

  private def requireFreshEnd(account: Account, at: Long): Unit =
    if !account.fresh(at) then throw RequestError(403, if account.isLocalAdmin then "Sign in again before ending the round."
      else "Request a fresh sign-in link before ending the round.")

  def advanceDays(account: Account, expected: Long, days: Int, requestId: String): Unit = db.transaction {
    val at = now()
    requireManager(account)
    val round = current()
    checkRound(round, expected)
    if registerRequest(round.id, account.id, requestId, Obj("type" -> "skip-days", "days" -> days)) then
      if round.phase != "running" && round.phase != "paused" then throw RequestError(409, "Skip days during an active round.")
      if days < 1 || days > 365 then throw RequestError(400, "Enter a number of days from 1 to 365.")
      val limit = round.durationDays * round.dayMs
      val elapsed = math.min(limit, round.elapsed(at) + days * round.dayMs)
      if elapsed == limit then requireFreshEnd(account, at)
      val advanced = round.copy(activeMs = elapsed, runningSince = round.runningSince.map(_ => at))
      val settled = resolveThrough(advanced, elapsed)
      record(settled, "skip-days", account.displayName, at)
      save(finishAtLimit(settled, at))
  }

  def manage(account: Account, expected: Long, action: String, duration: Int, map: String): Unit =
    val at = now()
    tick(at)
    db.transaction {
      requireManager(account)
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
          requireFreshEnd(account, at)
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

  private def registerRequest(roundId: Long, accountId: Long, requestId: String, command: Obj): Boolean =
    val prior = db.one("SELECT command FROM round_requests WHERE round_id = ? AND account_id = ? AND request_id = ?",
      roundId, accountId, requestId)(_.getString(1))
    prior match
      case Some(raw) =>
        if ujson.read(raw) != command then throw RequestError(409, "This request ID already belongs to another action.")
        false
      case None =>
        db.update("INSERT INTO round_requests (round_id,account_id,request_id,command) VALUES (?,?,?,?)",
          roundId, accountId, requestId, ujson.write(command))
        true

  def play(account: Account, expected: Long, requestId: String, command: Obj, onTick: () => Unit = () => ()): Unit = db.locked {
    val at = now()
    if tick(at) then onTick()
    db.transaction {
      val round = current()
      checkRound(round, expected)
      if registerRequest(round.id, account.id, requestId, command) then
        val actionType = command("type").str
        if round.phase != "running" && !(round.phase == "paused" && actionType == "commander-stop") then
          throw RequestError(409, "Orders and purchases require a running round.")
        val player = round.players.find(_.accountId == account.id).getOrElse(throw RequestError(403, "You need a starting country to play this round."))
        val updated = actionType match
          case "purchase" if command("item").str == "orbital" =>
            val next = Orbital.purchase(round, player, command("country").str, round.elapsed(at), game)
            recordSpecialPurchase(round, player, next, requestId, "orbital")
            next
          case "orbital-intercept" =>
            val next = Orbital.intercept(round, player, command("salvo").num.toLong, round.elapsed(at), game)
            recordSpecialPurchase(round, player, next, requestId, "interceptor")
            next
          case "purchase" if command("item").str == "revive" =>
            val country = command("country").str
            val next = CountryRevive.purchase(round, player, country, command("loss").num.toLong, game)
            recordSpecialPurchase(round, player, next, requestId, "revive", Some(country))
            next
          case "orbital-launch" =>
            Orbital.launch(round, player, command("cannon").num.toLong, command("targets").arr.toVector.map(_.str), round.elapsed(at), game.data)
          case _ => playStandard(round, player, requestId, command)
        save(updated)
    }
  }

  private def recordSpecialPurchase(round: Round, player: Player, updated: Round, requestId: String, item: String,
      country: Option[String] = None): Unit =
    val balance = updated.players.find(_.accountId == player.accountId).get.state.treasury
    val description = game.data.catalog(item).name + country.fold("")(id => s" · ${game.data.label(id)}")
    recordTreasury(round.id, player.accountId, s"purchase:$requestId", round.day, description,
      balance - player.state.treasury, balance)

  private def playStandard(round: Round, player: Player, requestId: String, command: Obj): Round =
    val accountId = player.accountId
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
        recordTreasury(round.id, accountId, s"purchase:$requestId", round.day, description,
          purchased.treasury - player.state.treasury, purchased.treasury)
        (purchased, round.nextOrderId)
      case "cancel" => (game.cancel(player.state, command("order").num.toLong), round.nextOrderId)
      case "redeploy" =>
        val country = command("country").str
        if round.ruined.contains(country) then throw RequestError(409, "Choose an intact country you control.")
        (game.redeploy(player.state, country, command("army").str, command("count").num.toInt), round.nextOrderId)
      case "commander-settings" =>
        val settings = commanderState(player.state)
        val budget = command("budget").num.toLong
        val actions = command("actions").num.toInt
        if budget < 0 || actions < 1 || actions > Commander.maxActions then throw RequestError(400, "Choose a valid budget and daily action limit.")
        (player.state.copy(commander = Some(settings.copy(automatic = true, budget = budget, actions = actions))), round.nextOrderId)
      case "commander-stop" =>
        val settings = commanderState(player.state)
        (player.state.copy(commander = Some(settings.copy(automatic = false))), round.nextOrderId)
      case "commander-accept" =>
        commanderState(player.state)
        val proposal = Commander.proposals(round, player.state, game).take(3).find(_.id == command("proposal").str)
          .getOrElse(throw RequestError(409, "This proposal is no longer available. Review the updated suggestions."))
        applyProposal(round, player, proposal, false, s"purchase:$requestId")
      case "strike" =>
        val target = command("to").str
        if round.ruined.contains(target) || !round.ownership.get(target).exists(_.accountId != accountId) then
          throw RequestError(409, "Choose an intact country held by another player.")
        (game.queueStrike(player.state, round.nextOrderId, target), round.nextOrderId + 1)
      case "icbm" =>
        val target = command("to").str
        val army = command("army").str
        if scoutedRivalArmies(round, accountId, target, army) == 0 then throw RequestError(409, "Choose a scouted rival ground stack.")
        (game.queueIcbm(player.state, round.nextOrderId, target, army), round.nextOrderId + 1)
      case "railgun" =>
        val army = command("army").str
        val target = command("to").str
        val targets = scoutedRivalArmies(round, accountId, target, army)
        if targets == 0 then throw RequestError(409, "Choose a scouted rival ground stack.")
        val mount = if command("mount").str == "battleship" then Game.RailgunBattleship else "railgun"
        val order = Order(round.nextOrderId, command("from").str, target, mount, "railgun", Some(army), command("count").num.toInt)
        (game.queueRailgun(player.state, order, targets), round.nextOrderId + 1)
      case action @ ("move" | "attack" | "raid" | "defend" | "support" | "sail" | "engage") =>
        val origin = command("from").str
        val destination = if action == "defend" || action == "engage" then origin else command("to").str
        val order = Order(round.nextOrderId, origin, destination, command("army").str, action)
        (queueOrder(round, player, order), round.nextOrderId + 1)
    round.copy(nextOrderId = nextOrder, players = round.players.map(p => if p.accountId == accountId then p.copy(state = state) else p))
