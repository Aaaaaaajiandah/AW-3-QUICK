package aw3

import ujson.{Arr, Null, Obj, Value}

private[aw3] final case class OrbitalTarget(country: String, defender: Long):
  def encode: Obj = Obj("country" -> country, "defender" -> jsonNumber(defender))

private[aw3] final case class OrbitalSalvo(id: Long, dueAt: Long, targets: Vector[OrbitalTarget]):
  def encode: Obj = Obj("id" -> jsonNumber(id), "dueAt" -> jsonNumber(dueAt), "targets" -> Arr.from(targets.map(_.encode)))

final case class OrbitalCannon(id: Long, owner: Long, base: String, readyAt: Long, stored: Int = 0,
    hasFired: Boolean = false, salvo: Option[OrbitalSalvo] = None):
  def affected: Set[Long] = salvo.toVector.flatMap(_.targets.map(_.defender)).toSet + owner

  def charges(elapsed: Long, dayMs: Long): Int =
    if salvo.nonEmpty || elapsed < readyAt then 0
    else math.min(Orbital.capacity.toLong, stored + 1L + (elapsed - readyAt) / dayMs).toInt

  def phase(elapsed: Long): String =
    if salvo.nonEmpty then "resolving"
    else if elapsed >= readyAt then "charged"
    else if hasFired then "reloading"
    else "charging"

  def encode: Obj = Obj("id" -> jsonNumber(id), "owner" -> jsonNumber(owner), "base" -> base,
    "readyAt" -> jsonNumber(readyAt), "stored" -> stored, "hasFired" -> hasFired, "salvo" -> salvo.fold[Value](Null)(_.encode))

object OrbitalCannon:
  def decode(row: Value): OrbitalCannon =
    val salvo = Option.when(row("salvo") != Null)(row("salvo")).map { shot =>
      OrbitalSalvo(shot("id").num.toLong, shot("dueAt").num.toLong, shot("targets").arr.toVector.map { target =>
        OrbitalTarget(target("country").str, target("defender").num.toLong)
      })
    }
    OrbitalCannon(row("id").num.toLong, row("owner").num.toLong, row("base").str, row("readyAt").num.toLong,
      row("stored").num.toInt, row("hasFired").bool, salvo)

final case class OrbitalInterception(base: String, expiresAt: Long, viewers: Set[Long]):
  def encode: Obj = Obj("base" -> base, "expiresAt" -> jsonNumber(expiresAt), "viewers" -> Arr.from(viewers.map(jsonNumber)))

object OrbitalInterception:
  def decode(value: Value): OrbitalInterception = OrbitalInterception(value("base").str, value("expiresAt").num.toLong,
    value("viewers").arr.iterator.map(_.num.toLong).toSet)

private[aw3] object Orbital:
  val capacity = 2
  private val chargeDays = 2

  private def report(round: Round, recipients: Set[Long], title: String, detail: String): Round =
    val event = GameEvent(round.day, title, detail)
    round.copy(players = round.players.map(player =>
      if recipients(player.accountId) then player.copy(state = player.state.copy(events = event +: player.state.events)) else player))

  private def spend(round: Round, player: Player, game: Game, item: String, detail: String): Round =
    val purchased = game.completePurchase(player.state, game.data.catalog(item), detail)
    round.copy(players = round.players.map(p => if p.accountId == player.accountId then p.copy(state = purchased) else p))

  def purchase(round: Round, player: Player, base: String, elapsed: Long, game: Game): Round =
    if !player.state.territories.get(base).exists(_.occupied) then throw RequestError(409, "Select a country you control.")
    if round.cannons.exists(_.base == base) then throw RequestError(409, "This country already hosts an orbital cannon.")
    val readyAt = elapsed + chargeDays * round.dayMs
    if readyAt + responseMs(round) >= round.durationDays * round.dayMs then
      throw RequestError(409, "There is too little time left to charge a new cannon and open a response window.")
    val cannon = OrbitalCannon(round.nextOrderId, player.accountId, base, readyAt)
    spend(round, player, game, "orbital", s"Charging above ${game.data.label(base)}.")
      .copy(cannons = round.cannons :+ cannon, nextOrderId = round.nextOrderId + 1)

  private def responseMs(round: Round): Long = math.max(1000L, round.dayMs / 4)

  def launch(round: Round, player: Player, cannonId: Long, targets: Vector[String], elapsed: Long, data: GameData): Round =
    val cannon = round.cannons.find(c => c.id == cannonId && c.owner == player.accountId)
      .getOrElse(throw RequestError(409, "Choose one of your active orbital cannons."))
    val charges = cannon.charges(elapsed, round.dayMs)
    if charges == 0 then throw RequestError(409, "The cannon is still charging, resolving or reloading.")
    if targets.isEmpty || targets.distinct.size != targets.size || targets.size > charges then
      throw RequestError(400, "Choose distinct countries within the number of available charges.")
    val controllers = round.ownership
    val locked = targets.map { country =>
      val defender = controllers.get(country).filterNot(_.accountId == cannon.owner)
        .getOrElse(throw RequestError(409, "Choose a country controlled by another player."))
      OrbitalTarget(country, defender.accountId)
    }
    val dueAt = elapsed + responseMs(round)
    if dueAt >= round.durationDays * round.dayMs then throw RequestError(409, "The round ends before a response window can close.")
    val salvo = OrbitalSalvo(round.nextOrderId, dueAt, locked)
    val firing = cannon.copy(stored = charges - locked.size, hasFired = true, salvo = Some(salvo))
    val updated = round.copy(cannons = round.cannons.map(c => if c.id == cannonId then firing else c), nextOrderId = round.nextOrderId + 1)
    val label = targets.map(data.label).mkString(", ")
    report(updated, Set(cannon.owner), "Orbital response window opened", label)

  def intercept(round: Round, player: Player, salvoId: Long, elapsed: Long, game: Game): Round =
    val (cannon, salvo) = round.cannons.iterator.flatMap(c => c.salvo.map(c -> _)).find(_._2.id == salvoId)
      .getOrElse(throw RequestError(409, "This orbital response window is closed."))
    if elapsed > salvo.dueAt then throw RequestError(409, "This orbital response window is closed.")
    if !salvo.targets.exists(target => target.defender == player.accountId && player.state.territories.get(target.country).exists(_.occupied)) then
      throw RequestError(409, "Only a defender with a country in this salvo can activate an interceptor.")
    val label = game.data.label(cannon.base)
    val participants = cannon.affected
    val marker = OrbitalInterception(cannon.base, elapsed + responseMs(round), participants)
    val paid = spend(round, player, game, "interceptor", s"Intercepted the cannon above $label.")
    val updated = paid.copy(cannons = round.cannons.filterNot(_.id == cannon.id),
      interceptions = round.interceptions.filter(shot => shot.expiresAt > elapsed && shot.base != cannon.base) :+ marker)
    val owners = round.ownership
    val protectedCountries = salvo.targets.filter(target => owners.get(target.country).exists(_.accountId == target.defender))
      .groupMap(_.defender)(_.country)
    report(updated, participants, "Orbital cannon intercepted", s"The cannon above $label and all its pending strikes were removed.")
      .recordScene(SceneCue(s"intercept-${salvo.id}", "intercept", cannon.base, participants, protectedCountries))

  def baseLostDetail(cannon: OrbitalCannon, data: GameData): String =
    s"The base at ${data.label(cannon.base)} was lost. Any pending strikes were canceled."

  private def checkBases(round: Round, data: GameData): Round =
    if round.cannons.isEmpty then round
    else
      val owners = round.ownership
      val (active, lost) = round.cannons.partition(cannon => owners.get(cannon.base).exists(_.accountId == cannon.owner))
      lost.foldLeft(round.copy(cannons = active)) { (updated, cannon) =>
        report(updated, cannon.affected, "Orbital cannon lost", baseLostDetail(cannon, data))
      }

  def resolve(round: Round, dueAt: Long, data: GameData): Round =
    val due = round.cannons.flatMap(_.salvo).filter(_.dueAt == dueAt).sortBy(_.id)
    due.foldLeft(round) { (updated, shot) =>
      updated.cannons.find(_.salvo.contains(shot)).fold(updated) { cannon =>
        val reloading = cannon.copy(salvo = None, readyAt = dueAt + round.dayMs)
        val started = updated.copy(cannons = updated.cannons.map(c => if c.id == cannon.id then reloading else c))
        val struck = shot.targets.foldLeft(started)((state, target) => impact(state, target, cannon.owner, shot.id, data))
        checkBases(struck, data)
      }
    }

  private def impact(round: Round, target: OrbitalTarget, attacker: Long, salvoId: Long, data: GameData): Round =
    val country = target.country
    val label = data.label(country)
    round.ownership.get(country).filter(_.accountId == target.defender) match
      case None => report(round, Set(attacker, target.defender), s"Orbital strike on $label canceled", "The country changed control during the response window.")
      case Some(defender) =>
        val cleared = defender.state.copy(
          territories = defender.state.territories.updated(country, Territory(false, 0, 0, false)),
          orders = defender.state.orders.filter(order => order.from != country || data.shipStats.contains(order.army)))
        val updated = round.copy(ruined = round.ruined + country, garrisons = round.garrisons - country,
          unoccupiedInstallations = round.unoccupiedInstallations - country,
          losses = round.losses.updated(country, CountryLoss(salvoId, defender.accountId, defender.state.treasury)),
          players = round.players.map(p => if p.accountId == defender.accountId then p.copy(state = cleared) else p))
        report(updated, Set(attacker, target.defender), s"$label ruined", "Orbital Strike Cannon III destroyed the stationed units, shelter and other structures.")
          .recordScene(SceneCue(s"strike-$salvoId-$country", "strike", country, Set(attacker, target.defender)))

  def view(round: Round, account: Long, land: Set[String], elapsed: Long): Obj =
    val owned = round.players.find(_.accountId == account).map(_.state.territories)
    val contacts = round.cannons.filter { c =>
      c.owner == account || land(c.base) || c.salvo.exists(_.targets.exists(_.defender == account))
    }.map(c => Obj("base" -> c.base, "yours" -> (c.owner == account)))
    val cannons = round.cannons.filter(_.owner == account).map { c =>
      val charges = c.charges(elapsed, round.dayMs)
      Obj("id" -> jsonNumber(c.id), "base" -> c.base, "phase" -> c.phase(elapsed), "charges" -> charges,
        "readyAt" -> jsonNumber(c.readyAt), "chargesOnReady" -> (c.stored + 1),
        "dueAt" -> c.salvo.fold[Value](Null)(s => jsonNumber(s.dueAt)),
        "targets" -> Arr.from(c.salvo.toVector.flatMap(_.targets.map(_.country))))
    }
    val warnings = round.cannons.flatMap(c => c.salvo.flatMap { s =>
      val targets = s.targets.filter(_.defender == account).map(_.country)
      Option.when(targets.nonEmpty)(Obj("id" -> jsonNumber(s.id), "base" -> c.base, "dueAt" -> jsonNumber(s.dueAt),
        "targets" -> Arr.from(targets), "eligible" -> targets.exists(country => owned.exists(_.get(country).exists(_.occupied)))))
    })
    val interceptions = round.interceptions.filter(i => i.expiresAt > elapsed && (i.viewers(account) || land(i.base)))
    Obj("capacity" -> capacity, "chargeDays" -> chargeDays, "responseMs" -> jsonNumber(responseMs(round)), "contacts" -> Arr.from(contacts),
      "cannons" -> Arr.from(cannons), "warnings" -> Arr.from(warnings),
      "interceptions" -> Arr.from(interceptions.map(i => Obj("base" -> i.base, "expiresAt" -> jsonNumber(i.expiresAt)))))
