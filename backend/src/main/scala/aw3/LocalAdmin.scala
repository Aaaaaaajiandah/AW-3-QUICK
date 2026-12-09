package aw3

import java.security.MessageDigest
import java.util.HexFormat
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

final class LocalAdmin private (salt: Array[Byte], verifier: Array[Byte]):
  def accepts(username: String, password: String): Boolean =
    if username != LocalAdmin.Username || password.isEmpty || password.length > 128 then false
    else
      val spec = PBEKeySpec(password.toCharArray, salt, 600_000, verifier.length * 8)
      try MessageDigest.isEqual(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded, verifier)
      finally spec.clearPassword()

object LocalAdmin:
  val Username = "admin"
  val Address = "admin@aw3.test"

  def fromVerifier(value: String): LocalAdmin = value.split(":", -1) match
    case Array(salt, hash) if salt.matches("[a-f0-9]{32}") && hash.matches("[a-f0-9]{64}") =>
      val hex = HexFormat.of()
      new LocalAdmin(hex.parseHex(salt), hex.parseHex(hash))
    case _ => throw IllegalArgumentException("Invalid local admin verifier.")
