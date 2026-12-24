package com.pranaveda.app.shop

import com.pranaveda.app.BuildConfig
import com.pranaveda.app.model.PvJson
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import java.text.NumberFormat
import java.util.Locale

// PranaVeda's shop in the Android app (KAN-57): what /api/shop sells, and the
// cart's rules, the same as the website's (src/lib/cart.ts and
// api/_lib/cartLines.ts) and the iPhone app's (ios/PranaVeda/Models/Shop.swift).
// Prices here are only shown: the server prices every checkout itself.

@Serializable(with = StockStateSerializer::class)
enum class StockState(val wire: String) { InStock("in"), Low("low"), Out("out") }

/** Anything the app doesn't know counts as sold out, never as for sale. */
object StockStateSerializer : KSerializer<StockState> {
    override val descriptor = PrimitiveSerialDescriptor("StockState", PrimitiveKind.STRING)
    override fun serialize(encoder: Encoder, value: StockState) = encoder.encodeString(value.wire)
    override fun deserialize(decoder: Decoder): StockState {
        val wire = runCatching { decoder.decodeString() }.getOrNull()
        return StockState.entries.firstOrNull { it.wire == wire } ?: StockState.Out
    }
}

/** [option]: the choice this photo shows ("Bottle Green"), null for every choice (KAN-73). */
@Serializable
data class ShopImage(val url: String, val alt: String = "", val option: String? = null)

@Serializable
data class ShopVariant(
    val sku: String,
    val option: String? = null,
    val priceCents: Int,
    val compareAtCents: Int? = null,
    val stock: StockState = StockState.Out,
)

@Serializable
data class ShopProduct(
    val id: String,
    val name: String,
    val category: String = "",
    val description: String? = null,
    val images: List<ShopImage> = emptyList(),
    val variants: List<ShopVariant> = emptyList(),
    val stock: StockState = StockState.Out,
) {
    /**
     * KAN-73, the same rules as the website (db/shop/photoChoice.ts): the chosen
     * option's own photos first, then the ones for every option; other
     * options' photos are left out. Nothing chosen, or a choice with no
     * photos of its own: every photo.
     */
    fun photosFor(option: String?): List<ShopImage> {
        if (option == null) return images
        val own = images.filter { it.option?.let { tag -> photoMatches(tag, option) } ?: false }
        if (own.isEmpty()) return images
        return own + images.filter { it.option == null }
    }

    companion object {
        /** KAN-77: the photo viewer moves through the photos in a loop, the same as the website. */
        fun step(index: Int, by: Int, count: Int): Int = if (count <= 0) 0 else ((index + by) % count + count) % count

        /** KAN-77: where the photo viewer is, "3 of 8". */
        fun photoCounter(index: Int, count: Int): String = "${index + 1} of $count"

        /**
         * KAN-86: the photo viewer's zoom after a touch moves, from normal size
         * to four times. Null with fewer than two fingers: that touch is a
         * swipe between photos.
         */
        fun pinchZoom(zoom: Float, fingers: Int, scale: Float): Float? = if (fingers < 2) null else (zoom * scale).coerceIn(1f, 4f)

        /** The whole option ("Bottle Green") or one part of it ("Red" in "S / Red"), ignoring case and spaces. */
        fun photoMatches(tag: String, option: String): Boolean {
            fun norm(s: String) = s.trim().split(Regex("\\s+")).joinToString(" ").lowercase()
            val t = norm(tag)
            return norm(option) == t || option.split("/").any { norm(it) == t }
        }
    }
}

@Serializable
data class ShopCategory(val id: String, val name: String)

@Serializable
data class ShopCatalog(val categories: List<ShopCategory> = emptyList(), val products: List<ShopProduct> = emptyList()) {
    /** The tab shows once something is for sale; until then the app looks as it did (the store goes live with KAN-41). */
    val isOpen: Boolean get() = products.isNotEmpty()
}

/** The shop's policies (KAN-55): plain pages on the website, like the privacy policy. */
object ShopPolicies {
    const val TERMS_OF_SALE = "${BuildConfig.PV_API_BASE_URL}/terms-of-sale"
    const val SHIPPING_RETURNS = "${BuildConfig.PV_API_BASE_URL}/shipping-returns"
}

object Money {
    /** "$55", "$25.50", "$1,234", as the website shows prices. */
    fun format(cents: Int): String {
        val format = NumberFormat.getNumberInstance(Locale.US).apply {
            minimumFractionDigits = if (cents % 100 == 0) 0 else 2
            maximumFractionDigits = 2
        }
        return "$" + format.format(cents / 100.0)
    }
}

@Serializable
data class CartLine(
    val sku: String,
    val productId: String,
    /** The price when it was added, to notice a change. */
    val priceCents: Int,
    val quantity: Int,
)

enum class LineProblem { PriceChanged, SoldOut, Gone }

data class CheckedLine(
    val sku: String,
    val productId: String,
    val name: String,
    val option: String?,
    val photo: ShopImage?,
    val priceCents: Int,
    val quantity: Int,
    val problem: LineProblem?,
    val priceWasCents: Int? = null,
)

data class CartCheck(val lines: List<CheckedLine>, val subtotalCents: Int, val canCheckout: Boolean)

object Cart {
    const val MAX_QUANTITY = 10
    const val MAX_LINES = 50

    private fun clamp(n: Int) = n.coerceIn(1, MAX_QUANTITY)

    fun add(cart: List<CartLine>, item: CartLine): List<CartLine> {
        if (cart.any { it.sku == item.sku }) return cart.map { if (it.sku == item.sku) it.copy(quantity = clamp(it.quantity + 1)) else it }
        if (cart.size >= MAX_LINES) return cart
        return cart + item.copy(quantity = 1)
    }

    fun setQuantity(cart: List<CartLine>, sku: String, quantity: Int): List<CartLine> =
        cart.map { if (it.sku == sku) it.copy(quantity = clamp(quantity)) else it }

    fun remove(cart: List<CartLine>, sku: String): List<CartLine> = cart.filter { it.sku != sku }

    fun subtotal(cart: List<CartLine>): Int = cart.sumOf { it.priceCents * it.quantity }
    fun count(cart: List<CartLine>): Int = cart.sumOf { it.quantity }

    /** Lines with the same SKU become one, quantities added and capped. */
    fun join(lines: List<CartLine>): List<CartLine> {
        val out = mutableListOf<CartLine>()
        for (line in lines) {
            val i = out.indexOfFirst { it.sku == line.sku }
            if (i >= 0) out[i] = out[i].copy(quantity = minOf(MAX_QUANTITY, out[i].quantity + line.quantity)) else out += line
        }
        return out
    }

    /** A cart saved on the phone. Anything unreadable is dropped, never a crash. */
    fun read(saved: String?): List<CartLine> {
        if (saved == null) return emptyList()
        val raw = runCatching { PvJson.parseToJsonElement(saved).jsonArray }.getOrNull() ?: return emptyList()
        val lines = raw.mapNotNull { value ->
            val v = value as? JsonObject ?: return@mapNotNull null
            fun text(key: String) = runCatching { v[key]?.jsonPrimitive?.takeIf { it.isString }?.contentOrNull }.getOrNull()
            fun number(key: String) = runCatching { v[key]?.jsonPrimitive?.takeIf { !it.isString }?.intOrNull }.getOrNull()
            val sku = text("sku")?.takeIf { it.isNotEmpty() && it.length <= 64 } ?: return@mapNotNull null
            val productId = text("productId")?.takeIf { it.isNotEmpty() && it.length <= 128 } ?: return@mapNotNull null
            val price = number("priceCents")?.takeIf { it >= 0 } ?: return@mapNotNull null
            val quantity = number("quantity")?.takeIf { it >= 1 } ?: return@mapNotNull null
            CartLine(sku, productId, price, minOf(quantity, MAX_QUANTITY))
        }
        return join(lines).take(MAX_LINES)
    }

    /** Signing in on a phone with its own cart: both carts, same items added. */
    fun merge(device: List<CartLine>, account: List<CartLine>): List<CartLine> = join(device + account).take(MAX_LINES)

    /** The cart against what the shop sells now: today's price (noting a change), and whether each item can still be bought. */
    fun check(cart: List<CartLine>, shop: ShopCatalog): CartCheck {
        val lines = cart.map { line ->
            val product = shop.products.firstOrNull { p -> p.variants.any { it.sku == line.sku } }
            val variant = product?.variants?.firstOrNull { it.sku == line.sku }
            if (product == null || variant == null) {
                CheckedLine(line.sku, line.productId, "No longer available", null, null, line.priceCents, line.quantity, LineProblem.Gone)
            } else {
                val problem = when {
                    variant.stock == StockState.Out -> LineProblem.SoldOut
                    variant.priceCents != line.priceCents -> LineProblem.PriceChanged
                    else -> null
                }
                CheckedLine(
                    line.sku, line.productId, product.name, variant.option, product.photosFor(variant.option).firstOrNull(),
                    variant.priceCents, line.quantity, problem,
                    priceWasCents = if (problem == LineProblem.PriceChanged) line.priceCents else null,
                )
            }
        }
        val buyable = lines.filter { it.problem != LineProblem.Gone && it.problem != LineProblem.SoldOut }
        return CartCheck(lines, buyable.sumOf { it.priceCents * it.quantity }, lines.isNotEmpty() && buyable.size == lines.size)
    }
}
