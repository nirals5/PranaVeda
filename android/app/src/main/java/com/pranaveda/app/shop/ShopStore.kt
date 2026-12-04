package com.pranaveda.app.shop

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.pranaveda.app.model.PvJson
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import java.net.URI

/** Where the app goes when Stripe's page is done. */
sealed interface ShopReturn {
    /** Paid: confirm this Stripe session's order. */
    data class Order(val session: String) : ShopReturn
    /** Cancelled, or not paid: back to the cart. */
    data object Cart : ShopReturn
    /** Just the Shop tab. */
    data object Shop : ShopReturn
}

sealed interface CheckoutResult {
    /** Open Stripe's page. */
    data class Open(val url: String) : CheckoutResult
    /** Why it couldn't start, for the person. */
    data class Refused(val why: String) : CheckoutResult
}

class SignedOutException : Exception("Signed out")

/**
 * The Shop tab's state (KAN-57): the products, the cart (kept on the phone,
 * and on the account while signed in, as the website does), checkout through
 * Stripe's page in a Custom Tab, and My orders. The same as the iPhone app's
 * (ios/PranaVeda/Models/ShopStore.swift).
 */
class ShopStore(
    private val api: ShopApi,
    private val prefs: SharedPreferences,
    private val scope: CoroutineScope,
) {
    var shop by mutableStateOf<ShopCatalog?>(null)
        private set
    var loadError by mutableStateOf<String?>(null)
        private set
    var cart by mutableStateOf(Cart.read(prefs.getString(CART_KEY, null)))
        private set

    /** The Stripe session whose page is open, if any. */
    @Volatile var checkoutSession: String? = null
        private set

    /** The latest save of the cart to the account, for tests to wait on. */
    var lastSave: Job? = null
        private set

    /** A valid access token while signed in (AuthStore.validAccessToken). */
    @Volatile var accessToken: (suspend () -> String?)? = null

    /** The account this phone's cart belongs to. Signing in merges the phone's cart into the account's once; afterwards the account's cart is the cart. */
    private var owner: String? = prefs.getString(OWNER_KEY, null)

    /** Orders whose cart has been emptied: the confirmation asks again each time the Shop tab comes back, and what's added after paying must stay. */
    private val emptiedFor = mutableSetOf<String>()

    val isOpen: Boolean get() = shop?.isOpen ?: false
    val count: Int get() = Cart.count(cart)
    val check: CartCheck? get() = shop?.let { Cart.check(cart, it) }

    suspend fun load() {
        try {
            shop = api.shop()
            loadError = null
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            loadError = "The shop could not be loaded. Please try again shortly."
        }
    }

    // ---------------------------------------------------------------- The cart

    fun add(product: ShopProduct, variant: ShopVariant) =
        commit(Cart.add(cart, CartLine(variant.sku, product.id, variant.priceCents, 1)))

    fun setQuantity(sku: String, quantity: Int) = commit(Cart.setQuantity(cart, sku, quantity))
    fun remove(sku: String) = commit(Cart.remove(cart, sku))

    /** Takes today's prices for items whose price changed, as the website's cart does when it's opened. */
    fun acceptPrices() {
        val check = check ?: return
        val changed = check.lines.filter { it.problem == LineProblem.PriceChanged }.associateBy { it.sku }
        if (changed.isEmpty()) return
        commit(cart.map { line -> changed[line.sku]?.let { line.copy(priceCents = it.priceCents) } ?: line })
    }

    private fun commit(next: List<CartLine>, save: Boolean = true) {
        cart = next
        prefs.edit().putString(CART_KEY, PvJson.encodeToString(ListSerializer(CartLine.serializer()), next)).apply()
        if (save) saveToAccount()
    }

    private fun saveToAccount() {
        val token = accessToken
        if (owner == null || token == null) return
        val lines = cart
        val previous = lastSave
        lastSave = scope.launch {
            previous?.join() // in order, so the last change wins
            val bearer = token() ?: return@launch
            runCatching { api.saveCart(lines, bearer) }
        }
    }

    /** Signed in: the account's cart, merged with this phone's the first time. If the account can't be reached, the phone's cart stays and this is tried again next launch. */
    suspend fun adoptAccount(userId: String) {
        val bearer = accessToken?.invoke() ?: return
        val account = try {
            api.cart(bearer)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return
        }
        val mine = owner == userId
        val device = if (owner != null && !mine) emptyList() else cart
        owner = userId
        prefs.edit().putString(OWNER_KEY, userId).apply()
        commit(if (mine) account else Cart.merge(device, account), save = !mine)
    }

    /** Signed out: this phone's cart was the account's, so it goes. */
    fun handBackDevice() {
        if (owner == null) return
        owner = null
        prefs.edit().remove(OWNER_KEY).apply()
        commit(emptyList(), save = false)
    }

    // ---------------------------------------------------------------- Checkout

    suspend fun checkout(): CheckoutResult {
        val token = accessToken?.invoke()
        return try {
            val started = api.startCheckout(cart, token)
            checkoutSession = started.session
            CheckoutResult.Open(started.url)
        } catch (e: CancellationException) {
            throw e
        } catch (refusal: CheckoutRefusal) {
            checkoutSession = null
            CheckoutResult.Refused(message(refusal))
        } catch (_: Exception) {
            checkoutSession = null
            CheckoutResult.Refused("Checkout couldn’t start. Check your connection and try again.")
        }
    }

    // ------------------------------------------------- What the Shop tab shows

    /** Stripe's page, waiting to be opened in a Custom Tab. */
    var stripePage by mutableStateOf<String?>(null)
    var showingCart by mutableStateOf(false)
    /** The Stripe session whose order the confirmation is waiting for. */
    var confirming by mutableStateOf<String?>(null)
    var checkoutProblem by mutableStateOf<String?>(null)
        private set
    var startingCheckout by mutableStateOf(false)
        private set

    /** Checkout from the cart: Stripe's page, or why not. */
    suspend fun startCheckout() {
        if (startingCheckout) return
        startingCheckout = true
        try {
            checkoutProblem = null
            when (val result = checkout()) {
                is CheckoutResult.Open -> stripePage = result.url
                is CheckoutResult.Refused -> {
                    checkoutProblem = result.why
                    load() // shows which item sold out
                }
            }
        } finally {
            startingCheckout = false
        }
    }

    /** Back from Stripe, through a pranaveda://shop link or its tab closing. */
    fun arrive(where: ShopReturn) {
        checkoutSession = null
        stripePage = null
        when (where) {
            is ShopReturn.Order -> {
                showingCart = false
                confirming = where.session
            }
            ShopReturn.Cart -> {
                confirming = null
                showingCart = true
            }
            ShopReturn.Shop -> Unit
        }
    }

    /** Stripe's tab was closed without coming back through the app: paid or not, from the server. */
    suspend fun stripeClosed(): ShopReturn? {
        val session = checkoutSession ?: return null
        checkoutSession = null
        val order = runCatching { api.order(session) }.getOrNull()
        return if (order == null) ShopReturn.Cart else ShopReturn.Order(session)
    }

    /**
     * The order exists once Stripe has told the server, usually within
     * seconds, so this asks until it does. Confirmed, the cart is emptied,
     * once per order (the server has already emptied the account's).
     */
    suspend fun waitForOrder(session: String, tries: Int = 15, everyMs: Long = 2_000): OrderConfirmation? {
        val attempts = maxOf(1, tries)
        for (attempt in 1..attempts) {
            val order = try {
                api.order(session)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            if (order != null) {
                if (emptiedFor.add(session)) commit(emptyList(), save = false)
                return order
            }
            if (attempt < attempts) delay(everyMs)
        }
        return null
    }

    // --------------------------------------------------------------- My orders

    suspend fun myOrders(): List<MyOrder> {
        val token = accessToken?.invoke() ?: throw SignedOutException()
        return api.myOrders(token)
    }

    companion object {
        const val CART_KEY = "pranaveda_cart"
        const val OWNER_KEY = "pranaveda_cart_owner"

        fun message(refusal: CheckoutRefusal): String = when {
            refusal.status == 409 && refusal.error == "out_of_stock" -> "Something in your cart has just sold out. Your cart shows which."
            refusal.status == 409 -> "Something in your cart is no longer sold. Your cart shows which."
            refusal.status == 400 -> "Your cart couldn’t be read. Remove an item and add it again."
            else -> "Checkout is unavailable right now. Please try again in a moment."
        }

        private val SESSION = Regex("^cs_[A-Za-z0-9_]{1,200}$")

        /** pranaveda://shop/order?session=…, pranaveda://shop/cart, pranaveda://shop. */
        fun returnFrom(link: String): ShopReturn? {
            val uri = runCatching { URI(link) }.getOrNull() ?: return null
            if (uri.scheme != "pranaveda" || uri.host != "shop") return null
            return when (uri.path.orEmpty().trim('/').substringBefore('/')) {
                "order" -> {
                    val session = uri.rawQuery.orEmpty().split('&')
                        .firstOrNull { it.startsWith("session=") }?.removePrefix("session=").orEmpty()
                    if (SESSION.matches(session)) ShopReturn.Order(session) else ShopReturn.Cart
                }
                "cart" -> ShopReturn.Cart
                else -> ShopReturn.Shop
            }
        }
    }
}
