package aw3

import ujson.{Arr, Obj, Value}

// Keep the latest day per cue so a multi-day update can play each sound once.
final case class ResolutionAudio(march: Int = 0, battle: Int = 0, tank: Int = 0, aircraft: Int = 0, ship: Int = 0):
  def encode: Obj = Obj("march" -> march, "battle" -> battle, "tank" -> tank, "aircraft" -> aircraft, "ship" -> ship)

object ResolutionAudio:
  def decode(row: Value): ResolutionAudio =
    def latest(cue: String): Int = row.obj.get(cue).fold(0)(_.num.toInt)
    ResolutionAudio(latest("march"), latest("battle"), latest("tank"), latest("aircraft"), latest("ship"))

final case class BattleSite(at: String, kind: String, day: Int):
  def encode: Obj = Obj("at" -> at, "kind" -> kind, "day" -> day)

object BattleSite:
  def decode(row: Value): BattleSite = BattleSite(row("at").str, row("kind").str, row("day").num.toInt)

final case class Movement(owner: Long, from: String, to: String, unit: String, naval: Boolean):
  def view(viewer: Long): Obj = Obj("from" -> from, "to" -> to, "unit" -> unit, "yours" -> (owner == viewer))
  def encode: Obj = Obj("from" -> from, "to" -> to, "unit" -> unit, "naval" -> naval, "owner" -> jsonNumber(owner))

object Movement:
  def decode(row: Value): Movement = Movement(row("owner").num.toLong, row("from").str, row("to").str,
    row("unit").str, row("naval").bool)

final case class SceneCue(id: String, kind: String, country: String, recipients: Set[Long],
    protectedCountries: Map[Long, Vector[String]] = Map.empty):
  private def summary: Obj = Obj("id" -> id, "kind" -> kind, "country" -> country)

  def view(viewer: Long): Obj =
    val row = summary
    protectedCountries.get(viewer).foreach(countries => row("protectedCountries") = Arr.from(countries))
    row

  def encode: Obj =
    val row = summary
    row("recipients") = Arr.from(recipients.toVector.sorted.map(jsonNumber))
    if protectedCountries.nonEmpty then
      row("protectedCountries") = Obj.from(protectedCountries.iterator.map((viewer, countries) => viewer.toString -> Arr.from(countries)))
    row

object SceneCue:
  def decode(row: Value): SceneCue = SceneCue(row("id").str, row("kind").str, row("country").str,
    row("recipients").arr.iterator.map(_.num.toLong).toSet,
    row.obj.get("protectedCountries").fold(Map.empty[Long, Vector[String]])(_.obj.iterator.map { (viewer, countries) =>
      viewer.toLong -> countries.arr.iterator.map(_.str).toVector
    }.toMap))
