import Foundation
import Observation

/// Where the app goes when Stripe's page is done (KAN-56).
enum ShopReturn: Equatable, Sendable {
    /// Paid: confirm this Stripe session's order.
    case order(String)
    /// Cancelled, or not paid: back to the cart.
    case cart
    /// Just the Shop tab.
    case shop
}

enum CheckoutResult: Equatable, Sendable {
    /// Open Stripe's page.
    case open(URL)
    /// Why it couldn't start, for the person.
    case refused(String)
}

enum ShopError: Error, Equatable { case signedOut }

/// The Shop tab's state (KAN-56): the products, the cart (kept on the phone,
/// and on the account while signed in, as the website does), checkout through
/// Stripe's page, and My orders.
@MainActor
@Observable
final class ShopStore {
    private(set) var shop: ShopCatalog?
    private(set) var loadError: String?
    private(set) var cart: [CartLine]
    /// The Stripe session whose page is open, if any.
    private(set) var checkoutSession: String?
    /// The latest save of the cart to the account, for tests to wait on.
    private(set) var lastSave: Task<Void, Never>?

    /// A valid access token while signed in (AuthStore.validAccessToken).
    var accessToken: (@MainActor () async -> String?)?

    private let api: APIClient
    private let defaults: UserDefaults
    /// The account this phone's cart belongs to. Signing in merges the phone's
    /// cart into the account's once; afterwards the account's cart is the cart.
    private var owner: String?
    /// Orders whose cart has been emptied: the confirmation asks again each
    /// time the Shop tab reappears, and what's added after paying must stay.
    private var emptiedFor: Set<String> = []

    static let cartKey = "pranaveda_cart"
    static let ownerKey = "pranaveda_cart_owner"

    init(api: APIClient = APIClient(), defaults: UserDefaults = .standard) {
        self.api = api
        self.defaults = defaults
        cart = Cart.read(defaults.data(forKey: Self.cartKey))
        owner = defaults.string(forKey: Self.ownerKey)
    }

    var isOpen: Bool { shop?.isOpen ?? false }
    var count: Int { Cart.count(cart) }
    var check: CartCheck? { shop.map { Cart.check(cart, shop: $0) } }

    func load() async {
        do {
            shop = try await api.shop()
            loadError = nil
        } catch {
            loadError = "The shop could not be loaded. Please try again shortly."
        }
    }

    // MARK: The cart

    func add(_ product: ShopProduct, _ variant: ShopVariant) {
        commit(Cart.add(cart, CartLine(sku: variant.sku, productId: product.id, priceCents: variant.priceCents, quantity: 1)))
    }

    func setQuantity(sku: String, _ quantity: Int) { commit(Cart.setQuantity(cart, sku: sku, quantity)) }
    func remove(sku: String) { commit(Cart.remove(cart, sku: sku)) }

    /// Takes today's prices for items whose price changed, as the website's
    /// cart does when it's opened.
    func acceptPrices() {
        guard let check, check.lines.contains(where: { $0.problem == .priceChanged }) else { return }
        commit(cart.map { line in
            guard let now = check.lines.first(where: { $0.sku == line.sku && $0.problem == .priceChanged }) else { return line }
            var updated = line
            updated.priceCents = now.priceCents
            return updated
        })
    }

    private func commit(_ next: [CartLine], save: Bool = true) {
        cart = next
        defaults.set(try? JSONEncoder().encode(next), forKey: Self.cartKey)
        if save { saveToAccount() }
    }

    private func saveToAccount() {
        guard owner != nil, let accessToken else { return }
        let lines = cart
        let previous = lastSave
        lastSave = Task { [api] in
            await previous?.value // in order, so the last change wins
            guard let token = await accessToken() else { return }
            try? await api.saveShopCart(lines, accessToken: token)
        }
    }

    /// Signed in: the account's cart, merged with this phone's the first time.
    /// If the account can't be reached, the phone's cart stays and this is
    /// tried again next launch.
    func adoptAccount(_ userId: String) async {
        guard let accessToken, let token = await accessToken(),
              let account = try? await api.shopCart(accessToken: token) else { return }
        let mine = owner == userId
        let device = owner != nil && !mine ? [] : cart
        owner = userId
        defaults.set(userId, forKey: Self.ownerKey)
        commit(mine ? account : Cart.merge(device: device, account: account), save: !mine)
    }

    /// Signed out: this phone's cart was the account's, so it goes.
    func handBackDevice() {
        guard owner != nil else { return }
        owner = nil
        defaults.removeObject(forKey: Self.ownerKey)
        commit([], save: false)
    }

    // MARK: Checkout

    func checkout() async -> CheckoutResult {
        let token = await accessToken?()
        do {
            let started = try await api.startCheckout(cart, accessToken: token)
            checkoutSession = started.session
            return .open(started.url)
        } catch let refusal as CheckoutRefusal {
            checkoutSession = nil
            return .refused(Self.message(for: refusal))
        } catch {
            checkoutSession = nil
            return .refused("Checkout couldn’t start. Check your connection and try again.")
        }
    }

    static func message(for refusal: CheckoutRefusal) -> String {
        switch (refusal.status, refusal.error) {
        case (409, "out_of_stock"): "Something in your cart has just sold out. Your cart shows which."
        case (409, _): "Something in your cart is no longer sold. Your cart shows which."
        case (400, _): "Your cart couldn’t be read. Remove an item and add it again."
        default: "Checkout is unavailable right now. Please try again in a moment."
        }
    }

    /// pranaveda://shop/order?session=…, pranaveda://shop/cart, pranaveda://shop.
    static func returnFrom(_ url: URL) -> ShopReturn? {
        guard url.scheme == "pranaveda", url.host() == "shop" else { return nil }
        switch url.pathComponents.dropFirst().first {
        case "order":
            let session = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "session" }?.value ?? ""
            return session.range(of: #"^cs_[A-Za-z0-9_]{1,200}$"#, options: .regularExpression) != nil ? .order(session) : .cart
        case "cart":
            return .cart
        default:
            return .shop
        }
    }

    // MARK: What the Shop tab shows

    struct StripePage: Identifiable, Equatable {
        let url: URL
        var id: URL { url }
    }

    /// Stripe's page, open over the Shop tab.
    var stripePage: StripePage?
    var showingCart = false
    /// The Stripe session whose order the confirmation is waiting for.
    var confirming: String?
    private(set) var checkoutProblem: String?
    private(set) var startingCheckout = false

    /// Checkout from the cart: Stripe's page, or why not.
    func startCheckout() async {
        guard !startingCheckout else { return }
        startingCheckout = true
        defer { startingCheckout = false }
        checkoutProblem = nil
        switch await checkout() {
        case .open(let url): stripePage = StripePage(url: url)
        case .refused(let why):
            checkoutProblem = why
            await load() // shows which item sold out
        }
    }

    /// Back from Stripe, through a pranaveda://shop link or its page closing.
    func arrive(_ where: ShopReturn) {
        checkoutSession = nil
        stripePage = nil
        switch `where` {
        case .order(let session):
            showingCart = false
            confirming = session
        case .cart:
            confirming = nil
            showingCart = true
        case .shop:
            break
        }
    }

    /// Stripe's page was closed without coming back through the app (Done,
    /// or Safari's "Open in PranaVeda?" declined): paid or not, from the server.
    func stripeClosed() async -> ShopReturn? {
        guard let session = checkoutSession else { return nil }
        checkoutSession = nil
        let order = try? await api.shopOrder(session: session)
        return order == nil ? .cart : .order(session)
    }

    /// The order exists once Stripe has told the server, usually within
    /// seconds, so this asks until it does. Confirmed, the cart is emptied,
    /// once per order (the server has already emptied the account's).
    func waitForOrder(_ session: String, tries: Int = 15, every: Duration = .seconds(2)) async -> OrderConfirmation? {
        for attempt in 1...max(1, tries) {
            if let order = try? await api.shopOrder(session: session) {
                if emptiedFor.insert(session).inserted { commit([], save: false) }
                return order
            }
            if attempt < tries { try? await Task.sleep(for: every) }
            if Task.isCancelled { return nil }
        }
        return nil
    }

    // MARK: My orders

    func myOrders() async throws -> [MyOrder] {
        guard let accessToken, let token = await accessToken() else { throw ShopError.signedOut }
        return try await api.myOrders(accessToken: token)
    }
}
