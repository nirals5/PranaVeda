package com.pranaveda.app.usage

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.pranaveda.app.BuildConfig
import com.pranaveda.app.model.PvJson
import com.pranaveda.app.net.ApiClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.util.UUID

/** What is counted (KAN-32); the server refuses any other name. */
@Serializable
enum class UsageEventName {
    @SerialName("app_open") AppOpen,
    @SerialName("chat_sent") ChatSent,
    @SerialName("practice_started") PracticeStarted,
    @SerialName("practice_finished") PracticeFinished,
    @SerialName("nudge_opened") NudgeOpened,
}

/** [at] in milliseconds since 1970, as on the website. */
@Serializable
data class UsageEvent(val name: UsageEventName, val at: Long, val signedIn: Boolean)

@Serializable
data class UsageBatch(val installId: String, val platform: String, val appVersion: String, val events: List<UsageEvent>)

/**
 * Usage counts (KAN-32): how PranaVeda is used, counted per install, as on the
 * website and the iPhone. Counts, never content, and never the account: a
 * random id made on this phone, and for each event its name, its time and
 * whether someone was signed in. Queued here and sent in batches. Nothing at
 * all while "Share anonymous usage counts" is off.
 *
 * The id and the queue are in [prefs] ([FILE]), kept out of backups, so a new
 * install makes a new id. The off switch is in [choices], which may be backed up.
 */
class UsageStore(
    private val prefs: SharedPreferences,
    private val choices: SharedPreferences,
    private val appVersion: String = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
    private val now: () -> Long = System::currentTimeMillis,
    private val send: suspend (UsageBatch) -> Boolean = { ApiClient().sendUsage(it) },
) {
    var isOn by mutableStateOf(!choices.getBoolean(OFF_KEY, false))
        private set

    /** Whether someone is signed in just now. */
    var signedIn: () -> Boolean = { false }

    private var sending = false

    /** How many at the front of the queue are on their way. */
    private var inFlight = 0
    private var away = true
    private var sendLoop: Job? = null

    fun switch(on: Boolean) {
        isOn = on
        if (on) {
            choices.edit().remove(OFF_KEY).apply()
        } else {
            choices.edit().putBoolean(OFF_KEY, true).apply()
            prefs.edit().remove(QUEUE_KEY).apply()
            inFlight = 0
        }
    }

    fun track(name: UsageEventName) {
        if (!isOn) return
        val queue = read() + UsageEvent(name, now(), signedIn())
        val dropped = maxOf(0, queue.size - MAX_QUEUED)
        inFlight = maxOf(0, inFlight - dropped)
        write(queue.drop(dropped))
    }

    /** On screen. Coming back after [left] is an open; a launch counts as coming back. */
    fun shown() {
        if (!away) return
        away = false
        track(UsageEventName.AppOpen)
    }

    fun left() {
        away = true
    }

    /** Sends what waits now, and every five minutes while on screen. */
    fun sendWhile(onScreen: Boolean, scope: CoroutineScope) {
        sendLoop?.cancel()
        // On its own, so leaving mid-send doesn't cut it off.
        scope.launch { flush() }
        if (!onScreen) return
        sendLoop = scope.launch {
            while (isActive) {
                delay(SEND_EVERY_MS)
                scope.launch { flush() }
            }
        }
    }

    /** One batch after another while each is accepted; what failed waits for next time. */
    suspend fun flush() {
        if (!isOn || sending) return
        sending = true
        try {
            val range = now() - OLDEST_MS..now() + AHEAD_MS
            write(read().filter { it.at in range })
            while (isOn) {
                val batch = read().take(MAX_BATCH)
                if (batch.isEmpty()) return
                inFlight = batch.size
                if (!send(UsageBatch(installId(), "android", appVersion, batch))) return
                write(read().drop(inFlight))
            }
        } finally {
            inFlight = 0
            sending = false
        }
    }

    private fun installId(): String = prefs.getString(ID_KEY, null)
        ?: UUID.randomUUID().toString().also { prefs.edit().putString(ID_KEY, it).apply() }

    private fun read(): List<UsageEvent> =
        prefs.getString(QUEUE_KEY, null)?.let { runCatching { PvJson.decodeFromString(EVENTS, it) }.getOrNull() }.orEmpty()

    private fun write(queue: List<UsageEvent>) {
        prefs.edit().apply {
            if (queue.isEmpty()) remove(QUEUE_KEY) else putString(QUEUE_KEY, PvJson.encodeToString(EVENTS, queue))
        }.apply()
    }

    companion object {
        /** Its own preferences file, excluded in backup_rules.xml and data_extraction_rules.xml. */
        const val FILE = "pranaveda_usage"
        private const val ID_KEY = "pranaveda_install_id"
        private const val QUEUE_KEY = "pranaveda_usage_queue"
        private const val OFF_KEY = "pranaveda_usage_off"
        private const val MAX_BATCH = 50
        private const val MAX_QUEUED = 200
        private const val SEND_EVERY_MS = 5 * 60_000L

        // The server refuses older ones, and any further ahead of its clock.
        private const val OLDEST_MS = 7 * 86_400_000L - 60_000
        private const val AHEAD_MS = 4 * 60_000L
        private val EVENTS = ListSerializer(UsageEvent.serializer())
    }
}
