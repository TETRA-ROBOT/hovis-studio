package io.github.tetrarobot.hovis.data

import io.github.tetrarobot.hovis.lite.DriveMode
import io.github.tetrarobot.hovis.lite.DriveMotions
import io.github.tetrarobot.hovis.lite.GraspPose
import io.github.tetrarobot.hovis.lite.GraspSettings
import io.github.tetrarobot.hovis.lite.LiteSettings
import io.github.tetrarobot.hovis.lite.NavSettings
import io.github.tetrarobot.hovis.lite.OdomSettings
import io.github.tetrarobot.hovis.lite.PsdSettings
import io.github.tetrarobot.hovis.lite.RobotModel
import io.github.tetrarobot.hovis.lite.Spot
import org.json.JSONArray
import org.json.JSONObject

/** HOVIS Lite settings <-> JSON for SharedPreferences. Unknown or missing fields keep their defaults. */
object LiteJson {
    fun write(s: LiteSettings): String = JSONObject().apply {
        put("model", s.model.name)
        put("driveMode", s.driveMode.name)
        put("autoRunTask", s.autoRunTask)
        put("motions", JSONObject().apply {
            s.motions.forward?.let { put("forward", it) }
            s.motions.backward?.let { put("backward", it) }
            s.motions.left?.let { put("left", it) }
            s.motions.right?.let { put("right", it) }
            s.motions.stand?.let { put("stand", it) }
        })
        put("odom", JSONObject().put("forward", s.odom.forward).put("backward", s.odom.backward).put("turn", s.odom.turn)
            .put("needMotionFlag", s.odom.needMotionFlag))
        put("psd", JSONObject().put("onHead", s.psd.onHead).put("offset", s.psd.offset).put("headSign", s.psd.headSign)
            .put("maxRange", s.psd.maxRange).put("port", s.psd.port))
        put("nav", JSONObject().put("stopDist", s.nav.stopDist).put("radius", s.nav.radius).put("legMax", s.nav.legMax)
            .put("scanStep", s.nav.scanStep).put("turnTol", s.nav.turnTol).put("arriveTol", s.nav.arriveTol)
            .put("exploreMinutes", s.nav.exploreMinutes).put("obstacleWidth", s.nav.obstacleWidth))
        put("grasp", JSONObject().apply {
            put("arms", JSONArray(s.grasp.arms))
            put("squeeze", s.grasp.squeeze)
            put("ms", s.grasp.ms)
            put("poses", JSONObject().apply {
                for ((pose, degs) in s.grasp.poses) put(pose.name, JSONObject().apply { for ((id, d) in degs) put(id.toString(), d) })
            })
        })
        put("spots", JSONArray().apply { s.spots.forEach { put(JSONObject().put("name", it.name).put("x", it.x).put("y", it.y)) } })
        put("minVolts", s.minVolts)
        put("deadmanMs", s.deadmanMs)
    }.toString()

    fun read(text: String?): LiteSettings {
        val d = LiteSettings()
        if (text.isNullOrBlank()) return d
        return try {
            val o = JSONObject(text)
            val m = o.optJSONObject("motions") ?: JSONObject()
            fun JSONObject.intOrNull(k: String) = if (has(k)) optInt(k) else null
            val od = o.optJSONObject("odom") ?: JSONObject()
            val ps = o.optJSONObject("psd") ?: JSONObject()
            val nv = o.optJSONObject("nav") ?: JSONObject()
            val gr = o.optJSONObject("grasp") ?: JSONObject()
            val poses = gr.optJSONObject("poses") ?: JSONObject()
            val arms = gr.optJSONArray("arms")
            LiteSettings(
                model = runCatching { RobotModel.valueOf(o.getString("model")) }.getOrDefault(d.model),
                driveMode = runCatching { DriveMode.valueOf(o.getString("driveMode")) }.getOrDefault(d.driveMode),
                autoRunTask = o.optBoolean("autoRunTask", d.autoRunTask),
                motions = DriveMotions(m.intOrNull("forward"), m.intOrNull("backward"), m.intOrNull("left"), m.intOrNull("right"), m.intOrNull("stand")),
                odom = OdomSettings(
                    od.optDouble("forward", d.odom.forward), od.optDouble("backward", d.odom.backward),
                    od.optDouble("turn", d.odom.turn), od.optBoolean("needMotionFlag", d.odom.needMotionFlag),
                ),
                psd = PsdSettings(
                    ps.optBoolean("onHead", d.psd.onHead), ps.optDouble("offset", d.psd.offset), ps.optInt("headSign", d.psd.headSign),
                    ps.optDouble("maxRange", d.psd.maxRange), ps.optInt("port", d.psd.port),
                ),
                nav = NavSettings(
                    nv.optDouble("stopDist", d.nav.stopDist), nv.optDouble("radius", d.nav.radius), nv.optDouble("legMax", d.nav.legMax),
                    nv.optDouble("scanStep", d.nav.scanStep), nv.optDouble("turnTol", d.nav.turnTol), nv.optDouble("arriveTol", d.nav.arriveTol),
                    nv.optDouble("exploreMinutes", d.nav.exploreMinutes), nv.optDouble("obstacleWidth", d.nav.obstacleWidth),
                ),
                grasp = GraspSettings(
                    arms = if (arms != null) (0 until arms.length()).map { arms.getInt(it) } else d.grasp.arms,
                    poses = GraspPose.entries.mapNotNull { p ->
                        poses.optJSONObject(p.name)?.let { j -> p to j.keys().asSequence().associate { it.toInt() to j.getDouble(it) } }
                    }.toMap(),
                    squeeze = gr.optDouble("squeeze", d.grasp.squeeze),
                    ms = gr.optInt("ms", d.grasp.ms),
                ),
                spots = (o.optJSONArray("spots") ?: JSONArray()).let { a ->
                    (0 until a.length()).map { a.getJSONObject(it) }.map { Spot(it.getString("name"), it.getDouble("x"), it.getDouble("y")) }
                },
                minVolts = o.optDouble("minVolts", d.minVolts),
                deadmanMs = o.optLong("deadmanMs", d.deadmanMs),
            )
        } catch (e: Exception) {
            d
        }
    }
}
