package aw3

import ujson.{Num, Obj}

private[aw3] final class RoundVisibility(round: Round, accountId: Long, data: GameData):
  val viewer: Option[MatchState] = round.players.find(_.accountId == accountId).map(_.state)
  private val owned = viewer.toVector.flatMap(_.territories.iterator.collect { case (id, territory) if territory.occupied => id }).toSet
  private val fleetZones = viewer.fold(Set.empty[String])(_.fleet.keySet)

  lazy val land: Set[String] = owned ++ fleetZones ++ owned.flatMap(data.maps(round.map))
  lazy val sea: Set[String] =
    val origins = fleetZones ++ owned.filter(data.seaNeighbors(round.map, _).nonEmpty)
    origins ++ origins.flatMap(data.seaNeighbors(round.map, _))

  def countryContacts: Obj =
    val rivals = round.ownership.iterator.collect { case (country, player) if player.accountId != accountId && land.contains(country) =>
      val territory = player.state.territories(country)
      val ground = data.groundStats.keysIterator.map(kind => kind -> Num(territory.armies(kind)))
      val air = data.airSupport.keysIterator.map(kind => kind -> Num(territory.aircraft.getOrElse(kind, Vector.empty).size))
      val encoded = territory.installations.encode
      encoded("units") = Obj.from(ground ++ air)
      country -> encoded
    }
    val vacant = round.unoccupiedInstallations.iterator.collect { case (country, assets) if land.contains(country) =>
      val encoded = assets.encode
      encoded("units") = Obj.from((data.groundStats.keysIterator ++ data.airSupport.keysIterator).map(_ -> Num(0)))
      country -> encoded
    }
    Obj.from(rivals ++ vacant)

  def garrisons: Obj =
    val occupied = round.ownership.keySet ++ round.ruined
    Obj.from((land -- occupied).iterator.map(country => country -> Num(round.garrisons.getOrElse(country, data.neutralGarrison))))

  def seaContacts: Map[String, Map[String, Int]] =
    val contacts = round.players.iterator.filter(_.accountId != accountId).flatMap(_.state.fleet.iterator).flatMap { (zone, ships) =>
      if !sea.contains(zone) then Iterator.empty
      else ships.iterator.collect { case (kind, count) if data.canDetect(viewer, zone, kind) => ((zone, kind), count) }
    }.toVector.groupMapReduce(_._1)(_._2)(_ + _)
    contacts.iterator.toVector.groupMap(_._1._1) { case ((_, kind), count) => kind -> count }.view.mapValues(_.toMap).toMap
