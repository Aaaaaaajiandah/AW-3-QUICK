package aw3

import java.nio.file.{Files, Path}
import ujson.{Arr, Num, Obj, Value}

// Keep whole-number fields compatible with the TypeScript client and existing SQLite snapshots.
private[aw3] def jsonNumber(value: Long): Num = Num(value.toDouble)

final case class Territory(owned: Boolean, soldiers: Int, tanks: Int, industry: Boolean, artillery: Int = 0,
    aircraft: Map[String, Vector[Int]] = Map.empty, airDefense: Boolean = false):
  def readyAircraft(kind: String, day: Int): Int = aircraft.getOrElse(kind, Vector.empty).count(_ <= day)

  def armies(army: String): Int = army match
    case "soldiers" => soldiers
    case "tanks" => tanks
    case "artillery" => artillery

  def change(army: String, amount: Int): Territory = army match
    case "soldiers" => copy(soldiers = soldiers + amount)
    case "tanks" => copy(tanks = tanks + amount)
    case "artillery" => copy(artillery = artillery + amount)

final case class Order(id: Long, from: String, to: String, army: String, action: String = "move")
final case class GameEvent(day: Int, title: String, detail: String)
final case class MatchState(version: Int, map: String, day: Int, treasury: Long, territories: Map[String, Territory],
    orders: Vector[Order], nextOrderId: Long, events: Vector[GameEvent])

object MatchState:
  def decode(value: Value, map: String): MatchState =
    val territories = value("territories").obj.iterator.map { (id, territory) =>
      id -> Territory(territory("owned").bool, territory("soldiers").num.toInt, territory("tanks").num.toInt,
        territory("industry").bool, territory.obj.get("artillery").fold(0)(_.num.toInt),
        territory.obj.get("aircraft").fold(Map.empty[String, Vector[Int]])(_.obj.iterator.map { (kind, readiness) =>
          kind -> readiness.arr.iterator.map(_.num.toInt).toVector
        }.toMap), territory.obj.get("airDefense").exists(_.bool))
    }.toMap
    val orders = value("orders").arr.iterator.map(order =>
      Order(order("id").num.toLong, order("from").str, order("to").str, order("army").str,
        order.obj.get("action").fold("move")(_.str))).toVector
    val events = value("events").arr.iterator.map(event =>
      GameEvent(event("day").num.toInt, event("title").str, event("detail").str)).toVector
    MatchState(value("version").num.toInt, value.obj.get("map").fold(map)(_.str), value("day").num.toInt,
      value("treasury").num.toLong, territories, orders, value("nextOrderId").num.toLong, events)

  def encode(state: MatchState): Obj = Obj(
    "version" -> state.version, "map" -> state.map, "day" -> state.day, "treasury" -> jsonNumber(state.treasury),
    "territories" -> Obj.from(state.territories.iterator.map { (id, territory) =>
      val encoded = Obj("owned" -> territory.owned, "soldiers" -> territory.soldiers, "tanks" -> territory.tanks,
        "industry" -> territory.industry, "artillery" -> territory.artillery)
      if territory.aircraft.nonEmpty then encoded("aircraft") = Obj.from(territory.aircraft.iterator.map((kind, days) =>
        kind -> Arr.from(days)))
      if territory.airDefense then encoded("airDefense") = true
      id -> encoded
    }),
    "orders" -> Arr.from(state.orders.map(order => Obj("id" -> jsonNumber(order.id), "from" -> order.from, "to" -> order.to,
      "army" -> order.army, "action" -> order.action))),
    "nextOrderId" -> jsonNumber(state.nextOrderId),
    "events" -> Arr.from(state.events.map(event => Obj("day" -> event.day, "title" -> event.title, "detail" -> event.detail)))
  )

final case class ShopItem(name: String, price: Long)
final case class GroundStats(attack: Int, defense: Int)
final case class ArtillerySupport(range: Int, strength: Int)
final case class AirSupport(range: Int, strength: Int, restDays: Int)
final case class GameData(maps: Map[String, Map[String, Set[String]]], countries: Map[String, String], catalog: Map[String, ShopItem],
    openingTreasury: Long, dailyIncome: Long, groundStats: Map[String, GroundStats], defendBonus: Int,
    artillerySupport: ArtillerySupport, airSupport: Map[String, AirSupport]):
  def hasCountry(map: String, id: String): Boolean = maps.get(map).exists(_.contains(id))
  def label(id: String): String = countries(id)

  def withinRange(map: String, origin: String, target: String, range: Int): Boolean =
    if origin == target then return false
    val links = maps(map)
    var reached = Set(origin)
    var frontier = reached
    var distance = 0
    while distance < range && frontier.nonEmpty do
      frontier = frontier.flatMap(id => links.getOrElse(id, Set.empty)) -- reached
      if frontier.contains(target) then return true
      reached ++= frontier
      distance += 1
    false

object GameData:
  def load(path: Path): GameData =
    val data = ujson.read(Files.readString(path))
    val maps = data("maps").obj.iterator.map { (map, entries) =>
      map -> entries.obj.iterator.map((id, links) => id -> links.arr.iterator.map(_.str).toSet).toMap
    }.toMap
    val countries = data("countries").obj.iterator.map((id, name) => id -> name.str).toMap
    val catalog = data("catalog").obj.iterator.map((id, item) => id -> ShopItem(item("name").str, item("price").num.toLong)).toMap
    val ground = data("groundStats").obj.iterator.map((id, stats) => id -> GroundStats(stats("attack").num.toInt, stats("defense").num.toInt)).toMap
    val support = data("artillerySupport")
    val air = data("airSupport").obj.iterator.map { (kind, stats) =>
      kind -> AirSupport(stats("range").num.toInt, stats("strength").num.toInt, stats("restDays").num.toInt)
    }.toMap
    GameData(maps, countries, catalog, data("openingTreasury").num.toLong, data("dailyIncome").num.toLong,
      ground, data("defendBonus").num.toInt, ArtillerySupport(support("range").num.toInt, support("strength").num.toInt), air)

final class Game(val data: GameData):
  def start(home: String, map: String): MatchState =
    val mapCountries = data.maps(map)
    if !mapCountries.contains(home) then throw RequestError(409, "Choose an available starting country.")
    val territories = mapCountries.keysIterator.map { country =>
      country -> Territory(country == home, if country == home then 1 else 0, 0, false)
    }.toMap
    MatchState(1, map, 1, data.openingTreasury, territories, Vector.empty, 1,
      Vector(GameEvent(1, s"Command established in ${data.label(home)}", s"Received ${Game.money(data.openingTreasury)} and one Soldiers army.")))

  def purchase(state: MatchState, country: String, item: String, hasAirfield: Boolean = false): MatchState =
    val territory = state.territories.get(country).filter(_.owned).getOrElse(throw RequestError(409, "Select a country you control."))
    val product = data.catalog(item)
    val updated = item match
      case "industry" =>
        if territory.industry then throw RequestError(409, "This country already has a complex.")
        territory.copy(industry = true)
      case "aaa" =>
        if territory.airDefense then throw RequestError(409, "This country already has Triple A guns.")
        territory.copy(airDefense = true)
      case kind if data.airSupport.contains(kind) =>
        if !hasAirfield then throw RequestError(409, "Choose an owned starting seat with an airfield.")
        val days = territory.aircraft.getOrElse(kind, Vector.empty)
        territory.copy(aircraft = territory.aircraft.updated(kind, days :+ state.day))
      case kind if data.groundStats.contains(kind) => territory.change(kind, 1)
      case "nuke" => throw RequestError(409, "Inventory deployment is planned for a later build.")
      case _ => throw RequestError(409, "Port deployment is planned for a later build.")
    if product.price > state.treasury then throw RequestError(409, "Insufficient funds.")
    state.copy(treasury = state.treasury - product.price, territories = state.territories.updated(country, updated),
      events = GameEvent(state.day, s"${product.name} purchased", s"Placed in ${data.label(country)}.") +: state.events)

  def queue(state: MatchState, order: Order): MatchState =
    val reserved = state.orders.count(existing => existing.from == order.from && existing.army == order.army)
    val air = data.airSupport.get(order.army)
    if !state.territories.get(order.from).exists { territory =>
      territory.owned && air.fold(territory.armies(order.army))(_ => territory.readyAircraft(order.army, state.day)) > reserved
    } then
      throw RequestError(409, "There is no available army in this country.")
    order.action match
      case "support" =>
        val range = air.fold {
          if order.army != "artillery" then throw RequestError(409, "A support order requires Artillery or aircraft.")
          data.artillerySupport.range
        }(_.range)
        if !data.withinRange(state.map, order.from, order.to, range) then
          throw RequestError(409, s"Choose a rival country within ${data.catalog(order.army).name} range.")
      case "defend" if order.army == "ac130" => throw RequestError(409, "AC-130 can only support a friendly attack.")
      case "move" | "attack" =>
        if air.nonEmpty then throw RequestError(409, "Aircraft act from their airfield.")
        if !data.maps(state.map).get(order.from).exists(_.contains(order.to)) then throw RequestError(409, "Choose a linked destination.")
        if order.army == "artillery" then
          if order.action == "attack" then throw RequestError(409, "Artillery supports an attack. Choose Soldiers or Tanks to attack directly.")
          if !state.territories(order.to).owned then throw RequestError(409, "Artillery can only move between countries you control.")
      case _ => ()
    val (title, detail) = order.action match
      case "defend" => ("Defense order queued", s"${data.catalog(order.army).name} will defend ${data.label(order.from)}.")
      case "attack" => ("Attack order queued", s"${data.label(order.from)} to ${data.label(order.to)}.")
      case "support" => (s"${data.catalog(order.army).name} support queued", s"${data.label(order.from)} will support an attack on ${data.label(order.to)}.")
      case _ => ("Movement order queued", s"${data.label(order.from)} to ${data.label(order.to)}.")
    state.copy(orders = state.orders :+ order, nextOrderId = order.id + 1, events = GameEvent(
      state.day, title, detail) +: state.events)

  def cancel(state: MatchState, id: Long): MatchState =
    val order = state.orders.find(_.id == id).getOrElse(throw RequestError(409, "This order is no longer queued."))
    val (title, detail) = order.action match
      case "attack" => ("Attack order canceled", s"${data.label(order.from)} to ${data.label(order.to)}.")
      case "defend" => ("Defense order canceled", data.label(order.from))
      case "support" => (s"${data.catalog(order.army).name} support canceled", s"${data.label(order.from)} to ${data.label(order.to)}.")
      case _ => ("Movement order canceled", s"${data.label(order.from)} to ${data.label(order.to)}.")
    state.copy(orders = state.orders.filterNot(_.id == id), events = GameEvent(
      state.day, title, detail) +: state.events)

  def move(state: MatchState, order: Order, day: Int, blocked: Boolean): MatchState =
    val origin = state.territories(order.from)
    val destination = state.territories(order.to)
    val title = if blocked then s"Movement to ${data.label(order.to)} blocked"
      else if destination.owned then s"Army arrived in ${data.label(order.to)}" else s"${data.label(order.to)} joined your command"
    val detail = if blocked then s"Your army stayed in ${data.label(order.from)}."
      else s"${data.catalog(order.army).name} moved from ${data.label(order.from)}."
    val territories = if blocked then state.territories else state.territories ++ Map(
      order.from -> origin.change(order.army, -1), order.to -> destination.change(order.army, 1).copy(owned = true))
    state.copy(territories = territories, events = GameEvent(day, title, detail) +: state.events)

  def pay(state: MatchState, day: Int): MatchState =
    val income = state.territories.valuesIterator.filter(_.owned).map(territory =>
      if territory.industry then data.dailyIncome * 2 else data.dailyIncome).sum
    state.copy(day = day, treasury = state.treasury + income, orders = Vector.empty,
      events = GameEvent(day, "Daily income received", s"${Game.money(income)} added to your treasury.") +: state.events)

object Game:
  def money(amount: Long): String =
    def scaled(divisor: Long, suffix: String) = "$" + (BigDecimal(amount) / BigDecimal(divisor)).bigDecimal.stripTrailingZeros.toPlainString + suffix
    if amount >= 1_000_000_000L then scaled(1_000_000_000L, "B")
    else if amount >= 1_000_000L then scaled(1_000_000L, "M")
    else "$" + amount
