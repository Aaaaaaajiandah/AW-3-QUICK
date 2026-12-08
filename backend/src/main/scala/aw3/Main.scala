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
    env.get("AW3_INBOX_ADDRESS") match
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
        val port = env.getOrElse("AW3_PORT", "4173").toInt
        val data = GameData.load(dist.resolve("game-data.json"))
        val db = new Database(filename)
        val accounts = new Accounts(db, now, env.get("AW3_OWNER_EMAIL"))
        val rounds = new Rounds(db, new Game(data), now, daySeconds * 1000L)
        val web = new Web(db, accounts, rounds, data, dist, port)
        Runtime.getRuntime.addShutdownHook(new Thread(() => { web.close(); db.close() }))
        web.start()
        println(s"AW3 Scala server is running at http://127.0.0.1:${web.addressPort}")
        println("Development email inbox: npm run inbox -- <school email>")
        new CountDownLatch(1).await()
