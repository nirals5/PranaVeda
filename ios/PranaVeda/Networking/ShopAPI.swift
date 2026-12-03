import Foundation

// The shop's server calls (KAN-56). Checkout sends only SKUs and quantities:
// the server prices everything and opens Stripe's page.

struct OrderConfirmation: Decodable, Hashable, Sendable {
    let number: String
    let totalCents: Int
}

/// What the server said when it wouldn't start a checkout.
struct CheckoutRefusal: Error, Equatable {
    let status: Int
    let error: String?
    let sku: String?
}

extension APIClient {
    private func authorized(_ request: inout URLRequest, _ token: String?) {
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    }

    private func send(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await session.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }

    func shop() async throws -> ShopCatalog {
        let (data, status) = try await send(URLRequest(url: baseURL.appending(path: "api/shop")))
        guard status == 200 else { throw APIError.http(status) }
        return try JSONDecoder().decode(ShopCatalog.self, from: data)
    }

    func shopCart(accessToken: String) async throws -> [CartLine] {
        var request = URLRequest(url: baseURL.appending(path: "api/shop/cart"))
        request.timeoutInterval = 30
        authorized(&request, accessToken)
        let (data, status) = try await send(request)
        guard status == 200 else { throw APIError.http(status) }
        struct Body: Decodable { let lines: [CartLine] }
        return try JSONDecoder().decode(Body.self, from: data).lines
    }

    func saveShopCart(_ lines: [CartLine], accessToken: String) async throws {
        var request = URLRequest(url: baseURL.appending(path: "api/shop/cart"))
        request.httpMethod = "PUT"
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        authorized(&request, accessToken)
        struct Body: Encodable { let lines: [CartLine] }
        request.httpBody = try JSONEncoder().encode(Body(lines: lines))
        let (_, status) = try await send(request)
        guard status == 200 else { throw APIError.http(status) }
    }

    /// Stripe's page for these items, and its session, to look the order up.
    func startCheckout(_ lines: [CartLine], accessToken: String?) async throws -> (url: URL, session: String) {
        struct Line: Encodable { let sku: String; let quantity: Int }
        struct Body: Encodable { let client = "ios"; let lines: [Line] }
        var request = URLRequest(url: baseURL.appending(path: "api/shop/checkout"))
        request.httpMethod = "POST"
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        authorized(&request, accessToken)
        request.httpBody = try JSONEncoder().encode(Body(lines: lines.map { Line(sku: $0.sku, quantity: $0.quantity) }))
        let (data, status) = try await send(request)
        struct Started: Decodable { let url: String?; let id: String? }
        struct Refused: Decodable { let error: String?; let sku: String? }
        guard status == 200 else {
            let refused = try? JSONDecoder().decode(Refused.self, from: data)
            throw CheckoutRefusal(status: status, error: refused?.error, sku: refused?.sku)
        }
        let started = try JSONDecoder().decode(Started.self, from: data)
        guard let address = started.url, let url = URL(string: address), url.scheme == "https", let session = started.id else {
            throw CheckoutRefusal(status: status, error: "no_url", sku: nil)
        }
        return (url, session)
    }

    /// The paid order for a Stripe session, or nil until the server has it.
    func shopOrder(session: String) async throws -> OrderConfirmation? {
        var components = URLComponents(url: baseURL.appending(path: "api/shop/order"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "session", value: session)]
        let (data, status) = try await send(URLRequest(url: components.url!))
        if status == 404 { return nil }
        guard status == 200 else { throw APIError.http(status) }
        return try JSONDecoder().decode(OrderConfirmation.self, from: data)
    }

    func myOrders(accessToken: String) async throws -> [MyOrder] {
        var request = URLRequest(url: baseURL.appending(path: "api/shop/orders"))
        request.timeoutInterval = 30
        authorized(&request, accessToken)
        let (data, status) = try await send(request)
        guard status == 200 else { throw APIError.http(status) }
        struct Page: Decodable { let orders: [MyOrder] }
        return try JSONDecoder().decode(Page.self, from: data).orders
    }
}
