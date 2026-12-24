package com.pranaveda.app

import com.pranaveda.app.model.PvJson
import com.pranaveda.app.shop.BuyerStatus
import com.pranaveda.app.shop.Cart
import com.pranaveda.app.shop.CartLine
import com.pranaveda.app.shop.LineProblem
import com.pranaveda.app.shop.Money
import com.pranaveda.app.shop.MY_ORDERS_TITLE
import com.pranaveda.app.shop.MyOrder
import com.pranaveda.app.shop.ShopCatalog
import com.pranaveda.app.shop.ShopImage
import com.pranaveda.app.shop.ShopProduct
import com.pranaveda.app.shop.ShopPolicies
import com.pranaveda.app.shop.ShopVariant
import com.pranaveda.app.shop.StockState
import kotlinx.serialization.builtins.ListSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import java.util.Locale

// KAN-57: the Android app's Shop tab. The products and the cart's rules, the
// same as the website's (tests/cart.test.ts) and the iPhone app's (ShopTests.swift).

val shopJson = """
{"categories":[{"id":"bags","name":"Bags"},{"id":"clothes","name":"Clothes"}],
 "products":[
  {"id":"leo-bag","name":"Leo bag","category":"bags","description":"Block-style yoga bag.",
   "images":[{"url":"https://media.pranaveda.app/shop/leo-1.webp","alt":"The Leo bag"}],
   "variants":[{"sku":"PV-1","option":null,"priceCents":5500,"compareAtCents":6500,"stock":"low"}],"stock":"low"},
  {"id":"om-tee","name":"Om T-shirt","category":"clothes","description":null,"images":[],
   "variants":[{"sku":"PV-3","option":"M","priceCents":2550,"compareAtCents":null,"stock":"in"},
               {"sku":"PV-4","option":"L","priceCents":2550,"compareAtCents":null,"stock":"out"}],"stock":"in"}
 ]}
"""

fun sampleShop(): ShopCatalog = PvJson.decodeFromString(ShopCatalog.serializer(), shopJson)

private val leo = CartLine(sku = "PV-1", productId = "leo-bag", priceCents = 5500, quantity = 1)
private val teeM = CartLine(sku = "PV-3", productId = "om-tee", priceCents = 2550, quantity = 1)
private val teeL = CartLine(sku = "PV-4", productId = "om-tee", priceCents = 2550, quantity = 1)

class ShopDecodingTest {
    @Test fun readsProductsWithCentsStockAndOptions() {
        val shop = sampleShop()
        assertEquals(listOf("Bags", "Clothes"), shop.categories.map { it.name })
        val bag = shop.products.first()
        assertEquals("Leo bag", bag.name)
        assertEquals("The Leo bag", bag.images.first().alt)
        assertEquals(5500, bag.variants.first().priceCents)
        assertEquals(6500, bag.variants.first().compareAtCents)
        assertEquals(StockState.Low, bag.stock)
        val tee = shop.products[1]
        assertEquals(listOf("M", "L"), tee.variants.map { it.option })
        assertEquals(listOf(StockState.InStock, StockState.Out), tee.variants.map { it.stock })
        assertNull(tee.description)
    }

    @Test fun anUnknownStockStateCountsAsSoldOut() {
        val json = """{"sku":"PV-9","option":null,"priceCents":100,"compareAtCents":null,"stock":"backorder"}"""
        assertEquals(StockState.Out, PvJson.decodeFromString(ShopVariant.serializer(), json).stock)
    }

    @Test fun showsPricesLikeTheWebsite() {
        assertEquals("$55", Money.format(5500))
        assertEquals("$25.50", Money.format(2550))
        assertEquals("$1,234", Money.format(123_400))
        assertEquals("$0.05", Money.format(5))
    }

    @Test fun isOpenOnlyWithProducts() {
        assertTrue(sampleShop().isOpen)
        assertFalse(ShopCatalog(emptyList(), emptyList()).isOpen)
    }
}

class CartTest {
    @Test fun addsALineAndAddsToItWhenTheSameItemIsAddedAgain() {
        var cart = Cart.add(emptyList(), leo)
        assertEquals(listOf(leo), cart)
        cart = Cart.add(cart, leo)
        assertEquals(listOf(2), cart.map { it.quantity })
    }

    @Test fun keepsDifferentSizesOfOneProductAsSeparateLines() {
        assertEquals(listOf("PV-3", "PV-4"), Cart.add(Cart.add(emptyList(), teeM), teeL).map { it.sku })
    }

    @Test fun keepsEachQuantityBetweenOneAndTen() {
        var cart = Cart.add(emptyList(), leo)
        cart = Cart.setQuantity(cart, "PV-1", 0)
        assertEquals(1, cart[0].quantity)
        cart = Cart.setQuantity(cart, "PV-1", 50)
        assertEquals(Cart.MAX_QUANTITY, cart[0].quantity)
        cart = Cart.add(cart, leo)
        assertEquals(Cart.MAX_QUANTITY, cart[0].quantity)
    }

    @Test fun holdsAtMostFiftyLines() {
        var cart = emptyList<CartLine>()
        for (i in 0 until 55) cart = Cart.add(cart, CartLine("SKU-$i", "p$i", 100, 1))
        assertEquals(Cart.MAX_LINES, cart.size)
    }

    @Test fun removesALine() {
        assertEquals(listOf("PV-3"), Cart.remove(Cart.add(Cart.add(emptyList(), leo), teeM), "PV-1").map { it.sku })
    }

    @Test fun addsUpTheSubtotalInCentsAndCountsTheItems() {
        val cart = Cart.setQuantity(Cart.add(Cart.add(emptyList(), leo), teeM), "PV-3", 3)
        assertEquals(5500 + 3 * 2550, Cart.subtotal(cart))
        assertEquals(4, Cart.count(cart))
    }

    @Test fun readsASavedCartDroppingAnythingUnreadable() {
        val saved = """[{"sku":"PV-1","productId":"leo-bag","priceCents":5500,"quantity":2},{"sku":"PV-1","productId":"leo-bag","priceCents":5500,"quantity":9},{"sku":"","productId":"x","priceCents":1,"quantity":1},{"oops":true},{"sku":"PV-3","productId":"om-tee","priceCents":2550,"quantity":40}]"""
        val cart = Cart.read(saved)
        assertEquals(listOf("PV-1", "PV-3"), cart.map { it.sku })
        assertEquals(listOf(10, 10), cart.map { it.quantity })
        assertTrue(Cart.read("not json").isEmpty())
        assertTrue(Cart.read(null).isEmpty())
    }

    @Test fun mergingAddsTheSameItemsTogether() {
        val merged = Cart.merge(device = listOf(leo, teeM), account = listOf(leo.copy(quantity = 2)))
        assertEquals(listOf("PV-1" to 3, "PV-3" to 1), merged.map { it.sku to it.quantity })
    }

    @Test fun checksTheCartAgainstTodaysShop() {
        val check = Cart.check(listOf(leo.copy(priceCents = 5000, quantity = 2), teeM), sampleShop())
        assertEquals(LineProblem.PriceChanged, check.lines[0].problem)
        assertEquals(5500, check.lines[0].priceCents)
        assertEquals(5000, check.lines[0].priceWasCents)
        assertEquals("Leo bag", check.lines[0].name)
        assertNull(check.lines[1].problem)
        assertEquals("M", check.lines[1].option)
        assertEquals(2 * 5500 + 2550, check.subtotalCents)
        assertTrue(check.canCheckout)
    }

    @Test fun soldOutOrGoneItemsBlockCheckout() {
        val shop = sampleShop()
        val soldOut = Cart.check(listOf(leo, teeL), shop)
        assertEquals(LineProblem.SoldOut, soldOut.lines[1].problem)
        assertEquals(5500, soldOut.subtotalCents)
        assertFalse(soldOut.canCheckout)
        val gone = Cart.check(listOf(CartLine("PV-GONE", "x", 100, 1)), shop)
        assertEquals(LineProblem.Gone, gone.lines[0].problem)
        assertEquals("No longer available", gone.lines[0].name)
        assertFalse(gone.canCheckout)
        assertFalse(Cart.check(emptyList(), shop).canCheckout)
    }
}

val myOrdersJson = """
[{"number":"PV-1042","createdAt":"2026-12-02T19:21:55.990Z","status":"shipped","totalCents":6300,"refundedCents":1500,
  "items":[{"name":"Leo bag","option":null,"priceCents":5500,"quantity":1},{"name":"Om T-shirt","option":"M","priceCents":800,"quantity":1}],
  "carrier":"UPS","trackingNumber":"1Z999","trackingUrl":"https://www.ups.com/track?tracknum=1Z999"},
 {"number":"PV-1043","createdAt":"2026-12-03T09:00:00Z","status":"needs_attention","totalCents":2550,"refundedCents":0,
  "items":[{"name":"Om T-shirt","option":"L","priceCents":2550,"quantity":1}],
  "carrier":null,"trackingNumber":"ABC","trackingUrl":"javascript:alert(1)"}]
"""

class MyOrdersTest {
    // KAN-65: the buyer's own orders are "My orders", as on the website.
    @Test fun myOrdersIsCalledMyOrdersAsOnTheWebsite() {
        assertEquals("My orders", MY_ORDERS_TITLE)
    }

    private val orders = PvJson.decodeFromString(ListSerializer(MyOrder.serializer()), myOrdersJson)

    @Test fun wordsTheStatusLikeTheWebsite() {
        assertEquals(BuyerStatus.Shipped, orders[0].status)
        assertEquals("Shipped", orders[0].status.label)
        // The store's own states show to the buyer as being prepared.
        assertEquals(BuyerStatus.Paid, orders[1].status)
        assertEquals("Being prepared", orders[1].status.label)
        assertEquals("Refunded", BuyerStatus.Refunded.label)
    }

    @Test fun listsItemsTrackingAndRefunds() {
        assertEquals(listOf("Leo bag × 1", "Om T-shirt (M) × 1"), orders[0].itemLines)
        assertEquals("Shipped with UPS: 1Z999", orders[0].trackingLine)
        assertEquals("https://www.ups.com/track?tracknum=1Z999", orders[0].trackingLink)
        assertEquals("$15 refunded", orders[0].refundNote)
        assertEquals("Tracking: ABC", orders[1].trackingLine)
        assertNull(orders[1].trackingLink) // only a web address opens
        assertNull(orders[1].refundNote)
    }

    // KAN-63: items came back and their refund isn't sent yet; an older
    // server that doesn't say reads as no return.
    @Test fun saysWhenAReturnHasBeenReceived() {
        assertNull(orders[0].returnNote)
        val json = """{"number":"PV-1","createdAt":"2026-12-02T18:30:00Z","status":"shipped","totalCents":1,"refundedCents":0,"items":[],"returnInProgress":true}"""
        assertEquals("Return received — refund on its way", PvJson.decodeFromString(MyOrder.serializer(), json).returnNote)
    }

    @Test fun showsTheDayItWasPlaced() {
        assertEquals("Dec 2, 2026", orders[0].placedOn(Locale.US, ZoneId.of("America/Los_Angeles")))
    }
}

class ShopPolicyTest {
    // KAN-55: the shop's policies, on the same site as the privacy policy.
    @Test fun linksToTheTermsOfSaleAndShippingAndReturns() {
        assertEquals("${BuildConfig.PV_API_BASE_URL}/terms-of-sale", ShopPolicies.TERMS_OF_SALE)
        assertEquals("${BuildConfig.PV_API_BASE_URL}/shipping-returns", ShopPolicies.SHIPPING_RETURNS)
    }
}

// KAN-73: picking a color shows that color's photos, the same cases as the
// website's tests/shopPhotoChoice.test.ts and the iPhone app's ShopPhotoTests.
class ShopPhotoTest {
    private val pack = ShopProduct(
        id = "matt-pack", name = "Matt Pack Bag",
        images = listOf(
            ShopImage("1.webp", "Matt Pack"),
            ShopImage("2.webp", "Matt Pack, Bottle Green", "Bottle Green"),
            ShopImage("3.webp", "Matt Pack, Grey", "Grey"),
            ShopImage("4.webp", "Matt Pack, inside"),
        ),
    )

    @Test fun readsThePhotoOption() {
        val json = """{"url":"2.webp","alt":"Green","option":"Bottle Green"}"""
        assertEquals("Bottle Green", PvJson.decodeFromString(ShopImage.serializer(), json).option)
        assertNull(sampleShop().products[0].images[0].option)
    }

    @Test fun showsEveryPhotoWhenNothingIsChosen() {
        assertEquals(listOf("1.webp", "2.webp", "3.webp", "4.webp"), pack.photosFor(null).map { it.url })
    }

    @Test fun showsTheChosenColorFirstAndNoOtherColor() {
        assertEquals(listOf("2.webp", "1.webp", "4.webp"), pack.photosFor("Bottle Green").map { it.url })
    }

    @Test fun showsEveryPhotoWhenTheChoiceHasNoneOfItsOwn() {
        assertEquals(4, pack.photosFor("Black").size)
    }

    @Test fun matchesTheWholeOptionOrOnePart() {
        assertTrue(ShopProduct.photoMatches("red", "S / Red"))
        assertTrue(ShopProduct.photoMatches(" bottle  green", "Bottle Green"))
        assertFalse(ShopProduct.photoMatches("Green", "Bottle Green"))
    }
}

// KAN-77: the photo viewer loops through the photos and says where it is.
class ShopPhotoViewerTest {
    @Test fun stepsForwardAndBackInALoop() {
        assertEquals(1, ShopProduct.step(0, 1, 3))
        assertEquals(0, ShopProduct.step(2, 1, 3))
        assertEquals(2, ShopProduct.step(0, -1, 3))
        assertEquals(0, ShopProduct.step(0, 1, 0))
    }

    @Test fun saysWhichPhotoIsShowing() {
        assertEquals("3 of 8", ShopProduct.photoCounter(2, 8))
    }

    // KAN-86: the zoom used to take one-finger drags too, so swiping did nothing.
    @Test fun leavesOneFingerForSwipingBetweenPhotos() {
        assertNull(ShopProduct.pinchZoom(zoom = 1f, fingers = 1, scale = 1f))
        assertNull(ShopProduct.pinchZoom(zoom = 2f, fingers = 1, scale = 1.5f))
        assertNull(ShopProduct.pinchZoom(zoom = 1f, fingers = 0, scale = 1f))
    }

    @Test fun zoomsWithTwoFingersBetweenNormalSizeAndFourTimes() {
        assertEquals(3f, ShopProduct.pinchZoom(zoom = 2f, fingers = 2, scale = 1.5f))
        assertEquals(4f, ShopProduct.pinchZoom(zoom = 3f, fingers = 2, scale = 2f))
        assertEquals(1f, ShopProduct.pinchZoom(zoom = 1f, fingers = 2, scale = 0.5f))
    }
}
