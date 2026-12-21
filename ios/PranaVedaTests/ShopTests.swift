import Foundation
import Testing
@testable import PranaVeda

// KAN-56: the iPhone app's Shop tab. The products and the cart's rules, the
// same as the website's (tests/cart.test.ts).

private let shopJSON = #"""
{"categories":[{"id":"bags","name":"Bags"},{"id":"clothes","name":"Clothes"}],
 "products":[
  {"id":"leo-bag","name":"Leo bag","category":"bags","description":"Block-style yoga bag.",
   "images":[{"url":"https://media.pranaveda.app/shop/leo-1.webp","alt":"The Leo bag"}],
   "variants":[{"sku":"PV-1","option":null,"priceCents":5500,"compareAtCents":6500,"stock":"low"}],"stock":"low"},
  {"id":"om-tee","name":"Om T-shirt","category":"clothes","description":null,"images":[],
   "variants":[{"sku":"PV-3","option":"M","priceCents":2550,"compareAtCents":null,"stock":"in"},
               {"sku":"PV-4","option":"L","priceCents":2550,"compareAtCents":null,"stock":"out"}],"stock":"in"}
 ]}
"""#

func sampleShop() throws -> ShopCatalog {
    try JSONDecoder().decode(ShopCatalog.self, from: Data(shopJSON.utf8))
}

private let leo = CartLine(sku: "PV-1", productId: "leo-bag", priceCents: 5500, quantity: 1)
private let teeM = CartLine(sku: "PV-3", productId: "om-tee", priceCents: 2550, quantity: 1)
private let teeL = CartLine(sku: "PV-4", productId: "om-tee", priceCents: 2550, quantity: 1)

struct ShopDecodingTests {
    @Test func readsProductsWithCentsStockAndOptions() throws {
        let shop = try sampleShop()
        #expect(shop.categories.map(\.name) == ["Bags", "Clothes"])
        let bag = try #require(shop.products.first)
        #expect(bag.name == "Leo bag")
        #expect(bag.images.first?.alt == "The Leo bag")
        #expect(bag.variants.first?.priceCents == 5500)
        #expect(bag.variants.first?.compareAtCents == 6500)
        #expect(bag.stock == .low)
        let tee = shop.products[1]
        #expect(tee.variants.map(\.option) == ["M", "L"])
        #expect(tee.variants.map(\.stock) == [.inStock, .out])
        #expect(tee.description == nil)
    }

    @Test func anUnknownStockStateCountsAsSoldOut() throws {
        let json = #"{"sku":"PV-9","option":null,"priceCents":100,"compareAtCents":null,"stock":"backorder"}"#
        #expect(try JSONDecoder().decode(ShopVariant.self, from: Data(json.utf8)).stock == .out)
    }

    @Test func showsPricesLikeTheWebsite() {
        #expect(Money.format(5500) == "$55")
        #expect(Money.format(2550) == "$25.50")
        #expect(Money.format(123_400) == "$1,234")
        #expect(Money.format(5) == "$0.05")
    }

    @Test func isOpenOnlyWithProducts() throws {
        #expect(try sampleShop().isOpen)
        #expect(!ShopCatalog(categories: [], products: []).isOpen)
    }
}

struct CartTests {
    @Test func addsALineAndAddsToItWhenTheSameItemIsAddedAgain() {
        var cart = Cart.add([], leo)
        #expect(cart == [leo])
        cart = Cart.add(cart, leo)
        #expect(cart.map(\.quantity) == [2])
    }

    @Test func keepsDifferentSizesOfOneProductAsSeparateLines() {
        let cart = Cart.add(Cart.add([], teeM), teeL)
        #expect(cart.map(\.sku) == ["PV-3", "PV-4"])
    }

    @Test func keepsEachQuantityBetweenOneAndTen() {
        var cart = Cart.add([], leo)
        cart = Cart.setQuantity(cart, sku: "PV-1", 0)
        #expect(cart[0].quantity == 1)
        cart = Cart.setQuantity(cart, sku: "PV-1", 50)
        #expect(cart[0].quantity == Cart.maxQuantity)
        cart = Cart.add(cart, leo)
        #expect(cart[0].quantity == Cart.maxQuantity)
    }

    @Test func holdsAtMostFiftyLines() {
        var cart: [CartLine] = []
        for i in 0..<55 { cart = Cart.add(cart, CartLine(sku: "SKU-\(i)", productId: "p\(i)", priceCents: 100, quantity: 1)) }
        #expect(cart.count == Cart.maxLines)
    }

    @Test func removesALine() {
        #expect(Cart.remove(Cart.add(Cart.add([], leo), teeM), sku: "PV-1").map(\.sku) == ["PV-3"])
    }

    @Test func addsUpTheSubtotalInCentsAndCountsTheItems() {
        let cart = Cart.setQuantity(Cart.add(Cart.add([], leo), teeM), sku: "PV-3", 3)
        #expect(Cart.subtotal(cart) == 5500 + 3 * 2550)
        #expect(Cart.count(cart) == 4)
    }

    @Test func readsASavedCartDroppingAnythingUnreadable() {
        let saved = #"[{"sku":"PV-1","productId":"leo-bag","priceCents":5500,"quantity":2},{"sku":"PV-1","productId":"leo-bag","priceCents":5500,"quantity":9},{"sku":"","productId":"x","priceCents":1,"quantity":1},{"oops":true},{"sku":"PV-3","productId":"om-tee","priceCents":2550,"quantity":40}]"#
        let cart = Cart.read(Data(saved.utf8))
        #expect(cart.map(\.sku) == ["PV-1", "PV-3"])
        #expect(cart.map(\.quantity) == [10, 10])
        #expect(Cart.read(Data("not json".utf8)).isEmpty)
        #expect(Cart.read(nil).isEmpty)
    }

    @Test func mergingAddsTheSameItemsTogether() {
        let merged = Cart.merge(device: [leo, teeM], account: [CartLine(sku: "PV-1", productId: "leo-bag", priceCents: 5500, quantity: 2)])
        #expect(merged.map { [$0.sku, String($0.quantity)] } == [["PV-1", "3"], ["PV-3", "1"]])
    }

    @Test func checksTheCartAgainstTodaysShop() throws {
        let shop = try sampleShop()
        let cart = [CartLine(sku: "PV-1", productId: "leo-bag", priceCents: 5000, quantity: 2), teeM]
        let check = Cart.check(cart, shop: shop)
        #expect(check.lines[0].problem == .priceChanged)
        #expect(check.lines[0].priceCents == 5500)
        #expect(check.lines[0].priceWasCents == 5000)
        #expect(check.lines[0].name == "Leo bag")
        #expect(check.lines[1].problem == nil)
        #expect(check.lines[1].option == "M")
        #expect(check.subtotalCents == 2 * 5500 + 2550)
        #expect(check.canCheckout)
    }

    @Test func soldOutOrGoneItemsBlockCheckout() throws {
        let shop = try sampleShop()
        let soldOut = Cart.check([leo, teeL], shop: shop)
        #expect(soldOut.lines[1].problem == .soldOut)
        #expect(soldOut.subtotalCents == 5500)
        #expect(!soldOut.canCheckout)
        let gone = Cart.check([CartLine(sku: "PV-GONE", productId: "x", priceCents: 100, quantity: 1)], shop: shop)
        #expect(gone.lines[0].problem == .gone)
        #expect(gone.lines[0].name == "No longer available")
        #expect(!gone.canCheckout)
        #expect(!Cart.check([], shop: shop).canCheckout)
    }
}

// KAN-55: the shop's policies, on the same site as the privacy policy.
struct ShopPolicyTests {
    @Test func linksToTheTermsOfSaleAndShippingAndReturns() {
        #expect(ShopPolicies.termsOfSale == AppConfig.apiBaseURL.appending(path: "terms-of-sale"))
        #expect(ShopPolicies.shippingReturns == AppConfig.apiBaseURL.appending(path: "shipping-returns"))
    }
}

// KAN-73: picking a color shows that color's photos, the same cases as the
// website's tests/shopPhotoChoice.test.ts.
struct ShopPhotoTests {
    private let pack = ShopProduct(
        id: "matt-pack", name: "Matt Pack Bag", category: "bags", description: nil,
        images: [
            ShopImage(url: "1.webp", alt: "Matt Pack"),
            ShopImage(url: "2.webp", alt: "Matt Pack, Bottle Green", option: "Bottle Green"),
            ShopImage(url: "3.webp", alt: "Matt Pack, Grey", option: "Grey"),
            ShopImage(url: "4.webp", alt: "Matt Pack, inside"),
        ],
        variants: [], stock: .inStock)

    @Test func readsThePhotoOption() throws {
        let json = #"{"url":"2.webp","alt":"Green","option":"Bottle Green"}"#
        #expect(try JSONDecoder().decode(ShopImage.self, from: Data(json.utf8)).option == "Bottle Green")
        #expect(try sampleShop().products[0].images[0].option == nil)
    }

    @Test func showsEveryPhotoWhenNothingIsChosen() {
        #expect(pack.photos(for: nil).map(\.url) == ["1.webp", "2.webp", "3.webp", "4.webp"])
    }

    @Test func showsTheChosenColorFirstAndNoOtherColor() {
        #expect(pack.photos(for: "Bottle Green").map(\.url) == ["2.webp", "1.webp", "4.webp"])
    }

    @Test func showsEveryPhotoWhenTheChoiceHasNoneOfItsOwn() {
        #expect(pack.photos(for: "Black").count == 4)
    }

    @Test func matchesTheWholeOptionOrOnePart() {
        #expect(ShopProduct.photo("red", matches: "S / Red"))
        #expect(ShopProduct.photo(" bottle  green", matches: "Bottle Green"))
        #expect(!ShopProduct.photo("Green", matches: "Bottle Green"))
    }
}

// KAN-77: the photo viewer loops through the photos and says where it is.
struct ShopPhotoViewerTests {
    @Test func stepsForwardAndBackInALoop() {
        #expect(ShopProduct.step(0, by: 1, count: 3) == 1)
        #expect(ShopProduct.step(2, by: 1, count: 3) == 0)
        #expect(ShopProduct.step(0, by: -1, count: 3) == 2)
        #expect(ShopProduct.step(0, by: 1, count: 0) == 0)
    }

    @Test func saysWhichPhotoIsShowing() {
        #expect(ShopProduct.photoCounter(2, count: 8) == "3 of 8")
    }
}
