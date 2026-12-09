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
        assertEquals(client.send(request("/api/lobby").build(), HttpResponse.BodyHandlers.discarding()).statusCode(), 401)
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
        val intro = post("/api/intro", Obj("status" -> "completed"), cookie = session)
        assertEquals(intro.statusCode(), 200)
        assertEquals(ujson.read(intro.body())("account")("intro").str, "completed")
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
      }
    } finally provider.stop(0)
  }
