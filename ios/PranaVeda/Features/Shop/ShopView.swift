import SafariServices
import SwiftUI

/// The Shop tab (KAN-56): the same products and cart as the website's, paid
/// on Stripe's own page in Safari (so Apple Pay works, and physical goods
/// need no in-app purchase).
struct ShopView: View {
    @Bindable var shop: ShopStore
    let signedIn: Bool

    var body: some View {
        NavigationStack {
            ZStack {
                Theme.background.ignoresSafeArea()
                if let catalog = shop.shop {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            if let session = shop.confirming {
                                OrderConfirmationCard(shop: shop, session: session, signedIn: signedIn)
                            }
                            // KAN-77: every tile is the same shape, so the grid lines up.
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 160), spacing: 14, alignment: .top)], spacing: 18) {
                                ForEach(catalog.products) { product in
                                    NavigationLink(value: product) { ProductTile(product: product) }.buttonStyle(.plain)
                                }
                            }
                            ShopPolicyLinks().frame(maxWidth: .infinity)
                        }
                        .padding(16)
                    }
                    .refreshable { await shop.load() }
                } else if let error = shop.loadError {
                    VStack(spacing: 12) {
                        Text(error).font(Theme.body).multilineTextAlignment(.center).foregroundStyle(Theme.stone700)
                        Button("Try again") { Task { await shop.load() } }
                    }
                    .padding(32)
                } else {
                    ProgressView().tint(Theme.lavender)
                }
            }
            .navigationTitle("Shop")
            .navigationDestination(for: ShopProduct.self) { ProductView(shop: shop, product: $0) }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { shop.showingCart = true } label: {
                        Label("Cart", systemImage: "bag")
                            .overlay(alignment: .topTrailing) {
                                if shop.count > 0 {
                                    Text("\(shop.count)")
                                        .font(.caption2.weight(.bold)).monospacedDigit()
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 5).padding(.vertical, 1)
                                        .background(Theme.lavenderDeep, in: Capsule())
                                        .offset(x: 10, y: -8)
                                }
                            }
                    }
                    .accessibilityLabel(shop.count == 0 ? "Cart, empty" : "Cart, \(shop.count) item\(shop.count == 1 ? "" : "s")")
                }
            }
            .navigationDestination(isPresented: $shop.showingCart) { CartView(shop: shop) }
        }
    }
}

private func stockText(_ stock: StockState) -> String? {
    switch stock {
    case .inStock: nil
    case .low: "Only a few left"
    case .out: "Sold out"
    }
}

private struct ProductPhoto: View {
    let image: ShopImage?

    var body: some View {
        // The tile sets the size; the photo fills it and is cut to it.
        Rectangle()
            .fill(Theme.lavenderTint)
            .overlay {
                // Resolved against the server: a local preview serves photos
                // from /shop-media/ (SHOP_MEDIA_BASE) before they're uploaded.
                if let image, let url = AppConfig.resolve(image.url) {
                    AsyncImage(url: url) { phase in
                        if let picture = phase.image { picture.resizable().scaledToFill() }
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .accessibilityElement()
            .accessibilityLabel(image?.alt ?? "")
            .accessibilityHidden(image == nil)
    }
}

private struct PriceText: View {
    let variant: ShopVariant?

    var body: some View {
        if let variant {
            HStack(spacing: 6) {
                Text(Money.format(variant.priceCents)).foregroundStyle(Theme.ink)
                if let was = variant.compareAtCents, was > variant.priceCents {
                    Text(Money.format(was)).strikethrough().foregroundStyle(Theme.stone500)
                        .accessibilityLabel("was \(Money.format(was))")
                }
            }
            .font(Theme.bodySmall)
        }
    }
}

/// KAN-77: a square photo, a name with room kept for two lines, the price,
/// and a line kept for the stock note, so every tile is the same height.
private struct ProductTile: View {
    let product: ShopProduct

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ProductPhoto(image: product.images.first).aspectRatio(1, contentMode: .fit).frame(maxWidth: .infinity)
            Text(product.name).font(Theme.itemTitle).foregroundStyle(Theme.ink)
                .lineLimit(2, reservesSpace: true).multilineTextAlignment(.leading)
            PriceText(variant: product.variants.first)
            Text(stockText(product.stock) ?? " ").labelFont().tracking(0.9).textCase(.uppercase)
                .foregroundStyle(product.stock == .out ? Theme.stone500 : Theme.terracotta)
                .accessibilityHidden(stockText(product.stock) == nil)
        }
        .accessibilityElement(children: .combine)
    }
}

/// KAN-77: a tapped photo, large, over a dark background. Swipe between
/// photos, pinch to zoom, and close with the round button in the top right,
/// which is white with a shadow so it shows on light and dark photos.
struct PhotoViewer: View {
    let photos: [ShopImage]
    @State var index: Int
    @Environment(\.dismiss) private var dismiss
    @State private var zoom: CGFloat = 1

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.opacity(0.92).ignoresSafeArea()
            TabView(selection: $index) {
                ForEach(Array(photos.enumerated()), id: \.offset) { n, photo in
                    Group {
                        if let url = AppConfig.resolve(photo.url) {
                            AsyncImage(url: url) { phase in
                                if let picture = phase.image { picture.resizable().scaledToFit() } else { ProgressView().tint(.white) }
                            }
                        }
                    }
                    .scaleEffect(n == index ? zoom : 1)
                    .gesture(MagnifyGesture().onChanged { zoom = max(1, min(4, $0.magnification)) }.onEnded { _ in withAnimation { zoom = 1 } })
                    .accessibilityLabel(photo.alt)
                    .tag(n)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .padding(.vertical, 56)
            .padding(.horizontal, 8)
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.system(size: 17, weight: .bold)).foregroundStyle(Theme.ink)
                    .frame(width: 44, height: 44)
                    .background(.white, in: Circle())
                    .shadow(color: .black.opacity(0.3), radius: 5, y: 2)
            }
            .accessibilityLabel("Close photo")
            .padding(16)
            if photos.count > 1 {
                Text(ShopProduct.photoCounter(index, count: photos.count))
                    .font(Theme.bodySmall.weight(.semibold)).foregroundStyle(Theme.ink)
                    .padding(.horizontal, 14).padding(.vertical, 6)
                    .background(.white, in: Capsule())
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                    .padding(.bottom, 16)
            }
        }
    }
}

private struct ProductView: View {
    let shop: ShopStore
    let product: ShopProduct
    @State private var sku: String?
    @State private var added = false
    @State private var shown = 0
    @State private var viewing: Int?

    private var variant: ShopVariant? { product.variants.first { $0.sku == sku } ?? product.variants.first }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    // KAN-73: the photos follow the chosen color.
                    let photos = product.photos(for: variant?.option)
                    // KAN-77: tap a photo to see it large.
                    if photos.count > 1 {
                        TabView(selection: $shown) {
                            ForEach(Array(photos.enumerated()), id: \.offset) { n, photo in
                                ProductPhoto(image: photo).tag(n)
                                    .onTapGesture { viewing = n }
                                    .accessibilityAddTraits(.isButton).accessibilityHint("Shows the photo large")
                            }
                        }
                        .tabViewStyle(.page)
                        .aspectRatio(1, contentMode: .fit)
                        .id(variant?.sku) // back to the first photo when the choice changes
                    } else {
                        ProductPhoto(image: photos.first).aspectRatio(1, contentMode: .fit)
                            .onTapGesture { if !photos.isEmpty { viewing = 0 } }
                            .accessibilityAddTraits(photos.isEmpty ? [] : .isButton)
                    }
                    Text(product.name).font(Theme.heading(.title2)).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
                    PriceText(variant: variant)
                    if product.variants.count > 1 {
                        Picker("Option", selection: Binding(get: { variant?.sku ?? "" }, set: { sku = $0; added = false })) {
                            ForEach(product.variants) { v in
                                Text(v.option ?? v.sku).tag(v.sku)
                            }
                        }
                        .pickerStyle(.segmented)
                    }
                    if let variant, let note = stockText(variant.stock) {
                        Text(note).font(Theme.bodySmall).foregroundStyle(variant.stock == .out ? Theme.stone500 : Theme.terracotta)
                    }
                    Button {
                        guard let variant else { return }
                        shop.add(product, variant)
                        added = true
                    } label: {
                        Text(added ? "Added to your cart" : "Add to cart").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Theme.lavenderDeep)
                    .controlSize(.large)
                    .disabled(variant == nil || variant?.stock == .out)
                    if added {
                        Button("View cart") { shop.showingCart = true }.font(Theme.bodySmall)
                    }
                    if let description = product.description {
                        Text(description).font(Theme.body).foregroundStyle(Theme.stone700)
                    }
                }
                .padding(16)
            }
        }
        .navigationTitle(product.name)
        .navigationBarTitleDisplayMode(.inline)
        .fullScreenCover(item: Binding(get: { viewing.map { ViewerStart(index: $0) } }, set: { viewing = $0?.index })) { start in
            PhotoViewer(photos: product.photos(for: variant?.option), index: start.index)
        }
        .onChange(of: variant?.sku) { shown = 0 }
    }
}

private struct ViewerStart: Identifiable {
    let index: Int
    var id: Int { index }
}

struct CartView: View {
    @Bindable var shop: ShopStore

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            if let check = shop.check, !check.lines.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(check.lines) { line in CartLineRow(shop: shop, line: line) }
                        HStack {
                            Text("Subtotal").font(Theme.body).foregroundStyle(Theme.stone700)
                            Spacer()
                            Text(Money.format(check.subtotalCents)).font(Theme.body.weight(.semibold)).foregroundStyle(Theme.ink)
                        }
                        Text("Shipping and any tax are added on the next page.").font(Theme.caption).foregroundStyle(Theme.stone500)
                        if let problem = shop.checkoutProblem {
                            Text(problem).font(Theme.bodySmall).foregroundStyle(Theme.terracotta)
                        } else if !check.canCheckout {
                            Text("Remove the items that can’t be bought to check out.").font(Theme.bodySmall).foregroundStyle(Theme.terracotta)
                        }
                        Button {
                            Task { await shop.startCheckout() }
                        } label: {
                            Group {
                                if shop.startingCheckout { ProgressView().tint(.white) } else { Text("Checkout") }
                            }
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Theme.lavenderDeep)
                        .controlSize(.large)
                        .disabled(!check.canCheckout || shop.startingCheckout)
                        Text("Payment is on Stripe’s secure page, where Apple Pay works too.")
                            .font(Theme.caption).foregroundStyle(Theme.stone500)
                        ShopPolicyLinks()
                    }
                    .padding(16)
                }
            } else {
                VStack(spacing: 16) {
                    Text("Your cart is empty.").font(Theme.body).foregroundStyle(Theme.stone700)
                    ShopPolicyLinks()
                }
                .padding(32)
            }
        }
        .navigationTitle("Cart")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { shop.acceptPrices() }
        // From the cart, where checkout starts.
        .fullScreenCover(item: $shop.stripePage, onDismiss: {
            // Closed with Done, or Safari's "Open in PranaVeda?" declined: the
            // server says whether it was paid.
            Task { if let back = await shop.stripeClosed() { shop.arrive(back) } }
        }) { page in
            SafariView(url: page.url).ignoresSafeArea()
        }
    }
}

/// Terms of sale · Shipping & returns (KAN-55), opened in the browser.
private struct ShopPolicyLinks: View {
    var body: some View {
        HStack(spacing: 6) {
            Link("Terms of sale", destination: ShopPolicies.termsOfSale)
            Text("·").accessibilityHidden(true)
            Link("Shipping & returns", destination: ShopPolicies.shippingReturns)
        }
        .font(Theme.caption)
        .foregroundStyle(Theme.stone500)
        .tint(Theme.lavenderDeep)
    }
}

private struct CartLineRow: View {
    let shop: ShopStore
    let line: CheckedLine

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ProductPhoto(image: line.photo).frame(width: 64, height: 64)
            VStack(alignment: .leading, spacing: 4) {
                Text(line.name).font(Theme.itemTitle).foregroundStyle(Theme.ink)
                if let option = line.option { Text(option).font(Theme.caption).foregroundStyle(Theme.stone500) }
                Text(Money.format(line.priceCents)).font(Theme.bodySmall).foregroundStyle(Theme.stone700)
                switch line.problem {
                case .priceChanged:
                    Text("The price changed from \(Money.format(line.priceWasCents ?? line.priceCents)).").font(Theme.caption).foregroundStyle(Theme.terracotta)
                case .soldOut:
                    Text("Sold out").font(Theme.caption).foregroundStyle(Theme.terracotta)
                case .gone, .none:
                    EmptyView()
                }
                HStack {
                    if line.problem != .gone && line.problem != .soldOut {
                        Stepper("Quantity \(line.quantity)", value: Binding(get: { line.quantity }, set: { shop.setQuantity(sku: line.sku, $0) }), in: 1...Cart.maxQuantity)
                            .font(Theme.bodySmall)
                    }
                    Spacer()
                    Button("Remove", role: .destructive) { shop.remove(sku: line.sku) }.font(Theme.bodySmall)
                }
            }
        }
        .cardSurface()
    }
}

/// After paying: the order's number once Stripe has told the server.
private struct OrderConfirmationCard: View {
    let shop: ShopStore
    let session: String
    let signedIn: Bool
    @State private var order: OrderConfirmation?
    @State private var gaveUp = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let order {
                Text("Thank you. Your order \(order.number) is confirmed.").font(Theme.heading(.title3)).foregroundStyle(Theme.ink)
                Text("Total \(Money.format(order.totalCents)). Keep the order number for any questions about it.")
                    .font(Theme.bodySmall).foregroundStyle(Theme.stone700)
                HStack(spacing: 18) {
                    if signedIn {
                        NavigationLink("See your orders") { MyOrdersView(shop: shop) }
                    }
                    Button("Close") { shop.confirming = nil }
                }
                .font(Theme.bodySmall)
                .padding(.top, 4)
            } else if gaveUp {
                Text("Your payment went through, and your order is still being recorded. Pull down to check again in a minute.")
                    .font(Theme.bodySmall).foregroundStyle(Theme.stone700)
            } else {
                HStack(spacing: 8) {
                    ProgressView().tint(Theme.lavender)
                    Text("Confirming your payment…").font(Theme.bodySmall).foregroundStyle(Theme.stone700)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
        .accessibilityElement(children: .contain)
        .task(id: session) {
            order = nil
            gaveUp = false
            order = await shop.waitForOrder(session)
            if order == nil, !Task.isCancelled { gaveUp = true }
        }
    }
}

/// Stripe's page in Safari, inside the app.
struct SafariView: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let safari = SFSafariViewController(url: url)
        safari.preferredControlTintColor = UIColor(Theme.lavenderDeep)
        safari.dismissButtonStyle = .close
        return safari
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
