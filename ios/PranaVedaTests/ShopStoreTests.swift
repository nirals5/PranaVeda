import Foundation
import Testing
@testable import PranaVeda

// KAN-56: the Shop tab's store against a fake PranaVeda server: checkout,
// getting back from Stripe, the cart following the account, and My orders.
// Its own fake, so these tests never share one with other suites.

final class ShopStub: URLProtocol, @unchecked Sendable {
    struct Recorded: @unchecked Sendable {
        let method: String
        let path: String
        let query: String?
        let authorization: String?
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

private func shopAPI() -> APIClient {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [ShopStub.self]
    return APIClient(baseURL: URL(string: "http://pranaveda.test")!, session: URLSession(configuration: configuration))
}

private let checkoutURL = "https://checkout.stripe.com/c/pay/cs_test_9"

@MainActor
@Suite(.serialized)
struct ShopStoreTests {
    private func freshStore(signedIn: Bool = false) throws -> ShopStore {
        let store = ShopStore(api: shopAPI(), defaults: UserDefaults(suiteName: UUID().uuidString)!)
        if signedIn { store.accessToken = { "token-a" } }
        return store
    }

    private func leoBag(_ shop: ShopCatalog) -> (ShopProduct, ShopVariant) {
        (shop.products[0], shop.products[0].variants[0])
    }

    @Test func loadsTheShopFromTheServer() async throws {
        ShopStub.reset { r in r.path == "/api/shop" ? (200, try! String(data: JSONEncoder().encode(EncodableShop.sample), encoding: .utf8)!) : (404, "{}") }
        let store = try freshStore()
        await store.load()
        #expect(store.shop?.products.map(\.id) == ["leo-bag"])
        #expect(store.isOpen)

        ShopStub.reset { _ in (503, #"{"error":"x"}"#) }
        let offline = try freshStore()
        await offline.load()
        #expect(offline.shop == nil)
        #expect(offline.loadError != nil)
        #expect(!offline.isOpen)
    }

    @Test func keepsTheCartOnThePhone() throws {
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let store = ShopStore(api: shopAPI(), defaults: defaults)
        let shop = try sampleShop()
        let (bag, variant) = leoBag(shop)
        store.add(bag, variant)
        store.add(bag, variant)
        #expect(store.cart == [CartLine(sku: "PV-1", productId: "leo-bag", priceCents: 5500, quantity: 2)])
        #expect(ShopStore(api: shopAPI(), defaults: defaults).cart.map(\.quantity) == [2])
        store.setQuantity(sku: "PV-1", 4)
        #expect(store.cart.first?.quantity == 4)
        store.remove(sku: "PV-1")
        #expect(ShopStore(api: shopAPI(), defaults: defaults).cart.isEmpty)
    }

    @Test func checkoutSendsOnlySkusAndQuantitiesAndOpensStripesPage() async throws {
        ShopStub.reset { r in r.path == "/api/shop/checkout" ? (200, #"{"url":"\#(checkoutURL)","id":"cs_test_9"}"#) : (404, "{}") }
        let store = try freshStore(signedIn: true)
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)
        store.setQuantity(sku: "PV-1", 2)

        let result = await store.checkout()
        #expect(result == .open(URL(string: checkoutURL)!))
        #expect(store.checkoutSession == "cs_test_9")
        let sent = try #require(ShopStub.requests(to: "/api/shop/checkout").first)
        #expect(sent.method == "POST")
        #expect(sent.authorization == "Bearer token-a")
        let body = try #require(sent.body as? [String: Any])
        #expect(body["client"] as? String == "ios")
        let lines = try #require(body["lines"] as? [[String: Any]])
        #expect(lines.count == 1)
        #expect(Set(lines[0].keys) == ["sku", "quantity"]) // never a price
        #expect(lines[0]["sku"] as? String == "PV-1")
        #expect(lines[0]["quantity"] as? Int == 2)
    }

    @Test func aGuestChecksOutWithoutAnAccount() async throws {
        ShopStub.reset { _ in (200, #"{"url":"\#(checkoutURL)","id":"cs_test_9"}"#) }
        let store = try freshStore()
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)
        _ = await store.checkout()
        #expect(ShopStub.requests(to: "/api/shop/checkout").first?.authorization == nil)
    }

    @Test func saysWhenTheServerRefusesAndKeepsTheCart() async throws {
        let store = try freshStore()
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)

        ShopStub.reset { _ in (409, #"{"error":"out_of_stock","sku":"PV-1"}"#) }
        guard case .refused(let soldOut) = await store.checkout() else { Issue.record("expected a refusal"); return }
        #expect(soldOut.contains("sold out"))

        ShopStub.reset { _ in (503, #"{"error":"checkout_unavailable"}"#) }
        guard case .refused(let down) = await store.checkout() else { Issue.record("expected a refusal"); return }
        #expect(down.contains("try again"))
        #expect(store.cart.count == 1)
        #expect(store.checkoutSession == nil)
    }

    @Test func understandsTheLinksBackFromStripe() {
        #expect(ShopStore.returnFrom(URL(string: "pranaveda://shop/order?session=cs_test_9")!) == .order("cs_test_9"))
        #expect(ShopStore.returnFrom(URL(string: "pranaveda://shop/cart")!) == .cart)
        #expect(ShopStore.returnFrom(URL(string: "pranaveda://shop")!) == .shop)
        #expect(ShopStore.returnFrom(URL(string: "pranaveda://shop/order?session=nope")!) == .cart)
        #expect(ShopStore.returnFrom(URL(string: "pranaveda://talk")!) == nil)
    }

    @Test func arrivingBackClosesStripesPageAndOpensTheOrderOrTheCart() async throws {
        ShopStub.reset { _ in (200, #"{"url":"\#(checkoutURL)","id":"cs_test_9"}"#) }
        let store = try freshStore()
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)
        await store.startCheckout()
        #expect(store.stripePage?.url == URL(string: checkoutURL))

        store.arrive(.order("cs_test_9"))
        #expect(store.stripePage == nil)
        #expect(store.checkoutSession == nil) // closing the page asks nothing more
        #expect(store.confirming == "cs_test_9")
        #expect(!store.showingCart)
        #expect(await store.stripeClosed() == nil)

        store.arrive(.cart)
        #expect(store.showingCart)
        #expect(store.confirming == nil)
    }

    @Test func aRefusedCheckoutSaysWhyAndOpensNothing() async throws {
        ShopStub.reset { _ in (409, #"{"error":"out_of_stock","sku":"PV-1"}"#) }
        let store = try freshStore()
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)
        await store.startCheckout()
        #expect(store.stripePage == nil)
        #expect(store.checkoutProblem?.contains("sold out") == true)
    }

    @Test func closingStripesPageChecksWhetherItWasPaid() async throws {
        let store = try freshStore()
        ShopStub.reset { _ in (200, #"{"url":"\#(checkoutURL)","id":"cs_test_9"}"#) }
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)
        _ = await store.checkout()

        // Closed before paying: back to the cart.
        ShopStub.reset { _ in (404, #"{"error":"not_found"}"#) }
        #expect(await store.stripeClosed() == .cart)
        #expect(ShopStub.requests(to: "/api/shop/order").first?.query == "session=cs_test_9")

        // Paid, then closed with Done: the order.
        ShopStub.reset { _ in (200, #"{"url":"\#(checkoutURL)","id":"cs_test_9"}"#) }
        _ = await store.checkout()
        ShopStub.reset { r in r.path == "/api/shop/order" ? (200, #"{"number":"PV-1042","totalCents":6300}"#) : (404, "{}") }
        #expect(await store.stripeClosed() == .order("cs_test_9"))
        #expect(store.checkoutSession == nil)
        #expect(await store.stripeClosed() == nil) // nothing open any more
    }

    @Test func waitsForTheOrderThenEmptiesTheCart() async throws {
        let store = try freshStore()
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)
        var asks = 0
        ShopStub.reset { _ in
            asks += 1
            return asks < 3 ? (404, "{}") : (200, #"{"number":"PV-1042","totalCents":6300}"#)
        }
        let order = await store.waitForOrder("cs_test_9", tries: 5, every: .zero)
        #expect(order == OrderConfirmation(number: "PV-1042", totalCents: 6300))
        #expect(asks == 3)
        #expect(store.cart.isEmpty)

        ShopStub.reset { _ in (404, "{}") }
        store.add(bag, variant)
        #expect(await store.waitForOrder("cs_test_9", tries: 2, every: .zero) == nil)
        #expect(store.cart.count == 1) // not confirmed yet: kept
    }

    @Test func emptiesTheCartOnlyOnceForAnOrder() async throws {
        // The confirmation card asks again each time the Shop tab reappears;
        // what was added after paying must stay.
        let store = try freshStore()
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)
        ShopStub.reset { _ in (200, #"{"number":"PV-1042","totalCents":6300}"#) }
        #expect(await store.waitForOrder("cs_test_9", tries: 1, every: .zero) != nil)
        #expect(store.cart.isEmpty)
        store.add(bag, variant)
        #expect(await store.waitForOrder("cs_test_9", tries: 1, every: .zero) != nil)
        #expect(store.cart.count == 1)
        // A different order empties it again.
        #expect(await store.waitForOrder("cs_test_10", tries: 1, every: .zero) != nil)
        #expect(store.cart.isEmpty)
    }

    @Test func signingInMergesThisPhonesCartIntoTheAccountsOnce() async throws {
        var saved: Any?
        ShopStub.reset { r in
            if r.method == "PUT" { saved = r.body; return (200, "{}") }
            return (200, #"{"lines":[{"sku":"PV-1","productId":"leo-bag","priceCents":5500,"quantity":2}]}"#)
        }
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let store = ShopStore(api: shopAPI(), defaults: defaults)
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)
        store.accessToken = { "token-a" }
        await store.adoptAccount("user-a")
        #expect(store.cart.map(\.quantity) == [3])
        await store.lastSave?.value
        #expect(ShopStub.requests(to: "/api/shop/cart").first?.authorization == "Bearer token-a")
        #expect(((saved as? [String: Any])?["lines"] as? [[String: Any]])?.first?["quantity"] as? Int == 3)

        // Later launches take the account's cart as it is.
        ShopStub.reset { _ in (200, #"{"lines":[{"sku":"PV-1","productId":"leo-bag","priceCents":5500,"quantity":5}]}"#) }
        let later = ShopStore(api: shopAPI(), defaults: defaults)
        later.accessToken = { "token-a" }
        await later.adoptAccount("user-a")
        #expect(later.cart.map(\.quantity) == [5])
        #expect(ShopStub.requests(to: "/api/shop/cart").allSatisfy { $0.method == "GET" })

        // Changes while signed in go to the account.
        ShopStub.reset { _ in (200, "{}") }
        later.setQuantity(sku: "PV-1", 1)
        await later.lastSave?.value
        #expect(ShopStub.requests(to: "/api/shop/cart").map(\.method) == ["PUT"])

        // Signing out empties the account's cart from the phone.
        later.handBackDevice()
        #expect(later.cart.isEmpty)
        later.add(bag, variant)
        await later.lastSave?.value
        #expect(ShopStub.requests(to: "/api/shop/cart").count == 1) // a guest's cart stays on the phone
    }

    @Test func keepsThePhonesCartWhenTheAccountCantBeReached() async throws {
        ShopStub.reset { _ in (503, "{}") }
        let store = try freshStore()
        let (bag, variant) = leoBag(try sampleShop())
        store.add(bag, variant)
        store.accessToken = { "token-a" }
        await store.adoptAccount("user-a")
        #expect(store.cart.count == 1)
    }

    @Test func myOrdersAsksAsTheSignedInPerson() async throws {
        ShopStub.reset { r in r.path == "/api/shop/orders" ? (200, myOrdersJSON) : (404, "{}") }
        let store = try freshStore(signedIn: true)
        let orders = try await store.myOrders()
        #expect(orders.map(\.number) == ["PV-1042", "PV-1040"])
        #expect(ShopStub.requests(to: "/api/shop/orders").first?.authorization == "Bearer token-a")
    }

    @Test func myOrdersNeverAsksWhenSignedOut() async throws {
        ShopStub.reset { _ in (200, myOrdersJSON) }
        let store = try freshStore()
        await #expect(throws: ShopError.signedOut) { try await store.myOrders() }
        #expect(ShopStub.recorded.isEmpty)
    }
}

/// The shop as the server sends it, for the load test.
private struct EncodableShop: Encodable {
    struct Variant: Encodable { let sku: String; let option: String?; let priceCents: Int; let compareAtCents: Int?; let stock: String }
    struct Product: Encodable { let id: String; let name: String; let category: String; let description: String?; let images: [[String: String]]; let variants: [Variant]; let stock: String }
    let categories: [[String: String]]
    let products: [Product]
    static let sample = EncodableShop(
        categories: [["id": "bags", "name": "Bags"]],
        products: [Product(id: "leo-bag", name: "Leo bag", category: "bags", description: nil, images: [],
                           variants: [Variant(sku: "PV-1", option: nil, priceCents: 5500, compareAtCents: nil, stock: "in")], stock: "in")]
    )
}

let myOrdersJSON = #"""
{"orders":[
 {"number":"PV-1042","createdAt":"2026-12-02T18:30:00.000Z","status":"shipped","totalCents":6300,"refundedCents":0,
  "items":[{"name":"Leo bag","option":null,"priceCents":5500,"quantity":1}],
  "carrier":"USPS","trackingNumber":"9400111","trackingUrl":"https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111"},
 {"number":"PV-1040","createdAt":"2026-11-28T09:00:00.000Z","status":"paid","totalCents":10200,"refundedCents":2000,
  "items":[{"name":"Om T-shirt","option":"M","priceCents":2550,"quantity":4}],
  "carrier":null,"trackingNumber":null,"trackingUrl":null}
]}
"""#
