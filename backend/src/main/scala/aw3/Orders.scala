package aw3

import scala.collection.mutable

private[aw3] final class DayOrders(round: Round, game: Game):
  private val next = round.copy(completedDays = round.completedDays + 1)
  private val states = mutable.Map.from(round.players.map(player => player.accountId -> player.state))
  private val owners = mutable.Map.from(round.ownership.iterator.map((country, player) => country -> player.accountId))
  private val orders = round.players.flatMap(player => player.state.orders.map(order => player.accountId -> order)).sortBy(_._2.id)
  private val support = orders.collect { case (id, order) if order.action == "support" => (id, order) }
  private val supportByTarget = support.groupMap((id, order) => (id, order.to))(_._2)
  private val spentSupport = mutable.Set.empty[Long]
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

  private def setTerritory(id: Long, country: String, territory: Territory): Unit =
    val state = states(id)
    states(id) = state.copy(territories = state.territories.updated(country, territory))

  private def removeArmy(id: Long, country: String, army: String): Unit =
    val key = (id, country, army)
    val remaining = states(id).territories(country).change(army, -1)
    val guarded = math.min(guards.getOrElse(key, 0), remaining.armies(army))
    guards(key) = guarded
    available(key) = math.min(available.getOrElse(key, 0), remaining.armies(army) - guarded)
    setTerritory(id, country, remaining)

  private def useSupport(attacker: Long, target: String): Int =
    val ready = supportByTarget.getOrElse((attacker, target), Vector.empty).find { order =>
      !spentSupport.contains(order.id) && owners.get(order.from).contains(attacker) &&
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

  private def combat(attacker: Long, defender: Long, order: Order): Unit =
    val target = game.data.label(order.to)
    val defending = states(defender).territories(order.to)
    val bonus = useSupport(attacker, order.to)
    val strike = game.data.groundStats(order.army).attack + bonus
    val shield = kinds.map { army =>
      defending.armies(army) * game.data.groundStats(army).defense + guards.getOrElse((defender, order.to, army), 0) * game.data.defendBonus
    }.sum
    val score = if bonus > 0 then s"Attack $strike vs defense $shield, including $bonus from Artillery."
      else s"Attack $strike vs defense $shield."
    val armyLabel = game.data.catalog(order.army).name

    if strike > shield then
      val prior = states(attacker)
      val moved = game.move(prior, order, next.day, blocked = false)
      states(attacker) = moved.copy(territories = moved.territories.updated(order.to, moved.territories(order.to).copy(industry = defending.industry)),
        events = prior.events)
      setTerritory(defender, order.to, Territory(false, 0, 0, false))
      kinds.foreach { army =>
        guards.remove((defender, order.to, army))
        available.remove((defender, order.to, army))
      }
      owners(order.to) = attacker
      val industry = if defending.industry then " The Industrial Complex transferred with the country." else ""
      report(attacker, s"$target captured", s"$score Your $armyLabel army took control.$industry")
      report(defender, s"$target lost", s"$score Your defending armies were removed.$industry")
    else
      removeArmy(attacker, order.from, order.army)
      val loss = if strike == shield then
        val defeated = if defending.tanks > 0 then "tanks" else if defending.artillery > 0 then "artillery" else "soldiers"
        removeArmy(defender, order.to, defeated)
        s" One defending ${game.data.catalog(defeated).name} army was also lost."
      else ""
      report(attacker, s"Attack on $target repelled", s"$score Your $armyLabel army was lost.$loss")
      report(defender, s"$target held", s"$score The attacking army was lost.$loss")

  private def execute(id: Long, order: Order): Unit =
    val key = (id, order.from, order.army)
    val armies = available.getOrElse(key, 0)
    val target = game.data.label(order.to)
    if !owners.get(order.from).contains(id) || armies <= 0 then
      report(id, s"Order to $target canceled", "The assigned army was unavailable when the order resolved.")
    else
      available(key) = armies - 1
      val opponent = owners.get(order.to).filter(_ != id)
      if order.action == "attack" then
        opponent match
          case Some(defender) => combat(id, defender, order)
          case None => report(id, s"Attack on $target canceled", "The destination no longer had a rival controller. Your army stayed at its origin.")
      else
        val blocked = opponent.nonEmpty || (order.army == "artillery" && !owners.get(order.to).contains(id))
        states(id) = game.move(states(id), order, next.day, blocked)
        if !blocked then owners(order.to) = id

  def resolve(): Round =
    orders.foreach { (id, order) => if order.action == "move" || order.action == "attack" then execute(id, order) }
    support.foreach { (id, order) =>
      if !spentSupport.contains(order.id) then
        report(id, s"Artillery support for ${game.data.label(order.to)} skipped",
          "No eligible attack used this order. Any surviving Artillery stayed where it was stationed.")
    }
    next.copy(players = round.players.map(player => player.copy(state = game.pay(states(player.accountId), next.day))))
