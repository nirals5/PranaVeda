import SwiftUI

/// My orders (KAN-56): a signed-in buyer's shop orders, as on the website's
/// Profile screen.
struct MyOrdersView: View {
    let shop: ShopStore
    @State private var orders: [MyOrder]?
    @State private var failed = false

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            if let orders, !orders.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(orders) { OrderRow(order: $0) }
                    }
                    .padding(16)
                }
                .refreshable { await load() }
            } else if orders != nil {
                Text("No orders yet.").font(Theme.body).foregroundStyle(Theme.stone700).padding(32)
            } else if failed {
                VStack(spacing: 12) {
                    Text("Your orders couldn’t be loaded.").font(Theme.body).foregroundStyle(Theme.stone700)
                    Button("Try again") { Task { await load() } }
                }
                .padding(32)
            } else {
                ProgressView().tint(Theme.lavender)
            }
        }
        .navigationTitle(MyOrder.screenTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        do {
            orders = try await shop.myOrders()
            failed = false
        } catch {
            failed = orders == nil
        }
    }
}

private struct OrderRow: View {
    let order: MyOrder

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(order.number).font(Theme.itemTitle).foregroundStyle(Theme.ink)
                Text(order.placedOn()).font(Theme.caption).foregroundStyle(Theme.stone500)
                Spacer()
                Text(order.status.label)
                    .labelFont().tracking(0.9).textCase(.uppercase)
                    .foregroundStyle(order.status == .shipped ? Color(hex: 0x4F6B52) : order.status == .refunded ? Theme.stone500 : Theme.lavenderDeep)
                    .padding(.horizontal, 8).padding(.vertical, 2)
                    .background(order.status == .shipped ? Color(hex: 0xE3EDE4) : order.status == .refunded ? Color(hex: 0xF0EEEB) : Theme.lavenderTint, in: Capsule())
            }
            ForEach(order.itemLines, id: \.self) { Text($0).font(Theme.bodySmall).foregroundStyle(Theme.stone700) }
            Text("Total \(Money.format(order.totalCents))").font(Theme.bodySmall).foregroundStyle(Theme.ink)
            if let tracking = order.trackingLine {
                if let url = order.trackingURL {
                    Link(tracking, destination: url).font(Theme.caption)
                } else {
                    Text(tracking).font(Theme.caption).foregroundStyle(Theme.stone700)
                }
            }
            if let refund = order.refundNote {
                Text(refund).font(Theme.caption).foregroundStyle(Theme.terracotta)
            }
            if let returned = order.returnNote {
                Text(returned).font(Theme.caption).foregroundStyle(Theme.terracotta)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
        .accessibilityElement(children: .combine)
    }
}

/// The row on the You tab that opens My orders.
struct MyOrdersLink: View {
    let shop: ShopStore

    var body: some View {
        NavigationLink {
            MyOrdersView(shop: shop)
        } label: {
            HStack {
                Label(MyOrder.screenTitle, systemImage: "bag").font(Theme.body).foregroundStyle(Theme.ink)
                Spacer()
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.stone500)
            }
            .cardSurface()
        }
        .buttonStyle(.plain)
    }
}
