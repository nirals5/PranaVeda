import Foundation
import Observation

/// The shop admin's screens (KAN-62): orders, one order, shipping, returns,
/// low stock and refunds waiting for approval. Everything is held in memory
/// for the open screens and dropped on sign-out; nothing is saved on the phone.
@MainActor
@Observable
final class ShopAdminStore {
    /// Whether the signed-in account is one of the shop's admins (the server decides).
    private(set) var isAdmin = false
    var tab = ""
    var search = ""
    private(set) var orders: [AdminOrderSummary]?
    private(set) var order: AdminOrder?
    private(set) var lowStock: [LowStockRow]?
    private(set) var refunds: AdminRefunds?
    /// Why the last action didn't work, for the admin.
    private(set) var problem: String?
    /// Approving a refund needs a recent sign-in (the server's 15 minutes).
    private(set) var needsSignIn = false
    private(set) var busy = false
    private(set) var loadFailed = false
    /// KAN-63: the refund for returned items being confirmed, and what happened.
    private(set) var returnRefund: ReturnRefund?
    private(set) var notice: String?

    /// Whether this admin can refund from the app (SHOP_REFUND_ADMINS, refunds on).
    var canRefund: Bool { refunds?.enabled == true && refunds?.canRefund == true }

    /// Refund requests waiting for approval on one order.
    func pendingRefunds(for number: String) -> [PendingRefund] {
        refunds?.pending.filter { $0.number == number } ?? []
    }

    /// Only the other refund admin can approve a request.
    func canApprove(_ refund: PendingRefund) -> Bool {
        canRefund && refund.requestedBy.lowercased() != refunds?.you.lowercased()
    }

    /// A valid access token while signed in (AuthStore.validAccessToken).
    var accessToken: (@MainActor () async -> String?)?

    private let api: APIClient

    init(api: APIClient = APIClient()) {
        self.api = api
    }

    private func token() async -> String? { await accessToken?() }

    /// Asks the server; anything but a yes hides the admin screens.
    func checkAdmin() async {
        guard let token = await token() else { isAdmin = false; return }
        isAdmin = (try? await api.shopAdminMe(token: token)) ?? false
    }

    func signedOut() {
        isAdmin = false
        tab = ""
        search = ""
        orders = nil
        order = nil
        lowStock = nil
        refunds = nil
        problem = nil
        needsSignIn = false
        returnRefund = nil
        notice = nil
    }

    func loadOrders() async {
        guard let token = await token() else { return }
        do {
            orders = try await api.adminOrders(status: tab, search: search, token: token)
            loadFailed = false
        } catch {
            loadFailed = orders == nil
        }
    }

    func open(_ number: String) async {
        problem = nil
        guard let token = await token() else { return }
        do {
            order = try await api.adminOrder(number, token: token)
            loadFailed = false
            // KAN-63: a refund owed for returned items opens ready to confirm.
            if returnRefund == nil { offerReturnRefund() }
        } catch let refusal as AdminRefusal {
            problem = refusal.text()
        } catch {
            loadFailed = true
        }
    }

    func close() {
        order = nil
        problem = nil
        returnRefund = nil
        notice = nil
    }

    /// Offers the refund for what's owed on the open order's returned items.
    func offerReturnRefund() {
        guard canRefund, let order, order.owedForReturns > 0 else { return }
        problem = nil
        notice = nil
        returnRefund = ReturnRefund(order: order)
    }

    func cancelReturnRefund() {
        returnRefund = nil
        needsSignIn = false
    }

    /// Sends the offered refund, with the same id each time it's pressed. A
    /// sign-in older than the server allows shows the sign-in-again prompt;
    /// over the direct limit it becomes a request for the other refund admin.
    func sendReturnRefund() async -> Bool {
        guard !busy, let refund = returnRefund, let number = order?.number, let token = await token() else { return false }
        busy = true
        problem = nil
        do {
            let status = try await api.startRefund(number, refund, token: token)
            returnRefund = nil
            needsSignIn = false
            busy = false
            await open(number)
            notice = status == "requested"
                ? "Request for \(Money.format(refund.amountCents)) saved, waiting for the other refund admin to approve it."
                : "Refund of \(Money.format(refund.amountCents)) sent. Stripe confirms it in a moment, then the order's refunded total updates."
            await loadRefunds()
            await loadOrders()
            return true
        } catch let refusal as AdminRefusal where refusal.error == "sign_in_again" {
            needsSignIn = true
        } catch let refusal as AdminRefusal {
            needsSignIn = false
            if refusal.error != "try_again" { returnRefund = nil } // pressing again retries the same refund
            problem = refusal.text(refunds?.limits ?? .standard)
        } catch {
            problem = AdminRefusal(status: 0, error: "try_again", message: nil).text()
        }
        busy = false
        return false
    }

    /// Marks the open order shipped; the order comes back updated.
    func ship(_ request: ShipRequest) async -> Bool {
        guard let number = order?.number else { return false }
        return await act { token in try await self.api.markShipped(number, request, token: token) }
    }

    /// Records items that came back on the open order.
    func receiveReturn(_ lines: [ReturnLine]) async -> Bool {
        guard let number = order?.number else { return false }
        return await act { token in try await self.api.receiveReturn(number, lines, token: token) }
    }

    private func act(_ call: @escaping (String) async throws -> AdminOrder) async -> Bool {
        guard !busy, let token = await token() else { return false }
        busy = true
        defer { busy = false }
        problem = nil
        do {
            order = try await call(token)
            await loadOrders() // the list shows the new status
            return true
        } catch let refusal as AdminRefusal {
            problem = refusal.text(refunds?.limits ?? .standard)
        } catch {
            problem = AdminRefusal(status: 0, error: nil, message: nil).text()
        }
        return false
    }

    func loadLowStock() async {
        guard let token = await token() else { return }
        lowStock = try? await api.lowStock(token: token)
    }

    func loadRefunds() async {
        guard let token = await token() else { return }
        if let fresh = try? await api.adminRefunds(token: token) { refunds = fresh }
    }

    /// Approves a refund another admin asked for. A sign-in older than the
    /// server allows shows the sign-in-again prompt instead of an error.
    func approve(_ refund: PendingRefund) async -> Bool {
        guard !busy, let token = await token() else { return false }
        busy = true
        defer { busy = false }
        problem = nil
        do {
            try await api.approveRefund(refund.id, token: token)
            needsSignIn = false
            await loadRefunds()
            if order?.number == refund.number { await open(refund.number) } // its refunded total and what's owed change
            await loadOrders()
            return true
        } catch let refusal as AdminRefusal where refusal.error == "sign_in_again" {
            needsSignIn = true
        } catch let refusal as AdminRefusal {
            needsSignIn = false
            problem = refusal.text(refunds?.limits ?? .standard)
        } catch {
            problem = AdminRefusal(status: 0, error: nil, message: nil).text()
        }
        return false
    }

    /// After signing in again: the prompt goes, and the admin approves again.
    func signedInAgain() {
        needsSignIn = false
    }
}
