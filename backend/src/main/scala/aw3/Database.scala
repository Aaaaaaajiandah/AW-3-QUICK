package aw3

import java.nio.file.{Files, Path}
import java.sql.{DriverManager, PreparedStatement, ResultSet}
import scala.util.Using
import scala.util.control.NonFatal

final case class RequestError(status: Int, message: String) extends RuntimeException(message)

final class Database(filename: String) extends AutoCloseable:
  if filename != ":memory:" then Files.createDirectories(Path.of(filename).toAbsolutePath.getParent)
  private val connection = DriverManager.getConnection(s"jdbc:sqlite:$filename")
  execute("PRAGMA busy_timeout = 5000")
  execute("PRAGMA journal_mode = WAL")
  execute("PRAGMA foreign_keys = ON")

  def locked[A](body: => A): A = synchronized(body)

  def execute(sql: String): Unit = locked {
    Using.resource(connection.createStatement())(_.execute(sql))
  }

  def schema(sql: String): Unit = sql.split(';').iterator.map(_.trim).filter(_.nonEmpty).foreach(execute)

  private def bind(statement: PreparedStatement, args: Seq[Any]): Unit =
    args.zipWithIndex.foreach((value, index) => statement.setObject(index + 1, value.asInstanceOf[AnyRef]))

  def update(sql: String, args: Any*): Int = locked {
    Using.resource(connection.prepareStatement(sql)) { statement =>
      bind(statement, args)
      statement.executeUpdate()
    }
  }

  def rows[A](sql: String, args: Any*)(read: ResultSet => A): Vector[A] = locked {
    Using.resource(connection.prepareStatement(sql)) { statement =>
      bind(statement, args)
      Using.resource(statement.executeQuery()) { result =>
        val output = Vector.newBuilder[A]
        while result.next() do output += read(result)
        output.result()
      }
    }
  }

  def one[A](sql: String, args: Any*)(read: ResultSet => A): Option[A] = rows(sql, args*)(read).headOption

  def transaction[A](body: => A): A = locked {
    execute("BEGIN IMMEDIATE")
    try
      val result = body
      execute("COMMIT")
      result
    catch
      case NonFatal(error) =>
        try execute("ROLLBACK")
        catch case NonFatal(rollback) => error.addSuppressed(rollback)
        throw error
  }

  def close(): Unit = locked(connection.close())
