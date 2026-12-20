package aw3

import java.net.URI
import java.net.http.{HttpClient, HttpRequest, HttpResponse}
import java.nio.file.{Files, Path}
import java.time.Duration
import munit.FunSuite
import scala.concurrent.{Await, Future, Promise}
import scala.concurrent.ExecutionContext.Implicits.global
import scala.concurrent.duration.*
import scala.util.Using
import ujson.{Arr, Null, Obj}

final class ServerSuite extends FunSuite:
  private val data = GameData.load(Path.of("../dist/game-data.json"))
  private val origin = "http://localhost:4173"
  private val host = "host@bsd48.org"

  private def code(accounts: Accounts, email: String): String = accounts.latestMail(email).get.split("#verify=")(1)

  private def verified(accounts: Accounts, email: String, name: String): String =
    accounts.issue(email, "signup", email, origin, "fixture", None, Some(Obj("realName" -> "Private Name", "displayName" -> name)))
    val session = accounts.verify(code(accounts, email), Some(email), None)
    accounts.intro(accounts.session(Some(session)).get, "completed")
    session

  private def status(expected: Int)(action: => Any): Unit =
    assertEquals(intercept[RequestError](action).status, expected)

  test("school validation, single-use browser-bound email links, rate limits, and address changes") {
    assertEquals(Accounts.email(" Pilot.Name+2@BSD48.ORG "), "pilot.name+2@bsd48.org")
    Seq("a@other.org", "a@sub.bsd48.org", "a@bsd48.org.example", "a..b@bsd48.org", "a@bsd48.org@bsd48.org").foreach(address =>
      status(400)(Accounts.email(address)))
    assertEquals(Accounts.name("  雷  ", "real name"), "雷")
    assertEquals(Accounts.name("D’Arcy", "real name"), "D’Arcy")
    var time = 1_000_000L
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, () => time, None)
      val email = "player@bsd48.org"
      def request(): Unit = accounts.issue(email, "signup", "browser", origin, "fixture", None,
        Some(Obj("realName" -> "Private Name", "displayName" -> "Player")))
      (1 to 5).foreach(_ => request())
      status(429)(request())
      val expired = code(accounts, email)
      time += 30 * 60_000
      status(400)(accounts.verify(expired, Some("browser"), None))
      request()
      val secret = code(accounts, email)
      status(403)(accounts.verify(secret, Some("another browser"), None))
      val login = accounts.verify(secret, Some("browser"), None)
      status(400)(accounts.verify(secret, Some("browser"), None))
      val account = accounts.session(Some(login)).get
      accounts.intro(account, "skipped")
      accounts.issue(email, "signin", "second browser", origin, "fixture", None, None)
      val other = accounts.verify(code(accounts, email), Some("second browser"), None)
      assertEquals(accounts.session(Some(other)).get.intro, "skipped")
      val replacement = "new@bsd48.org"
      accounts.issue(replacement, "email", "browser", origin, "fixture", Some(account), None)
      assertEquals(accounts.session(Some(login)).get.email, email)
      status(403)(accounts.verify(code(accounts, replacement), Some("browser"), None))
      val moved = accounts.verify(code(accounts, replacement), Some("browser"), Some(login))
      assertEquals(accounts.session(Some(moved)).get.email, replacement)
      assertEquals(accounts.session(Some(other)), None)
      accounts.logout(moved)
      assertEquals(accounts.session(Some(moved)), None)
    }
  }

  test("admin invitations require the verified address and current permissions") {
    var time = 1_000_000L
    Using.resource(new Database(":memory:")) { db =>
      val now = () => time
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val hostSession = verified(accounts, host, "Owner")
      val owner = accounts.session(Some(hostSession)).get
      val target = "delegate@bsd48.org"
      val guest = accounts.session(Some(verified(accounts, "guest@bsd48.org", "Guest"))).get
      status(403)(accounts.admins.view(guest))
      accounts.admins.change(owner, "invite", target)
      status(409)(accounts.admins.change(owner, "invite", target))
      status(409)(accounts.admins.change(guest, "accept", ""))
      val delegate = verified(accounts, target, "Delegate")
      val invitee = accounts.session(Some(delegate)).get
      assert(accounts.admins.access(invitee)("adminInvite").bool)
      accounts.admins.change(invitee, "accept", "")
      val admin = accounts.session(Some(delegate)).get
      assertEquals(admin.role, "admin")
      status(403)(accounts.admins.view(admin))
      rounds.reserve(admin, 1, Some("ITA"))
      rounds.manage(admin, 1, "start", 30, "")
      rounds.manage(admin, 1, "pause", 30, "")
      time += 10 * 60_000
      status(403)(accounts.admins.change(owner, "revoke", target))
      accounts.issue(host, "signin", host, origin, "fixture", None, None)
      val fresh = accounts.session(Some(accounts.verify(code(accounts, host), Some(host), Some(hostSession)))).get
      status(409)(accounts.admins.change(fresh, "revoke", host))
      accounts.admins.change(fresh, "revoke", target)
      assertEquals(accounts.session(Some(delegate)).get.role, "player")
      status(403)(rounds.manage(admin, 1, "resume", 30, ""))
      val actions = accounts.admins.view(fresh)("history").arr.map(item => item("action").str).toVector
      assertEquals(actions, Vector("revoke", "accept", "invite", "owner"))
      assert(!ujson.write(rounds.lobby(guest)).contains("@bsd48.org"))
      val guestAddress = guest.email
      accounts.admins.change(fresh, "invite", guestAddress)
      accounts.admins.change(fresh, "cancel", guestAddress)
      assert(!accounts.admins.access(guest)("adminInvite").bool)
    }
  }

  test("world round state processes queued claims and payouts once across a restart") {
    val file = Files.createTempFile("aw3-scala-rounds-", ".sqlite")
    val name = file.toString
    var time = 1_000_000L
    val now = () => time
    val buy = Obj("type" -> "purchase", "country" -> "SGP", "item" -> "industry")
    try
      val (ownerSession, wingSession) = Using.resource(new Database(name)) { db =>
        val accounts = new Accounts(db, now, Some(host))
        val rounds = new Rounds(db, new Game(data), now, 60_000)
        val ownerSession = verified(accounts, host, "Owner")
        val wingSession = verified(accounts, "wing@bsd48.org", "Wing")
        val owner = accounts.session(Some(ownerSession)).get
        val wing = accounts.session(Some(wingSession)).get
        status(403)(rounds.manage(wing, 1, "start", 3, ""))
        rounds.reserve(owner, 1, Some("SGP"))
        status(409)(rounds.reserve(wing, 1, Some("SGP")))
        rounds.reserve(wing, 1, Some("THA"))
        rounds.manage(owner, 1, "start", 3, "")
        status(409)(rounds.reserve(owner, 1, Some("VAT")))
        rounds.play(owner, 1, "purchase-request", buy)
        rounds.play(owner, 1, "purchase-request", buy)
        assertEquals(rounds.lobby(owner)("round")("match")("treasury").num.toLong, 3_000_000_000L)
        rounds.play(owner, 1, "owner-movement", Obj("type" -> "move", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers"))
        rounds.play(wing, 1, "wing-movement", Obj("type" -> "move", "from" -> "THA", "to" -> "MYS", "army" -> "soldiers"))
        time += 45_000
        rounds.manage(owner, 1, "pause", 3, "")
        (ownerSession, wingSession)
      }
      time += 120_000
      Using.resource(new Database(name)) { db =>
        val accounts = new Accounts(db, now, None)
        val rounds = new Rounds(db, new Game(data), now, 5000)
        val owner = accounts.session(Some(ownerSession)).get
        val wing = accounts.session(Some(wingSession)).get
        assert(!rounds.tick())
        assertEquals(rounds.lobby(owner)("round")("activeMs").num.toLong, 45_000L)
        val pausedHistory = rounds.lobby(owner)("round")("treasuryHistory")
        assertEquals(pausedHistory.arr.map(_("amount").num.toLong).toVector, Vector(-2_000_000_000L, 5_000_000_000L))
        assertEquals(pausedHistory(0)("description").str, "Industrial Complex · Singapore")
        assertEquals(pausedHistory(0)("balance").num.toLong, 3_000_000_000L)
        assertEquals(pausedHistory(1)("description").str, "Opening treasury")
        rounds.manage(owner, 1, "resume", 3, "")
        time += 15_000
        assert(rounds.tick())
        assert(!rounds.tick())
        rounds.play(owner, 1, "purchase-request", buy)
        val view = rounds.lobby(owner)("round")
        assertEquals(view("day").num.toInt, 2)
        assertEquals(view("owners")("MYS").str, "Owner")
        assertEquals(view("movements"), Arr(Obj("from" -> "SGP", "to" -> "MYS", "unit" -> "soldiers", "yours" -> true)))
        assert(!rounds.lobby(wing)("round")("movements").arr.exists(move => move("from").str == "THA"))
        assert(!view("owners").obj.contains("SGP"))
        assert(view("countryContacts")("SGP")("industry").bool)
        assertEquals(view("match")("treasury").num.toLong, 3_500_000_000L)
        val income = view("treasuryHistory")(0)
        assertEquals(income, Obj("day" -> 1, "description" -> "Daily income", "amount" -> 500_000_000, "balance" -> jsonNumber(3_500_000_000L)))
        assertEquals(view("treasuryHistory").arr.size, 3)
        assertEquals(rounds.lobby(wing)("round")("treasuryHistory").arr.map(_("amount").num.toLong).toVector,
          Vector(500_000_000L, 5_000_000_000L))
        assert(rounds.lobby(wing)("round")("match")("events")(1)("title").str.contains("blocked"))
        rounds.manage(owner, 1, "end", 3, "")
        assertEquals(rounds.lobby(wing)("round")("standings")(0)("displayName").str, "Wing")
        rounds.manage(owner, 1, "new", 3, "")
        assertEquals(rounds.lobby(wing)("round")("map").str, "world")
        assertEquals(rounds.lobby(wing)("reservations").arr.size, 0)
      }
    finally
      Seq(file, Path.of(name + "-wal"), Path.of(name + "-shm")).foreach(Files.deleteIfExists(_))
  }

  test("a round saved before ledger tracking preserves its balance and records each catch-up payout") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data)
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      rounds.reserve(owner, 1, Some("JPN"))
      rounds.manage(owner, 1, "start", 3, "")
      rounds.play(owner, 1, "industry-purchase", Obj("type" -> "purchase", "country" -> "JPN", "item" -> "industry"))
      time += 60_000
      assert(rounds.tick())
      db.execute("DROP TABLE round_treasury")

      val upgraded = new Rounds(db, game, now, 60_000)
      val imported = upgraded.lobby(owner)("round")("treasuryHistory").arr
      assertEquals(imported.size, 1)
      assertEquals(imported.head("description").str, "Balance when ledger tracking began")
      assertEquals(imported.head("balance").num.toLong, 4_000_000_000L)
      status(409)(upgraded.play(owner, 1, "second-complex", Obj("type" -> "purchase", "country" -> "JPN", "item" -> "industry")))
      time += 120_000
      assert(upgraded.tick())
      assert(!upgraded.tick())
      val view = new Rounds(db, game, now, 60_000).lobby(owner)("round")
      assertEquals(view("phase").str, "ended")
      val history = view("treasuryHistory").arr
      assertEquals(history.take(2).map(_("day").num.toInt).toVector, Vector(3, 2))
      assertEquals(history.map(_("amount").num.toLong).toVector, Vector(1_000_000_000L, 1_000_000_000L, 4_000_000_000L))
      assertEquals(history.head("balance").num.toLong, 6_000_000_000L)
      assertEquals(history.head("balance"), view("match")("treasury"))
    }
  }

  test("a persisted regional round and match can omit their map field") {
    Using.resource(new Database(":memory:")) { db =>
      val now = () => 1_000_000L
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val account = accounts.session(Some(verified(accounts, host, "Owner"))).get
      rounds.manage(account, 1, "map", 30, "asia-pacific")
      rounds.reserve(account, 1, Some("JPN"))
      rounds.manage(account, 1, "start", 30, "")
      db.update("""UPDATE rounds SET state = json_remove(state, '$.map', '$.players[0].match.map',
        '$.players[0].match.territories.JPN.artillery', '$.shelterSeed', '$.players[0].match.recovery') WHERE id = 1""")
      db.update("""UPDATE rounds SET state = json_set(state, '$.players[0].match.territories.KOR.owned', json('true'),
        '$.players[0].match.territories.KOR.industry', json('true')) WHERE id = 1""")
      val round = new Rounds(db, new Game(data), now, 60_000).lobby(account)("round")
      assertEquals(round("map").str, "asia-pacific")
      assertEquals(round("match")("territories").obj.size, 19)
      assertEquals(round("match")("treasury").num.toLong, 5_000_000_000L)
      assertEquals(round("match")("territories")("JPN")("artillery").num.toInt, 0)
      assert(round("match")("recovery").obj.isEmpty)
      assert(!round("owners").obj.contains("KOR"))
      assertEquals(round("garrisons")("KOR").num.toInt, 0)
      assert(round("countryContacts")("KOR")("industry").bool)
      assert(!round.obj.contains("shelterSeed"))
      assert(db.one("SELECT json_extract(state, '$.shelterSeed') FROM rounds WHERE id = 1")(_.getString(1)).exists(_.nonEmpty))
    }
  }

  test("map changes respect reserved seats and the final scheduled payout occurs once") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      def overview = rounds.lobby(owner)("round")
      assertEquals(overview("gameVersion").str, data.gameVersion)
      assertEquals(overview("playerCount").num.toInt, 0)
      assertEquals(overview("availableSeats").num.toInt, 200)
      rounds.reserve(owner, 1, Some("VAT"))
      assertEquals(overview("playerCount").num.toInt, 1)
      assertEquals(overview("availableSeats").num.toInt, 199)
      status(409)(rounds.manage(owner, 1, "map", 30, "asia-pacific"))
      assertEquals(rounds.lobby(owner)("yourCountry").str, "VAT")
      rounds.reserve(owner, 1, Some("JPN"))
      rounds.manage(owner, 1, "map", 30, "asia-pacific")
      assertEquals(overview("availableSeats").num.toInt, 18)
      status(400)(rounds.reserve(owner, 1, Some("VAT")))
      rounds.manage(owner, 1, "start", 1, "")
      assertEquals(overview("availableSeats").num.toInt, 0)
      assertEquals(overview("playerCount").num.toInt, 1)
      status(409)(rounds.manage(owner, 1, "map", 30, "world"))
      time += 4 * 60_000
      assert(rounds.tick())
      assert(!rounds.tick())
      val round = rounds.lobby(owner)("round")
      assertEquals(round("phase").str, "ended")
      assertEquals(round("activeMs").num.toLong, 60_000L)
      assertEquals(round("match")("treasury").num.toLong, 5_500_000_000L)
      assertEquals(round("audit")(0)("action").str, "time-limit")
      assertEquals(round("playerCount").num.toInt, 1)
      assertEquals(round("standings")(0)("displayName").str, "Owner")
      rounds.manage(owner, 1, "new", 1, "")
      assertEquals(overview("playerCount").num.toInt, 0)
      assertEquals(overview("availableSeats").num.toInt, 200)
    }
  }

  test("each of the 200 World countries can reserve, deploy, move and earn income in an authoritative round") {
    var time = 1_000_000L
    val now = () => time
    val world = data.maps("world")
    assertEquals(world.size, 200)
    assertEquals(world.keySet, data.countries.keySet)
    assert(!world.contains("ATA"))
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Pilot"))).get
      for ((home, index) <- world.keys.toVector.sorted.zipWithIndex) {
        val roundId = index + 1L
        val pilot = owner.copy(authenticatedAt = time)
        val links = world(home)
        assert(links.nonEmpty, home)
        assert(links.forall(to => world.get(to).exists(_.contains(home))), home)
        val target = links.toVector.sorted.find(_ != "TUR").getOrElse("TUR")
        rounds.reserve(pilot, roundId, Some(home))
        assertEquals(rounds.lobby(pilot)("yourCountry").str, home)
        rounds.manage(pilot, roundId, "start", 1, "")
        val spawned = rounds.lobby(pilot)("round")
        assertEquals(spawned("airfields"), Arr(home))
        assertEquals(spawned("match")("territories")(home)("soldiers").num.toInt, 1)
        assertEquals(spawned("income")("payout").num.toLong, data.dailyIncome)
        rounds.play(pilot, roundId, "buy-soldiers", Obj("type" -> "purchase", "item" -> "soldiers", "country" -> home))
        rounds.play(pilot, roundId, "buy-artillery", Obj("type" -> "purchase", "item" -> "artillery", "country" -> home))
        if target == "TUR" then rounds.play(pilot, roundId, "buy-pass", Obj("type" -> "purchase", "item" -> "europePass"))
        rounds.play(pilot, roundId, "support", Obj("type" -> "support", "army" -> "artillery", "from" -> home, "to" -> target))
        rounds.play(pilot, roundId, "advance", Obj("type" -> "move", "army" -> "soldiers", "from" -> home, "to" -> target))
        val before = rounds.lobby(pilot)("round")("match")("treasury").num.toLong
        time += 60_000
        assert(rounds.tick(), home)
        val resolved = rounds.lobby(pilot)("round")
        assertEquals(resolved("owners").obj.keySet.toSet, Set(home, target), home)
        assertEquals(resolved("match")("territories")(target)("soldiers").num.toInt, 1, home)
        assertEquals(resolved("match")("treasury").num.toLong, before + 2 * data.dailyIncome, home)
        assertEquals(resolved("treasuryHistory")(0)("amount").num.toLong, 2 * data.dailyIncome, home)
        assertEquals(resolved("phase").str, "ended", home)
        rounds.manage(pilot, roundId, "new", 1, "")
      }
    }
  }

  test("admin day skips settle orders and impacts while preserving the round clock state") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data.copy(openingTreasury = 400_000_000_000L)), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      def view(account: Account = owner) = rounds.lobby(account)("round")
      status(409)(rounds.advanceDays(owner, 1, 1, "skip-in-lobby"))
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("USA"))
      rounds.manage(owner, 1, "start", 4, "")
      status(403)(rounds.advanceDays(rival, 1, 1, "player-skip"))
      rounds.play(owner, 1, "buy-soldiers", Obj("type" -> "purchase", "country" -> "SGP", "item" -> "soldiers"))
      rounds.play(owner, 1, "buy-orbital", Obj("type" -> "purchase", "country" -> "SGP", "item" -> "orbital"))
      rounds.play(owner, 1, "move-soldiers", Obj("type" -> "move", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers"))
      time += 12_345
      rounds.advanceDays(owner, 1, 2, "skip-two-days")
      val advanced = view()
      assertEquals(advanced("resolutionAudio")("march").num.toInt, 1)
      assertEquals(advanced("battleSites"), Arr(Obj("at" -> "MYS", "kind" -> "ground", "day" -> 1)))
      assertEquals(view(rival)("resolutionAudio"), ResolutionAudio().encode)
      assertEquals(view(rival)("battleSites"), Arr())
      assertEquals(advanced("phase").str, "running")
      assertEquals(advanced("day").num.toInt, 3)
      assertEquals(advanced("activeMs").num.toLong, 132_345L)
      assertEquals(advanced("owners")("MYS").str, "Owner")
      assertEquals(advanced("audit")(0)("action").str, "skip-days")
      rounds.advanceDays(owner, 1, 2, "skip-two-days")
      assertEquals(view(), advanced)
      status(409)(rounds.advanceDays(owner, 1, 1, "skip-two-days"))

      val cannon = advanced("orbital")("cannons")(0)("id")
      rounds.play(owner, 1, "buy-tank-for-move", Obj("type" -> "purchase", "country" -> "SGP", "item" -> "tanks"))
      rounds.play(owner, 1, "move-tank", Obj("type" -> "move", "from" -> "SGP", "to" -> "MYS", "army" -> "tanks"))
      assertEquals(view()("resolutionAudio")("tank").num.toInt, 0)
      rounds.play(owner, 1, "launch-orbital", Obj("type" -> "orbital-launch", "cannon" -> cannon, "targets" -> Arr("USA")))
      rounds.manage(owner, 1, "pause", 4, "")
      val frozenOwner = view()
      val frozenRival = view(rival)
      val beforeImpact = view(rival)("match")("treasury")
      time += 70_000
      assert(!rounds.tick())
      assertEquals(view(), frozenOwner)
      assertEquals(view(rival), frozenRival)
      rounds.advanceDays(owner, 1, 1, "skip-while-paused")
      val paused = view(rival)
      assertEquals(view()("resolutionAudio")("tank").num.toInt, 3)
      assertEquals(view()("movements")(0)("unit").str, "tanks")
      assertEquals(paused("resolutionAudio")("tank").num.toInt, 0)
      assertEquals(paused("phase").str, "paused")
      assertEquals(paused("activeMs").num.toLong, 192_345L)
      assertEquals(paused("ruined"), Arr("USA"))
      assertEquals(paused("match")("treasury"), beforeImpact)

      time += 600_000
      status(403)(rounds.advanceDays(owner, 1, 1, "skip-final-day"))
      assertEquals(view(rival), paused)
      val freshOwner = owner.copy(authenticatedAt = time)
      rounds.advanceDays(freshOwner, 1, 1, "skip-final-day")
      assertEquals(view()("phase").str, "ended")
      assertEquals(view()("completedDays").num.toInt, 4)
      assertEquals(view()("activeMs").num.toLong, 240_000L)
      assertEquals(view()("audit")(0)("action").str, "time-limit")
    }
  }

  test("defense affects a battle and capture transfers the complex before income is paid") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("MYS"))
      rounds.manage(owner, 1, "start", 30, "")
      val attack = Obj("type" -> "attack", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers")
      def buy(country: String, item: String) = Obj("type" -> "purchase", "country" -> country, "item" -> item)
      rounds.play(owner, 1, "reserve-soldiers", buy("SGP", "soldiers"))
      rounds.play(rival, 1, "place-complex", Obj("type" -> "purchase", "country" -> "MYS", "item" -> "industry"))
      status(409)(rounds.play(owner, 1, "attack-neutral", Obj("type" -> "attack", "from" -> "SGP", "to" -> "IDN", "army" -> "soldiers")))
      status(409)(rounds.play(owner, 1, "move-rival", Obj("type" -> "move", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers")))
      rounds.play(owner, 1, "ordered-attack", attack)
      rounds.play(rival, 1, "ordered-guard", Obj("type" -> "defend", "from" -> "MYS", "army" -> "soldiers"))
      status(409)(rounds.play(rival, 1, "duplicate-army", Obj("type" -> "move", "from" -> "MYS", "to" -> "THA", "army" -> "soldiers")))
      rounds.play(rival, 1, "reinforce-guard", buy("MYS", "soldiers"))
      time += 60_000
      assert(rounds.tick())
      val held = rounds.lobby(rival)("round")
      assertEquals(held("resolutionAudio")("battle").num.toInt, 1)
      assertEquals(rounds.lobby(owner)("round")("resolutionAudio"), ResolutionAudio(battle = 1).encode)
      assertEquals(held("battleSites"), Arr(Obj("at" -> "MYS", "kind" -> "ground", "day" -> 1)))
      assertEquals(held("owners")("MYS").str, "Rival")
      assertEquals(held("match")("territories")("MYS")("soldiers").num.toInt, 2)
      assertEquals(held("match")("treasury").num.toLong, 3_500_000_000L)
      val repelled = rounds.lobby(owner)("round")("match")
      assertEquals(repelled("territories")("SGP")("soldiers").num.toInt, 1)
      assertEquals(repelled("events")(1)("title").str, "Attack on Malaysia repelled")

      rounds.play(owner, 1, "place-army", buy("SGP", "soldiers"))
      rounds.play(owner, 1, "place-artillery", buy("SGP", "artillery"))
      rounds.play(owner, 1, "support-capture", Obj("type" -> "support", "from" -> "SGP", "to" -> "MYS", "army" -> "artillery"))
      rounds.play(owner, 1, "second-attack", attack)
      rounds.manage(owner, 1, "pause", 30, "")
      time += 120_000
      assert(!rounds.tick())
      assertEquals(rounds.lobby(owner)("round")("owners")("MYS").str, "Rival")
      rounds.manage(owner, 1, "resume", 30, "")
      time += 60_000
      assert(rounds.tick())
      assert(!rounds.tick())
      val captured = rounds.lobby(owner)("round")
      assertEquals(captured("resolutionAudio"), ResolutionAudio(march = 2, battle = 2).encode)
      assertEquals(captured("owners")("MYS").str, "Owner")
      assert(captured("match")("territories")("MYS")("industry").bool)
      assertEquals(captured("match")("territories")("MYS")("soldiers").num.toInt, 1)
      assertEquals(captured("match")("treasury").num.toLong, 5_000_000_000L)
      assertEquals(captured("treasuryHistory")(0)("amount").num.toLong, 1_500_000_000L)
      val defeatedView = rounds.lobby(rival)("round")
      assertEquals(defeatedView("treasuryHistory")(0)("amount").num.toLong, 0L)
      val defeated = defeatedView("match")
      assert(!defeated("territories")("MYS")("owned").bool)
      assert(!defeated("territories")("MYS")("industry").bool)
      assertEquals(defeated("treasury").num.toLong, 3_500_000_000L)
    }
  }

  test("losing an army before its order cannot move a replacement or resolve a second attack") {
    val dataGame = new Game(data)
    val first = dataGame.start("SGP", "world")
    val second = dataGame.start("MYS", "world")
    val third = dataGame.start("THA", "world")
    val attacker = Player(1, "First", "SGP", dataGame.queue(first, Order(1, "SGP", "MYS", "soldiers", "attack")))
    val defender = Player(2, "Second", "MYS", dataGame.queue(second, Order(2, "MYS", "THA", "soldiers", "attack")))
    val other = Player(3, "Third", "THA", third)
    val round = Round(1, "world", 0, "running", 60_000, 30, 0, 0, Some(1_000_000), 3, Vector(attacker, defender, other))
    val resolved = new DayOrders(round, dataGame).resolve()
    assertEquals(resolved.ownership("MYS").accountId, 1L)
    assertEquals(resolved.ownership("THA").accountId, 3L)
    val defeated = resolved.players.find(_.accountId == 2).get.state
    assertEquals(defeated.events(1).title, "Order to Thailand canceled")
    assertEquals(defeated.territories("MYS").soldiers, 0)
  }

  test("ranged Artillery support can change a battle without moving or stacking on the same attack") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      val remote = accounts.session(Some(verified(accounts, "remote@bsd48.org", "Remote"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("THA"))
      rounds.reserve(remote, 1, Some("JPN"))
      rounds.manage(owner, 1, "start", 30, "")
      val buy = Obj("type" -> "purchase", "country" -> "SGP", "item" -> "artillery")
      rounds.play(owner, 1, "buy-first-artillery", buy)
      rounds.play(owner, 1, "buy-second-artillery", buy)
      def order(action: String, from: String, to: String, army: String) = Obj("type" -> action, "from" -> from, "to" -> to, "army" -> army)
      status(409)(rounds.play(owner, 1, "unsupported-neutral-move", order("move", "SGP", "MYS", "artillery")))
      status(409)(rounds.play(owner, 1, "support-too-far", order("support", "SGP", "JPN", "artillery")))
      status(409)(rounds.play(owner, 1, "wrong-army-for-support", order("support", "SGP", "THA", "soldiers")))
      rounds.play(owner, 1, "garrison-singapore", Obj("type" -> "purchase", "country" -> "SGP", "item" -> "soldiers"))
      rounds.play(owner, 1, "ground-leads-move", order("move", "SGP", "MYS", "soldiers"))
      time += 60_000
      assert(rounds.tick())
      rounds.play(rival, 1, "defend-with-soldiers", order("defend", "THA", "THA", "soldiers"))
      rounds.play(owner, 1, "garrison-malaysia", Obj("type" -> "purchase", "country" -> "MYS", "item" -> "soldiers"))
      rounds.play(owner, 1, "ground-attack-first", order("attack", "MYS", "THA", "soldiers"))
      rounds.play(owner, 1, "support-first", order("support", "SGP", "THA", "artillery"))
      rounds.play(owner, 1, "support-second", order("support", "SGP", "THA", "artillery"))
      time += 60_000
      assert(rounds.tick())
      val won = rounds.lobby(owner)("round")
      assertEquals(won("owners")("THA").str, "Owner")
      val state = won("match")
      assertEquals(state("territories")("SGP")("artillery").num.toInt, 2)
      assertEquals(state("territories")("THA")("artillery").num.toInt, 0)
      assertEquals(state("territories")("THA")("soldiers").num.toInt, 1)
      assertEquals(state("treasury").num.toLong, 4_500_000_000L)
      val events = state("events").arr
      assertEquals(events.count(event => event("title").str == "Artillery supported the attack on Thailand"), 1)
      assert(events.exists(event => event("title").str == "Artillery support for Thailand skipped"))
      assert(events.exists(event => event("title").str == "Thailand captured" && event("detail").str.contains("Attack 3 vs defense 2")))
    }
  }

  test("aircraft require an owned airfield and an AC-130 rests after a successful support mission") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data)
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "wing@bsd48.org", "Wing"))).get
      val remote = accounts.session(Some(verified(accounts, "remote@bsd48.org", "Remote"))).get
      val distant = accounts.session(Some(verified(accounts, "distant@bsd48.org", "Distant"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("THA"))
      rounds.reserve(remote, 1, Some("JPN"))
      rounds.reserve(distant, 1, Some("GBR"))
      rounds.manage(owner, 1, "start", 30, "")
      def view = rounds.lobby(owner)("round")
      def purchase(at: String, item: String) = Obj("type" -> "purchase", "country" -> at, "item" -> item)
      def order(action: String, from: String, to: String, army: String) =
        Obj("type" -> action, "from" -> from, "to" -> to, "army" -> army)
      assertEquals(view("airfields").arr.map(_.str).toSet, Set("SGP", "THA", "JPN", "GBR"))
      rounds.play(owner, 1, "buy-ac130", purchase("SGP", "ac130"))
      rounds.play(owner, 1, "buy-ac130", purchase("SGP", "ac130"))
      assertEquals(view("treasuryHistory")(0)("amount").num.toLong, -3_000_000_000L)
      assertEquals(view("treasuryHistory").arr.size, 2)
      status(409)(rounds.play(owner, 1, "foreign-airfield", purchase("THA", "fighter")))
      status(409)(rounds.play(owner, 1, "out-of-range", order("support", "SGP", "GBR", "ac130")))
      rounds.play(owner, 1, "garrison-airfield", purchase("SGP", "soldiers"))
      rounds.play(owner, 1, "claim-malaysia", order("move", "SGP", "MYS", "soldiers"))
      time += 60_000
      assert(rounds.tick())
      status(409)(rounds.play(owner, 1, "requires-airfield", purchase("MYS", "fighter")))
      rounds.play(rival, 1, "guard-with-soldiers", order("defend", "THA", "THA", "soldiers"))
      rounds.play(owner, 1, "attack-thailand", order("attack", "MYS", "THA", "soldiers"))
      val support = order("support", "SGP", "THA", "ac130")
      rounds.play(owner, 1, "air-support", support)
      status(409)(rounds.play(owner, 1, "double-book-aircraft", support))
      time += 60_000
      assert(rounds.tick())
      assertEquals(view("owners")("THA").str, "Owner")
      assertEquals(view("match")("territories")("SGP")("aircraft")("ac130")(0).num.toInt, 4)
      assert(!view("match")("territories")("THA").obj.contains("aircraft"))
      assert(view("match")("events").arr.exists(_("title").str == "AC-130 supported the attack on Thailand"))

      time += 12_345
      rounds.manage(owner, 1, "pause", 30, "")
      val frozen = view
      time += 90_000
      val reopened = new Rounds(db, game, now, 60_000)
      assert(!reopened.tick())
      assertEquals(reopened.lobby(owner)("round"), frozen)
      reopened.manage(owner, 1, "resume", 30, "")
      val nextSupport = order("support", "SGP", "JPN", "ac130")
      status(409)(reopened.play(owner, 1, "rest-day", nextSupport))
      time += 47_654
      assert(!reopened.tick())
      status(409)(reopened.play(owner, 1, "still-resting", nextSupport))
      time += 1
      assert(reopened.tick())
      assertEquals(reopened.lobby(owner)("round")("match")("territories")("SGP")("aircraft")("ac130")(0).num.toInt, 4)
      status(409)(reopened.play(owner, 1, "stale-air-target", support))
      reopened.play(owner, 1, "after-rest", nextSupport)
      assertEquals(reopened.lobby(owner)("round")("match")("orders")(0)("army").str, "ac130")
    }
  }

  test("Triple A guns and a guarding fighter intercept separate sorties at the same day boundary") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "wing@bsd48.org", "Wing"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("MYS"))
      rounds.manage(owner, 1, "start", 30, "")
      def buy(account: Account, id: String, country: String, item: String): Unit =
        rounds.play(account, 1, id, Obj("type" -> "purchase", "country" -> country, "item" -> item))
      buy(rival, "anti-air", "MYS", "aaa")
      status(409)(buy(rival, "second-aa", "MYS", "aaa"))
      buy(rival, "interceptor", "MYS", "fighter")
      buy(rival, "defending-tank", "MYS", "tanks")
      buy(owner, "first-fighter", "SGP", "fighter")
      buy(owner, "second-fighter", "SGP", "fighter")
      buy(owner, "another-soldier", "SGP", "soldiers")
      buy(owner, "keep-airfield-garrison", "SGP", "soldiers")
      rounds.play(rival, 1, "intercept", Obj("type" -> "defend", "from" -> "MYS", "army" -> "fighter"))
      for index <- 1 to 2 do
        rounds.play(owner, 1, s"attack-$index", Obj("type" -> "attack", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers"))
        rounds.play(owner, 1, s"sortie-$index", Obj("type" -> "support", "from" -> "SGP", "to" -> "MYS", "army" -> "fighter"))
      time += 60_000
      assert(rounds.tick())
      val sortieView = rounds.lobby(owner)("round")
      assertEquals(sortieView("resolutionAudio")("aircraft").num.toInt, 1)
      assertEquals(sortieView("movements").arr.count(_("unit").str == "fighter"), 2)
      val attacker = sortieView("match")
      val interceptions = attacker("events").arr.filter(_("title").str == "Air support over Malaysia intercepted")
      assertEquals(interceptions.size, 2)
      assert(interceptions(0)("detail").str.startsWith("A defending Fighter Jet"))
      assert(interceptions(1)("detail").str.startsWith("Triple A guns"))
      assertEquals(attacker("territories")("SGP")("aircraft")("fighter").arr.map(_.num.toInt).toVector, Vector(2, 2))
      val defended = rounds.lobby(rival)("round")
      assertEquals(defended("resolutionAudio")("aircraft").num.toInt, 1)
      assertEquals(defended("movements").arr.filter(_("unit").str == "fighter").toVector,
        Vector(Obj("from" -> "MYS", "to" -> "MYS", "unit" -> "fighter", "yours" -> true)))
      assertEquals(defended("owners")("MYS").str, "Wing")
      assert(defended("match")("territories")("MYS")("airDefense").bool)
    }
  }

  test("ports deploy ships once and destroyers reveal and counter submarines in their own sea zone") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data)
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "wing@bsd48.org", "Wing"))).get
      val inland = accounts.session(Some(verified(accounts, "inland@bsd48.org", "Inland"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("IDN"))
      rounds.reserve(inland, 1, Some("LAO"))
      rounds.manage(owner, 1, "start", 30, "")
      def buy(at: String, item: String) = Obj("type" -> "purchase", "country" -> at, "item" -> item)
      def sail(from: String, to: String, ship: String) = Obj("type" -> "sail", "from" -> from, "to" -> to, "army" -> ship)
      status(409)(rounds.play(inland, 1, "inland-purchase", buy("LAO", "submarines")))
      status(409)(rounds.play(owner, 1, "wrong-port", buy("IDN", "destroyers")))
      rounds.play(owner, 1, "buy-escort", buy("SGP", "destroyers"))
      rounds.play(owner, 1, "buy-escort", buy("SGP", "destroyers"))
      rounds.play(rival, 1, "buy-submarine", buy("IDN", "submarines"))
      rounds.play(rival, 1, "buy-battleship", buy("IDN", "battleship"))
      val departure = rounds.lobby(owner)("round")
      assertEquals(departure("match")("fleet")("SGP")("destroyers").num.toInt, 1)
      assertEquals(departure("treasuryHistory")(0)("amount").num.toLong, -2_500_000_000L)
      assertEquals(departure("treasuryHistory").arr.size, 2)
      assert(!departure("seaContacts")("IDN").obj.contains("submarines"))
      assertEquals(departure("seaContacts")("IDN")("battleship").num.toInt, 1)
      status(409)(rounds.play(owner, 1, "jump-lanes", sail("SGP", "JPN", "destroyers")))
      rounds.play(owner, 1, "sail-escort", sail("SGP", "IDN", "destroyers"))
      status(409)(rounds.play(owner, 1, "double-book-escort", sail("SGP", "MYS", "destroyers")))
      time += 60_000
      assert(rounds.tick())
      val reopened = new Rounds(db, game, now, 60_000)
      val arrived = reopened.lobby(owner)("round")
      assertEquals(arrived("resolutionAudio"), ResolutionAudio(ship = 1).encode)
      assertEquals(arrived("battleSites"), Arr())
      assertEquals(reopened.lobby(inland)("round")("movements"), Arr())
      assertEquals(arrived("owners")("IDN").str, "Wing")
      assert(!arrived("match")("fleet").obj.contains("SGP"))
      assertEquals(arrived("match")("fleet")("IDN")("destroyers").num.toInt, 1)
      assertEquals(arrived("seaContacts")("IDN")("submarines").num.toInt, 1)
      assert(!reopened.lobby(inland)("round")("seaContacts").obj.contains("IDN"))
      reopened.play(owner, 1, "engage-submarine", Obj("type" -> "engage", "from" -> "IDN", "army" -> "destroyers"))
      reopened.play(rival, 1, "escape-submarine", sail("IDN", "PHL", "submarines"))
      time += 60_000
      assert(reopened.tick())
      val outcome = reopened.lobby(owner)("round")
      assertEquals(outcome("resolutionAudio"), ResolutionAudio(battle = 2, ship = 1).encode)
      assertEquals(outcome("battleSites"), Arr(Obj("at" -> "IDN", "kind" -> "naval", "day" -> 2)))
      assertEquals(reopened.lobby(rival)("round")("battleSites"), outcome("battleSites"))
      assertEquals(reopened.lobby(inland)("round")("battleSites"), Arr())
      assertEquals(reopened.lobby(rival)("round")("resolutionAudio")("ship").num.toInt, 0)
      assertEquals(reopened.lobby(rival)("round")("resolutionAudio")("battle").num.toInt, 2)
      assertEquals(reopened.lobby(inland)("round")("resolutionAudio")("battle").num.toInt, 0)
      assertEquals(outcome("match")("fleet")("IDN")("destroyers").num.toInt, 1)
      assert(!outcome("seaContacts")("IDN").obj.contains("submarines"))
      assert(outcome("match")("events").arr.exists(_("detail").str.contains("Destroyers attack 4 vs Submarines defense 1")))
      val defender = reopened.lobby(rival)("round")("match")
      assert(!defender("fleet").obj.contains("PHL"))
      assert(defender("events").arr.exists(_("title").str == "Fleet order in Indonesia waters canceled"))
      reopened.play(rival, 1, "leave-sea-zone", sail("IDN", "PHL", "battleship"))
      time += 60_000
      assert(reopened.tick())
      status(409)(reopened.play(owner, 1, "stale-sea-contact", Obj("type" -> "engage", "from" -> "IDN", "army" -> "destroyers")))
    }
  }

  test("battleship support changes a coastal land battle while fleets remain at sea") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "wing@bsd48.org", "Wing"))).get
      rounds.manage(owner, 1, "map", 30, "asia-pacific")
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("IDN"))
      rounds.manage(owner, 1, "start", 30, "")
      rounds.play(owner, 1, "buy-battleship", Obj("type" -> "purchase", "country" -> "SGP", "item" -> "battleship"))
      rounds.play(rival, 1, "buy-submarine", Obj("type" -> "purchase", "country" -> "IDN", "item" -> "submarines"))
      status(409)(rounds.play(owner, 1, "remote-naval-support",
        Obj("type" -> "support", "from" -> "SGP", "to" -> "IDN", "army" -> "battleship")))
      rounds.play(owner, 1, "sail-to-coast", Obj("type" -> "sail", "from" -> "SGP", "to" -> "IDN", "army" -> "battleship"))
      time += 60_000
      assert(rounds.tick())
      status(409)(rounds.play(owner, 1, "attack-hidden-contact", Obj("type" -> "engage", "from" -> "IDN", "army" -> "battleship")))
      rounds.play(rival, 1, "guard-island", Obj("type" -> "defend", "from" -> "IDN", "army" -> "soldiers"))
      rounds.play(owner, 1, "ground-attack", Obj("type" -> "attack", "from" -> "SGP", "to" -> "IDN", "army" -> "soldiers"))
      rounds.play(owner, 1, "coastal-support", Obj("type" -> "support", "from" -> "IDN", "to" -> "IDN", "army" -> "battleship"))
      time += 60_000
      assert(rounds.tick())
      val captured = rounds.lobby(owner)("round")
      assertEquals(captured("owners")("IDN").str, "Owner")
      assertEquals(captured("match")("fleet")("IDN")("battleship").num.toInt, 1)
      assert(captured("match")("events").arr.exists(_("title").str == "Battleship supported the attack on Indonesia"))
      assertEquals(rounds.lobby(rival)("round")("match")("fleet")("IDN")("submarines").num.toInt, 1)
    }
  }

  test("inventory purchase, confirmed order, pause, restart and impact commit once") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data.copy(openingTreasury = 80_000_000_000L))
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      val other = accounts.session(Some(verified(accounts, "other@bsd48.org", "Other"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("MYS"))
      rounds.reserve(other, 1, Some("THA"))
      rounds.manage(owner, 1, "start", 30, "")
      val buy = Obj("type" -> "purchase", "item" -> "nuke")
      val strike = Obj("type" -> "strike", "to" -> "MYS")
      status(409)(rounds.play(owner, 1, "no-inventory", strike))
      rounds.play(owner, 1, "buy-one", buy)
      rounds.play(owner, 1, "buy-one", buy)
      status(409)(rounds.play(owner, 1, "cannot-afford-second", buy))
      for item <- Vector("industry", "aaa", "fighter", "submarines") do
        rounds.play(rival, 1, s"place-$item", Obj("type" -> "purchase", "item" -> item, "country" -> "MYS"))
      val balanceBefore = rounds.lobby(rival)("round")("match")("treasury")
      val ready = rounds.lobby(owner)("round")
      assertEquals(ready("match")("inventory")("nuke").num.toInt, 1)
      assertEquals(ready("treasuryHistory")(0)("description").str, "Another nuke · Inventory")
      assertEquals(ready("treasuryHistory")(0)("amount").num.toLong, -50_000_000_000L)
      assertEquals(ready("treasuryHistory").arr.size, 2)
      status(409)(rounds.play(owner, 1, "own-target", Obj("type" -> "strike", "to" -> "SGP")))
      status(409)(rounds.play(owner, 1, "neutral-target", Obj("type" -> "strike", "to" -> "IDN")))
      rounds.play(owner, 1, "queue-first", strike)
      status(409)(rounds.play(owner, 1, "already-reserved", Obj("type" -> "strike", "to" -> "THA")))
      val firstId = rounds.lobby(owner)("round")("match")("orders")(0)("id")
      rounds.play(owner, 1, "release-reservation", Obj("type" -> "cancel", "order" -> firstId))
      assertEquals(rounds.lobby(owner)("round")("match")("inventory")("nuke").num.toInt, 1)
      rounds.play(owner, 1, "confirmed-strike", strike)
      rounds.play(owner, 1, "confirmed-strike", strike)
      rounds.play(owner, 1, "soon-invalid-coastal-attack", Obj("type" -> "attack", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers"))
      rounds.manage(owner, 1, "pause", 30, "")
      time += 120_000
      val reopened = new Rounds(db, game, now, 60_000)
      assert(!reopened.tick())
      val paused = reopened.lobby(owner)("round")
      assertEquals(paused("match")("orders").arr.size, 2)
      assertEquals(paused("match")("inventory")("nuke").num.toInt, 1)
      assert(paused("ruined").arr.isEmpty)
      reopened.manage(owner, 1, "resume", 30, "")
      time += 60_000
      assert(reopened.tick())
      assert(!reopened.tick())
      reopened.play(owner, 1, "confirmed-strike", strike)
      val result = new Rounds(db, game, now, 60_000).lobby(owner)("round")
      assertEquals(result("ruined"), Arr("MYS"))
      assert(!result("owners").obj.contains("MYS"))
      assertEquals(result("match")("inventory")("nuke").num.toInt, 0)
      assertEquals(result("match")("territories")("SGP")("soldiers").num.toInt, 1)
      assertEquals(result("match")("events").arr.count(_("title").str == "Malaysia ruined"), 1)
      assert(result("match")("events").arr.exists(_("title").str == "Order to Malaysia canceled"))
      val defeated = reopened.lobby(rival)("round")
      val malaysia = defeated("match")("territories")("MYS")
      assertEquals(malaysia("soldiers").num.toInt, 0)
      assert(!malaysia("industry").bool)
      assert(!malaysia.obj.contains("airDefense"))
      assert(!malaysia.obj.contains("aircraft"))
      assertEquals(defeated("match")("fleet")("MYS")("submarines").num.toInt, 1)
      assertEquals(defeated("match")("treasury"), balanceBefore)
      assertEquals(defeated("treasuryHistory")(0)("amount").num.toInt, 0)
      status(409)(reopened.play(owner, 1, "cannot-reclaim", Obj("type" -> "move", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers")))
      reopened.play(rival, 1, "purchase-without-territory", buy)
      assertEquals(reopened.lobby(rival)("round")("match")("inventory")("nuke").num.toInt, 1)
    }
  }

  test("two players can queue the same target but only the first impact consumes its item") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data.copy(openingTreasury = 55_000_000_000L)), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      val other = accounts.session(Some(verified(accounts, "other@bsd48.org", "Other"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("MYS"))
      rounds.reserve(other, 1, Some("THA"))
      rounds.manage(owner, 1, "start", 30, "")
      for buyer <- Vector(owner, other) do
        rounds.play(buyer, 1, "buy-stock", Obj("type" -> "purchase", "item" -> "nuke"))
        rounds.play(buyer, 1, "queue-impact", Obj("type" -> "strike", "to" -> "MYS"))
      time += 60_000
      assert(rounds.tick())
      val released = rounds.lobby(other)("round")
      assertEquals(released("match")("inventory")("nuke").num.toInt, 1)
      assert(released("match")("orders").arr.isEmpty)
      assert(released("match")("events").arr.exists(_("title").str == "Strike on Malaysia canceled"))
      val settled = rounds.lobby(owner)("round")
      assertEquals(settled("match")("inventory")("nuke").num.toInt, 0)
      assertEquals(settled("ruined"), Arr("MYS"))
      assertEquals(rounds.lobby(rival)("round")("match")("events").arr.count(_("title").str == "Malaysia ruined"), 1)
      rounds.play(other, 1, "use-released-stock", Obj("type" -> "strike", "to" -> "SGP"))
    }
  }

  test("capture updates sight, ship contacts, purchase access and the same day's income for each viewer") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      val remote = accounts.session(Some(verified(accounts, "remote@bsd48.org", "Remote"))).get
      val observer = accounts.session(Some(verified(accounts, "observer@bsd48.org", "Observer"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("MYS"))
      rounds.reserve(remote, 1, Some("THA"))
      rounds.manage(owner, 1, "start", 30, "")
      def buy(place: String, item: String) = Obj("type" -> "purchase", "country" -> place, "item" -> item)
      rounds.play(rival, 1, "malaysia-complex", buy("MYS", "industry"))
      rounds.play(remote, 1, "thai-tanks", buy("THA", "tanks"))
      rounds.play(remote, 1, "thai-fleet", buy("THA", "battleship"))
      val before = rounds.lobby(owner)("round")
      assert(before("countryContacts")("MYS")("industry").bool)
      assertEquals(before("countryContacts")("MYS")("units")("soldiers").num.toInt, 1)
      assertEquals(before("owners")("THA").str, "Remote")
      assert(!before("countryContacts").obj.contains("THA"))
      assert(!before("seaContacts").obj.contains("THA"))
      assertEquals(before("match")("territories")("THA")("tanks").num.toInt, 0)
      val watching = rounds.lobby(observer)("round")
      assert(watching("countryContacts").obj.isEmpty)
      assert(watching("seaContacts").obj.isEmpty)
      assert(watching("treasuryHistory").arr.isEmpty)
      assertEquals(watching("match"), Null)

      status(409)(rounds.play(owner, 1, "buy-before-capture", buy("MYS", "soldiers")))
      rounds.play(owner, 1, "starting-garrison", buy("SGP", "soldiers"))
      val attack = Obj("type" -> "attack", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers")
      rounds.play(owner, 1, "attack-malaysia", attack)
      time += 60_000
      assert(rounds.tick())
      val after = rounds.lobby(owner)("round")
      assertEquals(after("owners")("MYS").str, "Owner")
      assertEquals(after("countryContacts")("THA")("units")("tanks").num.toInt, 1)
      assertEquals(after("seaContacts")("THA")("battleship").num.toInt, 1)
      assertEquals(after("treasuryHistory")(0)("amount").num.toLong, 1_500_000_000L)
      val lost = rounds.lobby(rival)("round")
      assert(lost("visibility")("land").arr.isEmpty)
      assert(lost("visibility")("sea").arr.isEmpty)
      assert(lost("countryContacts").obj.isEmpty)
      assertEquals(lost("treasuryHistory")(0)("amount").num.toLong, 0L)
      status(409)(rounds.play(owner, 1, "stale-ground-target", attack))
      status(409)(rounds.play(rival, 1, "stale-placement", buy("MYS", "soldiers")))
      rounds.play(owner, 1, "reinforce-captured-country", buy("MYS", "soldiers"))
    }
  }

  test("simultaneous purchases cannot spend the same treasury balance twice") {
    val now = () => 1_000_000L
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.manage(owner, 1, "start", 30, "")
      val buy = Obj("type" -> "purchase", "country" -> "SGP", "item" -> "battleship")
      val start = Promise[Unit]()
      val attempts = Vector("first-purchase", "second-purchase").map { key =>
        start.future.map { _ =>
          try
            rounds.play(owner, 1, key, buy)
            200
          catch case error: RequestError => error.status
        }
      }
      start.success(())
      assertEquals(Await.result(Future.sequence(attempts), 5.seconds).sorted, Vector(200, 409))
      val result = rounds.lobby(owner)("round")
      assertEquals(result("match")("treasury").num.toLong, 1_000_000_000L)
      assertEquals(result("match")("fleet")("SGP")("battleship").num.toInt, 1)
      assertEquals(result("treasuryHistory").arr.size, 2)
    }
  }

  test("rugged neutral garrisons persist losses and allow a supported advance after restart") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data)
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val observer = accounts.session(Some(verified(accounts, "observer@bsd48.org", "Observer"))).get
      rounds.reserve(owner, 1, Some("IND"))
      rounds.manage(owner, 1, "start", 30, "")
      def buy(item: String) = Obj("type" -> "purchase", "country" -> "IND", "item" -> item)
      def advance(to: String, army: String) = Obj("type" -> "move", "from" -> "IND", "to" -> to, "army" -> army)
      val initial = rounds.lobby(owner)("round")
      assertEquals(initial("garrisons")("NPL").num.toInt, 1)
      assert(!initial("garrisons").obj.contains("CHE"))
      assert(rounds.lobby(observer)("round")("garrisons").obj.isEmpty)
      rounds.play(owner, 1, "tank", buy("tanks"))
      rounds.play(owner, 1, "artillery", buy("artillery"))
      status(409)(rounds.play(owner, 1, "tank-cannot-claim", advance("NPL", "tanks")))
      rounds.play(owner, 1, "nepal-raid", Obj("type" -> "raid", "from" -> "IND", "to" -> "NPL", "army" -> "tanks"))
      time += 60_000
      assert(rounds.tick())
      val reopened = new Rounds(db, game, now, 60_000)
      val repelled = reopened.lobby(owner)("round")
      assert(!repelled("owners").obj.contains("NPL"))
      assertEquals(repelled("garrisons")("NPL").num.toInt, 0)
      assertEquals(repelled("match")("territories")("IND")("tanks").num.toInt, 0)
      assertEquals(repelled("treasuryHistory")(0)("amount").num.toLong, 500_000_000L)
      assert(repelled("match")("events").arr.exists(event => event("title").str == "Attack on Nepal repelled" &&
        event("detail").str.contains("Attack 2 vs defense 2")))

      reopened.play(owner, 1, "spare-soldiers", buy("soldiers"))
      reopened.play(owner, 1, "keep-india-garrison", buy("soldiers"))
      reopened.play(owner, 1, "claim-nepal", advance("NPL", "soldiers"))
      reopened.play(owner, 1, "advance-bhutan", advance("BTN", "soldiers"))
      reopened.play(owner, 1, "support-bhutan",
        Obj("type" -> "support", "from" -> "IND", "to" -> "BTN", "army" -> "artillery"))
      time += 60_000
      assert(reopened.tick())
      val resolved = reopened.lobby(owner)("round")
      assertEquals(resolved("owners")("NPL").str, "Owner")
      assertEquals(resolved("owners")("BTN").str, "Owner")
      assert(!resolved("garrisons").obj.contains("NPL"))
      assert(!resolved("garrisons").obj.contains("BTN"))
      assert(resolved("match")("events").arr.exists(event => event("title").str == "Bhutan joined your command" &&
        event("detail").str.contains("Attack 3 vs defense 2")))
      assertEquals(resolved("treasuryHistory")(0)("amount").num.toLong, 1_500_000_000L)
    }
  }

  test("rugged terrain affects rival battles and keeps Tank sea landings out of the queue") {
    val game = new Game(data)
    val australian = game.purchase(game.start("AUS", "world"), "AUS", "tanks")
    assert(intercept[RequestError](game.queue(australian, Order(1, "AUS", "PNG", "tanks", "raid"))).message.contains("rugged terrain by sea"))
    assertEquals(game.queue(australian, Order(1, "AUS", "PNG", "soldiers")).orders.size, 1)
    val attacker = game.purchase(game.start("IND", "world"), "IND", "tanks")
    val attacking = game.queue(attacker, Order(1, "IND", "NPL", "tanks", "raid"))
    val defender = game.start("NPL", "world")
    val opened = Round(1, "world", 1, "running", 60_000, 30, 0, 0, Some(1_000_000L), 2,
      Vector(Player(1, "Owner", "IND", attacking), Player(2, "Rival", "NPL", defender)))
    val resolved = new DayOrders(opened, game).resolve()
    assert(!resolved.ownership.contains("NPL"))
    assertEquals(resolved.garrisons("NPL"), 0)
    assertEquals(resolved.players(0).state.territories("IND").tanks, 0)
    assertEquals(resolved.players(1).state.territories("NPL").soldiers, 0)
    assert(resolved.players(0).state.events.exists(_.detail.contains("Rugged terrain: +1 defense, −1 Tank attack.")))
  }

  test("Europe Pass unlocks ordinary entry to Türkiye for one player and one round") {
    val game = new Game(data)
    val greek = game.start("GRC", "world")
    val advance = Order(1, "GRC", "TUR", "soldiers")
    status(409)(game.queue(greek, advance))
    assertEquals(game.queue(game.purchaseInventory(greek, "europePass"), advance).orders, Vector(advance))
    val turkish = game.start("TUR", "world")
    assertEquals(game.queue(turkish, Order(1, "TUR", "GRC", "soldiers")).orders.size, 1)
    val turkishWithGreece = turkish.copy(territories = turkish.territories.updated("GRC", Territory(true, 1, 0, false)))
    assertEquals(game.queue(turkishWithGreece, advance).orders, Vector(advance))
    status(409)(game.purchaseInventory(game.start("JPN", "asia-pacific"), "europePass"))

    Using.resource(new Database(":memory:")) { db =>
      val now = () => 1_000_000L
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val visitor = accounts.session(Some(verified(accounts, "visitor@bsd48.org", "Visitor"))).get
      rounds.reserve(owner, 1, Some("TUR"))
      rounds.reserve(visitor, 1, Some("GRC"))
      rounds.manage(owner, 1, "start", 30, "")
      val attack = Obj("type" -> "attack", "from" -> "GRC", "to" -> "TUR", "army" -> "soldiers")
      val move = Obj("type" -> "move", "from" -> "GRC", "to" -> "TUR", "army" -> "soldiers")
      val pass = Obj("type" -> "purchase", "item" -> "europePass")
      status(409)(rounds.play(visitor, 1, "blocked-entry", attack))
      rounds.play(visitor, 1, "buy-pass", pass)
      rounds.play(visitor, 1, "buy-pass", pass)
      status(409)(rounds.play(visitor, 1, "second-pass", pass))
      val reopened = new Rounds(db, game, now, 60_000)
      status(409)(reopened.play(visitor, 1, "ordinary-ownership-rule", move))
      reopened.play(visitor, 1, "allowed-entry", attack)
      val view = reopened.lobby(visitor)("round")
      assert(view("match")("inventory")("europePass").bool)
      assertEquals(view("match")("orders").arr.size, 1)
      assertEquals(view("treasuryHistory")(0)("amount").num.toLong, -1_000_000_000L)
      assertEquals(view("treasuryHistory").arr.size, 2)
      assert(!reopened.lobby(owner)("round")("match")("inventory")("europePass").bool)
      reopened.manage(owner, 1, "end", 30, "")
      reopened.manage(owner, 1, "new", 30, "")
      reopened.reserve(visitor, 2, Some("GRC"))
      reopened.manage(owner, 2, "start", 30, "")
      assert(!reopened.lobby(visitor)("round")("match")("inventory")("europePass").bool)
    }
  }

  test("ICBM reserves one purchase and removes only the selected scouted ground stack") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data.copy(openingTreasury = 20_000_000_000L))
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      val other = accounts.session(Some(verified(accounts, "other@bsd48.org", "Other"))).get
      val distant = accounts.session(Some(verified(accounts, "distant@bsd48.org", "Distant"))).get
      for (player, country) <- Vector(owner -> "SGP", rival -> "MYS", other -> "THA", distant -> "JPN") do
        rounds.reserve(player, 1, Some(country))
      rounds.manage(owner, 1, "start", 30, "")
      val buy = Obj("type" -> "purchase", "item" -> "icbm")
      def target(country: String, army: String = "tanks") = Obj("type" -> "icbm", "to" -> country, "army" -> army)
      status(409)(rounds.play(owner, 1, "no-stock", target("MYS")))
      rounds.play(owner, 1, "buy-icbm", buy)
      rounds.play(owner, 1, "buy-icbm", buy)
      assertEquals(rounds.lobby(owner)("round")("treasuryHistory")(0)("amount").num.toLong, -10_000_000_000L)
      status(409)(rounds.play(owner, 1, "hidden-stack", target("JPN")))
      status(409)(rounds.play(owner, 1, "own-stack", target("SGP")))
      status(409)(rounds.play(owner, 1, "empty-stack", target("MYS", "tanks")))
      for item <- Vector("soldiers", "tanks", "industry") do
        rounds.play(rival, 1, s"buy-$item", Obj("type" -> "purchase", "item" -> item, "country" -> "MYS"))
      rounds.play(owner, 1, "queue-icbm", target("MYS"))
      status(409)(rounds.play(owner, 1, "duplicate-stack", target("MYS")))
      status(409)(rounds.play(owner, 1, "reserved-for-tanks", target("MYS", "soldiers")))
      rounds.play(other, 1, "buy-other-icbm", buy)
      rounds.play(other, 1, "queue-later-icbm", target("MYS"))
      rounds.manage(owner, 1, "pause", 30, "")
      time += 120_000
      val reopened = new Rounds(db, game, now, 60_000)
      assert(!reopened.tick())
      assertEquals(reopened.lobby(owner)("round")("match")("orders").arr.size, 1)
      reopened.manage(owner, 1, "resume", 30, "")
      time += 60_000
      assert(reopened.tick())
      reopened.play(owner, 1, "queue-icbm", target("MYS"))
      val outcome = reopened.lobby(rival)("round")
      val malaysia = outcome("match")("territories")("MYS")
      assertEquals(malaysia("soldiers").num.toInt, 2)
      assertEquals(malaysia("tanks").num.toInt, 0)
      assert(malaysia("industry").bool)
      assertEquals(outcome("owners")("MYS").str, "Rival")
      assert(outcome("ruined").arr.isEmpty)
      assertEquals(outcome("treasuryHistory")(0)("amount").num.toLong, 1_000_000_000L)
      assertEquals(outcome("match")("events").arr.count(_("title").str == "ICBM strike in Malaysia resolved"), 1)
      assertEquals(reopened.lobby(owner)("round")("match")("inventory")("icbm").num.toInt, 0)
      assertEquals(reopened.lobby(other)("round")("match")("inventory")("icbm").num.toInt, 1)
    }
  }

  test("Hyperloop multiplies total income at zero, one, two and five stations") {
    val game = new Game(data.copy(openingTreasury = 300_000_000_000L))
    val start = game.start("SGP", "world")
    assertEquals(game.income(start, true), (500_000_000L, 0, 500_000_000L))
    status(409)(game.purchase(start, "SGP", "hyperloop"))
    val one = game.purchase(start, "SGP", "hyperloop", hyperloopEnabled = true)
    assertEquals(game.income(one, true), (500_000_000L, 1, 550_000_000L))
    status(409)(game.purchase(one, "SGP", "hyperloop", hyperloopEnabled = true))
    status(409)(game.purchase(one, "MYS", "hyperloop", hyperloopEnabled = true))
    val otherCountries = Vector("MYS", "IDN", "THA", "JPN", "KOR")
    val withComplex = game.purchase(one, "SGP", "industry")
    val expanded = withComplex.copy(territories = withComplex.territories ++ otherCountries.map(_ -> Territory(true, 1, 0, false)))
    val two = game.purchase(expanded, "MYS", "hyperloop", hyperloopEnabled = true)
    assertEquals(game.income(two, true), (3_500_000_000L, 2, 4_235_000_000L))
    val max = otherCountries.slice(1, 4).foldLeft(two) { (state, country) =>
      game.purchase(state, country, "hyperloop", hyperloopEnabled = true)
    }
    assertEquals(game.income(max, true), (3_500_000_000L, 5, 5_636_785_000L))
    status(409)(game.purchase(max, "KOR", "hyperloop", hyperloopEnabled = true))
  }

  test("Hyperloop and Fallout Shelter survive restart, transfer on capture and are destroyed on ruin") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data.copy(openingTreasury = 120_000_000_000L))
      val rounds = new Rounds(db, game, now, 60_000, enableHyperloop = true)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("MYS"))
      rounds.manage(owner, 1, "start", 30, "")
      def buy(country: String, item: String) = Obj("type" -> "purchase", "item" -> item, "country" -> country)
      rounds.play(rival, 1, "install-station", buy("MYS", "hyperloop"))
      rounds.play(rival, 1, "install-shelter", buy("MYS", "shelter"))
      rounds.play(rival, 1, "install-complex", buy("MYS", "industry"))
      rounds.play(rival, 1, "buy-nuke", Obj("type" -> "purchase", "item" -> "nuke"))
      rounds.play(owner, 1, "buy-soldiers", buy("SGP", "soldiers"))
      rounds.play(owner, 1, "capture", Obj("type" -> "attack", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers"))
      val reopened = new Rounds(db, game, now, 60_000)
      val installed = reopened.lobby(rival)("round")
      assert(installed("hyperloopEnabled").bool)
      assert(installed("match")("territories")("MYS")("shelter").bool)
      assertEquals(installed("income")("payout").num.toLong, 1_100_000_000L)
      time += 60_000
      assert(reopened.tick())
      val captured = reopened.lobby(owner)("round")
      assert(captured("match")("territories")("MYS")("hyperloop").bool)
      assert(captured("match")("territories")("MYS")("shelter").bool)
      assertEquals(captured("income")("activeStations").num.toInt, 1)
      assertEquals(captured("treasuryHistory")(0)("amount").num.toLong, 1_650_000_000L)
      assertEquals(reopened.lobby(rival)("round")("income")("activeStations").num.toInt, 0)
      reopened.play(rival, 1, "ruin-captured-station", Obj("type" -> "strike", "to" -> "MYS"))
      time += 60_000
      assert(reopened.tick())
      val after = reopened.lobby(owner)("round")
      assert(!after("match")("territories")("MYS").obj.contains("hyperloop"))
      assert(!after("match")("territories")("MYS").obj.contains("shelter"))
      assertEquals(after("income")("activeStations").num.toInt, 0)
      assertEquals(after("treasuryHistory")(0)("amount").num.toLong, 500_000_000L)
    }
  }

  test("Fallout Shelter caps occupancy and rolls deterministically for each supported hit") {
    val rules = data.shelter
    val stationed = Territory(true, 10, 12, false, artillery = 6,
      aircraft = Map("fighter" -> Vector(1), "ac130" -> Vector(1)), shelter = true)
    val threatened = Map("soldiers" -> 10, "tanks" -> 12, "artillery" -> 6, "fighter" -> 1, "ac130" -> 1)
    assertEquals(rules.protectedArmies(stationed), Vector("tanks" -> 12, "artillery" -> 6, "soldiers" -> 2))
    assertEquals(rules.protectedArmies(stationed.copy(shelter = false)), Vector.empty)
    assertEquals(rules.protectedArmies(stationed.copy(soldiers = 0, tanks = 0, artillery = 0)), Vector.empty)
    assertEquals((rules.nuke, rules.orbitalV1, rules.railgun), (75, 50, 30))

    val expected = Vector(
      ShelterHit.Nuke -> Map("tanks" -> 10, "artillery" -> 4, "soldiers" -> 2),
      ShelterHit.OrbitalV1 -> Map("tanks" -> 6, "artillery" -> 2, "soldiers" -> 2),
      ShelterHit.Railgun -> Map("tanks" -> 3, "artillery" -> 3, "soldiers" -> 1))
    for (hit, survivors) <- expected do
      assertEquals(rules.survivors(stationed, threatened, hit, "pilot", 2, "MYS"), survivors)
      assertEquals(rules.survivors(stationed, threatened.toVector.reverse.toMap, hit, "pilot", 2, "MYS"), survivors)
    val certain = rules.copy(railgun = 100)
    assertEquals(certain.survivors(stationed, Map("soldiers" -> 4), ShelterHit.Railgun, "pilot", 2, "MYS"), Map("soldiers" -> 2))
    assertEquals(certain.survivors(stationed, Map("tanks" -> 4), ShelterHit.Railgun, "pilot", 2, "MYS"), Map("tanks" -> 4))
  }

  test("Fallout Shelter saves eligible armies to private recovery once and redeployment uses the existing army stack") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data.copy(openingTreasury = 100_000_000_000L))
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val defender = accounts.session(Some(verified(accounts, "defender@bsd48.org", "Defender"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(defender, 1, Some("THA"))
      rounds.manage(owner, 1, "start", 30, "")
      db.update("UPDATE rounds SET state = json_set(state, '$.shelterSeed', ?) WHERE id = 1", "pilot")
      rounds.play(defender, 1, "garrison-thailand", Obj("type" -> "purchase", "country" -> "THA", "item" -> "soldiers"))
      rounds.play(defender, 1, "claim-malaysia", Obj("type" -> "move", "from" -> "THA", "to" -> "MYS", "army" -> "soldiers"))
      time += 60_000
      assert(rounds.tick())
      def purchase(country: String, item: String) = Obj("type" -> "purchase", "country" -> country, "item" -> item)
      val shelter = purchase("MYS", "shelter")
      status(409)(rounds.play(owner, 1, "foreign-shelter", shelter))
      rounds.play(defender, 1, "place-shelter", shelter)
      rounds.play(defender, 1, "place-shelter", shelter)
      status(409)(rounds.play(defender, 1, "second-shelter", shelter))
      val installed = rounds.lobby(defender)("round")
      assert(installed("match")("territories")("MYS")("shelter").bool)
      assertEquals(installed("treasuryHistory")(0)("amount").num.toLong, -20_000_000_000L)
      assert(rounds.lobby(owner)("round")("countryContacts")("MYS")("shelter").bool)
      for (army, count) <- Vector("tanks" -> 12, "artillery" -> 6, "soldiers" -> 9); index <- 1 to count do
        rounds.play(defender, 1, s"place-$army-$index", purchase("MYS", army))
      rounds.play(defender, 1, "place-complex", purchase("MYS", "industry"))
      rounds.play(owner, 1, "buy-nuke", Obj("type" -> "purchase", "item" -> "nuke"))
      val strike = Obj("type" -> "strike", "to" -> "MYS")
      rounds.play(owner, 1, "strike-malaysia", strike)
      rounds.manage(owner, 1, "pause", 30, "")
      time += 90_000

      val reopened = new Rounds(db, game, now, 60_000)
      assert(!reopened.tick())
      assert(reopened.lobby(defender)("round")("match")("recovery").obj.isEmpty)
      reopened.manage(owner, 1, "resume", 30, "")
      time += 60_000
      assert(reopened.tick())
      assert(!reopened.tick())
      reopened.play(owner, 1, "strike-malaysia", strike)
      val resolved = reopened.lobby(defender)("round")
      val survived = Obj("tanks" -> 10, "artillery" -> 4, "soldiers" -> 2)
      assertEquals(resolved("match")("recovery"), survived)
      assertEquals(resolved("ruined"), Arr("MYS"))
      val malaysia = resolved("match")("territories")("MYS")
      assert(!malaysia.obj.contains("shelter"))
      assert(!malaysia("industry").bool)
      assertEquals(malaysia("soldiers").num.toInt, 0)
      assertEquals(resolved("treasuryHistory")(0)("amount").num.toLong, 500_000_000L)
      assertEquals(resolved("match")("events").arr.count(_("title").str == "Fallout Shelter in Malaysia"), 1)
      val opposingView = reopened.lobby(owner)("round")
      assert(opposingView("match")("recovery").obj.isEmpty)
      assert(!opposingView("match")("events").arr.exists(_("title").str == "Fallout Shelter in Malaysia"))

      def redeploy(country: String, count: Int) = Obj("type" -> "redeploy", "country" -> country, "army" -> "tanks", "count" -> count)
      status(409)(reopened.play(defender, 1, "ruined-redeployment", redeploy("MYS", 4)))
      status(409)(reopened.play(defender, 1, "rival-redeployment", redeploy("SGP", 4)))
      status(409)(reopened.play(defender, 1, "overdraw-pool", redeploy("THA", 11)))
      status(409)(reopened.play(defender, 1, "empty-redeployment", redeploy("THA", 0)))
      reopened.play(defender, 1, "redeploy-tanks", redeploy("THA", 4))
      reopened.play(defender, 1, "redeploy-tanks", redeploy("THA", 4))
      val after = new Rounds(db, game, now, 60_000).lobby(defender)("round")
      assertEquals(after("match")("recovery")("tanks").num.toInt, 6)
      assertEquals(after("match")("territories")("THA")("tanks").num.toInt, 4)
      assertEquals(after("match")("treasury"), resolved("match")("treasury"))
      reopened.play(defender, 1, "order-redeployed-tank", Obj("type" -> "defend", "from" -> "THA", "army" -> "tanks"))
    }
  }

  test("railgun mounts enforce scouted range, share Battleship orders, and resolve at most four armies") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data.copy(openingTreasury = 120_000_000_000L))
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val india = accounts.session(Some(verified(accounts, "india@bsd48.org", "India"))).get
      val myanmar = accounts.session(Some(verified(accounts, "myanmar@bsd48.org", "Myanmar"))).get
      val nepal = accounts.session(Some(verified(accounts, "nepal@bsd48.org", "Nepal"))).get
      for (account, country) <- Vector(owner -> "SGP", india -> "IND", myanmar -> "MMR", nepal -> "NPL") do
        rounds.reserve(account, 1, Some(country))
      rounds.manage(owner, 1, "start", 30, "")
      db.update("UPDATE rounds SET state = json_set(state, '$.shelterSeed', ?) WHERE id = 1", "railgun-test")
      def view(account: Account) = rounds.lobby(account)("round")
      def buy(item: String, country: String, mount: String = "country") =
        Obj("type" -> "purchase", "country" -> country, "item" -> item, "mount" -> mount)
      def fire(to: String, mount: String, count: Int = 4) =
        Obj("type" -> "railgun", "from" -> "SGP", "to" -> to, "mount" -> mount, "army" -> "soldiers", "count" -> count)
      def sail(ship: String) = Obj("type" -> "sail", "from" -> "SGP", "to" -> "MYS", "army" -> ship)

      status(409)(rounds.play(owner, 1, "foreign-turret", buy("railgun", "IND")))
      status(409)(rounds.play(owner, 1, "no-battleship", buy("railgun", "SGP", "battleship")))
      rounds.play(owner, 1, "buy-land-turret", buy("railgun", "SGP"))
      status(409)(rounds.play(owner, 1, "duplicate-land-turret", buy("railgun", "SGP")))
      rounds.play(owner, 1, "buy-battleship", buy("battleship", "SGP"))
      rounds.play(owner, 1, "pre-mount-sail", sail("battleship"))
      status(409)(rounds.play(owner, 1, "reserved-battleship", buy("railgun", "SGP", "battleship")))
      val sailId = view(owner)("match")("orders")(0)("id")
      rounds.play(owner, 1, "release-battleship", Obj("type" -> "cancel", "order" -> sailId))
      rounds.play(owner, 1, "buy-naval-turret", buy("railgun", "SGP", "battleship"))
      rounds.play(owner, 1, "buy-naval-turret", buy("railgun", "SGP", "battleship"))
      val mounted = view(owner)
      assertEquals(mounted("match")("fleet")("SGP"), Obj(Game.RailgunBattleship -> 1))
      assertEquals(mounted("treasuryHistory")(0)("amount").num.toLong, -30_000_000_000L)
      assertEquals(mounted("treasuryHistory").arr.count(_("amount").num.toLong == -30_000_000_000L), 2)

      status(409)(rounds.play(owner, 1, "unscouted", fire("IND", "country", 1)))
      db.update("""UPDATE rounds SET state = json_set(state, '$.players[0].match.territories.CHN.owned', json('true'),
        '$.players[0].match.territories.CHN.soldiers', 1)
        WHERE id = 1""")
      assert(view(owner)("countryContacts").obj.contains("NPL"))
      for (defender, country) <- Vector(india -> "IND", myanmar -> "MMR"); number <- 1 to 4 do
        rounds.play(defender, 1, s"reinforce-$number", buy("soldiers", country))
      rounds.play(myanmar, 1, "place-shelter", buy("shelter", "MMR"))
      rounds.play(myanmar, 1, "place-complex", buy("industry", "MMR"))
      status(409)(rounds.play(owner, 1, "too-far-land", fire("NPL", "country", 1)))
      status(409)(rounds.play(owner, 1, "too-far-at-sea", fire("IND", "battleship")))
      status(409)(rounds.play(owner, 1, "over-cap", fire("IND", "country", 5)))
      rounds.play(owner, 1, "fire-land", fire("IND", "country"))
      status(409)(rounds.play(owner, 1, "second-land-shot", fire("IND", "country", 1)))
      rounds.play(owner, 1, "fire-at-sea", fire("MMR", "battleship"))
      status(409)(rounds.play(owner, 1, "second-naval-shot", fire("MMR", "battleship", 1)))
      status(409)(rounds.play(owner, 1, "sail-while-assigned", sail(Game.RailgunBattleship)))
      assertEquals(view(owner)("match")("orders").arr.map(_("count").num.toInt).toVector, Vector(4, 4))

      rounds.manage(owner, 1, "pause", 30, "")
      time += 90_000
      val reopened = new Rounds(db, game, now, 60_000)
      assert(!reopened.tick())
      reopened.manage(owner, 1, "resume", 30, "")
      time += 60_000
      assert(reopened.tick())
      reopened.play(owner, 1, "fire-at-sea", fire("MMR", "battleship"))
      assertEquals(view(india)("match")("territories")("IND")("soldiers").num.toInt, 1)
      val defended = view(myanmar)("match")
      assertEquals(defended("territories")("MMR")("soldiers").num.toInt, 3)
      assert(defended("territories")("MMR")("industry").bool)
      assert(defended("territories")("MMR")("shelter").bool)
      assert(defended("recovery").obj.isEmpty)
      assert(view(owner)("ruined").arr.isEmpty)

      reopened.play(owner, 1, "sail-mounted-ship", sail(Game.RailgunBattleship))
      time += 60_000
      assert(reopened.tick())
      assertEquals(view(owner)("match")("fleet")("MYS"), Obj(Game.RailgunBattleship -> 1))
      assert(!view(owner)("match")("fleet").obj.contains("SGP"))
    }
  }

  test("a sunk Railgun Battleship loses its pending shot") {
    val game = new Game(data.copy(openingTreasury = 80_000_000_000L))
    val ship = Game.RailgunBattleship
    val gunner = game.mountRailgun(game.purchase(game.start("SGP", "world"), "SGP", "battleship"), "SGP")
    val enemy = game.start("MYS", "world").changeShip("SGP", "battleship", 1)
    val engage = game.queueFleet(enemy, Order(1, "SGP", "SGP", "battleship", "engage"))
    val fire = game.queueRailgun(gunner, Order(2, "SGP", "MYS", ship, "railgun", Some("soldiers")), 1)
    val round = Round(1, "world", 1, "running", 60_000, 30, 0, 0, Some(1_000_000L), 3,
      Vector(Player(1, "Gunner", "SGP", fire), Player(2, "Defender", "MYS", engage)))
    val resolved = new DayOrders(round, game).resolve()
    val gunnerAfter = resolved.players(0).state
    assert(gunnerAfter.ships("SGP").isEmpty)
    assert(resolved.players(1).state.ships("SGP").isEmpty)
    assertEquals(resolved.players(1).state.territories("MYS").soldiers, 1)
    assert(gunnerAfter.events.exists(_.title == "Railgun shot at Malaysia canceled"))
  }

  test("losing the last Soldiers army neutralizes a country and leaves stationary structures for occupation") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("MYS"))
      rounds.manage(owner, 1, "start", 30, "")
      rounds.play(rival, 1, "complex", Obj("type" -> "purchase", "item" -> "industry", "country" -> "MYS"))
      rounds.play(rival, 1, "stationary-air-defense", Obj("type" -> "purchase", "item" -> "aaa", "country" -> "MYS"))
      rounds.play(owner, 1, "tank", Obj("type" -> "purchase", "item" -> "tanks", "country" -> "SGP"))
      def order(action: String, army: String) = Obj("type" -> action, "from" -> "SGP", "to" -> "MYS", "army" -> army)
      status(409)(rounds.play(owner, 1, "tank-cannot-occupy", order("attack", "tanks")))
      rounds.play(owner, 1, "raid-malaysia", order("raid", "tanks"))
      time += 60_000
      assert(rounds.tick())
      val afterRaid = rounds.lobby(rival)("round")
      assert(!afterRaid("owners").obj.contains("MYS"))
      assertEquals(afterRaid("match")("territories")("MYS")("soldiers").num.toInt, 0)
      assertEquals(afterRaid("treasuryHistory")(0)("amount").num.toLong, 0L)
      val reopened = new Rounds(db, new Game(data), now, 60_000)
      val scout = reopened.lobby(owner)("round")
      assertEquals(scout("match")("territories")("SGP")("tanks").num.toInt, 1)
      assertEquals(scout("garrisons")("MYS").num.toInt, 0)
      assert(scout("countryContacts")("MYS")("industry").bool)
      assert(scout("countryContacts")("MYS")("airDefense").bool)
      status(409)(reopened.play(rival, 1, "cannot-buy-on-vacant-country", Obj("type" -> "purchase", "item" -> "soldiers", "country" -> "MYS")))
      reopened.play(owner, 1, "keep-home-garrison", Obj("type" -> "purchase", "item" -> "soldiers", "country" -> "SGP"))
      reopened.play(owner, 1, "occupy-malaysia", order("move", "soldiers"))
      time += 60_000
      assert(rounds.tick())
      val occupied = rounds.lobby(owner)("round")
      assertEquals(occupied("owners")("MYS").str, "Owner")
      assertEquals(occupied("match")("territories")("MYS")("soldiers").num.toInt, 1)
      assert(occupied("match")("territories")("MYS")("industry").bool)
      assert(occupied("match")("territories")("MYS")("airDefense").bool)
      assertEquals(occupied("treasuryHistory")(0)("amount").num.toLong, 1_500_000_000L)
    }
  }

  test("commander proposals are private and automatic actions respect opt-in, budgets, limits and stop") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data)
      val rounds = new Rounds(db, game, now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("JPN"))
      rounds.manage(owner, 1, "start", 30, "")
      def snapshot = rounds.lobby(owner)("round")
      def settings(budget: Long, actions: Int) = Obj("type" -> "commander-settings", "budget" -> jsonNumber(budget), "actions" -> actions)
      status(409)(rounds.play(owner, 1, "without-unlock", settings(0, 1)))
      val unlock = Obj("type" -> "purchase", "item" -> "commander")
      rounds.play(owner, 1, "unlock", unlock)
      rounds.play(owner, 1, "unlock", unlock)
      assert(!snapshot("match")("commander")("automatic").bool)
      assertEquals(snapshot("treasuryHistory")(0)("amount").num.toLong, -100_000_000L)
      assert(rounds.lobby(rival)("round")("commanderProposals").arr.isEmpty)
      rounds.play(owner, 1, "keep-commander-garrison", Obj("type" -> "purchase", "item" -> "soldiers", "country" -> "SGP"))
      val proposal = snapshot("commanderProposals")(0)("id").str
      val accept = Obj("type" -> "commander-accept", "proposal" -> proposal)
      rounds.play(owner, 1, "choose-proposal", accept)
      rounds.play(owner, 1, "choose-proposal", accept)
      status(409)(rounds.play(owner, 1, "stale-proposal", accept))
      assertEquals(snapshot("match")("commander")("log").arr.size, 1)
      assert(!snapshot("match")("commander")("log")(0)("automatic").bool)
      time += 60_000
      assert(rounds.tick())
      assertEquals(snapshot("owners").obj.iterator.count(_._2.str == "Owner"), 2)

      val territories = snapshot("match")("territories").obj.iterator.collect { case (id, value) if value("owned").bool => id }.toSet
      val nearby = territories.flatMap(data.maps("world")) -- territories
      val defended = Obj.from(nearby.iterator.map(id => id -> ujson.Num(4)))
      db.update("UPDATE rounds SET state = json_set(state, '$.garrisons', json(?)) WHERE id = 1", ujson.write(defended))
      rounds.play(owner, 1, "tight-budget", settings(1_000_000_000L, 3))
      time += 60_000
      assert(rounds.tick())
      assertEquals(snapshot("match")("commander")("log").arr.size, 1)
      rounds.play(owner, 1, "one-action", settings(4_000_000_000L, 1))
      val reopened = new Rounds(db, game, now, 60_000)
      time += 60_000
      assert(reopened.tick())
      assert(!reopened.tick())
      assertEquals(snapshot("match")("commander")("log").arr.size, 2)
      assert(snapshot("match")("commander")("log")(0)("automatic").bool)
      assertEquals(snapshot("treasuryHistory")(0)("amount").num.toLong, 1_500_000_000L)
      assertEquals(snapshot("treasuryHistory")(1)("amount").num.toLong, -2_000_000_000L)
      reopened.manage(owner, 1, "pause", 30, "")
      reopened.play(owner, 1, "stop", Obj("type" -> "commander-stop"))
      time += 120_000
      assert(!reopened.tick())
      reopened.manage(owner, 1, "resume", 30, "")
      time += 60_000
      assert(reopened.tick())
      assert(!snapshot("match")("commander")("automatic").bool)
      assertEquals(snapshot("match")("commander")("log").arr.size, 2)
    }
  }

  test("orbital salvos warn only affected defenders and an interception at the deadline cancels both targets once") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val game = new Game(data.copy(openingTreasury = 950_000_000_000L))
      var rounds = new Rounds(db, game, now, 60_000)
      val ownerSession = verified(accounts, host, "Owner")
      val firstSession = verified(accounts, "one@bsd48.org", "First")
      val owner = accounts.session(Some(ownerSession)).get
      val first = accounts.session(Some(firstSession)).get
      val second = accounts.session(Some(verified(accounts, "two@bsd48.org", "Second"))).get
      val observer = accounts.session(Some(verified(accounts, "observer@bsd48.org", "Observer"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(first, 1, Some("MYS"))
      rounds.reserve(second, 1, Some("NZL"))
      rounds.manage(owner, 1, "start", 30, "")
      def view(player: Account) = rounds.lobby(player)("round")
      def orbital(player: Account) = view(player)("orbital")
      def buy(item: String, country: String) = Obj("type" -> "purchase", "item" -> item, "country" -> country)
      def cannon = orbital(owner)("cannons")(0)
      def fire(targets: String*) = Obj("type" -> "orbital-launch", "cannon" -> cannon("id"), "targets" -> Arr.from(targets))
      val client = HttpClient.newHttpClient()
      def submit(session: String, requestId: String, fields: Obj): Unit =
        Using.resource(new Web(db, accounts, rounds, data, Path.of("../dist"), 0, Some(origin))) { app =>
          app.start()
          val body = Obj.from(fields.obj ++ Obj("roundId" -> "1", "requestId" -> requestId).obj)
          val request = HttpRequest.newBuilder(URI.create(s"http://127.0.0.1:${app.addressPort}/api/round/command"))
            .timeout(Duration.ofSeconds(5)).header("Origin", origin).header("Content-Type", "application/json")
            .header("Cookie", s"aw3_session=$session")
            .POST(HttpRequest.BodyPublishers.ofString(ujson.write(body))).build()
          val response = client.send(request, HttpResponse.BodyHandlers.ofString())
          assertEquals(response.statusCode(), 200, response.body())
        }
      val buyCannon = buy("orbital", "SGP")
      rounds.play(owner, 1, "place-cannon", buyCannon)
      rounds.play(owner, 1, "place-cannon", buyCannon)
      status(409)(rounds.play(owner, 1, "duplicate-base", buyCannon))
      status(409)(rounds.play(second, 1, "foreign-base", buyCannon))
      assertEquals(cannon("phase").str, "charging")
      assertEquals(view(owner)("treasuryHistory")(0)("amount").num.toLong, -300_000_000_000L)
      status(409)(rounds.play(owner, 1, "early-launch", fire("MYS")))
      assert(orbital(second)("contacts").arr.isEmpty)
      time += 30_000
      rounds.manage(owner, 1, "pause", 30, "")
      val frozenCharge = cannon
      time += 180_000
      rounds = new Rounds(db, game, now, 60_000)
      assert(!rounds.tick())
      assertEquals(cannon, frozenCharge)
      assertEquals(view(owner)("activeMs").num.toLong, 30_000L)
      rounds.manage(owner, 1, "resume", 30, "")
      time += 90_000
      assert(rounds.tick())
      assertEquals(cannon("charges").num.toInt, 1)
      status(400)(rounds.play(owner, 1, "too-many-targets", fire("MYS", "NZL")))
      time += 60_000
      assert(rounds.tick())
      assertEquals(cannon("charges").num.toInt, 2)
      status(400)(rounds.play(owner, 1, "repeated-target", fire("MYS", "MYS")))
      val fireBoth = fire("MYS", "NZL")
      rounds.play(owner, 1, "launch-pair", fireBoth)
      rounds.play(owner, 1, "launch-pair", fireBoth)
      val warning = orbital(first)("warnings")(0)
      assertEquals(warning("targets"), Arr("MYS"))
      assertEquals(orbital(second)("warnings")(0)("targets"), Arr("NZL"))
      assertEquals(orbital(second)("contacts")(0)("base").str, "SGP")
      assert(orbital(observer)("warnings").arr.isEmpty)
      assert(orbital(observer)("contacts").arr.isEmpty)
      assert(view(first)("scenes").arr.isEmpty)
      val intercept = Obj("type" -> "orbital-intercept", "salvo" -> warning("id"))
      status(409)(rounds.play(owner, 1, "intercept-own-salvo", intercept))
      time += 5_000
      rounds.manage(owner, 1, "pause", 30, "")
      time += 120_000
      rounds = new Rounds(db, game, now, 60_000)
      assert(!rounds.tick())
      assertEquals(view(first)("activeMs").num.toLong, 185_000L)
      assertEquals(orbital(first)("warnings")(0), warning)
      status(409)(rounds.play(first, 1, "intercept-paused", intercept))
      rounds.manage(owner, 1, "resume", 30, "")
      time += 10_000
      assert(!rounds.tick())
      val simultaneous = Vector(first, second).map { defender => Future {
        try
          rounds.play(defender, 1, "intercept-pair", intercept)
          Some(defender)
        catch case RequestError(409, _) => None
      }}
      val paid = Await.result(Future.sequence(simultaneous), 5.seconds).flatten
      assertEquals(paid.size, 1)
      rounds.play(paid.head, 1, "intercept-pair", intercept)
      assertEquals(Vector(first, second).map(defender =>
        view(defender)("treasuryHistory").arr.count(_("amount").num.toLong == -150_000_000_000L)).sum, 1)
      assert(orbital(owner)("cannons").arr.isEmpty)
      assert(orbital(second)("warnings").arr.isEmpty)
      assertEquals(orbital(second)("interceptions")(0)("base").str, "SGP")
      assertEquals(view(first)("scenes"), Arr(Obj("id" -> s"intercept-${warning("id").num.toLong}", "kind" -> "intercept",
        "country" -> "SGP", "protectedCountries" -> Arr("MYS"))))
      assertEquals(view(second)("scenes")(0)("protectedCountries"), Arr("NZL"))
      assert(!view(owner)("scenes")(0).obj.contains("protectedCountries"))
      assert(view(observer)("scenes").arr.isEmpty)
      status(409)(rounds.play(second, 1, "second-intercept", intercept))
      time += 5_000
      assert(!rounds.tick())
      assert(view(second)("ruined").arr.isEmpty)
      assertEquals(view(second)("owners")("NZL").str, "Second")
      assert(view(second)("match")("events").arr.exists(_("title").str == "Orbital cannon intercepted"))

      submit(ownerSession, "replacement-cannon", buyCannon)
      rounds.play(first, 1, "build-shelter", buy("shelter", "MYS"))
      rounds.play(first, 1, "build-industry", buy("industry", "MYS"))
      time += 180_000
      assert(rounds.tick())
      submit(ownerSession, "second-orbital-salvo", Obj("type" -> "orbital-launch", "cannon" -> cannon("id").num.toLong.toString,
        "target" -> "MYS", "secondTarget" -> "NZL"))
      val secondWarning = orbital(first)("warnings")(0)
      time += 15_001
      status(409)(rounds.play(first, 1, "expired-intercept", Obj("type" -> "orbital-intercept", "salvo" -> secondWarning("id"))))
      assert(!rounds.tick())
      assertEquals(view(first)("ruined").arr.map(_.str).toSet, Set("MYS", "NZL"))
      assertEquals(view(first)("scenes").arr.filter(_("kind").str == "strike").map(_("country").str).toVector, Vector("MYS"))
      assertEquals(view(owner)("scenes").arr.count(_("kind").str == "strike"), 2)
      assertEquals(cannon("phase").str, "reloading")
      status(409)(rounds.play(owner, 1, "fire-while-reloading", fire("MYS")))
      assert(view(first)("match")("recovery").obj.isEmpty)
      assertEquals(view(first)("income")("payout").num.toLong, 0L)
      assert(view(first)("owners").obj.valuesIterator.forall(_.str != "First"))
      assert(view(observer)("revivals").arr.isEmpty)
      val claim = view(first)("revivals")(0)
      assert(claim("qualified").bool)
      val revive = Obj("type" -> "purchase", "item" -> "revive", "country" -> "MYS", "loss" -> claim("loss"))
      status(409)(rounds.play(second, 1, "revive-wrong-owner", revive))
      submit(firstSession, "revive-last-country", Obj("type" -> "purchase", "item" -> "revive", "country" -> "MYS",
        "loss" -> claim("loss").num.toLong.toString))
      rounds.play(first, 1, "revive-last-country", revive)
      status(409)(rounds.play(first, 1, "repeat-claim", revive))
      rounds = new Rounds(db, game, now, 60_000)
      val recovered = view(first)
      assertEquals(recovered("owners")("MYS").str, "First")
      assertEquals(recovered("ruined"), Arr("NZL"))
      assertEquals(recovered("match")("territories")("MYS")("soldiers").num.toInt, 1)
      assert(!recovered("match")("territories")("MYS")("industry").bool)
      assertEquals(recovered("income")("payout").num.toLong, data.dailyIncome)
      assertEquals(recovered("treasuryHistory").arr.count(_("amount").num.toLong == -300_000_000_000L), 1)
      assert(recovered("revivals").arr.isEmpty)
      assertEquals(recovered("scenes").arr.map(_("kind").str).toVector, Vector("intercept", "strike", "revive"))
      assert(recovered("match")("events").arr.exists(_("title").str == "Malaysia ruined"))
      assert(recovered("match")("events").arr.exists(_("detail").str == "Malaysia was restored with one Soldiers army."))
      time += 60_000
      assert(rounds.tick())
      assertEquals(cannon("charges").num.toInt, 1)
    }
  }

  test("losing the last garrison cancels a pending orbital salvo before its deadline") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data.copy(openingTreasury = 305_000_000_000L)), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("BRA"))
      rounds.manage(owner, 1, "start", 30, "")
      def snapshot(player: Account) = rounds.lobby(player)("round")
      rounds.play(owner, 1, "place-cannon", Obj("type" -> "purchase", "item" -> "orbital", "country" -> "SGP"))
      time += 175_000
      assert(rounds.tick())
      val id = snapshot(owner)("orbital")("cannons")(0)("id")
      rounds.play(owner, 1, "salvo", Obj("type" -> "orbital-launch", "cannon" -> id, "targets" -> Arr("BRA")))
      rounds.play(owner, 1, "abandon-base", Obj("type" -> "move", "from" -> "SGP", "to" -> "MYS", "army" -> "soldiers"))
      time += 5_000
      assert(rounds.tick())
      assert(!snapshot(owner)("owners").obj.contains("SGP"))
      assert(snapshot(owner)("orbital")("cannons").arr.isEmpty)
      assert(snapshot(rival)("orbital")("warnings").arr.isEmpty)
      time += 11_000
      assert(!rounds.tick())
      assert(snapshot(rival)("ruined").arr.isEmpty)
      assert(snapshot(rival)("match")("events").arr.exists(_("title").str == "Orbital cannon lost"))
    }
  }

  test("a nuke records revival qualification before payout and later wealth cannot qualify the old loss") {
    var time = 1_000_000L
    val now = () => time
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, Some(host))
      val rounds = new Rounds(db, new Game(data.copy(openingTreasury = 305_000_000_000L)), now, 60_000)
      val owner = accounts.session(Some(verified(accounts, host, "Owner"))).get
      val rival = accounts.session(Some(verified(accounts, "rival@bsd48.org", "Rival"))).get
      rounds.reserve(owner, 1, Some("SGP"))
      rounds.reserve(rival, 1, Some("MYS"))
      rounds.manage(owner, 1, "start", 30, "")
      rounds.play(rival, 1, "spend-before-loss", Obj("type" -> "purchase", "item" -> "shelter", "country" -> "MYS"))
      rounds.play(owner, 1, "buy-nuke", Obj("type" -> "purchase", "item" -> "nuke"))
      rounds.play(owner, 1, "strike-nuke", Obj("type" -> "strike", "to" -> "MYS"))
      time += 60_000
      assert(rounds.tick())
      val claim = rounds.lobby(rival)("round")("revivals")(0)
      assert(!claim("qualified").bool)
      db.update("UPDATE rounds SET state = json_set(state, '$.players[1].match.treasury', 400000000000) WHERE id = 1")
      status(409)(rounds.play(rival, 1, "unqualified-revive",
        Obj("type" -> "purchase", "item" -> "revive", "country" -> "MYS", "loss" -> claim("loss"))))
      assertEquals(rounds.lobby(rival)("round")("ruined"), Arr("MYS"))
    }
  }
