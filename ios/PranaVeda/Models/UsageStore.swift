import Foundation
import Observation
import SwiftUI

/// What is counted (KAN-32); the server refuses any other name.
enum UsageEventName: String, Codable, CaseIterable, Sendable {
    case appOpen = "app_open"
    case chatSent = "chat_sent"
    case practiceStarted = "practice_started"
    case practiceFinished = "practice_finished"
    case nudgeOpened = "nudge_opened"
}

struct UsageEvent: Codable, Equatable, Sendable {
    let name: UsageEventName
    /// Milliseconds since 1970, as on the website.
    let at: Int64
    let signedIn: Bool
}

struct UsageBatch: Encodable, Sendable {
    let installId: String
    let platform = "ios"
    let appVersion: String
    let events: [UsageEvent]
}

/// Usage counts (KAN-32): how PranaVeda is used, counted per install, as on
/// the website. Counts, never content, and never the account: a random id made
/// on this phone, and for each event its name, its time and whether someone
/// was signed in. Queued here and sent in batches. Nothing at all while "Share
/// anonymous usage counts" is off.
@MainActor
@Observable
final class UsageStore {
    static let shared = UsageStore()

    private(set) var isOn: Bool
    @ObservationIgnored var signedIn = false

    private let defaults: UserDefaults
    private let appVersion: String
    private let now: () -> Date
    private let send: @Sendable (UsageBatch) async -> Bool

    @ObservationIgnored private var sending = false
    /// How many at the front of the queue are on their way.
    @ObservationIgnored private var inFlight = 0
    @ObservationIgnored private var away = true

    private static let idKey = "pranaveda_install_id"
    private static let queueKey = "pranaveda_usage_queue"
    private static let offKey = "pranaveda_usage_off"
    private static let maxBatch = 50
    private static let maxQueued = 200
    /// The server refuses older ones, and any further ahead of its clock.
    private static let oldest: TimeInterval = 7 * 86_400 - 60
    private static let ahead: TimeInterval = 4 * 60

    init(
        defaults: UserDefaults = .standard,
        appVersion: String = UsageStore.bundleVersion(),
        now: @escaping () -> Date = Date.init,
        send: @escaping @Sendable (UsageBatch) async -> Bool = { await APIClient().sendUsage($0) }
    ) {
        self.defaults = defaults
        self.appVersion = appVersion
        self.now = now
        self.send = send
        isOn = !defaults.bool(forKey: Self.offKey)
    }

    func setOn(_ on: Bool) {
        isOn = on
        if on {
            defaults.removeObject(forKey: Self.offKey)
        } else {
            defaults.set(true, forKey: Self.offKey)
            defaults.removeObject(forKey: Self.queueKey)
            inFlight = 0
        }
    }

    func track(_ name: UsageEventName) {
        guard isOn else { return }
        var queue = read()
        queue.append(UsageEvent(name: name, at: Int64((now().timeIntervalSince1970 * 1000).rounded()), signedIn: signedIn))
        let dropped = max(0, queue.count - Self.maxQueued)
        inFlight = max(0, inFlight - dropped)
        write(Array(queue.dropFirst(dropped)))
    }

    /// Coming back from the background is an open; from Control Center or a
    /// call it isn't. A launch counts as coming back.
    func screen(_ phase: ScenePhase) {
        if phase == .background { away = true }
        guard phase == .active, away else { return }
        away = false
        track(.appOpen)
    }

    /// One batch after another while each is accepted; what failed waits for next time.
    func flush() async {
        guard isOn, !sending else { return }
        sending = true
        defer {
            sending = false
            inFlight = 0
        }
        let time = now().timeIntervalSince1970
        let range = (time - Self.oldest) * 1000...(time + Self.ahead) * 1000
        write(read().filter { range.contains(Double($0.at)) })
        while isOn {
            let batch = Array(read().prefix(Self.maxBatch))
            guard !batch.isEmpty else { return }
            inFlight = batch.count
            guard await send(UsageBatch(installId: installId(), appVersion: appVersion, events: batch)) else { return }
            write(Array(read().dropFirst(inFlight)))
        }
    }

    /// Removed with the app; a new install makes a new one.
    private func installId() -> String {
        if let known = defaults.string(forKey: Self.idKey) { return known }
        let id = UUID().uuidString.lowercased()
        defaults.set(id, forKey: Self.idKey)
        return id
    }

    private func read() -> [UsageEvent] {
        defaults.data(forKey: Self.queueKey).flatMap { try? JSONDecoder().decode([UsageEvent].self, from: $0) } ?? []
    }

    private func write(_ queue: [UsageEvent]) {
        if queue.isEmpty { return defaults.removeObject(forKey: Self.queueKey) }
        if let data = try? JSONEncoder().encode(queue) { defaults.set(data, forKey: Self.queueKey) }
    }

    /// "1.0 (4)"
    nonisolated static func bundleVersion(_ bundle: Bundle = .main) -> String {
        let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        let build = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"
        return "\(version) (\(build))"
    }
}

extension APIClient {
    /// No sign-in and no cookies: nothing in it can say who sent it.
    func usageRequest(_ batch: UsageBatch) throws -> URLRequest {
        var request = URLRequest(url: baseURL.appending(path: "api/usage"))
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(batch)
        return request
    }

    func sendUsage(_ batch: UsageBatch) async -> Bool {
        guard let request = try? usageRequest(batch), let (_, response) = try? await session.data(for: request) else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 200
    }
}

/// On by default; off means nothing is recorded or sent. Worded as on the website.
struct UsageSettings: View {
    var usage = UsageStore.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Toggle(isOn: Binding(get: { usage.isOn }, set: { usage.setOn($0) })) {
                Text("Share anonymous usage counts").font(Theme.serif(.body)).foregroundStyle(Theme.ink)
            }
            .tint(Theme.lavender)
            Text("Counts of when PranaVeda is opened, a message is sent, or a practice starts and finishes, so we can see what helps. Never what you say or practise, and never tied to your account.")
                .font(Theme.bodySmall).foregroundStyle(Theme.stone700)
            Link("Privacy", destination: AppConfig.apiBaseURL.appending(path: "privacy"))
                .font(Theme.bodySmall)
                .tint(Theme.lavenderDeep)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }
}
