ThisBuild / scalaVersion := "3.3.6"

name := "aw3-server"
version := "0.1.0"

libraryDependencies ++= Seq(
  "com.lihaoyi" %% "ujson" % "4.1.0",
  "org.xerial" % "sqlite-jdbc" % "3.49.1.0",
  "org.slf4j" % "slf4j-nop" % "2.0.16",
  "org.scalameta" %% "munit" % "1.0.4" % Test
)

Compile / run / fork := true
Compile / mainClass := Some("aw3.Main")
