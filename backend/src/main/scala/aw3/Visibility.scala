package aw3

import ujson.{Num, Obj}

private[aw3] final class RoundVisibility(round: Round, accountId: Long, data: GameData):
  val viewer: Option[MatchState] = round.players.find(_.accountId == accountId).map(_.state)
  private val owned = viewer.toVector.flatMap(_.territories.iterator.collect { case (id, territory) if territory.owned => id }).toSet
  private val fleetZones = viewer.fold(Set.empty[String])(_.fleet.keySet)

  lazy val land: Set[String] = owned ++ fleetZones ++ owned.flatMap(data.maps(round.map))
  lazy val sea: Set[String] =
    val origins = fleetZones ++ owned.filter(data.seaNeighbors(round.map, _).nonEmpty)
    origins ++ origins.flatMap(data.seaNeighbors(round.map, _))

  def countryContacts: Obj = Obj.from(round.ownership.iterator.collect {
    case (country, player) if player.accountId != accountId && land.contains(country) =>
      val territory = player.state.territories(country)
      val ground = data.groundStats.keysIterator.map(kind => kind -> Num(territory.armies(kind)))
      val air = data.airSupport.keysIterator.map(kind => kind -> Num(territory.aircraft.getOrElse(kind, Vector.empty).size))
      country -> Obj("units" -> Obj.from(ground ++ air), "industry" -> territory.industry, "airDefense" -> territory.airDefense,
        "hyperloop" -> territory.hyperloop, "shelter" -> territory.shelter, "railgun" -> territory.railgun)
  })

  def garrisons: Obj =
    val occupied = round.ownership.keySet ++ round.ruined
    Obj.from((land -- occupied).iterator.map(country => country -> Num(round.garrisons.getOrElse(country, data.neutralGarrison))))

  def seaContacts: Map[String, Map[String, Int]] =
    val contacts = round.players.iterator.filter(_.accountId != accountId).flatMap(_.state.fleet.iterator).flatMap { (zone, ships) =>
      if !sea.contains(zone) then Iterator.empty
      else ships.iterator.collect { case (kind, count) if data.canDetect(viewer, zone, kind) => ((zone, kind), count) }
    }.toVector.groupMapReduce(_._1)(_._2)(_ + _)
    contacts.iterator.toVector.groupMap(_._1._1) { case ((_, kind), count) => kind -> count }.view.mapValues(_.toMap).toMap
