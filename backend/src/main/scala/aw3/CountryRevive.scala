package aw3

import ujson.{Arr, Obj, Value}

final case class CountryLoss(id: Long, owner: Long, treasury: Long):
  def encode: Obj = Obj("id" -> jsonNumber(id), "owner" -> jsonNumber(owner), "treasury" -> jsonNumber(treasury))

object CountryLoss:
  def decode(value: Value): CountryLoss = CountryLoss(value("id").num.toLong, value("owner").num.toLong, value("treasury").num.toLong)

private[aw3] object CountryRevive:
  def view(round: Round, accountId: Long, price: Long): Arr =
    Arr.from(round.losses.toVector.sortBy(_._1).collect {
      case (country, loss) if loss.owner == accountId && round.ruined(country) =>
        Obj("country" -> country, "loss" -> jsonNumber(loss.id), "qualified" -> (loss.treasury >= price))
    })

  def purchase(round: Round, player: Player, country: String, lossId: Long, game: Game): Round =
    val loss = round.losses.get(country).filter(loss => loss.id == lossId && loss.owner == player.accountId && round.ruined(country))
      .getOrElse(throw RequestError(409, "Choose a country you lost that is still ruined."))
    val product = game.data.catalog("revive")
    if loss.treasury < product.price then throw RequestError(409, s"Revival requires ${Game.money(product.price)} in treasury at the moment of loss.")
    val purchased = game.completePurchase(player.state, product, s"${game.data.label(country)} was restored with one Soldiers army.")
    val restored = purchased.copy(territories = purchased.territories.updated(country, Territory(true, 1, 0, false)))
    round.copy(ruined = round.ruined - country, losses = round.losses - country, garrisons = round.garrisons - country,
      unoccupiedInstallations = round.unoccupiedInstallations - country,
      players = round.players.map(p => if p.accountId == player.accountId then p.copy(state = restored) else p))
      .recordScene(SceneCue(s"revive-${loss.id}-$country", "revive", country, Set(player.accountId)))
