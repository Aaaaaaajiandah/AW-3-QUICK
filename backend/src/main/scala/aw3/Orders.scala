package aw3

import scala.collection.mutable

private[aw3] final class DayOrders(round: Round, game: Game):
  private val next = round.copy(completedDays = round.completedDays + 1)
  private val states = mutable.Map.from(round.players.map(player => player.accountId -> player.state))
  private val initialOwners = round.ownership.view.mapValues(_.accountId).toMap
  private val owners = mutable.Map.from(initialOwners)
  private val ruined = mutable.Set.from(round.ruined)
  private val garrisons = mutable.Map.from(round.garrisons)
  private val orders = round.players.flatMap(player => player.state.orders.map(order => player.accountId -> order)).sortBy(_._2.id)
  private val support = orders.collect { case (id, order) if order.action == "support" => (id, order) }
  private val supportByTarget = support.groupMap((id, order) => (id, order.to))(_._2)
  private val spentSupport = mutable.Set.empty[Long]
  private val spentAirDefense = mutable.Set.empty[String]
  private val kinds = game.data.groundStats.keys.toVector
  private type ArmyKey = (Long, String, String)
  private val guards = mutable.Map.from(orders.collect { case (id, order) if order.action == "defend" =>
    (id, order.from, order.army)
  }.groupMapReduce(identity)(_ => 1)(_ + _))
  private val available = mutable.Map.from(for
    (country, id) <- owners.toVector
    army <- kinds
    key = (id, country, army)
  yield key -> (states(id).territories(country).armies(army) - guards.getOrElse(key, 0)))

  private def report(id: Long, title: String, detail: String): Unit =
    val state = states(id)
    states(id) = state.copy(events = GameEvent(next.day, title, detail) +: state.events)

  private val naval = new NavalOrders(round, game.data, states, report)

  private def setTerritory(id: Long, country: String, territory: Territory): Unit =
    val state = states(id)
    states(id) = state.copy(territories = state.territories.updated(country, territory))

  private def removeArmy(id: Long, country: String, army: String, count: Int = 1): Unit =
    val key = (id, country, army)
    val remaining = states(id).territories(country).change(army, -count)
    val guarded = math.min(guards.getOrElse(key, 0), remaining.armies(army))
    guards(key) = guarded
    available(key) = math.min(available.getOrElse(key, 0), remaining.armies(army) - guarded)
    setTerritory(id, country, remaining)

  private def clearCountry(id: Long, country: String): Unit =
    setTerritory(id, country, Territory(false, 0, 0, false))
    kinds.foreach { army =>
      guards.remove((id, country, army))
      available.remove((id, country, army))
    }

  private def strike(attacker: Long, order: Order): Unit =
    val target = order.to
    val country = game.data.label(target)
    owners.get(target).filter(_ != attacker) match
      case Some(defender) if states(attacker).nukes > 0 =>
        states(attacker) = states(attacker).copy(nukes = states(attacker).nukes - 1)
        val defending = states(defender)
        val territory = defending.territories(target)
        val threatened = kinds.map(army => army -> territory.armies(army)).toMap
        val survivors = game.data.shelter.survivors(territory, threatened, ShelterHit.Nuke, round.shelterSeed, order.id, target)
        val recovery = (defending.recovery.toVector ++ survivors).groupMapReduce(_._1)(_._2)(_ + _)
        states(defender) = defending.copy(recovery = recovery)
        clearCountry(defender, target)
        owners.remove(target)
        ruined += target
        val detail = "The country was ruined and its structures and income were lost."
        report(attacker, s"$country ruined", detail)
        report(defender, s"$country ruined", detail)
        val count = survivors.valuesIterator.sum
        if territory.shelter then
          val outcome = if count == 0 then "No armies survived in the Fallout Shelter."
            else s"$count ${if count == 1 then "army" else "armies"} survived and joined your recovery pool."
          report(defender, s"Fallout Shelter in $country", outcome)
      case _ =>
        report(attacker, s"Strike on $country canceled", "The country was no longer eligible. The item is available in inventory.")

  private def icbm(attacker: Long, order: Order): Unit =
    val target = order.to
    val country = game.data.label(target)
    val army = game.data.catalog(order.army).name
    val stack = owners.get(target).filter(id => id != attacker && initialOwners.get(target).contains(id)).map { defender =>
      (defender, states(defender).territories(target).armies(order.army))
    }
    stack match
      case Some((defender, count)) if count > 0 && states(attacker).icbms > 0 =>
        states(attacker) = states(attacker).copy(icbms = states(attacker).icbms - 1)
        removeArmy(defender, target, order.army, count)
        val detail = s"$count $army ${if count == 1 then "army" else "armies"} removed. $country remains intact."
        report(attacker, s"ICBM strike in $country resolved", detail)
        report(defender, s"ICBM strike in $country resolved", detail)
      case _ => report(attacker, s"ICBM strike in $country canceled", "The stack was no longer eligible. The item is available in inventory.")

  private def railgun(attacker: Long, order: Order): Unit =
    val target = order.to
    val country = game.data.label(target)
    val army = order.targetArmy.get
    val stack = owners.get(target).filter(id => id != attacker && initialOwners.get(target).contains(id)).map { defender =>
      defender -> states(defender).territories(target)
    }
    stack match
      case Some((defender, territory)) if territory.armies(army) > 0 =>
        val ready = if order.army == Game.RailgunBattleship then naval.reserve(attacker, order)
          else owners.get(order.from).contains(attacker) && states(attacker).territories(order.from).railgun
        if !ready then report(attacker, s"Railgun shot at $country canceled", "The mounted turret was unavailable.")
        else
          val count = math.min(order.count, territory.armies(army))
          val survivors = game.data.shelter.survivors(territory, Map(army -> count), ShelterHit.Railgun,
            round.shelterSeed, order.id, target).getOrElse(army, 0)
          val losses = count - survivors
          if losses > 0 then removeArmy(defender, target, army, losses)
          val detail = s"${game.data.unitName(army)} stack: $count targeted, $losses lost, $survivors sheltered survivors."
          val title = s"Railgun shot in $country resolved"
          report(attacker, title, detail)
          report(defender, title, detail)
      case _ => report(attacker, s"Railgun shot at $country canceled", "The stack was no longer eligible.")

  private def useArtillery(attacker: Long, target: String): Int =
    val ready = supportByTarget.getOrElse((attacker, target), Vector.empty).find { order =>
      order.army == "artillery" && !spentSupport.contains(order.id) && owners.get(order.from).contains(attacker) &&
        available.getOrElse((attacker, order.from, order.army), 0) > 0
    }
    ready.fold(0) { order =>
      spentSupport += order.id
      val key = (attacker, order.from, order.army)
      available(key) -= 1
      report(attacker, s"Artillery supported the attack on ${game.data.label(target)}",
        s"Support from ${game.data.label(order.from)} added ${game.data.artillerySupport.strength} attack strength.")
      game.data.artillerySupport.strength
    }

  private def fly(id: Long, from: String, aircraft: String): Unit =
    val territory = states(id).territories(from)
    val days = territory.aircraft(aircraft)
    val index = days.indexWhere(_ <= round.day)
    val readyDay = round.day + 1 + game.data.airSupport(aircraft).restDays
    setTerritory(id, from, territory.copy(aircraft = territory.aircraft.updated(aircraft, days.updated(index, readyDay))))

  private def useAirSupport(attacker: Long, defender: Option[Long], target: String): Int =
    val ready = supportByTarget.getOrElse((attacker, target), Vector.empty).find { order =>
      game.data.airSupport.contains(order.army) && !spentSupport.contains(order.id) &&
        owners.get(order.from).contains(attacker) &&
        states(attacker).territories(order.from).readyAircraft(order.army, round.day) >
          guards.getOrElse((attacker, order.from, order.army), 0)
    }
    ready.fold(0) { order =>
      spentSupport += order.id
      fly(attacker, order.from, order.army)
      val country = game.data.label(target)
      val aircraft = game.data.catalog(order.army).name
      val counter = defender.flatMap { id =>
        val defending = states(id).territories(target)
        val interceptor = (id, target, "fighter")
        if defending.airDefense && spentAirDefense.add(target) then Some("Triple A guns")
        else if guards.getOrElse(interceptor, 0) > 0 && defending.readyAircraft("fighter", round.day) > 0 then
          fly(id, target, "fighter")
          guards(interceptor) -= 1
          Some("A defending Fighter Jet")
        else None
      }
      counter match
        case Some(label) =>
          report(attacker, s"Air support over $country intercepted", s"$label turned back your $aircraft. It returned to its airfield.")
          defender.foreach(id => report(id, s"Air support over $country intercepted", s"$label turned back an opposing $aircraft."))
          0
        case None =>
          val strength = game.data.airSupport(order.army).strength
          report(attacker, s"$aircraft supported the attack on $country",
            s"Air support added $strength attack strength. The aircraft returned to its airfield.")
          strength
    }

  private def groundAttack(attacker: Long, defender: Option[Long], order: Order, baseDefense: Int): (Int, Int, String) =
    val artillery = useArtillery(attacker, order.to)
    val air = useAirSupport(attacker, defender, order.to)
    val sea = naval.useSupport(attacker, order.to, supportByTarget.getOrElse((attacker, order.to), Vector.empty), spentSupport)
    val terrain = game.data.terrain(order.to)
    val penalty = if order.army == "tanks" then terrain.tankPenalty else 0
    val terrainDefense = if baseDefense > 0 then terrain.defenseBonus else 0
    val strike = game.data.groundStats(order.army).attack - penalty + artillery + air + sea
    val shield = baseDefense + terrainDefense
    val supportDetails = Vector(Option.when(artillery > 0)(s"$artillery from Artillery"),
      Option.when(air > 0)(s"$air from air support"), Option.when(sea > 0)(s"$sea from naval support")).flatten
    val bonus = if supportDetails.isEmpty then "" else supportDetails.mkString(", including ", " and ", "")
    val terrainDetails = Vector(Option.when(terrainDefense > 0)(s"+$terrainDefense defense"),
      Option.when(penalty > 0)(s"−$penalty Tank attack")).flatten
    val terrainNote = if terrainDetails.isEmpty then "" else s" ${terrain.name} terrain: ${terrainDetails.mkString(", ")}."
    (strike, shield, s"Attack $strike vs defense $shield$bonus.$terrainNote")

  private def advanceNeutral(attacker: Long, order: Order): Unit =
    val country = game.data.label(order.to)
    val count = garrisons.getOrElse(order.to, game.data.neutralGarrison)
    val prior = states(attacker)
    if count == 0 then
      states(attacker) = game.move(prior, order, next.day, blocked = false)
      owners(order.to) = attacker
      garrisons.remove(order.to)
    else
      val (strike, shield, score) = groundAttack(attacker, None, order, count * game.data.groundStats("soldiers").defense)
      if strike > shield then
        val state = states(attacker)
        states(attacker) = game.move(state, order, next.day, blocked = false).copy(events = state.events)
        owners(order.to) = attacker
        garrisons.remove(order.to)
        report(attacker, s"$country joined your command", s"$score The neutral garrison was defeated.")
      else
        removeArmy(attacker, order.from, order.army)
        val loss = if strike == shield then
          garrisons(order.to) = count - 1
          " One garrison unit was also lost."
        else ""
        report(attacker, s"Advance into $country repelled", s"$score Your army was lost.$loss")

  private def combat(attacker: Long, defender: Long, order: Order): Unit =
    val target = game.data.label(order.to)
    val defending = states(defender).territories(order.to)
    val baseDefense = kinds.map { army =>
      defending.armies(army) * game.data.groundStats(army).defense + guards.getOrElse((defender, order.to, army), 0) * game.data.defendBonus
    }.sum
    val (strike, shield, score) = groundAttack(attacker, Some(defender), order, baseDefense)
    val armyLabel = game.data.catalog(order.army).name

    val exposed = Vector("tanks", "artillery", "soldiers").find(defending.armies(_) > 0)
    if order.action == "raid" && strike > shield then
      exposed.foreach(army => removeArmy(defender, order.to, army))
      val loss = exposed.fold("The defending stack had no ground armies.") { army =>
        s"One defending ${game.data.unitName(army)} army was lost."
      }
      val detail = s"$score $loss Your $armyLabel army returned to ${game.data.label(order.from)}."
      report(attacker, s"Attack only on $target resolved", detail)
      report(defender, s"Attack only on $target resolved", s"$score $loss You still control $target.")
    else if strike > shield then
      val prior = states(attacker)
      val moved = game.move(prior, order, next.day, blocked = false)
      val captured = moved.territories(order.to).copy(industry = defending.industry, hyperloop = defending.hyperloop,
        shelter = defending.shelter, railgun = defending.railgun)
      states(attacker) = moved.copy(territories = moved.territories.updated(order.to, captured),
        events = prior.events)
      clearCountry(defender, order.to)
      owners(order.to) = attacker
      val industry = if defending.industry then " The Industrial Complex transferred with the country." else ""
      report(attacker, s"$target captured", s"$score Your $armyLabel army took control.$industry")
      report(defender, s"$target lost", s"$score Your defending armies were removed.$industry")
    else
      removeArmy(attacker, order.from, order.army)
      val loss = exposed.filter(_ => strike == shield).fold("") { defeated =>
        removeArmy(defender, order.to, defeated)
        s" One defending ${game.data.catalog(defeated).name} army was also lost."
      }
      report(attacker, s"Attack on $target repelled", s"$score Your $armyLabel army was lost.$loss")
      report(defender, s"$target held", s"$score The attacking army was lost.$loss")

  private def execute(id: Long, order: Order): Unit =
    val key = (id, order.from, order.army)
    val armies = available.getOrElse(key, 0)
    val target = game.data.label(order.to)
    if ruined.contains(order.to) then
      report(id, s"Order to $target canceled", "The destination is ruined.")
    else if !owners.get(order.from).contains(id) || armies <= 0 then
      report(id, s"Order to $target canceled", "The assigned army was unavailable when the order resolved.")
    else if !game.canEnter(states(id), order.to) then
      report(id, s"Order to $target canceled", "A Europe Pass is required to enter Türkiye.")
    else if !game.data.groundApproach(round.map, order) then
      report(id, s"Order to $target canceled", "Tanks cannot enter rugged terrain by sea.")
    else
      available(key) = armies - 1
      val opponent = owners.get(order.to).filter(_ != id)
      if order.action == "attack" || order.action == "raid" then
        opponent match
          case Some(defender) => combat(id, defender, order)
          case None => report(id, s"Attack on $target canceled", "The destination no longer had a rival controller. Your army stayed at its origin.")
      else
        if !owners.contains(order.to) && order.army != "artillery" then advanceNeutral(id, order)
        else
          val blocked = opponent.nonEmpty || (order.army == "artillery" && !owners.get(order.to).contains(id))
          states(id) = game.move(states(id), order, next.day, blocked)

  def resolve(): Round =
    orders.foreach { (id, order) =>
      order.action match
        case "move" | "attack" | "raid" => execute(id, order)
        case "sail" | "engage" => naval.execute(id, order)
        case "strike" => strike(id, order)
        case "icbm" => icbm(id, order)
        case "railgun" => railgun(id, order)
        case _ => ()
    }
    support.foreach { (id, order) =>
      if !spentSupport.contains(order.id) then
        val kind = game.data.unitName(order.army)
        report(id, s"$kind support for ${game.data.label(order.to)} skipped", "No eligible attack used this order.")
    }
    next.copy(players = round.players.map(player => player.copy(state = game.pay(states(player.accountId), next.day, round.hyperloopEnabled))),
      ruined = ruined.toSet, garrisons = garrisons.toMap)
