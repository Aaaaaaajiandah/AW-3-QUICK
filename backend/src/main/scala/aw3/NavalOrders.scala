package aw3

import scala.collection.mutable

private[aw3] final class NavalOrders(round: Round, data: GameData, states: mutable.Map[Long, MatchState],
    report: (Long, String, String) => Unit, recordBattle: (Long, Long, String) => Unit):
  private val available = mutable.Map.from(for
    player <- round.players
    (zone, ships) <- player.state.fleet
    (kind, count) <- ships
  yield (player.accountId, zone, kind) -> count)

  def reserve(account: Long, order: Order): Boolean =
    val key = (account, order.from, order.army)
    val count = available.getOrElse(key, 0)
    if count == 0 then false
    else
      available(key) = count - 1
      true

  private def engage(attacker: Long, order: Order): Unit =
    val zone = order.from
    val viewer = Some(states(attacker))
    val contacts = round.players.iterator.filter(_.accountId != attacker).flatMap { player =>
      states(player.accountId).ships(zone).keysIterator.filter(data.canDetect(viewer, zone, _)).map(player.accountId -> _)
    }.toVector.sortBy { (defender, kind) =>
      (if order.army == "destroyers" && kind == "submarines" then 0 else 1, defender, kind)
    }
    contacts.headOption match
      case None => report(attacker, s"Engagement in ${data.zone(zone)} canceled", "No visible opposing ship remained.")
      case Some((defender, target)) =>
        recordBattle(attacker, defender, zone)
        val stats = data.shipStats(order.army)
        val attack = stats.attack + (if target == "submarines" then stats.submarineBonus else 0)
        val defense = data.shipStats(target).defense
        if attack >= defense then
          states(defender) = states(defender).changeShip(zone, target, -1)
          val key = (defender, zone, target)
          available(key) = math.max(0, available.getOrElse(key, 0) - 1)
        if attack <= defense then states(attacker) = states(attacker).changeShip(zone, order.army, -1)
        val outcome = if attack > defense then "The defending ship was lost."
          else if attack < defense then "The attacking ship was lost." else "Both ships were lost."
        val title = s"Fleet engagement in ${data.zone(zone)}"
        val detail = s"${data.unitName(order.army)} attack $attack vs ${data.unitName(target)} defense $defense. $outcome"
        report(attacker, title, detail)
        report(defender, title, detail)

  def execute(account: Long, order: Order): Boolean =
    if !reserve(account, order) then
      report(account, s"Fleet order in ${data.zone(order.from)} canceled", "The assigned ship was unavailable.")
      false
    else if order.action == "sail" then
      states(account) = states(account).changeShip(order.from, order.army, -1).changeShip(order.to, order.army, 1)
      report(account, s"${data.unitName(order.army)} arrived in ${data.zone(order.to)}", s"Sailed from ${data.zone(order.from)}.")
      true
    else
      engage(account, order)
      false

  def useSupport(account: Long, target: String, orders: Vector[Order], spent: mutable.Set[Long]): Int =
    orders.find(order => data.shipStats.contains(order.army) && !spent.contains(order.id) && reserve(account, order)).fold(0) { order =>
      spent += order.id
      val strength = data.shipStats(order.army).support
      report(account, s"${data.unitName(order.army)} supported the attack on ${data.label(target)}", s"Naval support added $strength attack strength.")
      strength
    }
