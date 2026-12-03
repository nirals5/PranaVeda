import GoogleSignIn
import SwiftUI
import UIKit
import UserNotifications

@main
struct PranaVedaApp: App {
    @State private var chat = ChatViewModel(usage: .shared)
    @State private var catalog = CatalogStore()
    @State private var auth = AuthStore()
    /// The sign-in callbacks are set, so the session may be confirmed.
    @State private var authReady = false
    @State private var doshaGuide = DoshaGuideStore()
    @State private var practice = PracticeStore()
    @State private var insight = DailyInsightStore()
    @State private var saved = SavedRitualStore()
    @State private var voice = AmritaVoice()
    @State private var health = HealthStore()
    @State private var place = PlaceStore()
    @State private var calendar = CalendarStore.shared
    /// Saved places on the account, once turned on.
    @State private var connections = ConnectionsSync()
    /// The shop (KAN-56); its tab shows once something is for sale.
    @State private var shop = ShopStore()
    /// The shop's admin screens on the You tab, for admins only (KAN-62).
    @State private var shopAdmin = ShopAdminStore()
    @State private var tab = AppTab.amrita
    /// Raised by the widgets' "Talk to Amrita": the chat starts listening.
    @State private var voiceRequest = 0
    /// A saved ritual opened from a widget.
    @State private var openedRitual: SavedRitual?
    /// A saved ritual begun straight away ("Start my practice").
    @State private var practicingRitual: SavedRitual?
    /// A Library pose opened, or a flow played, from Siri or Shortcuts.
    @State private var libraryPath = NavigationPath()
    @State private var playingFlow: Flow?
    /// Seconds into `playingFlow` to start at (Siri's "Start at"); 0 from the start.
    @State private var flowStart = 0
    /// Links from intents (the Talk to Amrita control).
    @State private var router = AppLinkRouter.shared
    /// "Hey Amrita" while the app is open (opt-in).
    @State private var heyAmrita = HeyAmrita.shared
    @Environment(\.scenePhase) private var scenePhase
    /// iOS hands the push address to an app delegate only (KAN-31).
    @UIApplicationDelegateAdaptor(PushAppDelegate.self) private var pushDelegate

    enum AppTab: Hashable { case amrita, dosha, library, shop, you }

    init() {
        // Screen titles in the serif, like headings everywhere else. Scaled
        // with the reader's text size, as the system's own titles are.
        func playfair(_ size: CGFloat, _ style: UIFont.TextStyle) -> UIFont? {
            UIFont(name: "PlayfairDisplay-Regular", size: size).map { UIFontMetrics(forTextStyle: style).scaledFont(for: $0) }
        }
        let bar = UINavigationBar.appearance()
        if let large = playfair(34, .largeTitle) { bar.largeTitleTextAttributes = [.font: large] }
        if let inline = playfair(19, .headline) { bar.titleTextAttributes = [.font: inline] }
        // Must be registered before launch finishes.
        CalendarStore.registerBackgroundRefresh()
        // Also before launch finishes, or iOS can drop the tap that opened
        // the app from a reminder (KAN-23).
        UNUserNotificationCenter.current().delegate = CalendarStore.shared
        ReminderTrace.note("launched")
        // iOS relaunches the app in the background for an arrival; it must
        // be listening again straight away.
        ArrivalStore.shared.resume()
        // The watch's mirrored workout can arrive as soon as a practice starts.
        WatchHeart.shared.activate()
    }

    var body: some Scene {
        WindowGroup {
            TabView(selection: $tab) {
                ChatView(model: chat, auth: auth, insight: insight, saved: saved, voice: voice, place: place, calendar: calendar, voiceRequest: voiceRequest)
                    .tabItem { Label("Ask Amrita", systemImage: "sparkles") }
                    .tag(AppTab.amrita)
                DoshaProfileView(profile: chat.profile, guide: doshaGuide) { message in
                    // As on the website: over to the chat, with the question asked.
                    tab = .amrita
                    chat.send(message)
                }
                    .tabItem { Label("Dosha", systemImage: "wind") }
                    .tag(AppTab.dosha)
                LibraryView(catalog: catalog, conditions: chat.profileConditions, path: $libraryPath)
                    .tabItem { Label("Library", systemImage: "figure.mind.and.body") }
                    .tag(AppTab.library)
                if shop.isOpen {
                    ShopView(shop: shop, signedIn: auth.isSignedIn)
                        .tabItem { Label("Shop", systemImage: "bag") }
                        .tag(AppTab.shop)
                }
                AccountView(auth: auth, practice: practice, saved: saved, health: health, place: place, calendar: calendar, chat: chat, connections: connections, shop: shop, shopAdmin: shopAdmin) { tab = .amrita }
                    .tabItem { Label("You", systemImage: "person.crop.circle") }
                    .tag(AppTab.you)
            }
            .tint(Theme.lavenderDeep)
            // Every screen that can finish a practice logs it here, and every
            // ritual can be saved.
            .environment(practice)
            .environment(saved)
            .onOpenURL { url in
                if let back = ShopStore.returnFrom(url) {
                    // Back from Stripe's page, or a link to the shop (KAN-56).
                    shop.arrive(back)
                    if shop.isOpen { tab = .shop }
                } else if url.scheme == WidgetLink.scheme { open(url) } else { GIDSignIn.sharedInstance.handle(url) }
            }
            // Listens on the Amrita tab (practice screens hand it their own
            // commands), never in the background or over Amrita's own voice.
            .onChange(of: tab == .amrita && openedRitual == nil, initial: true) { _, showing in heyAmrita.chatShowing = showing }
            .onChange(of: scenePhase, initial: true) { _, phase in
                ReminderTrace.note("scene \(phase)")
                heyAmrita.hold(.background, phase != .active)
                // This morning's readings, ready for the next message to Amrita.
                if phase == .active { Task { await health.load() } }
                // Where they are is checked only while the app is on screen.
                place.setActive(phase == .active)
                // "Always" may have been changed in Settings.
                if phase == .active { ArrivalStore.shared.refreshPermission() }
                // A session isn't confirmed during a background wake (KAN-36):
                // here, the first time the app is on screen.
                if phase == .active, authReady { Task { await auth.restore() } }
                // Places changed on another device.
                if phase == .active { Task { await connections.sync() } }
                // Free time is read on screen; reminders are planned on leaving.
                if phase != .inactive { calendar.setActive(phase == .active) }
                // Usage counts (KAN-32): an open is counted on arriving, and
                // what waits is sent then and on leaving.
                UsageStore.shared.signedIn = auth.isSignedIn
                UsageStore.shared.screen(phase)
                if phase != .inactive { sendUsage() }
            }
            .onChange(of: voice.isSpeaking) { _, speaking in heyAmrita.hold(.replying, speaking) }
            .onChange(of: router.pending, initial: true) {
                guard let url = router.pending else { return }
                router.pending = nil
                open(url)
            }
            // "Ask Amrita" from Siri or Shortcuts: over to the chat, with the question asked.
            .onChange(of: router.question, initial: true) {
                guard let question = router.question?.trimmingCharacters(in: .whitespacesAndNewlines) else { return }
                router.question = nil
                guard !question.isEmpty else { return }
                openedRitual = nil
                tab = .amrita
                chat.send(question)
            }
            // A tapped reminder: Amrita, in front of anything left open.
            .onChange(of: calendar.reminderOpened, initial: true) { _, opened in
                guard opened > 0 else { return }
                ReminderTrace.note("opening Amrita")
                UsageStore.shared.signedIn = auth.isSignedIn
                UsageStore.shared.track(.nudgeOpened)
                openedRitual = nil
                practicingRitual = nil
                playingFlow = nil
                tab = .amrita
            }
            .sheet(item: $openedRitual) { RitualDetailView(result: $0.result) }
            .fullScreenCover(item: $practicingRitual) {
                GuidedPracticeView(result: $0.result).environment(practice).environment(saved)
            }
            .fullScreenCover(item: $playingFlow) { FlowPlayerView(flow: $0, startAt: flowStart) }
            // The widgets show what the app knows; keep them in step.
            .onChange(of: practice.entries, initial: true) { publishToWidgets() }
            .onChange(of: saved.rituals) { publishToWidgets() }
            // Siri and Spotlight know the saved rituals by name.
            .onChange(of: saved.rituals, initial: true) { SiriBridge.ritualsChanged(saved.rituals) }
            .onChange(of: insight.state) { publishToWidgets() }
            .task {
                chat.auth = auth
                chat.speakReply = { [voice] in voice.speak($0) }
                chat.stopSpeaking = { [voice] in voice.stop() }
                chat.healthForAmrita = { [health] in health.summaryForAmrita() }
                chat.locationForAmrita = { [place] in place.contextForAmrita }
                connections.auth = auth
                connections.place = place
                place.onChange = { [connections] in
                    Task { await ArrivalStore.shared.sync() }
                    connections.placesChanged()
                }
                chat.calendarForAmrita = { [calendar] in calendar.contextForAmrita }
                calendar.lastPracticeAt = { [practice] in practice.entries.last?.completedDate }
                heyAmrita.onWake = { open(WidgetLink.talk) }
                practice.auth = auth
                saved.auth = auth
                shop.accessToken = { [auth] in await auth.validAccessToken() }
                shopAdmin.accessToken = { [auth] in await auth.validAccessToken() }
                auth.onSignedIn = { [chat, practice, saved, connections, shop] user in
                    await chat.adoptAccountProfile(for: user)
                    await practice.adoptAccount(user)
                    await saved.adoptAccount(user)
                    await connections.adoptAccount(user)
                    await shop.adoptAccount(user.id)
                }
                PushStore.shared.auth = auth
                auth.beforeSignOut = { await PushStore.shared.stop() }
                auth.onSignedOut = { [chat, practice, saved, connections, shop] in
                    PushStore.shared.forget()
                    chat.handBackDevice()
                    practice.handBackDevice()
                    saved.handBackDevice()
                    connections.handBackDevice()
                    shop.handBackDevice()
                    shopAdmin.signedOut()
                }
                authReady = true
                await auth.restore()
            }
            .task { await catalog.loadIfNeeded() }
            .task { await shop.load() }
            // Whether this account is a shop admin, asked again for each account (KAN-62).
            .task(id: auth.user?.id) { await shopAdmin.checkAdmin() }
            .onChange(of: auth.isSignedIn) { _, signedIn in UsageStore.shared.signedIn = signedIn }
            // Free-time nudges from the server while signed in (KAN-31).
            .onChange(of: auth.isSignedIn && calendar.remindersOn, initial: true) { _, wanted in
                Task { await PushStore.shared.update(wanted: wanted) }
            }
            // On screen: the server holds nudges back, as the website keeps it told.
            .task(id: scenePhase == .active) {
                guard scenePhase == .active else { return }
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(5 * 60))
                    guard !Task.isCancelled else { return }
                    await PushStore.shared.report(seen: true)
                    await UsageStore.shared.flush()
                }
            }
        }
    }

    /// On leaving, iOS is asked for the moment it takes.
    private func sendUsage() {
        let done = AuthStore.beginBackgroundWork("Usage counts")
        Task {
            await UsageStore.shared.flush()
            done()
        }
    }

    private func publishToWidgets() {
        WidgetBridge.publish(entries: practice.entries, saved: saved.rituals, insight: insight.state)
    }

    /// pranaveda://talk, pranaveda://you, pranaveda://ritual/<id>,
    /// pranaveda://practice, pranaveda://practice/<id>,
    /// pranaveda://pose/<id>, pranaveda://flow/<id>
    private func open(_ url: URL) {
        switch url.host() {
        case "talk":
            tab = .amrita
            voiceRequest += 1
        case "you":
            tab = .you
        case "practice":
            openedRitual = nil
            if url.pathComponents.count > 1 {
                // A ritual named by Siri; removed since, it's not on the You tab either.
                let id = url.lastPathComponent
                if let ritual = saved.rituals.first(where: { $0.id == id }) { practicingRitual = ritual } else { tab = .you }
            } else if let newest = saved.rituals.first { practicingRitual = newest } else { tab = .library }
        case "ritual":
            let id = url.lastPathComponent
            if let ritual = saved.rituals.first(where: { $0.id == id }) { openedRitual = ritual } else { tab = .you }
        case "pose":
            // On a cold start the catalog may still be loading: the copy kept
            // on the phone knows the pose. Unknown, it's the Library itself.
            let library = catalog.catalog ?? Catalog.saved()
            closeCovers()
            tab = .library
            libraryPath = NavigationPath()
            if let pose = library?.poses.first(where: { $0.id == url.lastPathComponent }) { libraryPath.append(pose) }
        case "flow":
            let library = catalog.catalog ?? Catalog.saved()
            closeCovers()
            if let flow = library?.flows?.first(where: { $0.id == url.lastPathComponent }) {
                flowStart = WidgetLink.flowStart(url)
                playingFlow = flow
            } else {
                tab = .library
            }
        default:
            break
        }
    }

    private func closeCovers() {
        openedRitual = nil
        practicingRitual = nil
        playingFlow = nil
    }
}
