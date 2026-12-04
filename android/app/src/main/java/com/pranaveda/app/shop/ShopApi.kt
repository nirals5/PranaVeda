package com.pranaveda.app.shop

import com.pranaveda.app.config.AppConfig
import com.pranaveda.app.model.PvJson
import com.pranaveda.app.net.ApiClient
import com.pranaveda.app.net.HttpStatusException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/** What the server said when it wouldn't start a checkout. */
class CheckoutRefusal(val status: Int, val error: String?, val sku: String?) : Exception("Checkout refused: $status $error")

/** Stripe's page for these items, and its session, to look the order up. */
data class StartedCheckout(val url: String, val session: String)

/**
 * The shop's server calls (KAN-57). Checkout sends only SKUs and quantities:
 * the server prices everything and opens Stripe's page.
 */
class ShopApi(
    private val baseUrl: HttpUrl = AppConfig.apiBaseUrl,
    private val http: OkHttpClient = ApiClient.sharedHttp,
) {
    @Serializable private data class Lines(val lines: List<CartLine>)
    @Serializable private data class CheckoutLine(val sku: String, val quantity: Int)
    @Serializable private data class CheckoutBody(val client: String = "android", val lines: List<CheckoutLine>)
    @Serializable private data class Started(val url: String? = null, val id: String? = null)
    @Serializable private data class Refused(val error: String? = null, val sku: String? = null)
    @Serializable private data class Orders(val orders: List<MyOrder>)

    private class Reply(val status: Int, val body: String)

    private suspend fun send(path: String, bearer: String? = null, method: String = "GET", body: String? = null, query: Pair<String, String>? = null): Reply =
        withContext(Dispatchers.IO) {
            val url = baseUrl.resolve(path)!!.newBuilder().apply { query?.let { addQueryParameter(it.first, it.second) } }.build()
            val request = Request.Builder().url(url).apply {
                if (bearer != null) header("Authorization", "Bearer $bearer")
                when {
                    body != null -> method(method, body.toRequestBody(ApiClient.JSON))
                    else -> method(method, null)
                }
            }.build()
            http.newCall(request).execute().use { Reply(it.code, it.body.string()) }
        }

    suspend fun shop(): ShopCatalog {
        val reply = send("api/shop")
        if (reply.status != 200) throw HttpStatusException(reply.status)
        return PvJson.decodeFromString(ShopCatalog.serializer(), reply.body)
    }

    suspend fun cart(token: String): List<CartLine> {
        val reply = send("api/shop/cart", token)
        if (reply.status != 200) throw HttpStatusException(reply.status)
        return Cart.read(PvJson.parseToJsonElement(reply.body).let { (it as? kotlinx.serialization.json.JsonObject)?.get("lines")?.toString() })
    }

    suspend fun saveCart(lines: List<CartLine>, token: String) {
        val reply = send("api/shop/cart", token, "PUT", PvJson.encodeToString(Lines.serializer(), Lines(lines)))
        if (reply.status != 200) throw HttpStatusException(reply.status)
    }

    /** Stripe's page for these items. Throws [CheckoutRefusal] when the server says no. */
    suspend fun startCheckout(lines: List<CartLine>, token: String?): StartedCheckout {
        val body = CheckoutBody(lines = lines.map { CheckoutLine(it.sku, it.quantity) })
        val reply = send("api/shop/checkout", token, "POST", PvJson.encodeToString(CheckoutBody.serializer(), body))
        if (reply.status != 200) {
            val refused = runCatching { PvJson.decodeFromString(Refused.serializer(), reply.body) }.getOrNull()
            throw CheckoutRefusal(reply.status, refused?.error, refused?.sku)
        }
        val started = PvJson.decodeFromString(Started.serializer(), reply.body)
        val url = started.url?.toHttpUrlOrNull()
        val session = started.id
        // Only Stripe's own https page opens.
        if (url == null || !url.isHttps || session.isNullOrEmpty()) throw CheckoutRefusal(reply.status, "no_url", null)
        return StartedCheckout(url.toString(), session)
    }

    /** The paid order for a Stripe session, or null until the server has it. */
    suspend fun order(session: String): OrderConfirmation? {
        val reply = send("api/shop/order", query = "session" to session)
        if (reply.status == 404) return null
        if (reply.status != 200) throw HttpStatusException(reply.status)
        return PvJson.decodeFromString(OrderConfirmation.serializer(), reply.body)
    }

    suspend fun myOrders(token: String): List<MyOrder> {
        val reply = send("api/shop/orders", token)
        if (reply.status != 200) throw HttpStatusException(reply.status)
        return PvJson.decodeFromString(Orders.serializer(), reply.body).orders
    }
}
