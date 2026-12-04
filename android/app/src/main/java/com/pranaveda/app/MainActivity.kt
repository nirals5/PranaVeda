package com.pranaveda.app

import com.pranaveda.app.ui.chat.RitualSheet
import com.pranaveda.app.practice.GuidedPracticeScreen
import com.pranaveda.app.model.RecommendationResult
import androidx.compose.runtime.mutableStateOf
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import android.content.Intent
import androidx.compose.ui.unit.sp
import com.pranaveda.app.ui.theme.cappedSp
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.pranaveda.app.ui.account.AccountScreen
import com.pranaveda.app.ui.dosha.DoshaGuideViewModel
import com.pranaveda.app.ui.dosha.DoshaScreen
import kotlinx.coroutines.launch
import com.pranaveda.app.config.AppConfig
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.lifecycleScope
import com.pranaveda.app.voice.HeyAmrita
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.viewmodel.compose.viewModel
import com.pranaveda.app.ui.chat.ChatScreen
import com.pranaveda.app.ui.chat.ChatViewModel
import com.pranaveda.app.ui.library.CatalogViewModel
import com.pranaveda.app.ui.library.LibraryScreen
import com.pranaveda.app.usage.UsageEventName
import com.pranaveda.app.ui.theme.Pv
import com.pranaveda.app.ui.theme.PranaVedaTheme

private const val LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"

/** The tabs, by the number kept in `tab` (You stays 3, as widget links and saved state expect). */
private const val TAB_YOU = 3
private const val TAB_SHOP = 4

class MainActivity : ComponentActivity() {
    /** A link waiting to be followed (pranaveda://talk, …/you, …/ritual/<id>, …/practice). */
    private var link by mutableStateOf<Uri?>(null)

    /** The link is an old one, the app reopened from the list of recent apps. */
    private var linkFromHistory = false

    /** Stripe's page is open in a Custom Tab (KAN-57): coming back without its link, ask whether it was paid. */
    private var awaitingStripe = false

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        linkFromHistory = false
        backFromStripe(intent.data)
        link = intent.data
    }

    /** pranaveda://shop/... from Stripe's return page: straight to the confirmation or the cart. */
    private fun backFromStripe(uri: Uri?) {
        val where = uri?.toString()?.let(com.pranaveda.app.shop.ShopStore::returnFrom) ?: return
        awaitingStripe = false
        (application as PranaVedaApplication).shop.arrive(where)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        if (savedInstanceState == null) {
            link = intent?.data
            backFromStripe(intent?.data)
        }
        linkFromHistory = (intent?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        // Light design always: dark status and navigation bar icons.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        setContent {
            PranaVedaTheme {
                val chat: ChatViewModel = viewModel()
                val catalog: CatalogViewModel = viewModel()
                val doshaGuide: DoshaGuideViewModel = viewModel()
                val auth = (application as PranaVedaApplication).auth
                val insight = (application as PranaVedaApplication).insight
                val scope = rememberCoroutineScope()
                var tab by rememberSaveable { mutableIntStateOf(0) }
                // When "Hey Amrita" or a widget's "Talk to Amrita" asked the chat to
                // start listening (0: no request). Kept here, not in the chat, so
                // leaving the tab and coming back never replays it.
                var voiceRequestedAt by remember { mutableLongStateOf(0L) }
                var openedRitual by remember { mutableStateOf<RecommendationResult?>(null) }
                // A saved ritual begun straight away ("Start my practice").
                var practicing by remember { mutableStateOf<RecommendationResult?>(null) }
                LaunchedEffect(link) {
                    val uri = link ?: return@LaunchedEffect
                    when (uri.host) {
                        "talk" -> {
                            tab = 0
                            voiceRequestedAt = SystemClock.elapsedRealtime()
                        }
                        "you" -> tab = TAB_YOU
                        // Back from Stripe's page (already handled in backFromStripe).
                        "shop" -> tab = TAB_SHOP
                        // A free-time reminder: the welcome shows the opening.
                        "amrita" -> {
                            if (!linkFromHistory) (application as PranaVedaApplication).usage.track(UsageEventName.NudgeOpened)
                            tab = 0
                        }
                        "practice" -> {
                            openedRitual = null
                            val newest = (application as PranaVedaApplication).saved.rituals.firstOrNull()
                            if (newest != null) practicing = newest.result else tab = 2
                        }
                        "ritual" -> {
                            val saved = (application as PranaVedaApplication).saved.rituals.firstOrNull { it.id == uri.lastPathSegment }
                            if (saved != null) openedRitual = saved.result else tab = 3
                        }
                    }
                    link = null
                }
                // "Hey Amrita": listens on the Amrita tab (practice screens hand
                // it their own commands), never in the background or over
                // Amrita's own voice. Outside a practice it opens the chat listening.
                val app = application as PranaVedaApplication
                val heyAmrita = app.heyAmrita
                LaunchedEffect(Unit) {
                    heyAmrita.onWake = {
                        tab = 0
                        voiceRequestedAt = SystemClock.elapsedRealtime()
                    }
                }
                LaunchedEffect(tab == 0 && openedRitual == null) { heyAmrita.chatShowing = tab == 0 && openedRitual == null }
                LaunchedEffect(app.voice.isSpeaking) { heyAmrita.hold(HeyAmrita.Hold.Replying, app.voice.isSpeaking) }
                LifecycleEventEffect(Lifecycle.Event.ON_START) { heyAmrita.hold(HeyAmrita.Hold.Background, false) }
                // This morning's readings, ready for the next message to Amrita.
                LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { lifecycleScope.launch { app.health.load() } }
                // Where they are is checked only while the app is on screen.
                LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { app.place.setActive(true) }
                // Places changed on another device.
                LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { app.appScope.launch { app.connections.sync() } }
                // "All the time" may have been changed in Settings.
                LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { app.arrival.refresh() }
                LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { app.place.setActive(false) }
                LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { app.calendar.setActive(true) }
                LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { app.calendar.setActive(false) }
                // Free-time nudges from the server while signed in (KAN-31); on screen it holds them back.
                val wantPush = app.auth.isSignedIn && app.calendar.remindersOn
                LaunchedEffect(wantPush) { app.push.update(wantPush) }
                LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { app.push.setOnScreen(true) }
                LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { app.push.setOnScreen(false) }
                // Usage counts (KAN-32): an open is counted on arriving (not on turning
                // the phone), and what waits is sent then and on leaving.
                LifecycleEventEffect(Lifecycle.Event.ON_START) {
                    app.usage.shown()
                    app.usage.sendWhile(onScreen = true, app.appScope)
                }
                LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
                    if (!isChangingConfigurations) app.usage.left()
                    app.usage.sendWhile(onScreen = false, app.appScope)
                }
                LifecycleEventEffect(Lifecycle.Event.ON_STOP) { heyAmrita.hold(HeyAmrita.Hold.Background, true) }
                // The shop (KAN-57): its tab shows once something is for sale.
                LaunchedEffect(Unit) { app.shop.load() }
                // Checkout opens Stripe's own page in a Custom Tab, where Google Pay works.
                LaunchedEffect(app.shop.stripePage) {
                    val page = app.shop.stripePage ?: return@LaunchedEffect
                    app.shop.stripePage = null
                    awaitingStripe = true
                    runCatching { CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this@MainActivity, Uri.parse(page)) }
                        .onFailure { awaitingStripe = false }
                }
                // The tab closed without Stripe's link back: paid or not, from the server.
                LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
                    if (awaitingStripe) {
                        awaitingStripe = false
                        app.appScope.launch {
                            app.shop.stripeClosed()?.let {
                                app.shop.arrive(it)
                                tab = TAB_SHOP
                            }
                        }
                    }
                }

                openedRitual?.let { RitualSheet(it) { openedRitual = null } }
                practicing?.let { GuidedPracticeScreen(it) { practicing = null } }

                // Talking to the dev server on the Mac: from Android 17 the
                // user must allow local-network access first (debug builds).
                val askForLocalNetwork = rememberLauncherForActivityResult(RequestPermission()) { granted ->
                    if (granted) {
                        catalog.load()
                        scope.launch { app.shop.load() }
                        scope.launch { auth.restore() }
                    }
                }
                LaunchedEffect(Unit) {
                    if (AppConfig.apiIsOnLocalNetwork && Build.VERSION.SDK_INT >= 37 &&
                        checkSelfPermission(LOCAL_NETWORK) != PackageManager.PERMISSION_GRANTED
                    ) {
                        askForLocalNetwork.launch(LOCAL_NETWORK)
                    } else {
                        // A session saved on an earlier launch: confirm it and
                        // bring the profile in line with the account.
                        auth.restore()
                    }
                }

                Box(Modifier.fillMaxSize().background(Pv.background)) {
                    Scaffold(
                        containerColor = androidx.compose.ui.graphics.Color.Transparent,
                        bottomBar = {
                            NavigationBar(containerColor = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.7f)) {
                                val itemColors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = Pv.lavenderDeep,
                                    selectedTextColor = Pv.lavenderDeep,
                                    indicatorColor = Pv.lavenderTint,
                                    unselectedIconColor = Pv.stone500,
                                    unselectedTextColor = Pv.stone500,
                                )
                                listOfNotNull(
                                    Triple(0, R.drawable.ic_lotus, "Ask Amrita"),
                                    Triple(1, R.drawable.ic_vata, "Dosha"),
                                    Triple(2, R.drawable.ic_library, "Library"),
                                    // The shop (KAN-57), once something is for sale.
                                    if (app.shop.isOpen) Triple(TAB_SHOP, R.drawable.ic_bag, "Shop") else null,
                                    Triple(TAB_YOU, R.drawable.ic_person, "You"),
                                ).forEach { (index, icon, label) ->
                                    NavigationBarItem(
                                        selected = tab == index,
                                        onClick = { tab = index },
                                        icon = { Icon(painterResource(icon), contentDescription = null) },
                                        // Tab labels grow with the font size only so far, so "Ask Amrita" still fits.
                                        label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = cappedSp(12.sp)) },
                                        colors = itemColors,
                                    )
                                }
                            }
                        },
                    ) { padding ->
                        Box(Modifier.padding(padding).consumeWindowInsets(padding)) {
                            when (tab) {
                                0 -> ChatScreen(chat, insight, (application as PranaVedaApplication).voice, voiceRequestedAt) {
                                    voiceRequestedAt = 0L
                                }
                                1 -> DoshaScreen(chat.profile, doshaGuide) { message ->
                                    // As on the website: over to the chat, with the question asked.
                                    tab = 0
                                    chat.send(message)
                                }
                                2 -> LibraryScreen(catalog, chat.profileConditions)
                                TAB_SHOP -> if (app.shop.isOpen) {
                                    com.pranaveda.app.shop.ShopScreen(app.shop, auth.isSignedIn)
                                } else {
                                    AccountScreen(auth, chat, onBegin = { tab = 0 })
                                }
                                else -> AccountScreen(auth, chat, onBegin = { tab = 0 })
                            }
                        }
                    }
                }
            }
        }
    }
}
