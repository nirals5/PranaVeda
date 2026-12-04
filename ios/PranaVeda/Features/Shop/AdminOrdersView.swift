import GoogleSignInSwift
import SwiftUI

// The shop admin's screens in the app (KAN-62), like the website's
// /admin/orders: orders by status and search, an order with Mark shipped and
// Return received inline, low stock, and refunds waiting for approval.

/// The row on the You tab, for the shop's admins only.
struct ShopAdminLink: View {
    let admin: ShopAdminStore
    let auth: AuthStore

    var body: some View {
        NavigationLink {
            AdminOrdersView(admin: admin, auth: auth)
        } label: {
            HStack {
                Label("Orders (admin)", systemImage: "shippingbox").font(Theme.body).foregroundStyle(Theme.ink)
                Spacer()
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.stone500)
            }
            .cardSurface()
        }
        .buttonStyle(.plain)
        .accessibilityHint("Orders to ship, returns, low stock and refunds. Only the shop’s admins see this.")
    }
}

/// A status as a small capsule, coloured like the website's.
private struct StatusPill: View {
    let status: String

    var body: some View {
        let (ink, fill): (Color, Color) = switch status {
        case "needs_attention": (Color(hex: 0x7E4F41), Theme.peachTint)
        case "paid": (Theme.lavenderDeep, Theme.lavenderTint)
        case "shipped": (Color(hex: 0x4F6B52), Color(hex: 0xE3EDE4))
        default: (Theme.stone500, Color(hex: 0xF0EEEB))
        }
        Text(AdminOrder.label(for: status))
            .labelFont().tracking(0.9).textCase(.uppercase)
            .foregroundStyle(ink)
            .padding(.horizontal, 8).padding(.vertical, 2)
            .background(fill, in: Capsule())
    }
}

struct AdminOrdersView: View {
    @Bindable var admin: ShopAdminStore
    let auth: AuthStore

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    tabs
                    if let refunds = admin.refunds, !refunds.pending.isEmpty { waitingForApproval(refunds) }
                    if let orders = admin.orders {
                        if orders.isEmpty {
                            Text(admin.search.isEmpty ? "No orders here." : "No orders match.")
                                .font(Theme.body).foregroundStyle(Theme.stone700).padding(.top, 24)
                        }
                        ForEach(orders) { order in
                            NavigationLink { AdminOrderView(admin: admin, auth: auth, number: order.number) } label: { OrderRow(order: order) }.buttonStyle(.plain)
                        }
                    } else if admin.loadFailed {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("The orders couldn’t be loaded.").font(Theme.body).foregroundStyle(Theme.stone700)
                            Button("Try again") { Task { await admin.loadOrders() } }
                        }
                    } else {
                        ProgressView().tint(Theme.lavender).frame(maxWidth: .infinity).padding(.top, 24)
                    }
                }
                .padding(16)
            }
            .refreshable { await admin.loadOrders() }
        }
        .navigationTitle("Orders")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $admin.search, prompt: "Order number, email or name")
        .onSubmit(of: .search) { Task { await admin.loadOrders() } }
        .onChange(of: admin.search) { _, text in if text.isEmpty { Task { await admin.loadOrders() } } }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    NavigationLink { AdminRefundsView(admin: admin, auth: auth) } label: { Label("Refunds", systemImage: "dollarsign.arrow.circlepath") }
                    NavigationLink { LowStockView(admin: admin) } label: { Label("Low stock", systemImage: "exclamationmark.triangle") }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
                .accessibilityLabel("Refunds and low stock")
            }
        }
        .task {
            await admin.loadOrders()
            await admin.loadRefunds() // requests waiting for approval, and whether this admin can refund
        }
    }

    // KAN-63: refunds waiting for approval, at the top as on the website, with
    // Approve for the other refund admin.
    private func waitingForApproval(_ refunds: AdminRefunds) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Waiting for approval").sectionLabel().accessibilityAddTraits(.isHeader)
            ForEach(refunds.pending) { r in
                PendingRefundRow(admin: admin, refund: r) {
                    NavigationLink("Open \(r.number)") { AdminOrderView(admin: admin, auth: auth, number: r.number) }
                        .font(Theme.bodySmall)
                }
            }
            ApprovalProblems(admin: admin, auth: auth)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    /// The website's tabs, as a row of chips.
    private var tabs: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(AdminOrder.tabs, id: \.status) { tab in
                    let active = admin.tab == tab.status
                    Button {
                        admin.tab = tab.status
                        Task { await admin.loadOrders() }
                    } label: {
                        Text(tab.label)
                            .labelFont().tracking(0.9).textCase(.uppercase)
                            .foregroundStyle(active ? .white : Theme.stone500)
                            .padding(.horizontal, 12).padding(.vertical, 8)
                            .background(active ? Theme.lavender.opacity(0.9) : .white.opacity(0.4), in: Capsule())
                            .overlay(Capsule().stroke(.white.opacity(0.6)))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(active ? .isSelected : [])
                }
            }
        }
    }
}

private struct OrderRow: View {
    let order: AdminOrderSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(order.number).font(Theme.itemTitle).foregroundStyle(Theme.ink)
                Text(order.placedOn).font(Theme.caption).foregroundStyle(Theme.stone500)
                Spacer()
                StatusPill(status: order.status)
            }
            Text(order.shippingName ?? order.email).font(Theme.bodySmall).foregroundStyle(Theme.stone700)
            Text("\(order.itemCount) item\(order.itemCount == 1 ? "" : "s") · \(Money.format(order.totalCents))")
                .font(Theme.caption).foregroundStyle(Theme.stone500)
            if let flag = order.returnFlag {
                Text(flag).labelFont().tracking(0.9).textCase(.uppercase).foregroundStyle(Color(hex: 0x7E4F41))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
        .accessibilityElement(children: .combine)
    }
}

/// One order: what was bought, where it goes, and what's been done.
struct AdminOrderView: View {
    let admin: ShopAdminStore
    let auth: AuthStore
    let number: String
    @State private var carrier: Carrier?
    @State private var tracking = ""
    @State private var recordingReturn = false
    @State private var returned: [String: Int] = [:]
    @State private var damaged: Set<String> = []

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            if let order = admin.order, order.number == number {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        summary(order)
                        items(order)
                        if showsReturnRefund(order) { returnRefund(order) }
                        shipTo(order)
                        if order.canShip { markShipped(order) }
                        history(order)
                    }
                    .padding(16)
                }
                .refreshable {
                    await admin.loadRefunds()
                    await admin.open(number)
                }
            } else if let problem = admin.problem {
                Text(problem).font(Theme.body).foregroundStyle(Theme.terracotta).padding(32)
            } else {
                ProgressView().tint(Theme.lavender)
            }
        }
        .navigationTitle(number)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: number) {
            recordingReturn = false
            await admin.loadRefunds() // first: whether this admin can refund, and requests waiting
            await admin.open(number)
        }
        .onDisappear { if admin.order?.number == number { admin.close() } }
    }

    private func summary(_ order: AdminOrder) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(order.placedOn).font(Theme.bodySmall).foregroundStyle(Theme.stone500)
                Spacer()
                StatusPill(status: order.status)
            }
            Text("Total \(Money.format(order.totalCents))").font(Theme.heading(.title3)).foregroundStyle(Theme.ink)
            Text("Items \(Money.format(order.subtotalCents)) · Shipping \(Money.format(order.shippingCents)) · Tax \(Money.format(order.taxCents))")
                .font(Theme.caption).foregroundStyle(Theme.stone500)
            if order.refundedCents > 0 {
                Text("\(Money.format(order.refundedCents)) refunded").font(Theme.caption).foregroundStyle(Theme.terracotta)
            }
            if let carrier = order.carrier, let trackingNumber = order.trackingNumber {
                if let url = order.trackingURL {
                    Link("Shipped with \(carrier): \(trackingNumber)", destination: url).font(Theme.bodySmall)
                } else {
                    Text("Shipped with \(carrier): \(trackingNumber)").font(Theme.bodySmall).foregroundStyle(Theme.stone700)
                }
            }
            if let problem = admin.problem {
                Text(problem).font(Theme.bodySmall).foregroundStyle(Theme.terracotta)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    private func items(_ order: AdminOrder) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Items").sectionLabel().accessibilityAddTraits(.isHeader)
            ForEach(order.items, id: \.sku) { item in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("\(item.label) × \(item.quantity)").font(Theme.bodySmall).foregroundStyle(Theme.ink)
                        Spacer()
                        Text(Money.format(item.priceCents * item.quantity)).font(Theme.bodySmall).foregroundStyle(Theme.stone700)
                    }
                    if item.returnedQuantity > 0 {
                        Text("\(item.returnedQuantity) returned").font(Theme.caption).foregroundStyle(Theme.stone500)
                    }
                    if recordingReturn, item.stillOut > 0 {
                        Stepper(value: Binding(get: { returned[item.sku] ?? 0 }, set: { returned[item.sku] = $0 }), in: 0...item.stillOut) {
                            Text("Came back: \(returned[item.sku] ?? 0)").font(Theme.caption).foregroundStyle(Theme.stone700)
                        }
                        .accessibilityLabel("\(item.label) returned")
                        if (returned[item.sku] ?? 0) > 0 {
                            Toggle("Back in stock", isOn: Binding(get: { !damaged.contains(item.sku) }, set: { if $0 { damaged.remove(item.sku) } else { damaged.insert(item.sku) } }))
                                .font(Theme.caption)
                                .tint(Theme.lavender)
                                .accessibilityLabel("\(item.label) back in stock")
                        }
                    }
                }
            }
            if order.canReturn {
                if recordingReturn {
                    let lines = ReturnLine.lines(for: order, counts: returned, resellable: Dictionary(uniqueKeysWithValues: damaged.map { ($0, false) }))
                    HStack(spacing: 16) {
                        Button("Save return") {
                            guard let lines else { return }
                            Task {
                                if await admin.receiveReturn(lines) {
                                    recordingReturn = false
                                    returned = [:]
                                    damaged = []
                                    admin.offerReturnRefund() // KAN-63: the refund, in the same step
                                }
                            }
                        }
                        .font(Theme.body.weight(.medium))
                        .disabled(lines == nil || admin.busy)
                        Button("Cancel") { recordingReturn = false; returned = [:]; damaged = [] }
                            .font(Theme.bodySmall).foregroundStyle(Theme.stone500)
                    }
                } else {
                    Button("Process return…") { recordingReturn = true }.font(Theme.bodySmall)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    // KAN-63: the refund for returned items. Over the direct limit it's a
    // request for the other refund admin; other refunds stay on the website.
    private func showsReturnRefund(_ order: AdminOrder) -> Bool {
        admin.returnRefund != nil || admin.notice != nil || !admin.pendingRefunds(for: order.number).isEmpty || (admin.canRefund && order.owedForReturns > 0)
    }

    private func returnRefund(_ order: AdminOrder) -> some View {
        let limits = admin.refunds?.limits ?? .standard
        return VStack(alignment: .leading, spacing: 10) {
            Text("Refunds").sectionLabel().accessibilityAddTraits(.isHeader)
            if let refund = admin.returnRefund {
                let approval = refund.needsApproval(limits)
                Text("Refund \(Money.format(refund.amountCents)) to \(order.email). \(refund.note). Already refunded: \(Money.format(order.refundedCents)). Refunds can’t be undone.\(approval ? " Over \(Money.format(limits.directMaxCents)), so the other refund admin approves it before it’s sent." : "")")
                    .font(Theme.bodySmall).foregroundStyle(Theme.ink)
                if admin.needsSignIn {
                    Text("For safety, refunds need a sign-in from the last \(limits.signInMinutes) minutes. Sign in again, then press the button again.")
                        .font(Theme.bodySmall).foregroundStyle(Color(hex: 0x7E4F41))
                    SignInAgain(auth: auth) { admin.signedInAgain() }
                }
                HStack(spacing: 16) {
                    Button(approval ? "Request approval for \(Money.format(refund.amountCents))" : "Refund \(Money.format(refund.amountCents))") {
                        Task { _ = await admin.sendReturnRefund() }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color(hex: 0x9A4A4A))
                    .disabled(admin.busy)
                    Button("Not now") { admin.cancelReturnRefund() }
                        .font(Theme.bodySmall).foregroundStyle(Theme.stone500)
                }
            } else if admin.canRefund, order.owedForReturns > 0 {
                Button("Refund \(Money.format(order.owedForReturns)) for returned items") { admin.offerReturnRefund() }
                    .font(Theme.body.weight(.medium))
            }
            ForEach(admin.pendingRefunds(for: order.number)) { r in
                PendingRefundRow(admin: admin, refund: r) { EmptyView() }
            }
            if !admin.pendingRefunds(for: order.number).isEmpty { ApprovalProblems(admin: admin, auth: auth, showsProblem: false) } // the summary shows problems
            if let notice = admin.notice {
                Text(notice).font(Theme.bodySmall).foregroundStyle(Theme.stone700)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    private func shipTo(_ order: AdminOrder) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Ship to").sectionLabel().accessibilityAddTraits(.isHeader)
            Text(([order.shippingName].compactMap { $0 } + order.addressLines).joined(separator: "\n"))
                .font(Theme.bodySmall).foregroundStyle(Theme.ink)
                .textSelection(.enabled)
            Text(order.email).font(Theme.caption).foregroundStyle(Theme.stone500).textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    private func markShipped(_ order: AdminOrder) -> some View {
        let request = ShipRequest(carrier: carrier, tracking: tracking)
        return VStack(alignment: .leading, spacing: 10) {
            Text("Mark shipped").sectionLabel().accessibilityAddTraits(.isHeader)
            Picker("Carrier", selection: $carrier) {
                Text("Choose a carrier").tag(Carrier?.none)
                ForEach(Carrier.allCases) { Text($0.rawValue).tag(Carrier?.some($0)) }
            }
            .pickerStyle(.menu)
            .tint(Theme.lavenderDeep)
            TextField("Tracking number", text: $tracking)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .font(Theme.body)
                .padding(.horizontal, 12).padding(.vertical, 10)
                .background(.white.opacity(0.7), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .accessibilityLabel("Tracking number")
            Button {
                guard let request else { return }
                Task {
                    if await admin.ship(request) {
                        carrier = nil
                        tracking = ""
                    }
                }
            } label: {
                Text("Mark shipped").frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(Theme.lavender)
            .disabled(request == nil || admin.busy)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    private func history(_ order: AdminOrder) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("History").sectionLabel().accessibilityAddTraits(.isHeader)
            ForEach(Array(order.history.enumerated()), id: \.offset) { _, event in
                VStack(alignment: .leading, spacing: 2) {
                    Text(event.line).font(Theme.bodySmall).foregroundStyle(Theme.ink)
                    Text("\(AdminOrder.when(event.at)) · \(event.actor)").font(Theme.caption).foregroundStyle(Theme.stone500)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }
}

struct LowStockView: View {
    let admin: ShopAdminStore

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if let rows = admin.lowStock {
                        if rows.isEmpty {
                            Text("Nothing is running low.").font(Theme.body).foregroundStyle(Theme.stone700)
                        }
                        ForEach(rows) { row in
                            HStack(alignment: .firstTextBaseline) {
                                Text(row.label).font(Theme.bodySmall).foregroundStyle(Theme.ink)
                                Spacer()
                                Text(row.available <= 0 ? "Sold out" : "\(row.available) left")
                                    .font(Theme.bodySmall.weight(.medium))
                                    .foregroundStyle(row.available <= 0 ? Theme.terracotta : Theme.stone700)
                            }
                            .accessibilityElement(children: .combine)
                        }
                        Text("Left = on hand minus what’s held by checkouts in progress.")
                            .font(Theme.caption).foregroundStyle(Theme.stone500).padding(.top, 6)
                    } else {
                        ProgressView().tint(Theme.lavender).frame(maxWidth: .infinity)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .cardSurface()
                .padding(16)
            }
            .refreshable { await admin.loadLowStock() }
        }
        .navigationTitle("Low stock")
        .navigationBarTitleDisplayMode(.inline)
        .task { await admin.loadLowStock() }
    }
}

/// Refunds waiting for the other refund admin, and the last 7 days. New
/// refunds are made on the website.
struct AdminRefundsView: View {
    let admin: ShopAdminStore
    let auth: AuthStore

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let refunds = admin.refunds {
                        waiting(refunds)
                        week(refunds)
                        Text("To make a new refund, use the Orders page on the website.")
                            .font(Theme.caption).foregroundStyle(Theme.stone500)
                    } else {
                        ProgressView().tint(Theme.lavender).frame(maxWidth: .infinity)
                    }
                }
                .padding(16)
            }
            .refreshable { await admin.loadRefunds() }
        }
        .navigationTitle("Refunds")
        .navigationBarTitleDisplayMode(.inline)
        .task { await admin.loadRefunds() }
    }

    private func waiting(_ refunds: AdminRefunds) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Waiting for approval").sectionLabel().accessibilityAddTraits(.isHeader)
            if refunds.pending.isEmpty {
                Text("Nothing waiting.").font(Theme.bodySmall).foregroundStyle(Theme.stone700)
            }
            ForEach(refunds.pending) { r in
                PendingRefundRow(admin: admin, refund: r) { EmptyView() }
            }
            ApprovalProblems(admin: admin, auth: auth)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }

    private func week(_ refunds: AdminRefunds) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Last 7 days").sectionLabel().accessibilityAddTraits(.isHeader)
            if refunds.week.isEmpty {
                Text("No refunds.").font(Theme.bodySmall).foregroundStyle(Theme.stone700)
            }
            ForEach(Array(refunds.week.enumerated()), id: \.offset) { _, r in
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(r.number) · \(Money.format(r.amountCents))\(r.reason.map { " · \($0)" } ?? "")").font(Theme.bodySmall).foregroundStyle(Theme.ink)
                    Text("\(AdminOrder.when(r.at)) \(r.byLine)").font(Theme.caption).foregroundStyle(Theme.stone500)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }
}

/// A refund request waiting for approval: Approve for the other refund admin,
/// a plain "waiting" for the admin who asked (KAN-63).
private struct PendingRefundRow<Extra: View>: View {
    let admin: ShopAdminStore
    let refund: PendingRefund
    @ViewBuilder let extra: () -> Extra

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("\(refund.number) · \(Money.format(refund.amountCents)) refund").font(Theme.itemTitle).foregroundStyle(Theme.ink)
            Text("\(refund.reason): \(refund.note)").font(Theme.bodySmall).foregroundStyle(Theme.stone700)
            if admin.canApprove(refund) {
                Text("Asked for by \(refund.requestedBy)").font(Theme.caption).foregroundStyle(Theme.stone500)
                Button("Approve \(Money.format(refund.amountCents))") { Task { _ = await admin.approve(refund) } }
                    .buttonStyle(.borderedProminent)
                    .tint(Color(hex: 0x9A4A4A))
                    .disabled(admin.busy)
            } else if refund.requestedBy.lowercased() == admin.refunds?.you.lowercased() {
                Text("You asked for this; waiting for the other refund admin to approve it.").font(Theme.caption).foregroundStyle(Theme.stone500)
            } else {
                Text("Asked for by \(refund.requestedBy); waiting for a refund admin to approve it.").font(Theme.caption).foregroundStyle(Theme.stone500)
            }
            extra()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
    }
}

/// Why an approval didn't go through, and the sign-in-again prompt.
private struct ApprovalProblems: View {
    let admin: ShopAdminStore
    let auth: AuthStore
    var showsProblem = true

    var body: some View {
        if admin.needsSignIn && admin.returnRefund == nil {
            Text("For safety, approving needs a sign-in from the last \((admin.refunds?.limits ?? .standard).signInMinutes) minutes. Sign in again, then approve again.")
                .font(Theme.bodySmall).foregroundStyle(Color(hex: 0x7E4F41))
            SignInAgain(auth: auth) { admin.signedInAgain() }
        }
        if showsProblem, let problem = admin.problem, admin.returnRefund == nil {
            Text(problem).font(Theme.bodySmall).foregroundStyle(Theme.terracotta)
        }
    }
}

/// Signing in again for a fresh session, with the same buttons as the You tab.
private struct SignInAgain: View {
    let auth: AuthStore
    let done: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if AppConfig.appleSignInEnabled {
                AppleSignInButton { Task { await auth.signInWithApple(); if auth.problem == nil { done() } } }
                    .frame(maxWidth: 320, minHeight: 44, maxHeight: 50)
                    .disabled(auth.isBusy)
                    .accessibilityLabel("Sign in again with Apple")
            }
            GoogleSignInButton(viewModel: GoogleSignInButtonViewModel(scheme: .light, style: .wide, state: auth.isBusy ? .disabled : .normal)) {
                Task { await auth.signInWithGoogle(); if auth.problem == nil { done() } }
            }
            .frame(maxWidth: 320)
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            if let problem = auth.problem {
                Text(problem).font(Theme.caption).foregroundStyle(Theme.terracotta)
            }
        }
    }
}
