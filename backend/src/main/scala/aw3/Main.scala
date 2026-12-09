package aw3

import java.nio.file.Path
import java.util.concurrent.CountDownLatch
import scala.util.Using

object Main:
  def main(args: Array[String]): Unit =
    val env = sys.env
    val dist = Path.of(env.getOrElse("AW3_DIST", "../dist"))
    val filename = env.getOrElse("AW3_DATABASE", "../.aw3/playtest.sqlite")
    val now = () => System.currentTimeMillis()
    val hosted = HostedMail.configured(env)
    env.get("AW3_INBOX_ADDRESS") match
      case Some(_) if hosted.isDefined =>
        System.err.println("The development inbox is disabled when hosted email is configured.")
        sys.exit(1)
      case Some(address) =>
        try Using.resource(new Database(filename)) { db =>
          val accounts = new Accounts(db, now, None)
          accounts.latestMail(Accounts.email(address)) match
            case Some(link) => println(link)
            case None =>
              System.err.println("No unused verification link in the local inbox for that address.")
              sys.exit(1)
        }
        catch case error: RequestError =>
          System.err.println(error.message)
          sys.exit(1)
      case None =>
        val daySeconds = env.getOrElse("AW3_DAY_SECONDS", "86400").toIntOption.filter(n => n >= 1 && n <= 86400)
          .getOrElse(throw IllegalArgumentException("AW3_DAY_SECONDS must be a whole number between 1 and 86400."))
        val port = env.get("AW3_PORT").orElse(env.get("PORT")).getOrElse("4173").toInt
        val bind = env.getOrElse("AW3_BIND_HOST", "127.0.0.1")
        if hosted.isEmpty && bind != "127.0.0.1" then
          throw new IllegalArgumentException("Configure hosted email before setting AW3_BIND_HOST.")
        val localAdmin = if hosted.isEmpty && bind == "127.0.0.1" then
          env.get("AW3_LOCAL_ADMIN_VERIFIER").filter(_.nonEmpty).map(LocalAdmin.fromVerifier)
        else None
        val data = GameData.load(dist.resolve("game-data.json"))
        val db = new Database(filename)
        val dispatch = hosted.map(_.dispatch())
        val accounts = new Accounts(db, now, env.get("AW3_OWNER_EMAIL"), dispatch, localAdmin)
        val rounds = new Rounds(db, new Game(data), now, daySeconds * 1000L, env.get("AW3_ENABLE_HYPERLOOP").contains("true"))
        val web = new Web(db, accounts, rounds, data, dist, port, hosted.map(_.origin), bind)
        Runtime.getRuntime.addShutdownHook(new Thread(() => { web.close(); dispatch.foreach(_.close()); db.close() }))
        web.start()
        println(s"AW3 Scala server is running at http://$bind:${web.addressPort}")
        println(if hosted.isDefined then "Verification delivery: hosted email" else "Development email inbox: npm run inbox -- <school email>")
        new CountDownLatch(1).await()
