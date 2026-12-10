package aw3

import com.sun.net.httpserver.{HttpExchange, HttpServer}
import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.{Files, Path}
import java.util.Locale
import java.util.concurrent.{Executors, LinkedBlockingQueue, TimeUnit}
import scala.collection.mutable
import scala.util.control.NonFatal
import ujson.{Arr, Null, Obj, Str, Value}

final class Web(db: Database, accounts: Accounts, rounds: Rounds, data: GameData, staticRoot: Path, port: Int,
    publicOrigin: Option[String] = None, bind: String = "127.0.0.1") extends AutoCloseable:
  private val Session = "aw3_session"
  private val MailBrowser = "aw3_mail_browser"
  private val TokenPattern = "[a-zA-Z0-9_-]{43}".r
  private val RequestPattern = "[a-zA-Z0-9-]{16,64}".r
  private val HostPattern = "(?:127\\.0\\.0\\.1|localhost)(?::[0-9]{1,5})?".r
  private val RoundActions = Set("map", "start", "pause", "resume", "end", "new", "skip-days")
  private val AdminActions = Set("invite", "cancel", "revoke", "accept")
  private val mime = Map("html" -> "text/html", "css" -> "text/css", "js" -> "text/javascript", "json" -> "application/json",
    "mp3" -> "audio/mpeg")
  private val root = staticRoot.toAbsolutePath.normalize()
  private val executor = Executors.newCachedThreadPool()
  private val scheduler = Executors.newSingleThreadScheduledExecutor()
  private val server = HttpServer.create(new InetSocketAddress(bind, port), 0)
  private final case class Feed(session: String, queue: LinkedBlockingQueue[String] = new LinkedBlockingQueue[String](8))
  private val feeds = mutable.Set.empty[Feed]

  private final case class Reply(status: Int, body: Value, cookie: Option[String] = None)

  server.setExecutor(executor)
  server.createContext("/", exchange => handle(exchange))

  def addressPort: Int = server.getAddress.getPort

  def start(): Unit =
    server.start()
    def schedule(interval: Long)(action: => Unit): Unit =
      scheduler.scheduleWithFixedDelay(() => {
        try db.locked(action)
        catch case NonFatal(error) => System.err.println(s"AW3 background task failed: ${error.getClass.getSimpleName}")
      }, interval, interval, TimeUnit.SECONDS)
    schedule(1) { if rounds.tick() then publish(snapshot = true) }
    schedule(15) { publish(snapshot = false) }

  def close(): Unit =
    scheduler.shutdownNow()
    db.locked { feeds.foreach(feed => enqueue(feed, "")) }
    server.stop(0)
    executor.shutdownNow()

  private def header(exchange: HttpExchange, name: String): String = Option(exchange.getRequestHeaders.getFirst(name)).getOrElse("")
  private def origin(exchange: HttpExchange): String = publicOrigin.getOrElse {
    val host = header(exchange, "Host").toLowerCase(Locale.ROOT)
    if !HostPattern.matches(host) then throw RequestError(403, "Open AW3 from its localhost address.")
    s"http://$host"
  }

  private def cookieValue(exchange: HttpExchange, name: String): Option[String] =
    header(exchange, "Cookie").split(';').iterator.map(_.trim).find(_.startsWith(name + "="))
      .map(_.drop(name.length + 1)).filter(TokenPattern.matches(_))

  private def cookie(name: String, value: String, lifetime: Int): String =
    val secure = if publicOrigin.isDefined then "; Secure" else ""
    s"$name=$value; Path=/; HttpOnly; SameSite=Strict; Max-Age=$lifetime$secure"

  private def json(exchange: HttpExchange): Obj =
    if header(exchange, "Content-Type").takeWhile(_ != ';').trim != "application/json" then
      throw RequestError(415, "Send a JSON request.")
    if header(exchange, "Content-Length").toLongOption.exists(_ > 8192) then throw RequestError(413, "Request too large.")
    val bytes = exchange.getRequestBody.readNBytes(8193)
    if bytes.length > 8192 then throw RequestError(413, "Request too large.")
    try
      ujson.read(bytes) match
        case obj: Obj => obj
        case _ => throw IllegalArgumentException()
    catch case NonFatal(_) => throw RequestError(400, "Send a valid JSON object.")

  private def field(body: Obj, name: String): Value = body.obj.getOrElse(name, Null)
  private def text(body: Obj, name: String): String = field(body, name).strOpt.getOrElse("")

  private def requestId(body: Obj): String =
    val id = text(body,"requestId")
    if !RequestPattern.matches(id) then throw RequestError(400, "Invalid request ID.")
    id

  private def country(value: Value): String = value.strOpt.filter(data.countries.contains).getOrElse(
    throw RequestError(400, "Choose a country on the round map."))

  private def positive(value: Value, label: String, maximum: Long = 9007199254740991L): Long =
    val integer = value match
      case ujson.Num(n) if n.isWhole && n <= maximum.toDouble => Some(n.toLong)
      case Str(s) if s.matches("[0-9]+") => s.toLongOption
      case _ => None
    integer.filter(n => n >= 1 && n <= maximum).getOrElse(throw RequestError(400,
      if maximum == 9007199254740991L then s"Invalid $label." else s"Enter a $label from 1 to $maximum."))

  private def loggedIn(session: Option[String]): Account = accounts.session(session).getOrElse(
    throw RequestError(401, "Verify your school account to continue."))

  private def finishedIntro(account: Account): Unit =
    if account.intro == "pending" then throw RequestError(403, "Finish or skip the intro first.")

  private def roundCommand(body: Obj): Obj = text(body,"type") match
    case "purchase" if Game.inventoryItems.contains(text(body,"item")) =>
      Obj("type" -> "purchase", "item" -> text(body,"item"))
    case "purchase" if text(body,"item") == "railgun" =>
      val mount = text(body,"mount")
      if mount != "country" && mount != "battleship" then throw RequestError(400, "Choose a Railgun Turret mount.")
      Obj("type" -> "purchase", "country" -> country(field(body,"country")), "item" -> "railgun", "mount" -> mount)
    case "purchase" if text(body,"item") == "orbital" =>
      Obj("type" -> "purchase", "country" -> country(field(body,"country")), "item" -> "orbital")
    case "purchase" if text(body,"item") == "revive" =>
      Obj("type" -> "purchase", "country" -> country(field(body,"country")), "item" -> "revive",
        "loss" -> jsonNumber(positive(field(body,"loss"), "country loss ID")))
    case "orbital-launch" =>
      val first = country(field(body,"target"))
      val second = field(body,"secondTarget") match
        case Null | Str("") => None
        case value => Some(country(value))
      Obj("type" -> "orbital-launch", "cannon" -> jsonNumber(positive(field(body,"cannon"), "orbital cannon ID")),
        "targets" -> Arr.from(Vector(first) ++ second))
    case "orbital-intercept" =>
      Obj("type" -> "orbital-intercept", "salvo" -> jsonNumber(positive(field(body,"salvo"), "orbital response ID")))
    case "purchase" if data.countryShopItem(text(body,"item")) =>
      Obj("type" -> "purchase", "country" -> country(field(body,"country")), "item" -> text(body,"item"))
    case "strike" => Obj("type" -> "strike", "to" -> country(field(body,"to")))
    case "icbm" if data.groundStats.contains(text(body,"army")) =>
      Obj("type" -> "icbm", "to" -> country(field(body,"to")), "army" -> text(body,"army"))
    case "railgun" if data.groundStats.contains(text(body,"army")) =>
      val mount = text(body,"mount")
      if mount != "country" && mount != "battleship" then throw RequestError(400, "Choose a Railgun Turret mount.")
      Obj("type" -> "railgun", "from" -> country(field(body,"from")), "to" -> country(field(body,"to")),
        "army" -> text(body,"army"), "mount" -> mount,
        "count" -> jsonNumber(positive(field(body,"count"), "army count", data.railgun.maxArmies)))
    case "redeploy" if data.groundStats.contains(text(body,"army")) =>
      Obj("type" -> "redeploy", "country" -> country(field(body,"country")), "army" -> text(body,"army"),
        "count" -> jsonNumber(positive(field(body,"count"), "army count", Int.MaxValue)))
    case "commander-settings" =>
      val budget = field(body,"budget")
      val dollars = if budget.numOpt.contains(0) || budget.strOpt.contains("0") then 0L else positive(budget, "daily budget")
      Obj("type" -> "commander-settings", "budget" -> jsonNumber(dollars),
        "actions" -> jsonNumber(positive(field(body,"actions"), "daily action limit", Commander.maxActions)))
    case "commander-stop" => Obj("type" -> "commander-stop")
    case "commander-accept" if text(body,"proposal").matches("[A-Za-z0-9-]{1,90}") =>
      Obj("type" -> "commander-accept", "proposal" -> text(body,"proposal"))
    case action @ ("move" | "attack" | "raid" | "support") if data.groundStats.contains(text(body,"army")) =>
      Obj("type" -> action, "from" -> country(field(body,"from")), "to" -> country(field(body,"to")), "army" -> text(body,"army"))
    case "support" if data.airSupport.contains(text(body,"army")) || data.shipStats.contains(text(body,"army")) =>
      Obj("type" -> "support", "from" -> country(field(body,"from")), "to" -> country(field(body,"to")), "army" -> text(body,"army"))
    case "sail" if data.shipStats.contains(text(body,"army")) =>
      Obj("type" -> "sail", "from" -> country(field(body,"from")), "to" -> country(field(body,"to")), "army" -> text(body,"army"))
    case "engage" if data.shipStats.contains(text(body,"army")) =>
      Obj("type" -> "engage", "from" -> country(field(body,"from")), "army" -> text(body,"army"))
    case "defend" if data.groundStats.contains(text(body,"army")) || text(body,"army") == "fighter" =>
      Obj("type" -> "defend", "from" -> country(field(body,"from")), "army" -> text(body,"army"))
    case "cancel" => Obj("type" -> "cancel", "order" -> jsonNumber(positive(field(body,"order"), "order ID")))
    case _ => throw RequestError(400, "Choose an available round action.")

  private def send(exchange: HttpExchange, reply: Reply): Unit =
    reply.cookie.foreach(value => exchange.getResponseHeaders.set("Set-Cookie", value))
    exchange.getResponseHeaders.set("Content-Type", "application/json; charset=utf-8")
    val bytes = ujson.write(reply.body).getBytes(UTF_8)
    exchange.sendResponseHeaders(reply.status, bytes.length)
    exchange.getResponseBody.write(bytes)

  private def enqueue(feed: Feed, frame: String): Unit =
    if !feed.queue.offer(frame) then
      feed.queue.clear()
      feed.queue.offer(frame)

  private def frame(account: Account, snapshot: Boolean): String =
    val access = s"event: access\ndata: ${ujson.write(accounts.admins.access(account))}\n\n"
    if snapshot then access + s"event: lobby\ndata: ${ujson.write(rounds.lobby(account))}\n\n" else access

  private def publish(snapshot: Boolean): Unit =
    feeds.foreach(feed => accounts.session(Some(feed.session)).filter(_.intro != "pending") match
      case Some(account) =>
        // A heartbeat must not displace a pending full snapshot on a slow connection.
        if snapshot || feed.queue.isEmpty then enqueue(feed, frame(account, snapshot))
      case None =>
        feed.queue.clear()
        enqueue(feed, "")
    )

  private def stream(exchange: HttpExchange, session: Option[String]): Unit =
    val feed = db.locked {
      val account = loggedIn(session)
      finishedIntro(account)
      if rounds.tick() then publish(snapshot = true)
      val connected = Feed(session.get)
      enqueue(connected, frame(account, snapshot = true))
      feeds += connected
      connected
    }
    try
      exchange.getResponseHeaders.set("Content-Type", "text/event-stream")
      exchange.sendResponseHeaders(200, 0)
      val output = exchange.getResponseBody
      var connected = true
      while connected do
        val next = Option(feed.queue.poll(20, TimeUnit.SECONDS)).getOrElse(": heartbeat\n\n")
        if next.isEmpty then connected = false
        else
          output.write(next.getBytes(UTF_8))
          output.flush()
    catch
      case _: java.io.IOException => ()
      case _: InterruptedException => Thread.currentThread().interrupt()
    finally db.locked { feeds -= feed }

  private def get(path: String, session: Option[String]): Reply = db.locked {
    path match
      case "/api/session" => Reply(200, accounts.response(accounts.session(session)))
      case "/api/lobby" =>
        val account = loggedIn(session)
        finishedIntro(account)
        if rounds.tick() then publish(snapshot = true)
        Reply(200, rounds.lobby(account))
      case "/api/admin/access" =>
        val account = loggedIn(session)
        finishedIntro(account)
        Reply(200, accounts.admins.view(account))
      case _ => throw RequestError(404, "Endpoint not found.")
  }

  private def post(exchange: HttpExchange, path: String, site: String, session: Option[String]): Reply =
    if header(exchange, "Origin") != site then throw RequestError(403, "Send requests from the AW3 page.")
    val body = json(exchange)
    db.locked {
      path match
        case "/api/local-admin" =>
          val remote = exchange.getRemoteAddress.getAddress
          if bind != "127.0.0.1" || publicOrigin.isDefined || !remote.isLoopbackAddress then
            throw RequestError(404, "Endpoint not found.")
          val issued = accounts.signInLocal(text(body,"username"), text(body,"password"), remote.getHostAddress, session)
          publish(snapshot = true)
          Reply(200, accounts.response(accounts.session(Some(issued))), Some(cookie(Session, issued, Accounts.SessionSeconds)))
        case "/api/verify" =>
          val token = text(body,"token")
          if !TokenPattern.matches(token) then throw RequestError(400, "Invalid verification link.")
          val issued = accounts.verify(token, cookieValue(exchange, MailBrowser), session)
          publish(snapshot = true)
          Reply(200, accounts.response(accounts.session(Some(issued))), Some(cookie(Session, issued, Accounts.SessionSeconds)))
        case "/api/signup" | "/api/signin" | "/api/email" =>
          val address = Accounts.email(text(body,"email"))
          val browser = cookieValue(exchange, MailBrowser).getOrElse(Accounts.token())
          val account = if path == "/api/email" then Some(loggedIn(session)) else None
          val signup = if path == "/api/signup" then Some(Obj(
            "realName" -> Accounts.name(text(body,"realName"), "real name"),
            "displayName" -> Accounts.name(text(body,"displayName"), "display name"))) else None
          accounts.issue(address, path.stripPrefix("/api/"), browser, site, exchange.getRemoteAddress.getAddress.getHostAddress, account, signup)
          Reply(202, Obj("ok" -> true, "delivery" -> accounts.delivery), Some(cookie(MailBrowser, browser, 3600)))
        case _ => authenticatedPost(path, session, body)
    }

  private def authenticatedPost(path: String, session: Option[String], body: Obj): Reply =
    val account = loggedIn(session)
    path match
      case "/api/logout" =>
        accounts.logout(session.get)
        publish(snapshot = true)
        Reply(200, Obj("ok" -> true), Some(cookie(Session, "", 0)))
      case "/api/intro" =>
        val status = text(body,"status")
        if status != "completed" && status != "skipped" then throw RequestError(400, "Choose how to finish the intro.")
        accounts.intro(account, status)
        Reply(200, accounts.response(accounts.session(session)))
      case "/api/admin/access" =>
        finishedIntro(account)
        val action = text(body,"action")
        if !AdminActions.contains(action) then throw RequestError(400, "Choose an admin access action.")
        if action != "accept" && account.role != "owner" then throw RequestError(403, "Only the owner can manage admin access.")
        accounts.admins.change(account, action, if action == "accept" then "" else Accounts.email(text(body,"email")))
        publish(snapshot = true)
        Reply(200, accounts.response(accounts.session(session)))
      case "/api/lobby/reservation" | "/api/round/admin" | "/api/round/command" =>
        finishedIntro(account)
        val id = positive(field(body,"roundId"), "round ID")
        if path != "/api/round/command" && rounds.tick() then publish(snapshot = true)
        path match
          case "/api/lobby/reservation" =>
            val chosen = if body.obj.get("country").contains(Null) then None else Some(country(field(body,"country")))
            rounds.reserve(account, id, chosen)
          case "/api/round/admin" =>
            val action = text(body,"action")
            if !RoundActions.contains(action) then throw RequestError(400, "Choose a round control.")
            if action == "skip-days" then
              val days = positive(field(body,"days"), "day count", 365).toInt
              rounds.advanceDays(account, id, days, requestId(body))
            else
              val map = text(body,"map")
              if action == "end" && text(body,"confirm") != "end" then throw RequestError(400, "Confirm that you want to end the round.")
              val duration = if action == "start" then positive(field(body,"durationDays"), "round duration", 365).toInt else 30
              if action == "map" && !data.maps.contains(map) then throw RequestError(400, "Choose an available map.")
              rounds.manage(account, id, action, duration, map)
          case _ =>
            rounds.play(account, id, requestId(body), roundCommand(body), () => publish(snapshot = true))
        publish(snapshot = true)
        Reply(200, rounds.lobby(account))
      case _ => throw RequestError(404, "Endpoint not found.")

  private def static(exchange: HttpExchange, path: String): Unit =
    val method = exchange.getRequestMethod
    if method != "GET" && method != "HEAD" then throw RequestError(405, "Method not allowed.")
    if path != "/" && !path.startsWith("/src/") && !path.startsWith("/public/") then throw RequestError(404, "File unavailable.")
    val file = root.resolve(if path == "/" then "index.html" else path.drop(1)).normalize()
    if file == root || !file.startsWith(root) || !Files.isRegularFile(file) then throw RequestError(404, "File unavailable.")
    val contentType = mime.getOrElse(file.getFileName.toString.split('.').last, throw RequestError(404, "File unavailable."))
    val headers = exchange.getResponseHeaders
    headers.set("Content-Type", if contentType == "audio/mpeg" then contentType else s"$contentType; charset=utf-8")
    headers.set("Content-Security-Policy", "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'")
    if method == "HEAD" then
      headers.set("Content-Length", Files.size(file).toString)
      exchange.sendResponseHeaders(200, -1)
    else
      exchange.sendResponseHeaders(200, Files.size(file))
      Files.copy(file, exchange.getResponseBody)

  private def handle(exchange: HttpExchange): Unit =
    val headers = exchange.getResponseHeaders
    headers.set("Cache-Control", "no-store")
    headers.set("X-Content-Type-Options", "nosniff")
    headers.set("Referrer-Policy", "no-referrer")
    try
      val site = origin(exchange)
      val path = exchange.getRequestURI.getPath
      val method = exchange.getRequestMethod
      if path.startsWith("/api/") then
        val session = cookieValue(exchange, Session)
        if method == "GET" && path == "/api/lobby/stream" then stream(exchange, session)
        else if method == "GET" then send(exchange, get(path, session))
        else if method == "POST" then send(exchange, post(exchange, path, site, session))
        else throw RequestError(404, "Endpoint not found.")
      else static(exchange, path)
    catch
      case error: RequestError if exchange.getResponseCode < 0 => send(exchange, Reply(error.status, Obj("error" -> error.message)))
      case NonFatal(error) if exchange.getResponseCode < 0 =>
        System.err.println(s"AW3 request failed: ${error.getClass.getSimpleName}")
        send(exchange, Reply(500, Obj("error" -> "The server could not complete the request.")))
      case NonFatal(_) => ()
    finally exchange.close()
