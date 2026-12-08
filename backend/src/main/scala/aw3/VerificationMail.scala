package aw3

import java.io.IOException
import java.net.URI
import java.net.http.{HttpClient, HttpRequest, HttpResponse}
import java.time.Duration
import java.util.Locale
import java.util.concurrent.{ArrayBlockingQueue, RejectedExecutionException, ThreadPoolExecutor, TimeUnit}
import scala.util.Try
import scala.util.control.NonFatal
import ujson.Obj

final case class VerificationMail(recipient: String, url: String, kind: String, key: String):
  def subject: String = kind match
    case "signup" => "Verify your AW3 school email"
    case "change" => "Verify your new AW3 school email"
    case _ => "Your AW3 sign-in link"

  def body: String =
    s"""$subject
       |
       |Open this link in the same browser you used to request it.
       |
       |$url
       |
       |This link can be used once and expires 30 minutes after you requested it.
       |If you did not request a link, you can ignore this email.
       |""".stripMargin

private[aw3] final case class MailRejected(status: Int) extends IOException

private[aw3] final class ResendMail(apiKey: String, from: String, endpoint: URI = URI.create("https://api.resend.com/emails")):
  private val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()

  private def deliver(request: HttpRequest): HttpResponse[Void] =
    client.send(request, HttpResponse.BodyHandlers.discarding())

  def send(mail: VerificationMail): Unit =
    val request = HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(10))
      .header("Authorization", s"Bearer $apiKey").header("Content-Type", "application/json")
      .header("Idempotency-Key", s"aw3-verification/${mail.key}")
      .POST(HttpRequest.BodyPublishers.ofString(ujson.write(Obj(
        "from" -> from, "to" -> mail.recipient, "subject" -> mail.subject, "text" -> mail.body)))).build()
    val first = try Some(deliver(request)) catch case _: IOException => None
    val response = first match
      case None => deliver(request)
      case Some(result) if result.statusCode() >= 500 => deliver(request)
      case Some(result) if result.statusCode() == 429 =>
        result.headers().firstValue("Retry-After").orElse("").toLongOption.filter(seconds => seconds >= 0 && seconds <= 10) match
          case Some(seconds) =>
            TimeUnit.SECONDS.sleep(seconds)
            deliver(request)
          case None => result
      case Some(result) => result
    val status = response.statusCode()
    if status < 200 || status >= 300 then throw MailRejected(status)

final class VerificationDispatch(send: VerificationMail => Unit) extends AutoCloseable:
  private val executor = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS, new ArrayBlockingQueue[Runnable](32))

  def submit(mail: Option[VerificationMail]): Unit =
    try executor.execute(() => mail.foreach { message =>
      try send(message)
      catch
        case _: InterruptedException => Thread.currentThread().interrupt()
        case MailRejected(status) => System.err.println(s"AW3 verification email provider returned HTTP $status.")
        case NonFatal(error) => System.err.println(s"AW3 verification email delivery failed (${error.getClass.getSimpleName}).")
    })
    catch
      case _: RejectedExecutionException =>
        throw RequestError(503, "Verification email is busy. Try again shortly.")

  def close(): Unit =
    executor.shutdownNow()

private[aw3] final class HostedMail(val origin: String, key: String, from: String):
  def dispatch(): VerificationDispatch = new VerificationDispatch(new ResendMail(key, from).send)

private[aw3] object HostedMail:
  def configured(env: Map[String, String]): Option[HostedMail] =
    val origin = env.get("AW3_PUBLIC_ORIGIN").map(_.trim).filter(_.nonEmpty)
    val key = env.get("AW3_RESEND_API_KEY").map(_.trim).filter(_.nonEmpty)
    val from = env.get("AW3_MAIL_FROM").map(_.trim).filter(_.nonEmpty)
    (origin, key, from) match
      case (None, None, None) => None
      case (Some(url), Some(secret), Some(sender)) =>
        val uri = Try(new URI(url)).toOption.filter(u => "https".equalsIgnoreCase(u.getScheme) &&
          u.getHost != null && (u.getRawPath.isEmpty || u.getRawPath == "/") &&
          u.getRawUserInfo == null && u.getRawQuery == null && u.getRawFragment == null &&
          (u.getPort == -1 || (u.getPort > 0 && u.getPort <= 65535)))
          .getOrElse(throw new IllegalArgumentException("AW3_PUBLIC_ORIGIN must be a public HTTPS origin with no path, query, or fragment."))
        val port = if uri.getPort == -1 || uri.getPort == 443 then "" else s":${uri.getPort}"
        Some(new HostedMail(s"https://${uri.getHost.toLowerCase(Locale.ROOT)}$port", secret, sender))
      case _ => throw new IllegalArgumentException("Set AW3_PUBLIC_ORIGIN, AW3_RESEND_API_KEY, and AW3_MAIL_FROM together to enable email delivery.")
