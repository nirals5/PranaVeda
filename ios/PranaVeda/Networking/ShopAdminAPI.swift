import Foundation

// The shop admin's server calls (KAN-62): /api/shop/admin/*, with the same
// Bearer token as the rest of the app. The server decides who is an admin
// (SHOP_ADMIN_EMAILS) and refuses everyone else.

extension APIClient {
    private func adminRequest(_ path: String, token: String, method: String = "GET", query: [URLQueryItem] = [], body: (any Encodable)? = nil) throws -> URLRequest {
        var components = URLComponents(url: baseURL.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        var request = URLRequest(url: components.url!)
        request.httpMethod = method
        request.timeoutInterval = 30
        request.cachePolicy = .reloadIgnoringLocalCacheData // buyer details: never from or into a cache
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        return request
    }

    /// The decoded answer, or an AdminRefusal with the server's reason.
    private func admin<T: Decodable>(_ request: URLRequest, as: T.Type) async throws -> T {
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else {
            let refused = try? JSONDecoder().decode(Refused.self, from: data)
            throw AdminRefusal(status: status, error: refused?.error, message: refused?.message)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private struct OrderBody: Decodable { let order: AdminOrder }
    private struct Refused: Decodable { let error: String?; let message: String? }

    /// Whether this account is one of the shop's admins.
    func shopAdminMe(token: String) async throws -> Bool {
        do {
            struct Me: Decodable { let admin: Bool }
            return try await admin(adminRequest("api/shop/admin/me", token: token), as: Me.self).admin
        } catch let refusal as AdminRefusal where refusal.status == 401 || refusal.status == 403 {
            return false
        }
    }

    func adminOrders(status: String, search: String, token: String) async throws -> [AdminOrderSummary] {
        var query: [URLQueryItem] = []
        if !status.isEmpty { query.append(URLQueryItem(name: "status", value: status)) }
        let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty { query.append(URLQueryItem(name: "q", value: String(q.prefix(100)))) }
        struct Page: Decodable { let orders: [AdminOrderSummary] }
        return try await admin(adminRequest("api/shop/admin/orders", token: token, query: query), as: Page.self).orders
    }

    func adminOrder(_ number: String, token: String) async throws -> AdminOrder {
        try await admin(adminRequest("api/shop/admin/orders/\(number)", token: token), as: OrderBody.self).order
    }

    func markShipped(_ number: String, _ ship: ShipRequest, token: String) async throws -> AdminOrder {
        try await admin(adminRequest("api/shop/admin/orders/\(number)/ship", token: token, method: "POST", body: ship), as: OrderBody.self).order
    }

    func receiveReturn(_ number: String, _ lines: [ReturnLine], token: String) async throws -> AdminOrder {
        struct Body: Encodable { let items: [ReturnLine] }
        return try await admin(adminRequest("api/shop/admin/orders/\(number)/return", token: token, method: "POST", body: Body(items: lines)), as: OrderBody.self).order
    }

    func lowStock(token: String) async throws -> [LowStockRow] {
        struct Body: Decodable { let variants: [LowStockRow] }
        return try await admin(adminRequest("api/shop/admin/low-stock", token: token), as: Body.self).variants
    }

    func adminRefunds(token: String) async throws -> AdminRefunds {
        try await admin(adminRequest("api/shop/admin/refunds", token: token), as: AdminRefunds.self)
    }

    /// A refund for returned items (KAN-63): "sent", or "requested" when it
    /// needs the other refund admin.
    func startRefund(_ number: String, _ refund: ReturnRefund, token: String) async throws -> String {
        struct Answer: Decodable { let status: String? }
        return try await admin(adminRequest("api/shop/admin/orders/\(number)/refunds", token: token, method: "POST", body: refund), as: Answer.self).status ?? "sent"
    }

    func approveRefund(_ id: String, token: String) async throws {
        struct Empty: Encodable {}
        struct Sent: Decodable { let status: String? }
        _ = try await admin(adminRequest("api/shop/admin/refunds/\(id)/approve", token: token, method: "POST", body: Empty()), as: Sent.self)
    }
}
