package com.pranaveda.app

import com.pranaveda.app.model.PvJson
import com.pranaveda.app.shop.CheckoutResult
import com.pranaveda.app.shop.OrderConfirmation
import com.pranaveda.app.shop.ShopApi
import com.pranaveda.app.shop.ShopReturn
import com.pranaveda.app.shop.ShopStore
import com.pranaveda.app.shop.SignedOutException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.util.Collections

// KAN-57: the Shop tab's store against a fake PranaVeda server: checkout,
// getting back from Stripe, the cart following the account, and My orders.
// The same cases as the iPhone app's (ShopStoreTests.swift).

class ShopStoreTest {
    private val server = MockWebServer()
    private val requests = Collections.synchronizedList(mutableListOf<RecordedRequest>())
    @Volatile private var answer: (RecordedRequest) -> Pair<Int, String> = { 404 to "{}" }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private lateinit var api: ShopApi

    private val checkoutUrl = "https://checkout.stripe.com/c/pay/cs_test_9"

    @Before fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests += request
                val (status, body) = answer(request)
                return MockResponse.Builder().code(status).body(body).build()
            }
        }
        server.start()
        api = ShopApi(baseUrl = server.baseUrl())
    }

    @After fun stop() {
        scope.cancel()
        server.close()
    }

    private fun reset(handler: (RecordedRequest) -> Pair<Int, String>) {
        answer = handler
        requests.clear()
    }

    private fun hits(path: String) = requests.filter { it.url.encodedPath == path }

    private fun store(signedIn: Boolean = false, prefs: MemoryPrefs = MemoryPrefs()) =
        ShopStore(api, prefs, scope).also { if (signedIn) it.accessToken = { "token-a" } }

    private fun leoBag() = sampleShop().products[0].let { it to it.variants[0] }

    @Test fun loadsTheShopFromTheServer() = runTest {
        reset { if (it.url.encodedPath == "/api/shop") 200 to shopJson else 404 to "{}" }
        val shop = store()
        shop.load()
        assertTrue(shop.isOpen)
        assertNull(shop.loadError)

        reset { 503 to """{"error":"x"}""" }
        val closed = store()
        closed.load()
        assertFalse(closed.isOpen)
        assertEquals("The shop could not be loaded. Please try again shortly.", closed.loadError)
    }

    @Test fun keepsTheCartOnThePhone() = runTest {
        val prefs = MemoryPrefs()
        val (bag, variant) = leoBag()
        store(prefs = prefs).add(bag, variant)
        assertEquals(listOf("PV-1"), store(prefs = prefs).cart.map { it.sku })
    }

    @Test fun checkoutSendsOnlySkusAndQuantitiesAndOpensStripesPage() = runTest {
        reset { if (it.url.encodedPath == "/api/shop/checkout") 200 to """{"url":"$checkoutUrl","id":"cs_test_9"}""" else 404 to "{}" }
        val shop = store(signedIn = true)
        val (bag, variant) = leoBag()
        shop.add(bag, variant)
        assertEquals(CheckoutResult.Open(checkoutUrl), shop.checkout())
        assertEquals("cs_test_9", shop.checkoutSession)
        val sent = hits("/api/shop/checkout").single()
        assertEquals("POST", sent.method)
        assertEquals("Bearer token-a", sent.headers["Authorization"])
        val body = PvJson.parseToJsonElement(sent.body!!.utf8()).jsonObject
        assertEquals(setOf("client", "lines"), body.keys)
        assertEquals("android", body.getValue("client").jsonPrimitive.content)
        val line = body.getValue("lines").jsonArray.single().jsonObject
        assertEquals(setOf("sku", "quantity"), line.keys) // never a price
        assertEquals("PV-1", line.getValue("sku").jsonPrimitive.content)
        assertEquals(1, line.getValue("quantity").jsonPrimitive.int)
    }

    @Test fun aGuestChecksOutWithoutAnAccount() = runTest {
        reset { 200 to """{"url":"$checkoutUrl","id":"cs_test_9"}""" }
        val shop = store()
        val (bag, variant) = leoBag()
        shop.add(bag, variant)
        assertEquals(CheckoutResult.Open(checkoutUrl), shop.checkout())
        assertNull(hits("/api/shop/checkout").single().headers["Authorization"])
    }

    @Test fun saysWhyTheServerRefusedAndKeepsTheCart() = runTest {
        val shop = store()
        val (bag, variant) = leoBag()
        shop.add(bag, variant)
        reset { 409 to """{"error":"out_of_stock","sku":"PV-1"}""" }
        assertEquals(CheckoutResult.Refused("Something in your cart has just sold out. Your cart shows which."), shop.checkout())
        reset { 409 to """{"error":"unknown_sku"}""" }
        assertEquals(CheckoutResult.Refused("Something in your cart is no longer sold. Your cart shows which."), shop.checkout())
        reset { 400 to """{"error":"invalid_cart"}""" }
        assertEquals(CheckoutResult.Refused("Your cart couldn’t be read. Remove an item and add it again."), shop.checkout())
        reset { 503 to """{"error":"checkout_unavailable"}""" }
        assertEquals(CheckoutResult.Refused("Checkout is unavailable right now. Please try again in a moment."), shop.checkout())
        // Only Stripe's own https page opens.
        reset { 200 to """{"url":"http://checkout.stripe.com/x","id":"cs_test_9"}""" }
        assertTrue(shop.checkout() is CheckoutResult.Refused)
        assertNull(shop.checkoutSession)
        assertEquals(1, shop.cart.size)
    }

    @Test fun understandsTheLinksBackFromStripe() {
        assertEquals(ShopReturn.Order("cs_test_a1B2"), ShopStore.returnFrom("pranaveda://shop/order?session=cs_test_a1B2"))
        assertEquals(ShopReturn.Cart, ShopStore.returnFrom("pranaveda://shop/order?session=nope"))
        assertEquals(ShopReturn.Cart, ShopStore.returnFrom("pranaveda://shop/cart"))
        assertEquals(ShopReturn.Shop, ShopStore.returnFrom("pranaveda://shop"))
        assertNull(ShopStore.returnFrom("pranaveda://talk"))
        assertNull(ShopStore.returnFrom("https://shop/order?session=cs_test_1"))
    }

    @Test fun closingStripesPageChecksWhetherItWasPaid() = runTest {
        reset { if (it.url.encodedPath == "/api/shop/checkout") 200 to """{"url":"$checkoutUrl","id":"cs_test_9"}""" else 404 to """{"error":"not_found"}""" }
        val shop = store()
        val (bag, variant) = leoBag()
        shop.add(bag, variant)
        shop.checkout()
        assertEquals(ShopReturn.Cart, shop.stripeClosed())
        assertEquals("session=cs_test_9", hits("/api/shop/order").single().url.encodedQuery)

        reset { if (it.url.encodedPath == "/api/shop/checkout") 200 to """{"url":"$checkoutUrl","id":"cs_test_9"}""" else 200 to """{"number":"PV-1042","totalCents":6300}""" }
        shop.checkout()
        assertEquals(ShopReturn.Order("cs_test_9"), shop.stripeClosed())
        assertNull(shop.stripeClosed()) // nothing open any more
    }

    @Test fun waitsForTheOrderThenEmptiesTheCart() = runTest {
        val shop = store()
        val (bag, variant) = leoBag()
        shop.add(bag, variant)
        var asks = 0
        reset {
            asks += 1
            if (asks < 3) 404 to "{}" else 200 to """{"number":"PV-1042","totalCents":6300}"""
        }
        assertEquals(OrderConfirmation("PV-1042", 6300), shop.waitForOrder("cs_test_9", tries = 5, everyMs = 0))
        assertEquals(3, asks)
        assertTrue(shop.cart.isEmpty())

        reset { 404 to "{}" }
        shop.add(bag, variant)
        assertNull(shop.waitForOrder("cs_test_10", tries = 2, everyMs = 0))
        assertEquals(1, shop.cart.size) // not confirmed yet: kept
    }

    @Test fun emptiesTheCartOnlyOnceForAnOrder() = runTest {
        // The confirmation asks again each time the Shop tab comes back;
        // what was added after paying must stay (the iPhone's bug, #152).
        val shop = store()
        val (bag, variant) = leoBag()
        shop.add(bag, variant)
        reset { 200 to """{"number":"PV-1042","totalCents":6300}""" }
        shop.waitForOrder("cs_test_9", tries = 1, everyMs = 0)
        assertTrue(shop.cart.isEmpty())
        shop.add(bag, variant)
        shop.waitForOrder("cs_test_9", tries = 1, everyMs = 0)
        assertEquals(1, shop.cart.size)
        shop.waitForOrder("cs_test_10", tries = 1, everyMs = 0)
        assertTrue(shop.cart.isEmpty())
    }

    @Test fun signingInMergesThisPhonesCartIntoTheAccountsOnce() = runTest {
        var saved: String? = null
        reset {
            if (it.method == "PUT") { saved = it.body!!.utf8(); 200 to "{}" }
            else 200 to """{"lines":[{"sku":"PV-1","productId":"leo-bag","priceCents":5500,"quantity":2}]}"""
        }
        val prefs = MemoryPrefs()
        val shop = store(prefs = prefs)
        val (bag, variant) = leoBag()
        shop.add(bag, variant)
        shop.accessToken = { "token-a" }
        shop.adoptAccount("user-a")
        assertEquals(listOf(3), shop.cart.map { it.quantity })
        shop.lastSave?.join()
        assertEquals("Bearer token-a", hits("/api/shop/cart").first().headers["Authorization"])
        val lines = PvJson.parseToJsonElement(saved!!).jsonObject.getValue("lines").jsonArray
        assertEquals(3, lines.single().jsonObject.getValue("quantity").jsonPrimitive.int)

        // Later launches take the account's cart as it is.
        reset { 200 to """{"lines":[{"sku":"PV-1","productId":"leo-bag","priceCents":5500,"quantity":5}]}""" }
        val later = store(prefs = prefs).also { it.accessToken = { "token-a" } }
        later.adoptAccount("user-a")
        assertEquals(listOf(5), later.cart.map { it.quantity })
        assertTrue(hits("/api/shop/cart").all { it.method == "GET" })

        // Signed in, a change is saved to the account.
        reset { 200 to "{}" }
        later.remove("PV-1")
        later.lastSave?.join()
        assertEquals(listOf("PUT"), hits("/api/shop/cart").map { it.method })

        // Signing out empties the phone's cart; a guest's cart stays on the phone.
        later.handBackDevice()
        assertTrue(later.cart.isEmpty())
        later.accessToken = null
        later.add(bag, variant)
        later.lastSave?.join()
        assertEquals(1, hits("/api/shop/cart").size)
    }

    @Test fun keepsThePhonesCartWhenTheAccountCantBeReached() = runTest {
        reset { 503 to "{}" }
        val shop = store()
        val (bag, variant) = leoBag()
        shop.add(bag, variant)
        shop.accessToken = { "token-a" }
        shop.adoptAccount("user-a")
        assertEquals(1, shop.cart.size)
    }

    @Test fun myOrdersAsksAsTheSignedInPerson() = runTest {
        reset { if (it.url.encodedPath == "/api/shop/orders") 200 to """{"orders":$myOrdersJson}""" else 404 to "{}" }
        val orders = store(signedIn = true).myOrders()
        assertEquals(listOf("PV-1042", "PV-1043"), orders.map { it.number })
        assertEquals("Bearer token-a", hits("/api/shop/orders").single().headers["Authorization"])
    }

    @Test fun myOrdersNeverAsksWhenSignedOut() = runTest {
        reset { 200 to """{"orders":[]}""" }
        try {
            store().myOrders()
            fail("expected signed out")
        } catch (_: SignedOutException) {
        }
        assertTrue(requests.isEmpty())
    }
}
