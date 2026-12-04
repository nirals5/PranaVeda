import Foundation

// My orders on the You tab (KAN-56), from GET /api/shop/orders (KAN-54).
// Worded as on the website's (src/components/MyOrders.tsx).

enum BuyerStatus: String, Decodable, Hashable, Sendable {
    case paid, shipped, refunded

    /// The store's own states (such as "needs attention") show as paid.
    init(from decoder: Decoder) throws {
        self = BuyerStatus(rawValue: (try? decoder.singleValueContainer().decode(String.self)) ?? "") ?? .paid
    }

    var label: String {
        switch self {
        case .paid: "Being prepared"
        case .shipped: "Shipped"
        case .refunded: "Refunded"
        }
    }
}

struct MyOrderItem: Decodable, Hashable, Sendable {
    let name: String
    let option: String?
    let priceCents: Int
    let quantity: Int
}

struct MyOrder: Decodable, Hashable, Identifiable, Sendable {
    /// What the buyer's own orders are called, as on the website (KAN-65).
    static let screenTitle = "My orders"

    let number: String
    let createdAt: String
    let status: BuyerStatus
    let totalCents: Int
    let refundedCents: Int
    let items: [MyOrderItem]
    let carrier: String?
    let trackingNumber: String?
    let trackingUrl: String?
    /// KAN-63: items came back and their refund isn't sent yet (nil from a
    /// server before KAN-63).
    let returnInProgress: Bool?

    var id: String { number }

    var returnNote: String? { returnInProgress == true ? "Return received — refund on its way" : nil }

    var itemLines: [String] {
        items.map { "\($0.name)\($0.option.map { " (\($0))" } ?? "") × \($0.quantity)" }
    }

    var trackingLine: String? {
        guard let trackingNumber else { return nil }
        return carrier.map { "Shipped with \($0): \(trackingNumber)" } ?? "Tracking: \(trackingNumber)"
    }

    /// Only a web address opens, so a link can't start anything else.
    var trackingURL: URL? {
        guard let trackingUrl, let url = URL(string: trackingUrl), url.scheme == "https" else { return nil }
        return url
    }

    var refundNote: String? {
        refundedCents > 0 && status != .refunded ? "\(Money.format(refundedCents)) refunded" : nil
    }

    func placedOn(locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = parser.date(from: createdAt) ?? ISO8601DateFormatter().date(from: createdAt) else { return "" }
        var style = Date.FormatStyle(date: .abbreviated, time: .omitted)
        style.locale = locale
        style.timeZone = timeZone
        return date.formatted(style)
    }
}
