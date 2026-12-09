package aw3

import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets.UTF_8
import java.security.MessageDigest

enum ShelterHit:
  case Nuke, OrbitalV1, Railgun

final case class ShelterRules(capacity: Int, nuke: Int, orbitalV1: Int, railgun: Int):
  private val priority = Vector("tanks", "artillery", "soldiers")

  def protectedArmies(territory: Territory): Vector[(String, Int)] =
    var slots = if territory.shelter then capacity else 0
    priority.map { army =>
      val count = math.min(territory.armies(army), slots)
      slots -= count
      army -> count
    }.filter(_._2 > 0)

  def survivors(territory: Territory, threatened: Map[String, Int], hit: ShelterHit, seed: String,
      orderId: Long, country: String): Map[String, Int] =
    val chance = hit match
      case ShelterHit.Nuke => nuke
      case ShelterHit.OrbitalV1 => orbitalV1
      case ShelterHit.Railgun => railgun
    val threshold = chance * (1L << 32) / 100
    val digest = MessageDigest.getInstance("SHA-256")
    protectedArmies(territory).iterator.map { (army, protectedCount) =>
      val count = math.min(protectedCount, threatened.getOrElse(army, 0))
      val survived = (0 until count).count { index =>
        val input = s"$seed:$orderId:$country:$hit:$army:$index".getBytes(UTF_8)
        val roll = Integer.toUnsignedLong(ByteBuffer.wrap(digest.digest(input)).getInt())
        roll < threshold
      }
      army -> survived
    }.filter(_._2 > 0).toMap
