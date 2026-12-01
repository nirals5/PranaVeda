package com.pranaveda.app

import com.pranaveda.app.model.PvJson
import com.pranaveda.app.net.ApiClient
import com.pranaveda.app.usage.UsageBatch
import com.pranaveda.app.usage.UsageEvent
import com.pranaveda.app.usage.UsageEventName
import com.pranaveda.app.usage.UsageStore
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.UUID

/** Usage counts (KAN-32): queued on the phone, sent in batches, nothing at all while "Share anonymous usage counts" is off. */
class UsageTest {
    private val day = 86_400_000L
    private var now = 1_800_000_000_000L
    private val prefs = MemoryPrefs()
    private val choices = MemoryPrefs()
    private val batches = mutableListOf<UsageBatch>()
    private var accepts = true

    /** Runs once, while a batch is on its way. */
    private var during: (() -> Unit)? = null
    private val names get() = batches.flatMap { it.events }.map { it.name }

    private fun store() = UsageStore(prefs, choices, "0.1.0 (1)", now = { now }, send = {
        batches += it
        during.also { during = null }?.invoke()
        accepts
    })

    @Test fun anEventIsItsNameItsTimeAndWhetherSomeoneIsSignedIn() = runTest {
        val usage = store()
        var signedIn = false
        usage.signedIn = { signedIn }
        usage.track(UsageEventName.AppOpen)
        signedIn = true
        usage.track(UsageEventName.ChatSent)
        usage.flush()

        val json = PvJson.parseToJsonElement(PvJson.encodeToString(UsageBatch.serializer(), batches.single())).jsonObject
        // Exactly the fields the server allows: nothing else may ride along.
        assertEquals(setOf("installId", "platform", "appVersion", "events"), json.keys)
        assertEquals("android", json["platform"]!!.jsonPrimitive.content)
        assertEquals("0.1.0 (1)", json["appVersion"]!!.jsonPrimitive.content)
        val id = json["installId"]!!.jsonPrimitive.content
        assertEquals(id, UUID.fromString(id).toString())
        assertEquals(
            PvJson.parseToJsonElement("""[{"name":"app_open","at":$now,"signedIn":false},{"name":"chat_sent","at":$now,"signedIn":true}]"""),
            json["events"]!!.jsonArray,
        )
    }

    @Test fun theEventNamesAreTheServers() {
        assertEquals(
            """["app_open","chat_sent","practice_started","practice_finished","nudge_opened"]""",
            PvJson.encodeToString(UsageEventName.entries.toList()),
        )
    }

    @Test fun theInstallKeepsItsIdAndItsQueueAcrossLaunches() = runTest {
        val first = store()
        first.track(UsageEventName.AppOpen)
        first.flush()
        first.track(UsageEventName.PracticeStarted)

        store().flush()
        assertEquals(listOf(UsageEventName.AppOpen, UsageEventName.PracticeStarted), names)
        assertEquals(batches[0].installId, batches[1].installId)
    }

    @Test fun fiftyAtATimeAndWhatFailedWaits() = runTest {
        val usage = store()
        repeat(60) { usage.track(UsageEventName.AppOpen) }
        accepts = false
        usage.flush()
        assertEquals(listOf(50), batches.map { it.events.size })

        batches.clear()
        accepts = true
        usage.flush()
        assertEquals(listOf(50, 10), batches.map { it.events.size })

        batches.clear()
        usage.flush()
        assertTrue(batches.isEmpty())
    }

    @Test fun atMostTwoHundredWaitAndNoneIsSentTheServerWouldRefuse() = runTest {
        val usage = store()
        usage.track(UsageEventName.PracticeStarted)
        now += 8 * day
        usage.track(UsageEventName.NudgeOpened)
        usage.flush()
        assertEquals(listOf(UsageEventName.NudgeOpened), names)

        // A clock set ahead and then put right mustn't hold up the rest.
        batches.clear()
        now += day
        usage.track(UsageEventName.PracticeFinished)
        now -= day
        usage.track(UsageEventName.AppOpen)
        usage.flush()
        assertEquals(listOf(UsageEventName.AppOpen), names)

        batches.clear()
        repeat(250) { usage.track(UsageEventName.AppOpen) }
        usage.flush()
        assertEquals(200, names.size)
    }

    @Test fun offRecordsAndSendsNothingAndForgetsWhatWaited() = runTest {
        val usage = store()
        assertTrue(usage.isOn)
        usage.track(UsageEventName.AppOpen)
        usage.switch(false)
        usage.track(UsageEventName.ChatSent)
        usage.flush()
        assertTrue(batches.isEmpty())
        // Still off the next time the app opens.
        assertFalse(store().isOn)

        usage.switch(true)
        usage.track(UsageEventName.NudgeOpened)
        usage.flush()
        assertEquals(listOf(UsageEventName.NudgeOpened), names)
    }

    @Test fun switchedOffDuringASendStopsTheRest() = runTest {
        val usage = store()
        repeat(60) { usage.track(UsageEventName.AppOpen) }
        during = { usage.switch(false) }
        usage.flush()
        assertEquals(1, batches.size)
    }

    @Test fun switchedOffAndOnDuringASendKeepsWhatCameAfter() = runTest {
        val usage = store()
        usage.track(UsageEventName.AppOpen)
        during = {
            usage.switch(false)
            usage.switch(true)
            usage.track(UsageEventName.ChatSent)
        }
        usage.flush()
        usage.flush()
        assertEquals(listOf(UsageEventName.AppOpen, UsageEventName.ChatSent), names)
    }

    @Test fun eventsDuringASendWaitTheirTurnEvenWithTheQueueFull() = runTest {
        val usage = store()
        repeat(200) { usage.track(UsageEventName.AppOpen) }
        during = { usage.track(UsageEventName.ChatSent) }
        usage.flush()
        usage.flush()
        assertEquals(201, names.size)
        assertEquals(UsageEventName.ChatSent, names.last())
    }

    @Test fun aQueueThatCannotBeReadIsLeftBehind() = runTest {
        prefs.edit().putString("pranaveda_usage_queue", "not json").apply()
        val usage = store()
        usage.track(UsageEventName.AppOpen)
        usage.flush()
        assertEquals(1, names.size)
    }

    /** Opening is coming back, not the screen turning or a dialog over the app. */
    @Test fun eachReturnIsAnOpen() = runTest {
        val usage = store()
        usage.shown()
        usage.shown()
        usage.left()
        usage.shown()
        usage.flush()
        assertEquals(listOf(UsageEventName.AppOpen, UsageEventName.AppOpen), names)
    }

    /** Nothing in the request can say who sent it; a refusal or no server is only false. */
    @Test fun theRequestCarriesNoSignInAndNoCookies() = runTest {
        MockWebServer().use { server ->
            server.start()
            val api = ApiClient(baseUrl = server.baseUrl())
            val batch = UsageBatch(UUID.randomUUID().toString(), "android", "0.1.0 (1)", listOf(UsageEvent(UsageEventName.AppOpen, 1, true)))
            // A cookie the server sets isn't sent back.
            server.enqueue(MockResponse.Builder().code(200).addHeader("Set-Cookie", "who=me").body("""{"ok":true}""").build())
            server.enqueue(MockResponse.Builder().code(503).body("{}").build())
            assertTrue(api.sendUsage(batch))
            assertFalse(api.sendUsage(batch))
            repeat(2) {
                val request = server.takeRequest()
                assertEquals("POST /api/usage", "${request.method} ${request.url.encodedPath}")
                assertNull(request.headers["Authorization"])
                assertNull(request.headers["Cookie"])
            }
            server.close()
            assertFalse(api.sendUsage(batch))
        }
    }

    /** Deleting the app makes a new id (the privacy policy), so a backup must not bring it back; the off choice may return. */
    @Test fun theIdIsKeptOutOfBackups() {
        val exclude = """<exclude domain="sharedpref" path="${UsageStore.FILE}.xml" />"""
        val rules = File("src/main/res/xml")
        assertEquals(1, rules.resolve("backup_rules.xml").readText().split(exclude).size - 1)
        assertEquals(2, rules.resolve("data_extraction_rules.xml").readText().split(exclude).size - 1)

        val usage = store()
        usage.track(UsageEventName.AppOpen)
        usage.switch(false)
        assertEquals(setOf("pranaveda_usage_off"), choices.all.keys)
    }
}
