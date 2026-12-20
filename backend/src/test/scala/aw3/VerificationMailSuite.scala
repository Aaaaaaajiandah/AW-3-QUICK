package aw3

import com.sun.net.httpserver.HttpServer
import java.net.{InetSocketAddress, URI}
import java.net.http.{HttpClient, HttpRequest, HttpResponse}
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.Path
import java.time.Duration
import java.util.concurrent.{LinkedBlockingQueue, TimeUnit}
import java.util.concurrent.atomic.AtomicInteger
import munit.FunSuite
import scala.util.Using
import ujson.Obj

final class VerificationMailSuite extends FunSuite:
  test("hosted delivery requires a canonical HTTPS origin and all sender settings") {
    val sender = Map("AW3_RESEND_API_KEY" -> "fixture-key", "AW3_MAIL_FROM" -> "AW3 <auth@example.test>")
    assert(HostedMail.configured(Map.empty).isEmpty)
    intercept[IllegalArgumentException](HostedMail.configured(sender))
    for url <- Vector("http://game.example.test", "https://game.example.test/join", "https://name@game.example.test",
      "https://game.example.test#fragment", "https://game.example.test:0") do
      intercept[IllegalArgumentException](HostedMail.configured(sender.updated("AW3_PUBLIC_ORIGIN", url)))
    assertEquals(HostedMail.configured(sender.updated("AW3_PUBLIC_ORIGIN", "https://GAME.example.test:443/")).get.origin,
      "https://game.example.test")
  }

  test("local password sign-in grants round admin access and its session is rejected without local mode") {
    val dist = Path.of("../dist")
    val data = GameData.load(dist.resolve("game-data.json"))
    val now = () => 1_000_000L
    val verifier = LocalAdmin.fromVerifier("11" * 16 + ":b654cec3746c55ebec4814beb06acb728a8c13d1009545ff7766fcabbde61a48")
    val credentials = Obj("username" -> "admin", "password" -> "role-fixture-password")
    Using.resource(new Database(":memory:")) { db =>
      val accounts = new Accounts(db, now, None, localAdmin = Some(verifier))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      val session = Using.resource(new Web(db, accounts, rounds, data, dist, 0)) { app =>
        app.start()
        val client = HttpClient.newHttpClient()
        val origin = s"http://127.0.0.1:${app.addressPort}"
        def post(path: String, body: Obj, cookie: String = ""): HttpResponse[String] =
          val request = HttpRequest.newBuilder(URI.create(origin + path)).timeout(Duration.ofSeconds(5))
            .header("Origin", origin).header("Content-Type", "application/json")
          if cookie.nonEmpty then request.header("Cookie", cookie)
          client.send(request.POST(HttpRequest.BodyPublishers.ofString(ujson.write(body))).build(), HttpResponse.BodyHandlers.ofString())
        assertEquals(post("/api/local-admin", Obj("username" -> "admin", "password" -> "wrong")).statusCode(), 401)
        val signedIn = post("/api/local-admin", credentials)
        assertEquals(signedIn.statusCode(), 200)
        val result = ujson.read(signedIn.body())
        assert(result("localAdminAvailable").bool)
        assertEquals(result("account")("role").str, "admin")
        assertEquals(result("account")("intro").str, "skipped")
        assert(result("account")("freshAuth").bool)
        val cookie = signedIn.headers().firstValue("Set-Cookie").orElseThrow().takeWhile(_ != ';')
        val map = post("/api/round/admin", Obj("roundId" -> "1", "action" -> "map", "map" -> "asia-pacific"), cookie)
        assertEquals(map.statusCode(), 200)
        assertEquals(ujson.read(map.body())("round")("map").str, "asia-pacific")
        assertEquals(post("/api/lobby/reservation", Obj("roundId" -> "1", "country" -> "JPN"), cookie).statusCode(), 200)
        assertEquals(post("/api/round/admin", Obj("roundId" -> "1", "action" -> "start", "durationDays" -> "5"), cookie).statusCode(), 200)
        val skip = Obj("roundId" -> "1", "action" -> "skip-days", "days" -> "2", "requestId" -> "fixture-skip-request")
        val advanced = post("/api/round/admin", skip, cookie)
        assertEquals(advanced.statusCode(), 200, advanced.body())
        assertEquals(ujson.read(advanced.body())("round")("day").num.toInt, 3)
        assertEquals(post("/api/round/admin", skip, cookie).body(), advanced.body())
        assertEquals(post("/api/email", Obj("email" -> "fixture@bsd48.org"), cookie).statusCode(), 403)
        for _ <- 1 to 8 do
          assertEquals(post("/api/local-admin", Obj("username" -> "wrong", "password" -> "wrong")).statusCode(), 401)
        assertEquals(post("/api/local-admin", credentials).statusCode(), 429)
        cookie.stripPrefix("aw3_session=")
      }
      val disabled = new Accounts(db, now, None)
      assert(disabled.session(Some(session)).isEmpty)
      assertEquals(intercept[RequestError](disabled.signInLocal("admin", "role-fixture-password", "127.0.0.1", None)).status, 404)
    }
  }

  test("hosted signup sends a retry-safe verification email and verifies through the HTTPS origin") {
    val requests = new LinkedBlockingQueue[(String, String, Obj)]()
    val received = new AtomicInteger()
    val provider = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0)
    provider.createContext("/emails", exchange =>
      try
        val headers = exchange.getRequestHeaders
        requests.add((headers.getFirst("Authorization"), headers.getFirst("Idempotency-Key"),
          ujson.read(new String(exchange.getRequestBody.readAllBytes(), UTF_8)).asInstanceOf[Obj]))
        val count = received.incrementAndGet()
        if count == 3 then exchange.getResponseHeaders.set("Retry-After", "0")
        exchange.sendResponseHeaders(if count == 1 then 502 else if count == 3 then 429 else 200, -1)
      finally exchange.close()
    )
    provider.start()
    val endpoint = URI.create(s"http://127.0.0.1:${provider.getAddress.getPort}/emails")
    val mail = new ResendMail("fixture-key", "AW3 <auth@example.test>", endpoint)
    val origin = "https://game.example.test"
    val dist = Path.of("../dist")
    val now = () => 1_000_000L
    val data = GameData.load(dist.resolve("game-data.json"))
    try Using.resources(new Database(":memory:"), new VerificationDispatch(mail.send)) { (db, dispatch) =>
      val accounts = new Accounts(db, now, None, Some(dispatch))
      val rounds = new Rounds(db, new Game(data), now, 60_000)
      Using.resource(new Web(db, accounts, rounds, data, dist, 0, Some(origin))) { app =>
        app.start()
        val base = s"http://127.0.0.1:${app.addressPort}"
        val client = HttpClient.newHttpClient()
        def request(path: String): HttpRequest.Builder =
          HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(5))
        def post(path: String, body: Obj, site: String = origin, cookie: String = ""): HttpResponse[String] =
          val builder = request(path).header("Origin", site).header("Content-Type", "application/json")
          if cookie.nonEmpty then builder.header("Cookie", cookie)
          client.send(builder.POST(HttpRequest.BodyPublishers.ofString(ujson.write(body))).build(), HttpResponse.BodyHandlers.ofString())
        def denyGameAccess(expected: Int, cookie: String = ""): Unit =
          for path <- Seq("/api/lobby", "/api/lobby/stream") do
            val builder = request(path)
            if cookie.nonEmpty then builder.header("Cookie", cookie)
            assertEquals(client.send(builder.build(), HttpResponse.BodyHandlers.discarding()).statusCode(), expected, path)
          val protectedRoutes = Seq(
            "/api/lobby/reservation" -> Obj("roundId" -> "1", "country" -> "SGP"),
            "/api/round/admin" -> Obj("roundId" -> "1", "action" -> "start", "durationDays" -> "5"),
            "/api/round/command" -> Obj("roundId" -> "1", "requestId" -> "fixture-move-command", "type" -> "move",
              "army" -> "soldiers", "from" -> "SGP", "to" -> "MYS"))
          protectedRoutes.foreach { (path, body) => assertEquals(post(path, body, cookie = cookie).statusCode(), expected, path) }
        def waitForMail() = Option(requests.poll(5, TimeUnit.SECONDS)).getOrElse(fail("Verification email was not dispatched"))
        val signup = Obj("email" -> "pilot@bsd48.org", "realName" -> "Private Name", "displayName" -> "Pilot")
        assertEquals(post("/api/signup", signup, site = "https://wrong.example.test").statusCode(), 403)
        val sent = post("/api/signup", signup)
        assertEquals(sent.statusCode(), 202)
        assertEquals(ujson.read(sent.body())("delivery").str, "email")
        val binding = sent.headers().firstValue("Set-Cookie").orElseThrow()
        assert(binding.contains("Secure"))
        assert(binding.contains("HttpOnly"))
        val browser = binding.takeWhile(_ != ';')
        denyGameAccess(401)
        val first = waitForMail()
        val second = waitForMail()
        assertEquals(second, first)
        val (authorization, key, payload) = second
        assertEquals(authorization, "Bearer fixture-key")
        assertEquals(payload("from").str, "AW3 <auth@example.test>")
        assertEquals(payload("to").str, "pilot@bsd48.org")
        assertEquals(payload("subject").str, "Verify your AW3 school email")
        val prefix = s"$origin/?mail=verify#verify="
        val url = payload("text").str.linesIterator.find(_.startsWith(prefix)).get
        val token = url.stripPrefix(prefix)
        assertEquals(key, s"aw3-verification/${Accounts.hash(token)}")
        assert(!sent.body().contains(token))
        assert(!payload("text").str.contains("Private Name"))
        assert(accounts.latestMail("pilot@bsd48.org").isEmpty)
        val challenge = Obj("token" -> token)
        assertEquals(post("/api/verify", challenge).statusCode(), 403)
        val verified = post("/api/verify", challenge, cookie = browser)
        assertEquals(verified.statusCode(), 200)
        assert(verified.headers().firstValue("Set-Cookie").orElseThrow().contains("Secure"))
        assertEquals(ujson.read(verified.body())("account")("email").str, "pilot@bsd48.org")
        assertEquals(ujson.read(verified.body())("account")("intro").str, "pending")
        val session = verified.headers().firstValue("Set-Cookie").orElseThrow().takeWhile(_ != ';')
        denyGameAccess(403, session)
        val intro = post("/api/intro", Obj("status" -> "completed"), cookie = session)
        assertEquals(intro.statusCode(), 200)
        assertEquals(ujson.read(intro.body())("account")("intro").str, "completed")
        val reservation = post("/api/lobby/reservation", Obj("roundId" -> "1", "country" -> "SGP"), cookie = session)
        assertEquals(reservation.statusCode(), 200)
        assertEquals(ujson.read(reservation.body())("reservations")(0)("displayName").str, "Pilot")
        assert(!reservation.body().contains("Private Name"))
        assert(!reservation.body().contains("pilot@bsd48.org"))
        val stream = client.send(request("/api/lobby/stream").header("Cookie", session).build(), HttpResponse.BodyHandlers.ofInputStream())
        assertEquals(stream.statusCode(), 200)
        Using.resource(new java.io.BufferedReader(new java.io.InputStreamReader(stream.body(), UTF_8))) { reader =>
          val frame = (1 to 6).map(_ => reader.readLine()).mkString("\n")
          assert(frame.contains("event: lobby"))
          assert(frame.contains("Pilot"))
          assert(!frame.contains("Private Name"))
          assert(!frame.contains("pilot@bsd48.org"))
          assertEquals(post("/api/logout", Obj(), cookie = session).statusCode(), 200)
          assertEquals(reader.readLine(), null)
        }
        denyGameAccess(401, session)
        assertEquals(post("/api/verify", challenge, cookie = browser).statusCode(), 400)
        val signInRequest = post("/api/signin", Obj("email" -> "pilot@bsd48.org"))
        assertEquals(signInRequest.statusCode(), 202)
        val signIn = waitForMail()
        assertEquals(waitForMail(), signIn)
        assertEquals(signIn._3("subject").str, "Your AW3 sign-in link")
        assertNotEquals(signIn._2, key)
        val nextBrowser = signInRequest.headers().firstValue("Set-Cookie").orElseThrow().takeWhile(_ != ';')
        val nextToken = signIn._3("text").str.linesIterator.find(_.startsWith(prefix)).get.stripPrefix(prefix)
        val signedIn = post("/api/verify", Obj("token" -> nextToken), cookie = nextBrowser)
        assertEquals(signedIn.statusCode(), 200)
        assertEquals(ujson.read(signedIn.body())("account")("intro").str, "completed")
        val nextSession = signedIn.headers().firstValue("Set-Cookie").orElseThrow().takeWhile(_ != ';')
        db.update("UPDATE accounts SET verified_at = 0 WHERE email = ?", "pilot@bsd48.org")
        denyGameAccess(401, nextSession)
        db.update("UPDATE accounts SET verified_at = ?, email = ? WHERE email = ?", now(), "pilot@bsd48.org.example", "pilot@bsd48.org")
        denyGameAccess(401, nextSession)
      }
    } finally provider.stop(0)
  }
