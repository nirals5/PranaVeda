package com.pranaveda.app.shop

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import java.net.URI
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

// My orders on the You tab (KAN-57), from GET /api/shop/orders (KAN-54).
// Worded as on the website's (src/components/MyOrders.tsx) and the iPhone's.

/** What the buyer's own orders are called, as on the website (KAN-65). */
const val MY_ORDERS_TITLE = "My orders"

@Serializable(with = BuyerStatusSerializer::class)
enum class BuyerStatus(val wire: String, val label: String) {
    Paid("paid", "Being prepared"),
    Shipped("shipped", "Shipped"),
    Refunded("refunded", "Refunded"),
}

/** The store's own states (such as "needs attention") show as paid. */
object BuyerStatusSerializer : KSerializer<BuyerStatus> {
    override val descriptor = PrimitiveSerialDescriptor("BuyerStatus", PrimitiveKind.STRING)
    override fun serialize(encoder: Encoder, value: BuyerStatus) = encoder.encodeString(value.wire)
    override fun deserialize(decoder: Decoder): BuyerStatus {
        val wire = runCatching { decoder.decodeString() }.getOrNull()
        return BuyerStatus.entries.firstOrNull { it.wire == wire } ?: BuyerStatus.Paid
    }
}

@Serializable
data class MyOrderItem(val name: String, val option: String? = null, val priceCents: Int, val quantity: Int)

@Serializable
data class MyOrder(
    val number: String,
    val createdAt: String,
    val status: BuyerStatus = BuyerStatus.Paid,
    val totalCents: Int,
    val refundedCents: Int = 0,
    val items: List<MyOrderItem> = emptyList(),
    val carrier: String? = null,
    val trackingNumber: String? = null,
    val trackingUrl: String? = null,
    /** KAN-63: items came back and their refund isn't sent yet. */
    val returnInProgress: Boolean = false,
) {
    val itemLines: List<String> get() = items.map { "${it.name}${it.option?.let { o -> " ($o)" } ?: ""} × ${it.quantity}" }

    val trackingLine: String?
        get() = trackingNumber?.let { number -> carrier?.let { "Shipped with $it: $number" } ?: "Tracking: $number" }

    /** Only a web address opens, so a link can't start anything else. */
    val trackingLink: String?
        get() = trackingUrl?.takeIf { runCatching { URI(it).scheme == "https" }.getOrDefault(false) }

    val refundNote: String?
        get() = if (refundedCents > 0 && status != BuyerStatus.Refunded) "${Money.format(refundedCents)} refunded" else null

    val returnNote: String?
        get() = if (returnInProgress) "Return received — refund on its way" else null

    fun placedOn(locale: Locale = Locale.getDefault(), zone: ZoneId = ZoneId.systemDefault()): String {
        val instant = runCatching { Instant.parse(createdAt) }.getOrNull() ?: return ""
        return DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale).format(instant.atZone(zone))
    }
}

/** The paid order for a Stripe session. */
@Serializable
data class OrderConfirmation(val number: String, val totalCents: Int)
