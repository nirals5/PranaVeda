import Foundation

// PranaVeda's shop in the iPhone app (KAN-56): what /api/shop sells, and the
// cart's rules, the same as the website's (src/lib/cart.ts and
// api/_lib/cartLines.ts). Prices here are only shown: the server prices every
// checkout itself.

enum StockState: String, Codable, Hashable, Sendable {
    case inStock = "in", low, out

    /// Anything the app doesn't know counts as sold out, never as for sale.
    init(from decoder: Decoder) throws {
        self = StockState(rawValue: (try? decoder.singleValueContainer().decode(String.self)) ?? "") ?? .out
    }
}

struct ShopImage: Codable, Hashable, Sendable {
    let url: String
    let alt: String
    /// KAN-73: the choice this photo shows ("Bottle Green"); nil fits every choice.
    var option: String? = nil
}

struct ShopVariant: Codable, Hashable, Identifiable, Sendable {
    let sku: String
    let option: String?
    let priceCents: Int
    let compareAtCents: Int?
    let stock: StockState
    var id: String { sku }
}

struct ShopProduct: Codable, Hashable, Identifiable, Sendable {
    let id: String
    let name: String
    let category: String
    let description: String?
    let images: [ShopImage]
    let variants: [ShopVariant]
    let stock: StockState

    /// KAN-73, the same rules as the website (db/shop/photoChoice.ts): the chosen
    /// option's own photos first, then the ones for every option; other
    /// options' photos are left out. Nothing chosen, or a choice with no
    /// photos of its own: every photo.
    func photos(for option: String?) -> [ShopImage] {
        guard let option else { return images }
        let own = images.filter { $0.option.map { ShopProduct.photo($0, matches: option) } ?? false }
        if own.isEmpty { return images }
        return own + images.filter { $0.option == nil }
    }

    /// KAN-77: the photo viewer moves through the photos in a loop, and
    /// says where it is ("3 of 8"), the same as the website.
    static func step(_ index: Int, by offset: Int, count: Int) -> Int {
        guard count > 0 else { return 0 }
        return ((index + offset) % count + count) % count
    }

    static func photoCounter(_ index: Int, count: Int) -> String { "\(index + 1) of \(count)" }

    /// The whole option ("Bottle Green") or one part of it ("Red" in "S / Red"), ignoring case and spaces.
    static func photo(_ tag: String, matches option: String) -> Bool {
        func norm(_ s: Substring) -> String { s.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased() }
        let t = norm(Substring(tag))
        return norm(Substring(option)) == t || option.split(separator: "/").contains { norm($0) == t }
    }
}

struct ShopCategory: Codable, Hashable, Identifiable, Sendable {
    let id: String
    let name: String
}

struct ShopCatalog: Codable, Hashable, Sendable {
    let categories: [ShopCategory]
    let products: [ShopProduct]

    /// The tab shows once something is for sale; until then the app looks
    /// as it did (the store goes live with KAN-41).
    var isOpen: Bool { !products.isEmpty }
}

enum Money {
    /// "$55", "$25.50", "$1,234", as the website shows prices.
    static func format(_ cents: Int) -> String {
        let formatter = NumberFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.numberStyle = .decimal
        formatter.minimumFractionDigits = cents % 100 == 0 ? 0 : 2
        formatter.maximumFractionDigits = 2
        return "$" + (formatter.string(from: NSNumber(value: Double(cents) / 100)) ?? "\(cents / 100)")
    }
}

struct CartLine: Codable, Hashable, Sendable {
    let sku: String
    let productId: String
    /// The price when it was added, to notice a change.
    var priceCents: Int
    var quantity: Int
}

enum LineProblem: Hashable, Sendable { case priceChanged, soldOut, gone }

struct CheckedLine: Hashable, Identifiable, Sendable {
    let sku: String
    let productId: String
    let name: String
    let option: String?
    let photo: ShopImage?
    let priceCents: Int
    let quantity: Int
    let problem: LineProblem?
    var priceWasCents: Int?
    var id: String { sku }
}

struct CartCheck: Hashable, Sendable {
    let lines: [CheckedLine]
    let subtotalCents: Int
    let canCheckout: Bool
}

/// The shop's policies (KAN-55): plain pages on the website, like the privacy policy.
enum ShopPolicies {
    static var termsOfSale: URL { AppConfig.apiBaseURL.appending(path: "terms-of-sale") }
    static var shippingReturns: URL { AppConfig.apiBaseURL.appending(path: "shipping-returns") }
}

enum Cart {
    static let maxQuantity = 10
    static let maxLines = 50

    private static func clamp(_ n: Int) -> Int { max(1, min(maxQuantity, n)) }

    static func add(_ cart: [CartLine], _ item: CartLine) -> [CartLine] {
        if cart.contains(where: { $0.sku == item.sku }) {
            return cart.map { $0.sku == item.sku ? with($0, quantity: clamp($0.quantity + 1)) : $0 }
        }
        if cart.count >= maxLines { return cart }
        return cart + [with(item, quantity: 1)]
    }

    static func setQuantity(_ cart: [CartLine], sku: String, _ quantity: Int) -> [CartLine] {
        cart.map { $0.sku == sku ? with($0, quantity: clamp(quantity)) : $0 }
    }

    static func remove(_ cart: [CartLine], sku: String) -> [CartLine] { cart.filter { $0.sku != sku } }

    static func subtotal(_ cart: [CartLine]) -> Int { cart.reduce(0) { $0 + $1.priceCents * $1.quantity } }
    static func count(_ cart: [CartLine]) -> Int { cart.reduce(0) { $0 + $1.quantity } }

    /// Lines with the same SKU become one, quantities added and capped.
    static func join(_ lines: [CartLine]) -> [CartLine] {
        var out: [CartLine] = []
        for line in lines {
            if let i = out.firstIndex(where: { $0.sku == line.sku }) {
                out[i].quantity = min(maxQuantity, out[i].quantity + line.quantity)
            } else {
                out.append(line)
            }
        }
        return out
    }

    /// A cart saved on the phone. Anything unreadable is dropped, never a crash.
    static func read(_ data: Data?) -> [CartLine] {
        guard let data, let raw = try? JSONSerialization.jsonObject(with: data) as? [Any] else { return [] }
        let lines = raw.compactMap { value -> CartLine? in
            guard let v = value as? [String: Any],
                  let sku = v["sku"] as? String, !sku.isEmpty, sku.count <= 64,
                  let productId = v["productId"] as? String, !productId.isEmpty, productId.count <= 128,
                  let price = v["priceCents"] as? Int, price >= 0,
                  let quantity = v["quantity"] as? Int, quantity >= 1 else { return nil }
            return CartLine(sku: sku, productId: productId, priceCents: price, quantity: min(quantity, maxQuantity))
        }
        return Array(join(lines).prefix(maxLines))
    }

    /// Signing in on a phone with its own cart: both carts, same items added.
    static func merge(device: [CartLine], account: [CartLine]) -> [CartLine] {
        Array(join(device + account).prefix(maxLines))
    }

    /// The cart against what the shop sells now: today's price (noting a
    /// change), and whether each item can still be bought.
    static func check(_ cart: [CartLine], shop: ShopCatalog) -> CartCheck {
        let lines = cart.map { line -> CheckedLine in
            guard let product = shop.products.first(where: { $0.variants.contains { $0.sku == line.sku } }),
                  let variant = product.variants.first(where: { $0.sku == line.sku }) else {
                return CheckedLine(sku: line.sku, productId: line.productId, name: "No longer available", option: nil, photo: nil,
                                   priceCents: line.priceCents, quantity: line.quantity, problem: .gone)
            }
            let problem: LineProblem? = variant.stock == .out ? .soldOut : variant.priceCents != line.priceCents ? .priceChanged : nil
            return CheckedLine(sku: line.sku, productId: line.productId, name: product.name, option: variant.option, photo: product.photos(for: variant.option).first,
                               priceCents: variant.priceCents, quantity: line.quantity, problem: problem,
                               priceWasCents: problem == .priceChanged ? line.priceCents : nil)
        }
        let buyable = lines.filter { $0.problem != .gone && $0.problem != .soldOut }
        return CartCheck(
            lines: lines,
            subtotalCents: buyable.reduce(0) { $0 + $1.priceCents * $1.quantity },
            canCheckout: !lines.isEmpty && buyable.count == lines.count
        )
    }

    private static func with(_ line: CartLine, quantity: Int) -> CartLine {
        var copy = line
        copy.quantity = quantity
        return copy
    }
}
