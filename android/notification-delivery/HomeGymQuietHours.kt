package com.capacitorjs.plugins.localnotifications

import android.content.Intent
import android.util.Log
import java.util.Calendar
import org.json.JSONObject

internal object HomeGymQuietHours {
    private const val START = "homegymQuietStart"
    private const val END = "homegymQuietEnd"

    fun copy(intent: Intent, id: Int, extra: JSONObject?) {
        if (id !in 41000..41999 || extra == null) return
        val start = extra.optInt(START, -1)
        val end = extra.optInt(END, -1)
        if (start !in 0..1439 || end !in 0..1439 || start == end) return
        intent.putExtra(START, start)
        intent.putExtra(END, end)
    }

    fun blocks(id: Int?, extra: JSONObject?): Boolean =
        contains(id, extra?.optInt(START, -1) ?: -1, extra?.optInt(END, -1) ?: -1)

    fun blocks(id: Int, intent: Intent): Boolean {
        val blocked = contains(id, intent.getIntExtra(START, -1), intent.getIntExtra(END, -1))
        if (blocked) Log.i("HomeGymQuietHours", "Scheduled reminder suppressed ($id)")
        return blocked
    }

    private fun contains(id: Int?, start: Int, end: Int): Boolean {
        if (id == null || id !in 41000..41999 || start !in 0..1439 || end !in 0..1439 || start == end) return false
        val now = Calendar.getInstance()
        val minute = 60 * now.get(Calendar.HOUR_OF_DAY) + now.get(Calendar.MINUTE)
        return if (start < end) minute >= start && minute < end else minute >= start || minute < end
    }
}
