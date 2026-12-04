import Foundation

// The shop's admin orders in the iPhone app (KAN-62), from /api/shop/admin/*
// (api/_lib/shopAdmin.ts and shopRefunds.ts). Worded as on the website's
// admin page (src/components/AdminOrders.tsx). Buyer details are only kept
// while the screens are open, never on the phone.

/// An order in the admin list.
struct AdminOrderSummary: Decodable, Hashable, Identifiable, Sendable {
    let number: String
    let status: String
    let createdAt: String
    let email: String
    let shippingName: String?
    let totalCents: Int
    let itemCount: Int
    /// KAN-63: returned items not yet refunded, and refunds for them waiting
    /// for approval (nil from a server before KAN-63).
    let returnOwedCents: Int?
    let returnPendingCents: Int?

    var id: String { number }
    var statusLabel: String { AdminOrder.label(for: status) }
    var placedOn: String { AdminOrder.when(createdAt) }
    /// Shown on the row while a return still needs its refund, as on the website.
    var returnFlag: String? {
        if (returnOwedCents ?? 0) > 0 { return "Return to refund" }
        if (returnPendingCents ?? 0) > 0 { return "Refund awaiting approval" }
        return nil
    }
}

struct AdminOrderItem: Decodable, Hashable, Sendable {
    let sku: String
    let name: String
    let option: String?
    let priceCents: Int
    let quantity: Int
    let returnedQuantity: Int

    var label: String { option.map { "\(name) (\($0))" } ?? name }
    /// How many haven't come back yet.
    var stillOut: Int { quantity - returnedQuantity }
}

struct AdminOrderEvent: Decodable, Hashable, Sendable {
    let at: String
    let actor: String
    let action: String
    let detail: JSONValue?

    private static let labels = [
        "paid": "Paid",
        "needs_attention": "Paid, but the stock was gone",
        "shipped": "Shipped",
        "refunded": "Refunded",
        "partly_refunded": "Partly refunded",
        "disputed": "Disputed",
        "returned": "Return received",
        "refund_sent": "Refund sent",
        "refund_requested": "Refund requested",
    ]

    /// The entry as the website's history shows it, with its detail in brackets.
    var line: String { (Self.labels[action] ?? action) + detailText }

    private var detailText: String {
        guard case .object(let d)? = detail else { return "" }
        func number(_ key: String) -> Int? { if case .number(let n)? = d[key] { Int(n) } else { nil } }
        func text(_ key: String) -> String? { if case .string(let s)? = d[key] { s } else { nil } }
        switch action {
        case "refund_sent", "refund_requested":
            guard let amount = number("amountCents") else { return "" }
            let approved = text("approvedBy").map { "; approved by \($0)" } ?? ""
            let reason = text("reason") ?? ""
            return " (\(Money.format(amount)), \(reason): \(RefundNote.text(reason: reason, note: text("note") ?? ""))\(approved))"
        case "refunded", "partly_refunded":
            return number("amountCents").map { " (\(Money.format($0)))" } ?? ""
        case "disputed":
            return text("reason").map { " (\($0.replacingOccurrences(of: "_", with: " ")))" } ?? ""
        case "returned":
            guard case .array(let items)? = d["items"] else { return "" }
            var back = 0, damaged = 0
            for case .object(let item) in items {
                guard case .number(let n)? = item["quantity"] else { continue }
                if case .bool(true)? = item["resellable"] { back += Int(n) } else { damaged += Int(n) }
            }
            let parts = [back > 0 ? "\(back) back in stock" : nil, damaged > 0 ? "\(damaged) damaged" : nil].compactMap { $0 }
            return parts.isEmpty ? "" : " (\(parts.joined(separator: ", ")))"
        default:
            return ""
        }
    }
}

struct ShippingAddress: Decodable, Hashable, Sendable {
    let line1: String?
    let line2: String?
    let city: String?
    let state: String?
    let postal_code: String?
    let country: String?
}

/// One order, in full.
struct AdminOrder: Decodable, Hashable, Sendable {
    let number: String
    let status: String
    let createdAt: String
    let email: String
    let shippingName: String?
    let totalCents: Int
    let itemCount: Int
    let refundedCents: Int
    let subtotalCents: Int
    let shippingCents: Int
    let taxCents: Int
    let shippingAddress: ShippingAddress?
    let carrier: String?
    let trackingNumber: String?
    let items: [AdminOrderItem]
    let history: [AdminOrderEvent]
    let returnOwedCents: Int?
    let returnPendingCents: Int?

    /// The website's tabs: All, then each status, with Returns to refund (KAN-63).
    static let tabs: [(status: String, label: String)] = [
        ("", "All"), ("paid", "To ship"), ("needs_attention", "Needs attention"), ("to_refund", "Returns to refund"), ("shipped", "Shipped"), ("refunded", "Refunded"),
    ]

    static func label(for status: String) -> String {
        tabs.first { !$0.status.isEmpty && $0.status == status }?.label ?? status
    }

    static func when(_ iso: String) -> String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
        return date.formatted(date: .abbreviated, time: .shortened)
    }

    var statusLabel: String { Self.label(for: status) }
    var placedOn: String { Self.when(createdAt) }
    /// Only a paid order, or one that needs attention, can be shipped.
    var canShip: Bool { status == "paid" || status == "needs_attention" }
    var canReturn: Bool { items.contains { $0.stillOut > 0 } }

    /// What's owed for returned items, never more than is left to refund.
    var owedForReturns: Int { min(returnOwedCents ?? 0, max(0, totalCents - refundedCents)) }
    var pendingForReturns: Int { returnPendingCents ?? 0 }
    /// The note on a refund for returned items, as the website writes it.
    var returnedNote: String {
        items.filter { $0.returnedQuantity > 0 }.map { "\($0.label) × \($0.returnedQuantity)" }.joined(separator: ", ")
    }

    var addressLines: [String] {
        guard let a = shippingAddress else { return [] }
        let town = [a.city, a.state, a.postal_code].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
        return [a.line1, a.line2, town, a.country].compactMap { $0 }.filter { !$0.isEmpty }
    }

    var trackingURL: URL? {
        guard let carrier, let trackingNumber else { return nil }
        return Carrier(rawValue: carrier)?.trackingURL(trackingNumber)
    }
}

/// The carriers the server accepts (api/_lib/shopShipping.ts).
enum Carrier: String, CaseIterable, Identifiable, Sendable {
    case usps = "USPS", ups = "UPS", fedex = "FedEx", dhl = "DHL", other = "Other"

    var id: String { rawValue }

    func trackingURL(_ tracking: String) -> URL? {
        let t = tracking.filter { !$0.isWhitespace }.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        let address: String? = switch self {
        case .usps: "https://tools.usps.com/go/TrackConfirmAction?tLabels=\(t)"
        case .ups: "https://www.ups.com/track?tracknum=\(t)"
        case .fedex: "https://www.fedex.com/fedextrack/?trknbr=\(t)"
        case .dhl: "https://www.dhl.com/us-en/home/tracking.html?tracking-id=\(t)"
        case .other: nil
        }
        return address.flatMap(URL.init(string:)).flatMap { $0.scheme == "https" ? $0 : nil }
    }
}

/// Mark shipped, checked as the server checks it.
struct ShipRequest: Encodable, Equatable, Sendable {
    let carrier: String
    let tracking: String

    init?(carrier: Carrier?, tracking: String) {
        let trimmed = tracking.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let carrier, trimmed.range(of: #"^[A-Za-z0-9][A-Za-z0-9 -]{0,63}$"#, options: .regularExpression) != nil else { return nil }
        self.carrier = carrier.rawValue
        self.tracking = trimmed
    }
}

/// Items that came back: how many, and whether they go back in stock.
struct ReturnLine: Encodable, Equatable, Sendable {
    let sku: String
    let quantity: Int
    let resellable: Bool

    /// The lines to send, or nil when nothing came back or more than is
    /// still out. Back in stock unless marked damaged.
    static func lines(for order: AdminOrder, counts: [String: Int], resellable: [String: Bool]) -> [ReturnLine]? {
        var out: [ReturnLine] = []
        for item in order.items {
            let n = counts[item.sku] ?? 0
            guard n > 0 else { continue }
            guard n <= item.stillOut else { return nil }
            out.append(ReturnLine(sku: item.sku, quantity: n, resellable: resellable[item.sku] ?? true))
        }
        return out.isEmpty ? nil : out
    }
}

/// A refund for returned items (KAN-63). Its id stays the same while it's
/// retried, so the server and Stripe send it once.
struct ReturnRefund: Encodable, Equatable, Sendable {
    let id: String
    let amountCents: Int
    let reason: String
    let note: String

    init(order: AdminOrder, id: String = UUID().uuidString.lowercased()) {
        self.id = id
        amountCents = order.owedForReturns
        reason = "returned"
        note = order.returnedNote
    }

    /// Over the direct limit, the other refund admin approves it first.
    func needsApproval(_ limits: RefundLimits) -> Bool { amountCents > limits.directMaxCents }
}

struct LowStockRow: Decodable, Hashable, Identifiable, Sendable {
    let sku: String
    let productName: String
    let option: String?
    let available: Int
    let stockOnHand: Int

    var id: String { sku }
    var label: String { option.map { "\(productName) (\($0))" } ?? productName }
}

struct RefundLimits: Decodable, Hashable, Sendable {
    let directMaxCents: Int
    let maxCents: Int
    let dailyCents: Int
    let orderAgeDays: Int
    let requestDays: Int
    let signInMinutes: Int

    static let standard = RefundLimits(directMaxCents: 7500, maxCents: 15000, dailyCents: 30000, orderAgeDays: 90, requestDays: 7, signInMinutes: 15)
}

/// How a refund's reason and note read, as on the website (KAN-64). A
/// returned-items refund's note is just the items; notes written before then
/// started "Returned: ", which the reason already says.
enum RefundNote {
    static let reasons = ["returned": "Returned items", "damaged": "Damaged or wrong item", "cancelled": "Cancelled order", "goodwill": "Goodwill"]

    static func text(reason: String, note: String) -> String {
        guard reason == "returned", note.lowercased().hasPrefix("returned:") else { return note }
        return String(note.dropFirst("returned:".count)).trimmingCharacters(in: .whitespaces)
    }
}

/// A refund waiting for the other refund admin.
struct PendingRefund: Decodable, Hashable, Identifiable, Sendable {
    let id: String
    let number: String
    let amountCents: Int
    let reason: String
    let note: String
    let requestedBy: String
    let createdAt: String

    var line: String { "\(RefundNote.reasons[reason] ?? reason): \(RefundNote.text(reason: reason, note: note))" }
}

/// A refund made in the last 7 days, here or in Stripe's dashboard.
struct WeekRefund: Decodable, Hashable, Sendable {
    let number: String
    let amountCents: Int
    let by: String
    let reason: String?
    let at: String

    var byLine: String { by == "stripe" ? "in Stripe’s dashboard" : "by \(by)" }
}

struct AdminRefunds: Decodable, Hashable, Sendable {
    let enabled: Bool
    let canRefund: Bool
    let you: String
    let limits: RefundLimits
    let pending: [PendingRefund]
    let week: [WeekRefund]
}

/// What the server said when it refused an admin action.
struct AdminRefusal: Error, Equatable, Sendable {
    let status: Int
    let error: String?
    let message: String?

    /// For the admin, worded as on the website.
    func text(_ limits: RefundLimits = .standard) -> String {
        switch error ?? "" {
        case "already_shipped": "This order has already been shipped. Reload to see it."
        case "refunded": "This order has been refunded, so it can’t be shipped."
        case "too_many": "That's more than is still out. Reload the order to see returns recorded since."
        case "carrier_and_tracking_required": "Choose a carrier and enter the tracking number."
        case "not_found": "That order or refund wasn’t found. Reload to see the latest."
        case "not_admin": "Your account isn’t one of the shop’s admins."
        case "over_remaining": "That's more than is left to refund. Reload the order to see refunds made since."
        case "over_returned": "That's more than is owed for the returned items. Reload the order to see refunds made since."
        case "over_cap": "Over \(Money.format(limits.maxCents)): make this refund in Stripe’s dashboard."
        case "over_daily": "That would go over today's \(Money.format(limits.dailyCents)) limit for refunds from this page. Make it in Stripe’s dashboard, or wait until tomorrow."
        case "too_old": "This order is more than \(limits.orderAgeDays) days old: refund it in Stripe’s dashboard."
        case "no_payment": "This order has no Stripe payment to refund."
        case "stripe_refused": "Stripe refused the refund\(message.map { ": \($0)" } ?? ".")"
        case "try_again": "Stripe didn't confirm the refund. Press the button again: it won't be refunded twice."
        case "refunds_off": "Refunds from the app are turned off. Use Stripe’s dashboard."
        case "refunds_unavailable": "Refunds from the app aren’t set up. Use Stripe’s dashboard."
        case "not_refund_admin": "Your account can’t make refunds."
        case "rate_limited": "Too many refunds in a row. Wait a minute and try again."
        case "own_request": "You asked for this refund, so the other refund admin needs to approve it."
        case "expired": "This request is too old to approve. Ask for the refund again."
        case "not_pending": "This request was already approved."
        default: "That didn’t work just now. Try again."
        }
    }
}
