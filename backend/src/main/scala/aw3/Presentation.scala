package aw3

import ujson.{Arr, Obj, Value}

final case class Movement(owner: Long, from: String, to: String, unit: String, naval: Boolean):
  def view(viewer: Long): Obj = Obj("from" -> from, "to" -> to, "unit" -> unit, "yours" -> (owner == viewer))
  def encode: Obj = Obj("from" -> from, "to" -> to, "unit" -> unit, "naval" -> naval, "owner" -> jsonNumber(owner))

object Movement:
  def decode(row: Value): Movement = Movement(row("owner").num.toLong, row("from").str, row("to").str,
    row("unit").str, row("naval").bool)

final case class SceneCue(id: String, kind: String, country: String, recipients: Set[Long]):
  def view: Obj = Obj("id" -> id, "kind" -> kind, "country" -> country)
  def encode: Obj =
    val row = view
    row("recipients") = Arr.from(recipients.toVector.sorted.map(jsonNumber))
    row

object SceneCue:
  def decode(row: Value): SceneCue = SceneCue(row("id").str, row("kind").str, row("country").str,
    row("recipients").arr.iterator.map(_.num.toLong).toSet)
