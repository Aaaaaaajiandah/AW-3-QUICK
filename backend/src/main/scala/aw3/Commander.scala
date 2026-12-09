package aw3

import ujson.{Arr, Obj, Value}

final case class CommanderEntry(day: Int, automatic: Boolean, description: String)
final case class CommanderState(automatic: Boolean = false, budget: Long = 0, actions: Int = 1,
    log: Vector[CommanderEntry] = Vector.empty):
  def record(day: Int, automatic: Boolean, description: String): CommanderState =
    copy(log = (CommanderEntry(day, automatic, description) +: log).take(20))

object CommanderState:
  def decode(value: Value): CommanderState =
    val log = value("log").arr.iterator.map(entry =>
      CommanderEntry(entry("day").num.toInt, entry("automatic").bool, entry("description").str)).toVector
    CommanderState(value("automatic").bool, value("budget").num.toLong, value("actions").num.toInt, log)

  def encode(state: CommanderState): Obj = Obj(
    "automatic" -> state.automatic, "budget" -> jsonNumber(state.budget), "actions" -> state.actions,
    "log" -> Arr.from(state.log.map(entry => Obj("day" -> entry.day, "automatic" -> entry.automatic,
      "description" -> entry.description)))
  )

private[aw3] final case class CommanderProposal(id: String, action: String, from: String, to: String, kind: String,
    cost: Long, description: String):
  def encode: Obj = Obj("id" -> id, "description" -> description, "cost" -> jsonNumber(cost))

private[aw3] object Commander:
  val maxActions = 10

  def proposals(round: Round, state: MatchState, game: Game): Vector[CommanderProposal] =
    val data = game.data
    val occupied = round.ownership.keySet ++ round.ruined
    val assigned = state.orders.filter(_.action == "move").map(_.to).toSet
    val owned = state.territories.iterator.collect { case (id, territory) if territory.occupied => id -> territory }.toVector.sortBy(_._1)
    def proposal(action: String, from: String, to: String, kind: String, cost: Long, description: String) =
      CommanderProposal(s"${round.day}-$action-$from-$to-$kind", action, from, to, kind, cost, description)
    val moves = owned.flatMap { (origin, territory) =>
      val army = "soldiers"
      val neighbors = data.maps(round.map)(origin).toVector.sorted.filterNot(id => occupied.contains(id) || assigned.contains(id))
      for
        target <- neighbors if game.canEnter(state, target)
        if territory.armies(army) > state.orders.count(order => order.from == origin && order.army == army)
        terrain = data.terrain(target)
        garrison = round.garrisons.getOrElse(target, data.neutralGarrison)
        strength = data.groundStats(army).attack
        defense = garrison * data.groundStats("soldiers").defense + (if garrison > 0 then terrain.defenseBonus else 0)
        if garrison == 0 || strength > defense
      yield
        val departing = state.orders.count(order => order.from == origin && order.army == army && (order.action == "move" || order.action == "attack"))
        val warning = if territory.soldiers - departing == 1 then s" This may leave ${data.label(origin)} neutral." else ""
        proposal("move", origin, target, army, 0, s"Advance ${data.unitName(army)} from ${data.label(origin)} into neutral ${data.label(target)}.$warning")
    }
    val industry = data.catalog("industry")
    val purchases = owned.collect { case (id, territory) if !territory.industry && state.treasury >= industry.price =>
      proposal("purchase", id, id, "industry", industry.price, s"Build an Industrial Complex in ${data.label(id)} for daily income.")
    }
    moves ++ purchases
