package page.yanta.app.bridge

import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject
import page.yanta.app.MainActivity
import page.yanta.app.data.NativeStore
import page.yanta.app.notifications.NotificationChannels
import page.yanta.app.notifications.NotificationScheduler
import page.yanta.app.push.YantaFcmService
import page.yanta.app.shortcuts.YantaShortcuts
import page.yanta.app.widgets.YantaWidgetUpdater

class YantaJsBridge(
    private val activity: MainActivity,
    private val webView: WebView,
    private val onRequestNotificationPermission: () -> Unit,
    private val onOpenNotificationSettings: () -> Unit,
    private val onOpenExactAlarmSettings: () -> Unit,
) {

    // ------------------------------------------------------------
    // Existing notification / system bridge
    // ------------------------------------------------------------

    @JavascriptInterface
    fun getNotificationStatus(): String = activity.notificationStatusJson()

    @JavascriptInterface
    fun requestNotificationPermission() {
        activity.runOnUiThread { onRequestNotificationPermission() }
    }

    @JavascriptInterface
    fun openNotificationSettings() {
        activity.runOnUiThread { onOpenNotificationSettings() }
    }

    @JavascriptInterface
    fun openExactAlarmSettings() {
        activity.runOnUiThread { onOpenExactAlarmSettings() }
    }

    @JavascriptInterface
    fun setSystemBarsAppearance(backgroundColor: String, useDarkIcons: Boolean) {
        activity.runOnUiThread {
            activity.setSystemBarsAppearance(backgroundColor, useDarkIcons)
        }
    }

    /**
     * Whether the web layer still has an in-app entry to go back to.
     * Drives the predictive-back callback: only while this is false does
     * the system play its back-to-home preview — see MainActivity.
     * Called from installPredictiveBack() in src/native/predictive-back.js.
     */
    @JavascriptInterface
    fun setBackState(canGoBack: Boolean) {
        activity.runOnUiThread { activity.setWebBackState(canGoBack) }
    }

    @JavascriptInterface
    fun syncNativeSnapshot(json: String) {
        NativeStore.saveSnapshot(activity, json)
        NotificationScheduler.scheduleFromSnapshot(activity, json)
        YantaWidgetUpdater.requestUpdate(activity)
        YantaShortcuts.updateDynamicShortcuts(activity, json)
    }

    // ------------------------------------------------------------
    // Home-screen widgets
    // ------------------------------------------------------------

    /**
     * How many widgets of each kind are placed, so the web layer can skip
     * building a payload nothing renders. See androidWidgetState() in
     * src/native/android-bridge.js.
     */
    @JavascriptInterface
    fun getWidgetState(): String = YantaWidgetUpdater.stateJson(activity)

    /**
     * Display payload for the calendar widgets — see
     * collectCalendarWidgetPayload() in src/native/android-bridge.js.
     * Kept separate from the notification snapshot: this one is large and
     * only read when a widget redraws.
     */
    @JavascriptInterface
    fun syncCalendarWidgetData(json: String) {
        YantaWidgetUpdater.requestCalendarDataSync(activity, json)
    }

    @JavascriptInterface
    fun log(message: String) {
        android.util.Log.d("YANTA-Web", message)
    }

    /**
     * Share sheet: returns (and clears) the pending shared payload JSON, or
     * "null". The web layer pulls this once ready and on the
     * yanta-android-share-available nudge — see android-bridge.js.
     */
    @JavascriptInterface
    fun consumeSharedPayload(): String = activity.takeSharedPayloadJson()

    /**
     * Widget / launcher-shortcut action that cold-started the app, as
     * { action, params }. Pulled by consumeNativeQuickAction() once the
     * first surface is interactive — see src/native/android-bridge.js.
     */
    @JavascriptInterface
    fun consumePendingAction(): String = activity.takePendingActionJson()

    // ------------------------------------------------------------
    // Push (src/push/android-push.js)
    // ------------------------------------------------------------

    /**
     * Somebody is signed in: get this phone's push token. It arrives as the
     * event yanta-android-push-token. `texts` are the notification texts.
     */
    @JavascriptInterface
    fun enablePush(texts: String) {
        NativeStore.savePushTexts(activity, texts)
        NotificationChannels.ensure(activity)
        FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
            val detail = JSONObject().put("token", token)
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('yanta-android-push-token',{detail:$detail}))",
                null
            )
        }
    }

    /** Signed out: the token dies, and with it everything still on its way. */
    @JavascriptInterface
    fun disablePush() {
        FirebaseMessaging.getInstance().deleteToken()
        activity.runOnUiThread { YantaFcmService.clear(activity) }
    }

    // ------------------------------------------------------------
    // App lock: fingerprint / face (src/lock/biometric-unlock.js)
    // ------------------------------------------------------------

    @JavascriptInterface
    fun getBiometricStatus(): String = NativeBiometric.statusJson(activity)

    /**
     * Wraps the lock's key after a biometric check. The result arrives as
     * window.__yantaNativeResult(requestId, json).
     */
    @JavascriptInterface
    fun biometricEnroll(requestId: String, secretB64: String, title: String, subtitle: String, cancel: String) {
        NativeBiometric.encrypt(activity, secretB64, title, subtitle, cancel) { deliver(requestId, it) }
    }

    @JavascriptInterface
    fun biometricUnlock(requestId: String, ivB64: String, ctB64: String, title: String, subtitle: String, cancel: String) {
        NativeBiometric.decrypt(activity, ivB64, ctB64, title, subtitle, cancel) { deliver(requestId, it) }
    }

    @JavascriptInterface
    fun biometricRemove() {
        NativeBiometric.remove()
    }

    private fun deliver(requestId: String, json: String) {
        val id = JSONObject.quote(requestId)
        val payload = JSONObject.quote(json)
        activity.runOnUiThread {
            webView.evaluateJavascript(
                "window.__yantaNativeResult&&window.__yantaNativeResult($id,$payload)",
                null
            )
        }
    }
}
