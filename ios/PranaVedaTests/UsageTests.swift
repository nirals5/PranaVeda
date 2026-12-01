import Foundation
import Testing
@testable import PranaVeda

/// Usage counts (KAN-32): queued on the phone, sent in batches, nothing at all
/// while "Share anonymous usage counts" is off.
@MainActor
struct UsageTests {
    /// What the store sent, and how the server answers.
    @MainActor
    final class Server {
        var batches: [UsageBatch] = []
        var accepts = true
        /// Runs while a batch is on its way.
        var during: (() -> Void)?
        func receive(_ batch: UsageBatch) -> Bool {
            batches.append(batch)
            during?()
            return accepts
        }
        var events: [UsageEvent] { batches.flatMap(\.events) }
    }

    @MainActor
    final class Clock { var now = Date(timeIntervalSince1970: 1_800_000_000) }

    private let defaults = UserDefaults(suiteName: "UsageTests-\(UUID())")!
    private let server = Server()
    private let clock = Clock()

    private func store() -> UsageStore {
        UsageStore(defaults: defaults, appVersion: "1.0 (4)", now: { [clock] in clock.now }, send: { [server] in await server.receive($0) })
    }

    @Test func anEventIsItsNameItsTimeAndWhetherSomeoneIsSignedIn() async throws {
        let usage = store()
        usage.track(.appOpen)
        usage.signedIn = true
        usage.track(.chatSent)
        await usage.flush()

        let batch = try #require(server.batches.first)
        let json = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(batch)) as? [String: Any])
        // Exactly the fields the server allows: nothing else may ride along.
        #expect(Set(json.keys) == ["installId", "platform", "appVersion", "events"])
        #expect(json["platform"] as? String == "ios")
        #expect(json["appVersion"] as? String == "1.0 (4)")
        let id = try #require(json["installId"] as? String)
        #expect(UUID(uuidString: id) != nil && id == id.lowercased())
        let events = try #require(json["events"] as? [[String: Any]])
        #expect(events.allSatisfy { Set($0.keys) == ["name", "at", "signedIn"] })
        #expect(events.map { $0["name"] as? String } == ["app_open", "chat_sent"])
        #expect(events.map { $0["signedIn"] as? Bool } == [false, true])
        #expect(events.map { $0["at"] as? Int } == [1_800_000_000_000, 1_800_000_000_000])
    }

    @Test func theEventNamesAreTheServers() {
        #expect(UsageEventName.allCases.map(\.rawValue) == ["app_open", "chat_sent", "practice_started", "practice_finished", "nudge_opened"])
    }

    @Test func theInstallKeepsItsIdAndItsQueueAcrossLaunches() async {
        let first = store()
        first.track(.appOpen)
        await first.flush()
        first.track(.practiceStarted)

        await store().flush()
        #expect(server.events.map(\.name) == [.appOpen, .practiceStarted])
        #expect(server.batches[0].installId == server.batches[1].installId)
    }

    @Test func fiftyAtATimeAndWhatFailedWaits() async {
        let usage = store()
        for _ in 0..<60 { usage.track(.appOpen) }
        server.accepts = false
        await usage.flush()
        #expect(server.batches.map(\.events.count) == [50])

        server.batches = []
        server.accepts = true
        await usage.flush()
        #expect(server.batches.map(\.events.count) == [50, 10])

        server.batches = []
        await usage.flush()
        #expect(server.batches.isEmpty)
    }

    @Test func atMostTwoHundredWaitAndNoneIsSentTheServerWouldRefuse() async {
        let usage = store()
        usage.track(.practiceStarted)
        clock.now += 8 * 86_400
        for _ in 0..<10 { usage.track(.nudgeOpened) }
        await usage.flush()
        #expect(server.events.allSatisfy { $0.name == .nudgeOpened } && server.events.count == 10)

        // A clock set ahead and then put right mustn't hold up the rest.
        server.batches = []
        clock.now += 86_400
        usage.track(.practiceFinished)
        clock.now -= 86_400
        usage.track(.appOpen)
        await usage.flush()
        #expect(server.events.map(\.name) == [.appOpen])

        server.batches = []
        for _ in 0..<250 { usage.track(.appOpen) }
        await usage.flush()
        #expect(server.events.count == 200)
    }

    @Test func offRecordsAndSendsNothingAndForgetsWhatWaited() async {
        let usage = store()
        #expect(usage.isOn)
        usage.track(.appOpen)
        usage.setOn(false)
        usage.track(.chatSent)
        await usage.flush()
        #expect(server.batches.isEmpty)
        // Still off the next time the app opens.
        #expect(!store().isOn)

        usage.setOn(true)
        usage.track(.nudgeOpened)
        await usage.flush()
        #expect(server.events.map(\.name) == [.nudgeOpened])
    }

    @Test func switchedOffDuringASendStopsTheRest() async {
        let usage = store()
        for _ in 0..<60 { usage.track(.appOpen) }
        server.during = { usage.setOn(false) }
        await usage.flush()
        #expect(server.batches.count == 1)
    }

    @Test func switchedOffAndOnDuringASendKeepsWhatCameAfter() async {
        let usage = store()
        usage.track(.appOpen)
        server.during = { [server] in
            server.during = nil
            usage.setOn(false)
            usage.setOn(true)
            usage.track(.chatSent)
        }
        await usage.flush()
        await usage.flush()
        #expect(server.events.map(\.name) == [.appOpen, .chatSent])
    }

    @Test func eventsDuringASendWaitTheirTurnEvenWithTheQueueFull() async {
        let usage = store()
        for _ in 0..<200 { usage.track(.appOpen) }
        server.during = { [server] in
            server.during = nil
            usage.track(.chatSent)
        }
        await usage.flush()
        await usage.flush()
        #expect(server.events.count == 201)
        #expect(server.events.last?.name == .chatSent)
    }

    @Test func aQueueThatCannotBeReadIsLeftBehind() async {
        defaults.set(Data("not json".utf8), forKey: "pranaveda_usage_queue")
        let usage = store()
        usage.track(.appOpen)
        await usage.flush()
        #expect(server.events.count == 1)
    }

    /// Nothing in the request can say who sent it.
    @Test func theRequestCarriesNoSignInAndNoCookies() throws {
        let batch = UsageBatch(installId: UUID().uuidString.lowercased(), appVersion: "1.0 (4)", events: [UsageEvent(name: .appOpen, at: 1, signedIn: true)])
        let request = try APIClient(baseURL: URL(string: "http://pranaveda.test")!).usageRequest(batch)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.path == "/api/usage")
        #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
        #expect(!request.httpShouldHandleCookies)
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
    }

    @Test func onlyAMessageThatIsSentIsCounted() async {
        let usage = store()
        let chat = ChatViewModel(api: APIClient(baseURL: URL(string: "http://127.0.0.1:9")!), defaults: defaults, usage: usage)
        chat.send("   ")
        chat.send("Hello")
        chat.send("Too soon, Amrita is still answering")
        await usage.flush()
        #expect(server.events.map(\.name) == [.chatSent])
        chat.reset()
    }

    /// Opening is coming back from the background, not from Control Center or a call.
    @Test func eachReturnFromTheBackgroundIsAnOpen() async {
        let usage = store()
        usage.screen(.active)
        usage.screen(.inactive)
        usage.screen(.active)
        usage.screen(.background)
        usage.screen(.inactive)
        usage.screen(.active)
        await usage.flush()
        #expect(server.events.filter { $0.name == .appOpen }.count == 2)
    }
}
