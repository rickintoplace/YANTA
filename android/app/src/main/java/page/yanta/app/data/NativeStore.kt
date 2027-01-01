package page.yanta.app.data

import android.content.Context
import org.json.JSONObject

object NativeStore {

    private const val PREFS = "yanta_native_store"
    private const val KEY_SNAPSHOT = "snapshot_json"
    private const val KEY_ALARM_CODES = "alarm_codes"
    private const val KEY_PUSH_TEXTS = "push_texts"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun saveSnapshot(context: Context, json: String) {
        prefs(context).edit().putString(KEY_SNAPSHOT, json).apply()
    }

    fun snapshot(context: Context): String =
        prefs(context).getString(KEY_SNAPSHOT, "{}") ?: "{}"

    fun saveAlarmCodes(context: Context, codes: Set<Int>) {
        prefs(context).edit()
            .putStringSet(KEY_ALARM_CODES, codes.map { it.toString() }.toSet())
            .apply()
    }

    fun alarmCodes(context: Context): Set<Int> =
        prefs(context).getStringSet(KEY_ALARM_CODES, emptySet())
            ?.mapNotNull { it.toIntOrNull() }
            ?.toSet()
            ?: emptySet()

    /** Notification texts in the app's language, from src/push/android-push.js. */
    fun savePushTexts(context: Context, json: String) {
        prefs(context).edit().putString(KEY_PUSH_TEXTS, json).apply()
    }

    fun pushText(context: Context, key: String): String? = runCatching {
        JSONObject(prefs(context).getString(KEY_PUSH_TEXTS, null) ?: "{}").optString(key)
    }.getOrNull()?.takeIf { it.isNotBlank() }
}
