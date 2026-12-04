import Foundation
import Testing
@testable import PranaVeda

// KAN-62: the shop's admin orders in the iPhone app, against a fake server
// that answers like /api/shop/admin/* (api/_lib/shopAdmin.ts, shopRefunds.ts).
// The wording matches the website's admin page (src/components/AdminOrders.tsx).

final class AdminStub: URLProtocol, @unchecked Sendable {
    struct Recorded: @unchecked Sendable {
        let method: String
        let path: String
        let query: String?
        let authorization: String?
        let origin: String?
        let body: Any?
    }

    nonisolated(unsafe) static var handler: ((Recorded) -> (Int, String))?
    nonisolated(unsafe) static var recorded: [Recorded] = []

    static func reset(_ handler: @escaping (Recorded) -> (Int, String)) {
        self.handler = handler
        recorded = []
    }

    static func requests(to path: String) -> [Recorded] { recorded.filter { $0.path == path } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var data = request.httpBody
        if data == nil, let stream = request.httpBodyStream {
            stream.open()
            var buffer = Data()
            var chunk = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let read = stream.read(&chunk, maxLength: chunk.count)
                if read <= 0 { break }
                buffer.append(chunk, count: read)
            }
            stream.close()
            data = buffer
        }
        let recorded = Recorded(
            method: request.httpMethod ?? "GET",
            path: request.url?.path ?? "",
            query: request.url?.query,
            authorization: request.value(forHTTPHeaderField: "Authorization"),
            origin: request.value(forHTTPHeaderField: "Origin"),
            body: data.flatMap { try? JSONSerialization.jsonObject(with: $0) }
        )
        Self.recorded.append(recorded)
        let (status, text) = Self.handler?(recorded) ?? (404, "{}")
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

private func adminAPI() -> APIClient {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [AdminStub.self]
    return APIClient(baseURL: URL(string: "http://pranaveda.test")!, session: URLSession(configuration: configuration))
}

let adminOrderJSON = #"""
{"number":"PV-1042","status":"paid","createdAt":"2026-12-02T19:21:55.990Z","email":"buyer@example.com","shippingName":"Asha Rao",
 "totalCents":6300,"itemCount":3,"refundedCents":1500,"subtotalCents":5500,"shippingCents":800,"taxCents":0,
 "shippingAddress":{"line1":"1 Main St","line2":null,"city":"Austin","state":"TX","postal_code":"78701","country":"US"},
 "carrier":null,"trackingNumber":null,"returnOwedCents":2500,"returnPendingCents":0,
 "items":[{"sku":"PV-1","name":"Leo bag","option":null,"priceCents":2500,"quantity":2,"returnedQuantity":1},
          {"sku":"PV-3","name":"Om T-shirt","option":"M","priceCents":500,"quantity":1,"returnedQuantity":0}],
 "history":[{"at":"2026-12-02T19:21:56Z","actor":"stripe","action":"paid","detail":null},
            {"at":"2026-12-03T10:00:00Z","actor":"niral@example.com","action":"returned","detail":{"items":[{"sku":"PV-1","quantity":2,"resellable":true},{"sku":"PV-3","quantity":1,"resellable":false}]}},
            {"at":"2026-12-03T11:00:00Z","actor":"hetan@example.com","action":"refund_sent","detail":{"amountCents":1500,"reason":"returned","note":"Bag back","approvedBy":"niral@example.com"}},
            {"at":"2026-12-03T12:00:00Z","actor":"stripe","action":"partly_refunded","detail":{"amountCents":1500}},
            {"at":"2026-12-03T13:00:00Z","actor":"stripe","action":"disputed","detail":{"reason":"product_not_received"}},
            {"at":"2026-12-03T14:00:00Z","actor":"x","action":"something_new","detail":null}]}
"""#

private let refundsJSON = #"""
{"enabled":true,"canRefund":true,"you":"hetan@example.com",
 "limits":{"directMaxCents":7500,"maxCents":15000,"dailyCents":30000,"orderAgeDays":90,"requestDays":7,"signInMinutes":15},
 "todayCents":0,
 "pending":[{"id":"0b6a1c2e-7d4f-4a8b-9c3d-2e1f0a9b8c7d","number":"PV-1042","amountCents":9000,"reason":"damaged","note":"Torn","requestedBy":"niral@example.com","status":"pending","approvedBy":null,"createdAt":"2026-12-03T09:00:00Z"}],
 "week":[{"number":"PV-1040","amountCents":1500,"by":"stripe","reason":null,"at":"2026-12-02T09:00:00Z","hasReturn":false}]}
"""#

private func decodeOrder() throws -> AdminOrder {
    try JSONDecoder().decode(AdminOrder.self, from: Data(adminOrderJSON.utf8))
}

struct ShopAdminModelTests {
    @Test func readsAnOrderAsTheServerSendsIt() throws {
        let order = try decodeOrder()
        #expect(order.number == "PV-1042")
        #expect(order.status == "paid")
        #expect(order.statusLabel == "To ship")
        #expect(order.items.map(\.returnedQuantity) == [1, 0])
        #expect(order.items[1].label == "Om T-shirt (M)")
        #expect(order.addressLines == ["1 Main St", "Austin TX 78701", "US"])
        #expect(order.canShip)
        #expect(order.trackingURL == nil)
        // KAN-63: what's owed for returned items, from the server.
        #expect(order.owedForReturns == 2500)
        #expect(order.pendingForReturns == 0)
        #expect(order.returnedNote == "Leo bag × 1")
    }

    // KAN-64: the reason already says "returned", so the note is just the items.
    @Test func wordsReturnedItemsRefundsWithoutRepeatingReturned() throws {
        #expect(RefundNote.text(reason: "returned", note: "Returned: Leo bag × 1") == "Leo bag × 1")
        #expect(RefundNote.text(reason: "returned", note: "Leo bag × 1") == "Leo bag × 1")
        #expect(RefundNote.text(reason: "goodwill", note: "Returned: late") == "Returned: late")
        let old = PendingRefund(id: "x", number: "PV-1042", amountCents: 9300, reason: "returned", note: "Returned: Leo bag × 1", requestedBy: "niral@example.com", createdAt: "2026-12-03T09:00:00Z")
        #expect(old.line == "Returned items: Leo bag × 1")
        let json = #"{"at":"2026-12-03T11:00:00Z","actor":"hetan@example.com","action":"refund_sent","detail":{"amountCents":2500,"reason":"returned","note":"Returned: Leo bag × 1","approvedBy":null}}"#
        #expect(try JSONDecoder().decode(AdminOrderEvent.self, from: Data(json.utf8)).line == "Refund sent ($25, returned: Leo bag × 1)")
    }

    @Test func readsAnOrderFromAnOlderServerAsOwingNothing() throws {
        let older = adminOrderJSON.replacingOccurrences(of: #""returnOwedCents":2500,"returnPendingCents":0,"#, with: "")
        let order = try JSONDecoder().decode(AdminOrder.self, from: Data(older.utf8))
        #expect(order.owedForReturns == 0)
    }

    @Test func neverOffersMoreThanIsLeftToRefund() throws {
        let order = try JSONDecoder().decode(AdminOrder.self, from: Data(adminOrderJSON.replacingOccurrences(of: #""returnOwedCents":2500"#, with: #""returnOwedCents":9000"#).utf8))
        #expect(order.owedForReturns == 4800) // $63 paid, $15 refunded
    }

    @Test func wordsTheHistoryLikeTheWebsite() throws {
        let lines = try decodeOrder().history.map(\.line)
        #expect(lines == [
            "Paid",
            "Return received (2 back in stock, 1 damaged)",
            "Refund sent ($15, returned: Bag back; approved by niral@example.com)",
            "Partly refunded ($15)",
            "Disputed (product not received)",
            "something_new",
        ])
    }

    @Test func labelsEveryStatusAndKeepsTheWebsitesTabs() {
        #expect(AdminOrder.tabs.map(\.label) == ["All", "To ship", "Needs attention", "Returns to refund", "Shipped", "Refunded"])
        #expect(AdminOrder.tabs.map(\.status) == ["", "paid", "needs_attention", "to_refund", "shipped", "refunded"])
        #expect(AdminOrder.label(for: "needs_attention") == "Needs attention")
        #expect(AdminOrder.label(for: "mystery") == "mystery")
    }

    @Test func linksTrackingOnlyForKnownCarriers() {
        #expect(Carrier.usps.trackingURL("9400 1000")?.absoluteString == "https://tools.usps.com/go/TrackConfirmAction?tLabels=94001000")
        #expect(Carrier.ups.trackingURL("1Z999")?.absoluteString == "https://www.ups.com/track?tracknum=1Z999")
        #expect(Carrier.other.trackingURL("ABC") == nil)
        #expect(Carrier.allCases.map(\.rawValue) == ["USPS", "UPS", "FedEx", "DHL", "Other"])
    }

    @Test func checksTheTrackingNumberLikeTheServer() {
        #expect(ShipRequest(carrier: .usps, tracking: "  9400 1000-2 ") == ShipRequest(carrier: .usps, tracking: "9400 1000-2"))
        #expect(ShipRequest(carrier: nil, tracking: "9400") == nil)
        #expect(ShipRequest(carrier: .ups, tracking: "") == nil)
        #expect(ShipRequest(carrier: .ups, tracking: "-123") == nil)
        #expect(ShipRequest(carrier: .ups, tracking: "12/34") == nil)
        #expect(ShipRequest(carrier: .ups, tracking: String(repeating: "1", count: 65)) == nil)
    }

    @Test func returnsOnlyWhatIsStillOut() throws {
        let order = try decodeOrder()
        let lines = ReturnLine.lines(for: order, counts: ["PV-1": 1, "PV-3": 0], resellable: ["PV-1": false])
        #expect(lines == [ReturnLine(sku: "PV-1", quantity: 1, resellable: false)])
        #expect(ReturnLine.lines(for: order, counts: ["PV-1": 2], resellable: [:]) == nil) // only 1 still out
        #expect(ReturnLine.lines(for: order, counts: [:], resellable: [:]) == nil)
        // Back in stock unless marked damaged.
        #expect(ReturnLine.lines(for: order, counts: ["PV-3": 1], resellable: [:]) == [ReturnLine(sku: "PV-3", quantity: 1, resellable: true)])
    }

    @Test func readsRefundsAndWordsTheirProblemsLikeTheWebsite() throws {
        let refunds = try JSONDecoder().decode(AdminRefunds.self, from: Data(refundsJSON.utf8))
        #expect(refunds.canRefund)
        #expect(refunds.pending.first?.requestedBy == "niral@example.com")
        #expect(refunds.week.first?.byLine == "in Stripe’s dashboard")
        #expect(refunds.limits.signInMinutes == 15)
        let limits = refunds.limits
        #expect(AdminRefusal(status: 409, error: "own_request", message: nil).text(limits) == "You asked for this refund, so the other refund admin needs to approve it.")
        #expect(AdminRefusal(status: 409, error: "over_daily", message: nil).text(limits) == "That would go over today's $300 limit for refunds from this page. Make it in Stripe’s dashboard, or wait until tomorrow.")
        #expect(AdminRefusal(status: 409, error: "stripe_refused", message: "Already refunded").text(limits) == "Stripe refused the refund: Already refunded")
        #expect(AdminRefusal(status: 409, error: "already_shipped", message: nil).text(limits) == "This order has already been shipped. Reload to see it.")
        #expect(AdminRefusal(status: 409, error: "too_many", message: nil).text(limits) == "That's more than is still out. Reload the order to see returns recorded since.")
        #expect(AdminRefusal(status: 503, error: nil, message: nil).text(limits) == "That didn’t work just now. Try again.")
    }
}

@MainActor
@Suite(.serialized)
struct ShopAdminStoreTests {
    private func store(signedIn: Bool = true) -> ShopAdminStore {
        let store = ShopAdminStore(api: adminAPI())
        if signedIn { store.accessToken = { "token-a" } }
        return store
    }

    @Test func onlyAnAdminSeesTheAdminScreens() async {
        AdminStub.reset { r in r.path == "/api/shop/admin/me" ? (200, #"{"admin":true}"#) : (404, "{}") }
        let admin = store()
        await admin.checkAdmin()
        #expect(admin.isAdmin)
        #expect(AdminStub.requests(to: "/api/shop/admin/me").first?.authorization == "Bearer token-a")

        AdminStub.reset { _ in (403, #"{"error":"not_admin"}"#) }
        let someone = store()
        await someone.checkAdmin()
        #expect(!someone.isAdmin)

        AdminStub.reset { _ in (503, "{}") }
        await admin.checkAdmin()
        #expect(!admin.isAdmin) // can't tell: hidden

        AdminStub.reset { _ in (200, #"{"admin":true}"#) }
        let guest = store(signedIn: false)
        await guest.checkAdmin()
        #expect(!guest.isAdmin)
        #expect(AdminStub.recorded.isEmpty) // a signed-out phone never asks
    }

    @Test func listsOrdersForATabAndASearch() async {
        AdminStub.reset { _ in (200, #"{"orders":[{"number":"PV-1042","status":"paid","createdAt":"2026-12-02T19:21:55.990Z","email":"buyer@example.com","shippingName":"Asha Rao","totalCents":6300,"itemCount":3}]}"#) }
        let admin = store()
        admin.tab = "paid"
        admin.search = "  asha "
        await admin.loadOrders()
        #expect(admin.orders?.map(\.number) == ["PV-1042"])
        #expect(admin.orders?.first?.statusLabel == "To ship")
        let sent = AdminStub.requests(to: "/api/shop/admin/orders").first
        #expect(sent?.query?.contains("status=paid") == true)
        #expect(sent?.query?.contains("q=asha") == true)
        #expect(sent?.authorization == "Bearer token-a")

        AdminStub.reset { _ in (200, #"{"orders":[]}"#) }
        admin.tab = ""
        admin.search = ""
        await admin.loadOrders()
        #expect(AdminStub.requests(to: "/api/shop/admin/orders").first?.query == nil) // All: no filter
    }

    @Test func marksAnOrderShippedAndShowsTheUpdatedOrder() async throws {
        let shipped = adminOrderJSON.replacingOccurrences(of: #""status":"paid""#, with: #""status":"shipped""#)
            .replacingOccurrences(of: #""carrier":null,"trackingNumber":null"#, with: #""carrier":"UPS","trackingNumber":"1Z999""#)
        AdminStub.reset { r in
            if r.path == "/api/shop/admin/orders/PV-1042" { return (200, #"{"order":\#(adminOrderJSON)}"#) }
            if r.path == "/api/shop/admin/orders/PV-1042/ship" { return (200, #"{"order":\#(shipped)}"#) }
            return (404, "{}")
        }
        let admin = store()
        await admin.open("PV-1042")
        #expect(admin.order?.canShip == true)
        let ok = await admin.ship(try #require(ShipRequest(carrier: .ups, tracking: "1Z999")))
        #expect(ok)
        let sent = try #require(AdminStub.requests(to: "/api/shop/admin/orders/PV-1042/ship").first)
        #expect(sent.method == "POST")
        #expect(sent.origin == nil) // the server's same-origin check lets the app through
        #expect((sent.body as? [String: String]) == ["carrier": "UPS", "tracking": "1Z999"])
        #expect(admin.order?.status == "shipped")
        #expect(admin.order?.trackingURL?.absoluteString == "https://www.ups.com/track?tracknum=1Z999")
        #expect(admin.problem == nil)
    }

    @Test func saysWhyAnOrderCouldNotBeShipped() async throws {
        AdminStub.reset { r in
            r.path.hasSuffix("/ship") ? (409, #"{"error":"already_shipped"}"#) : (200, #"{"order":\#(adminOrderJSON)}"#)
        }
        let admin = store()
        await admin.open("PV-1042")
        #expect(!(await admin.ship(try #require(ShipRequest(carrier: .usps, tracking: "9400")))))
        #expect(admin.problem == "This order has already been shipped. Reload to see it.")
    }

    @Test func recordsAReturn() async throws {
        AdminStub.reset { r in (200, #"{"order":\#(adminOrderJSON)}"#) }
        let admin = store()
        await admin.open("PV-1042")
        let open = try #require(admin.order)
        let lines = try #require(ReturnLine.lines(for: open, counts: ["PV-3": 1], resellable: ["PV-3": false]))
        #expect(await admin.receiveReturn(lines))
        let sent = try #require(AdminStub.requests(to: "/api/shop/admin/orders/PV-1042/return").first)
        let items = (sent.body as? [String: Any])?["items"] as? [[String: Any]]
        #expect(items?.first?["sku"] as? String == "PV-3")
        #expect(items?.first?["quantity"] as? Int == 1)
        #expect(items?.first?["resellable"] as? Bool == false)

        AdminStub.reset { r in r.path.hasSuffix("/return") ? (409, #"{"error":"too_many"}"#) : (200, #"{"order":\#(adminOrderJSON)}"#) }
        #expect(!(await admin.receiveReturn(lines)))
        #expect(admin.problem == "That's more than is still out. Reload the order to see returns recorded since.")
    }

    @Test func listsLowStock() async {
        AdminStub.reset { _ in (200, #"{"threshold":3,"variants":[{"sku":"PV-4","productName":"Om T-shirt","option":"L","available":1,"stockOnHand":2}]}"#) }
        let admin = store()
        await admin.loadLowStock()
        #expect(admin.lowStock?.first?.label == "Om T-shirt (L)")
        #expect(admin.lowStock?.first?.available == 1)
    }

    @Test func approvesARefundOrSaysWhyNot() async throws {
        AdminStub.reset { r in r.method == "POST" ? (200, #"{"status":"sent"}"#) : (200, refundsJSON) }
        let admin = store()
        await admin.loadRefunds()
        let waiting = try #require(admin.refunds?.pending.first)
        #expect(await admin.approve(waiting))
        #expect(AdminStub.requests(to: "/api/shop/admin/refunds/\(waiting.id)/approve").first?.method == "POST")
        #expect(AdminStub.requests(to: "/api/shop/admin/refunds").count == 2) // reloaded after approving

        AdminStub.reset { r in r.method == "POST" ? (401, #"{"error":"sign_in_again"}"#) : (200, refundsJSON) }
        #expect(!(await admin.approve(waiting)))
        #expect(admin.needsSignIn)
        #expect(admin.problem == nil)

        AdminStub.reset { r in r.method == "POST" ? (409, #"{"error":"own_request"}"#) : (200, refundsJSON) }
        #expect(!(await admin.approve(waiting)))
        #expect(!admin.needsSignIn)
        #expect(admin.problem == "You asked for this refund, so the other refund admin needs to approve it.")
    }

    // KAN-63: refunding returned items from the app, with the website's limits.
    @Test func refundsReturnedItemsOnceWithTheSameId() async throws {
        var reply = (200, #"{"status":"sent"}"#)
        var paid = false
        let settled = adminOrderJSON.replacingOccurrences(of: #""returnOwedCents":2500"#, with: #""returnOwedCents":0"#)
        AdminStub.reset { r in
            if r.path == "/api/shop/admin/orders/PV-1042/refunds" {
                if reply.0 == 200 { paid = true }
                return reply
            }
            if r.path == "/api/shop/admin/refunds" { return (200, refundsJSON) }
            return (200, #"{"order":\#(paid ? settled : adminOrderJSON)}"#)
        }
        let admin = store()
        await admin.loadRefunds()
        await admin.open("PV-1042")
        #expect(admin.canRefund)
        let offered = try #require(admin.returnRefund) // ready to confirm as the order opens
        #expect(offered.amountCents == 2500)
        #expect(offered.reason == "returned")
        #expect(offered.note == "Leo bag × 1")
        #expect(!offered.needsApproval(.standard))

        // An old sign-in: the prompt, and the same refund is tried again.
        reply = (401, #"{"error":"sign_in_again"}"#)
        #expect(!(await admin.sendReturnRefund()))
        #expect(admin.needsSignIn)
        #expect(admin.returnRefund == offered)
        reply = (200, #"{"status":"sent"}"#)
        admin.signedInAgain()
        #expect(await admin.sendReturnRefund())
        let sent = AdminStub.requests(to: "/api/shop/admin/orders/PV-1042/refunds")
        #expect(sent.count == 2)
        let ids = sent.compactMap { ($0.body as? [String: Any])?["id"] as? String }
        #expect(ids.count == 2 && ids[0] == ids[1])
        #expect(ids[0].range(of: #"^[0-9a-f-]{36}$"#, options: .regularExpression) != nil)
        let body = try #require(sent.last?.body as? [String: Any])
        #expect(body["amountCents"] as? Int == 2500)
        #expect(body["reason"] as? String == "returned")
        #expect(body["note"] as? String == "Leo bag × 1")
        #expect(admin.returnRefund == nil)
        #expect(admin.notice == "Refund of $25 sent. Stripe confirms it in a moment, then the order's refunded total updates.")
        #expect(AdminStub.requests(to: "/api/shop/admin/orders/PV-1042").count == 2) // the order reloaded
    }

    @Test func turnsAReturnRefundOver75IntoARequestOrSaysWhyNot() async throws {
        let big = adminOrderJSON.replacingOccurrences(of: #""totalCents":6300"#, with: #""totalCents":20000"#)
            .replacingOccurrences(of: #""returnOwedCents":2500"#, with: #""returnOwedCents":9000"#)
        var reply = (200, #"{"status":"requested"}"#)
        AdminStub.reset { r in
            if r.path.hasSuffix("/refunds") && r.method == "POST" { return reply }
            if r.path == "/api/shop/admin/refunds" { return (200, refundsJSON) }
            return (200, #"{"order":\#(big)}"#)
        }
        let admin = store()
        await admin.loadRefunds()
        await admin.open("PV-1042")
        admin.offerReturnRefund()
        #expect(admin.returnRefund?.needsApproval(.standard) == true)
        #expect(await admin.sendReturnRefund())
        #expect(admin.notice == "Request for $90 saved, waiting for the other refund admin to approve it.")

        reply = (409, #"{"error":"over_returned"}"#)
        admin.offerReturnRefund()
        #expect(!(await admin.sendReturnRefund()))
        #expect(admin.problem == "That's more than is owed for the returned items. Reload the order to see refunds made since.")
    }

    @Test func opensAnOrderOwingARefundWithItReadyToConfirm() async {
        AdminStub.reset { r in r.path == "/api/shop/admin/refunds" ? (200, refundsJSON) : (200, #"{"order":\#(adminOrderJSON)}"#) }
        let admin = store()
        await admin.loadRefunds()
        await admin.open("PV-1042")
        #expect(admin.returnRefund?.amountCents == 2500)
        admin.cancelReturnRefund() // Not now
        #expect(admin.returnRefund == nil)
    }

    @Test func showsWhoCanApproveARequestAndApprovesItFromTheOrder() async throws {
        // refundsJSON: a $90 request on PV-1042 asked for by niral@; this admin is hetan@.
        var approved = false
        let none = refundsJSON.replacingOccurrences(of: #""pending":\[\{.*\}\],"#, with: #""pending":[],"#, options: .regularExpression)
        AdminStub.reset { r in
            if r.method == "POST" { approved = true; return (200, #"{"status":"sent"}"#) }
            if r.path == "/api/shop/admin/refunds" { return (200, approved ? none : refundsJSON) }
            return (200, #"{"order":\#(adminOrderJSON)}"#)
        }
        let admin = store()
        await admin.loadRefunds()
        await admin.open("PV-1042")
        let waiting = admin.pendingRefunds(for: "PV-1042")
        #expect(waiting.map(\.amountCents) == [9000])
        #expect(admin.pendingRefunds(for: "PV-1").isEmpty)
        #expect(admin.canApprove(waiting[0]))
        #expect(await admin.approve(waiting[0]))
        #expect(AdminStub.requests(to: "/api/shop/admin/orders/PV-1042").count == 2) // the order reloaded
        #expect(admin.pendingRefunds(for: "PV-1042").isEmpty)

        // The admin who asked for it waits for the other one.
        let mine = refundsJSON.replacingOccurrences(of: #""requestedBy":"niral@example.com""#, with: #""requestedBy":"hetan@example.com""#)
        AdminStub.reset { _ in (200, mine) }
        await admin.loadRefunds()
        #expect(!admin.canApprove(try #require(admin.refunds?.pending.first)))
    }

    @Test func offersNoReturnRefundToAnAdminWhoCantRefund() async {
        let cannot = refundsJSON.replacingOccurrences(of: #""canRefund":true"#, with: #""canRefund":false"#)
        AdminStub.reset { r in r.path == "/api/shop/admin/refunds" ? (200, cannot) : (200, #"{"order":\#(adminOrderJSON)}"#) }
        let admin = store()
        await admin.loadRefunds()
        await admin.open("PV-1042")
        #expect(!admin.canRefund)
        admin.offerReturnRefund()
        #expect(admin.returnRefund == nil)
    }

    @Test func signingOutForgetsEverything() async {
        AdminStub.reset { r in
            switch r.path {
            case "/api/shop/admin/me": (200, #"{"admin":true}"#)
            case "/api/shop/admin/orders/PV-1042": (200, #"{"order":\#(adminOrderJSON)}"#)
            default: (200, #"{"orders":[]}"#)
            }
        }
        let admin = store()
        await admin.checkAdmin()
        await admin.loadOrders()
        await admin.open("PV-1042")
        #expect(admin.order != nil)
        admin.signedOut()
        #expect(!admin.isAdmin)
        #expect(admin.orders == nil)
        #expect(admin.order == nil)
        #expect(admin.refunds == nil)
        // Buyer details are never written to the phone.
        #expect(UserDefaults.standard.dictionaryRepresentation().keys.allSatisfy { !$0.lowercased().contains("admin") })
    }
}
