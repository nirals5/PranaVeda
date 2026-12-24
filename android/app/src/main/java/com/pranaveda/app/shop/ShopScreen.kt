package com.pranaveda.app.shop

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import coil3.compose.SubcomposeAsyncImage
import com.pranaveda.app.R
import com.pranaveda.app.config.AppConfig
import com.pranaveda.app.ui.theme.Pv
import com.pranaveda.app.ui.theme.cardSurface
import kotlinx.coroutines.launch

// The Shop tab (KAN-57): the same products and cart as the website's, paid on
// Stripe's own page in a Custom Tab (so Google Pay works, and physical goods
// need no Play Billing). Like the iPhone app's (ios/.../Features/Shop/).

private fun stockText(stock: StockState): String? = when (stock) {
    StockState.InStock -> null
    StockState.Low -> "Only a few left"
    StockState.Out -> "Sold out"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ShopScreen(shop: ShopStore, signedIn: Boolean) {
    var selected by remember { mutableStateOf<ShopProduct?>(null) }
    var showingOrders by remember { mutableStateOf(false) }
    BackHandler(enabled = showingOrders || shop.showingCart || selected != null) {
        when {
            showingOrders -> showingOrders = false
            shop.showingCart -> shop.showingCart = false
            else -> selected = null
        }
    }
    if (showingOrders) {
        MyOrdersScreen(shop) { showingOrders = false }
        return
    }
    val title = when {
        shop.showingCart -> "Your cart"
        selected != null -> selected!!.name
        else -> "Shop"
    }
    Scaffold(
        containerColor = Color.Transparent,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = { Text(title, style = Pv.heading, color = Pv.ink, maxLines = 1) },
                navigationIcon = {
                    if (shop.showingCart || selected != null) {
                        IconButton(onClick = { if (shop.showingCart) shop.showingCart = false else selected = null }) {
                            Icon(painterResource(R.drawable.ic_chevron_left), contentDescription = "Back", tint = Pv.ink)
                        }
                    }
                },
                actions = {
                    if (!shop.showingCart) {
                        val count = shop.count
                        IconButton(
                            onClick = { shop.showingCart = true },
                            modifier = Modifier.semantics { contentDescription = if (count == 0) "Cart, empty" else "Cart, $count item${if (count == 1) "" else "s"}" },
                        ) {
                            Box {
                                Icon(painterResource(R.drawable.ic_bag), contentDescription = null, tint = Pv.ink)
                                if (count > 0) {
                                    Text(
                                        "$count",
                                        style = Pv.caption,
                                        color = Color.White,
                                        modifier = Modifier.align(Alignment.TopEnd).padding(start = 14.dp)
                                            .background(Pv.lavenderDeep, CircleShape).padding(horizontal = 5.dp),
                                    )
                                }
                            }
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
            )
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            when {
                shop.showingCart -> CartScreen(shop)
                selected != null -> ProductScreen(shop, selected!!) { shop.showingCart = true }
                else -> ProductGrid(shop, signedIn, onOpen = { selected = it }, onOrders = { showingOrders = true })
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProductGrid(shop: ShopStore, signedIn: Boolean, onOpen: (ShopProduct) -> Unit, onOrders: () -> Unit) {
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    val catalog = shop.shop
    when {
        catalog != null -> PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; shop.load(); refreshing = false } },
        ) {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(160.dp),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                shop.confirming?.let { session ->
                    item(span = { GridItemSpan(maxLineSpan) }) { OrderConfirmationCard(shop, session, signedIn, onOrders) }
                }
                items(catalog.products, key = { it.id }) { product -> ProductTile(product) { onOpen(product) } }
                item(span = { GridItemSpan(maxLineSpan) }) { ShopPolicyLinks(Modifier.fillMaxWidth()) }
            }
        }
        shop.loadError != null -> Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(shop.loadError!!, style = Pv.body, color = Pv.stone700)
            TextButton(onClick = { scope.launch { shop.load() } }) { Text("Try again") }
        }
        else -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Pv.lavender) }
    }
}

/** A product photo, cropped to its frame, or a quiet tint while it loads or if it cannot. */
@Composable
private fun ProductPhoto(image: ShopImage?, modifier: Modifier) {
    val address = AppConfig.resolve(image?.url)
    Box(modifier.clip(RoundedCornerShape(12.dp)).background(Pv.lavenderTint)) {
        if (address != null) {
            SubcomposeAsyncImage(
                model = address,
                contentDescription = image?.alt,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}

@Composable
private fun ProductTile(product: ShopProduct, onClick: () -> Unit) {
    val from = product.variants.minByOrNull { it.priceCents }
    Column(
        Modifier.fillMaxWidth().clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        ProductPhoto(product.images.firstOrNull(), Modifier.fillMaxWidth().aspectRatio(1f))
        // KAN-77: room for two lines of name and one of stock on every tile, so they line up.
        Text(product.name, style = Pv.itemTitle, color = Pv.ink, maxLines = 2, minLines = 2, overflow = TextOverflow.Ellipsis)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            from?.let { Text(Money.format(it.priceCents), style = Pv.bodySmall, color = Pv.ink) }
            from?.compareAtCents?.takeIf { it > from.priceCents }?.let {
                Text(Money.format(it), style = Pv.caption, color = Pv.stone500, textDecoration = TextDecoration.LineThrough)
            }
        }
        Text(stockText(product.stock) ?: "", style = Pv.caption, color = if (product.stock == StockState.Out) Pv.terracotta else Pv.stone500)
    }
}

/** The round close button on the photo viewer: white with a shadow, so it shows on light and dark photos. */
@Composable
private fun RoundButton(icon: Int, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(44.dp)
            .shadow(5.dp, CircleShape)
            .clip(CircleShape)
            .background(Color.White)
            .clickable(onClickLabel = label, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Icon(painterResource(icon), contentDescription = null, tint = Pv.ink, modifier = Modifier.size(22.dp)) }
}

/**
 * KAN-77: a tapped photo, large, over a dark background. Swipe between
 * photos, pinch to zoom (back to normal size on letting go, as on the
 * iPhone), and close with the round button or back.
 */
@Composable
private fun PhotoViewer(photos: List<ShopImage>, start: Int, onClose: () -> Unit) {
    val pager = rememberPagerState(initialPage = start) { photos.size }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.92f))) {
            HorizontalPager(pager, Modifier.fillMaxSize().padding(vertical = 64.dp, horizontal = 8.dp).clip(RoundedCornerShape(24.dp))) { page ->
                var zoom by remember { mutableFloatStateOf(1f) }
                // Follows the fingers exactly; eases back once they let go.
                val shownZoom by animateFloatAsState(zoom, if (zoom == 1f) spring() else snap(), label = "photo zoom")
                val photo = photos[page]
                SubcomposeAsyncImage(
                    model = AppConfig.resolve(photo.url),
                    contentDescription = photo.alt,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxSize()
                        // KAN-86: takes only two-finger touches, so the pager gets the swipes.
                        .pointerInput(page) {
                            awaitEachGesture {
                                awaitFirstDown(requireUnconsumed = false)
                                do {
                                    val event = awaitPointerEvent()
                                    val pinched = ShopProduct.pinchZoom(zoom, event.changes.count { it.pressed }, event.calculateZoom())
                                    if (pinched != null) event.changes.forEach { it.consume() }
                                    zoom = pinched ?: 1f
                                } while (event.changes.any { it.pressed })
                            }
                        }
                        .graphicsLayer { scaleX = shownZoom; scaleY = shownZoom },
                )
            }
            RoundButton(R.drawable.ic_close, "Close photo", onClose, Modifier.align(Alignment.TopEnd).padding(16.dp))
            if (photos.size > 1) {
                Text(
                    ShopProduct.photoCounter(pager.currentPage, photos.size),
                    style = Pv.bodySmall,
                    color = Pv.ink,
                    modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 18.dp).clip(CircleShape).background(Color.White).padding(horizontal = 14.dp, vertical = 6.dp),
                )
            }
        }
    }
}

@Composable
private fun ProductScreen(shop: ShopStore, product: ShopProduct, onViewCart: () -> Unit) {
    var sku by remember(product.id) { mutableStateOf(product.variants.firstOrNull { it.stock != StockState.Out }?.sku ?: product.variants.firstOrNull()?.sku) }
    var added by remember(product.id) { mutableStateOf(false) }
    val variant = product.variants.firstOrNull { it.sku == sku }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // KAN-73: the photos follow the chosen color. KAN-77: swipe through
        // them, and tap one to see it large.
        val photos = product.photosFor(variant?.option)
        var viewing by remember(product.id) { mutableStateOf<Int?>(null) }
        if (photos.size > 1) {
            val pager = rememberPagerState { photos.size }
            LaunchedEffect(variant?.option) { pager.scrollToPage(0) }
            HorizontalPager(pager, Modifier.fillMaxWidth().aspectRatio(1f)) { page ->
                ProductPhoto(photos[page], Modifier.fillMaxSize().clickable(onClickLabel = "Show the photo large") { viewing = page })
            }
            Text(ShopProduct.photoCounter(pager.currentPage, photos.size), style = Pv.caption, color = Pv.stone500, modifier = Modifier.align(Alignment.CenterHorizontally))
        } else {
            ProductPhoto(photos.firstOrNull(), Modifier.fillMaxWidth().aspectRatio(1f).clickable(enabled = photos.isNotEmpty(), onClickLabel = "Show the photo large") { viewing = 0 })
        }
        viewing?.let { PhotoViewer(photos, it) { viewing = null } }
        Column(Modifier.fillMaxWidth().cardSurface(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(product.name, style = Pv.headingLarge, color = Pv.ink, modifier = Modifier.semantics { heading() })
            variant?.let { v ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(Money.format(v.priceCents), style = Pv.body, color = Pv.ink)
                    v.compareAtCents?.takeIf { it > v.priceCents }?.let {
                        Text(Money.format(it), style = Pv.bodySmall, color = Pv.stone500, textDecoration = TextDecoration.LineThrough)
                    }
                }
                stockText(v.stock)?.let { Text(it, style = Pv.bodySmall, color = if (v.stock == StockState.Out) Pv.terracotta else Pv.stone500) }
            }
            if (product.variants.size > 1 || product.variants.firstOrNull()?.option != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    product.variants.forEach { option ->
                        FilterChip(
                            selected = option.sku == sku,
                            onClick = { sku = option.sku; added = false },
                            label = { Text(option.option ?: "One size", style = Pv.bodySmall) },
                            enabled = option.stock != StockState.Out,
                            colors = FilterChipDefaults.filterChipColors(selectedContainerColor = Pv.lavenderTint, selectedLabelColor = Pv.lavenderDeep),
                        )
                    }
                }
            }
            Button(
                onClick = { variant?.let { shop.add(product, it); added = true } },
                enabled = variant != null && variant.stock != StockState.Out,
                colors = ButtonDefaults.buttonColors(containerColor = Pv.lavender),
                modifier = Modifier.fillMaxWidth(),
            ) { Text(if (added) "Added to your cart" else "Add to cart", style = Pv.body) }
            if (added) TextButton(onClick = onViewCart) { Text("View cart", style = Pv.bodySmall) }
            product.description?.let { Text(it, style = Pv.body, color = Pv.stone700) }
        }
    }
}

@Composable
private fun CartScreen(shop: ShopStore) {
    val scope = rememberCoroutineScope()
    // Today's prices are taken when the cart opens, as on the website; what changed is said once.
    var changed by remember { mutableStateOf<List<CheckedLine>>(emptyList()) }
    LaunchedEffect(Unit) {
        if (shop.shop == null) shop.load()
        changed = shop.check?.lines?.filter { it.problem == LineProblem.PriceChanged }.orEmpty()
        shop.acceptPrices()
    }
    val check = shop.check
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (shop.cart.isEmpty()) {
            Text("Your cart is empty.", style = Pv.body, color = Pv.stone700)
            ShopPolicyLinks()
            return@Column
        }
        changed.forEach { line ->
            Text(
                "${line.name}: the price is now ${Money.format(line.priceCents)} (was ${Money.format(line.priceWasCents ?: line.priceCents)}).",
                style = Pv.bodySmall,
                color = Pv.terracotta,
            )
        }
        check?.lines?.forEach { line -> CartLineRow(shop, line) }
        check?.let {
            Column(Modifier.fillMaxWidth().cardSurface(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth()) {
                    Text("Subtotal", style = Pv.body, color = Pv.ink, modifier = Modifier.weight(1f))
                    Text(Money.format(it.subtotalCents), style = Pv.body, color = Pv.ink)
                }
                Text("Shipping and any tax are added on the next page.", style = Pv.caption, color = Pv.stone500)
                shop.checkoutProblem?.let { problem -> Text(problem, style = Pv.bodySmall, color = Pv.terracotta) }
                Button(
                    onClick = { scope.launch { shop.startCheckout() } },
                    enabled = it.canCheckout && !shop.startingCheckout,
                    colors = ButtonDefaults.buttonColors(containerColor = Pv.lavender),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(if (shop.startingCheckout) "Opening checkout…" else "Checkout", style = Pv.body) }
                if (!it.canCheckout) Text("Remove what’s sold out or no longer sold to check out.", style = Pv.caption, color = Pv.stone500)
            }
        }
        ShopPolicyLinks()
    }
}

/** Terms of sale · Shipping & returns (KAN-55), opened in the browser. */
@Composable
private fun ShopPolicyLinks(modifier: Modifier = Modifier) {
    val style = TextLinkStyles(SpanStyle(color = Pv.lavenderDeep, textDecoration = TextDecoration.Underline))
    Text(
        buildAnnotatedString {
            withLink(LinkAnnotation.Url(ShopPolicies.TERMS_OF_SALE, style)) { append("Terms of sale") }
            append("  ·  ")
            withLink(LinkAnnotation.Url(ShopPolicies.SHIPPING_RETURNS, style)) { append("Shipping & returns") }
        },
        style = Pv.caption,
        color = Pv.stone500,
        textAlign = TextAlign.Center,
        modifier = modifier,
    )
}

@Composable
private fun CartLineRow(shop: ShopStore, line: CheckedLine) {
    Row(Modifier.fillMaxWidth().cardSurface(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        ProductPhoto(line.photo, Modifier.size(72.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(line.option?.let { "${line.name} ($it)" } ?: line.name, style = Pv.itemTitle, color = Pv.ink)
            Text(Money.format(line.priceCents), style = Pv.bodySmall, color = Pv.stone700)
            when (line.problem) {
                LineProblem.SoldOut -> Text("Sold out", style = Pv.caption, color = Pv.terracotta)
                LineProblem.Gone -> Text("No longer sold", style = Pv.caption, color = Pv.terracotta)
                else -> Unit
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { shop.setQuantity(line.sku, line.quantity - 1) }, enabled = line.quantity > 1) { Text("−") }
                Text("${line.quantity}", style = Pv.body, color = Pv.ink, modifier = Modifier.semantics { contentDescription = "Quantity ${line.quantity}" })
                TextButton(onClick = { shop.setQuantity(line.sku, line.quantity + 1) }, enabled = line.quantity < Cart.MAX_QUANTITY) { Text("+") }
                Spacer(Modifier.weight(1f))
                TextButton(onClick = { shop.remove(line.sku) }) { Text("Remove", color = Pv.terracotta) }
            }
        }
    }
}

/** After paying: the order's number once Stripe has told the server. */
@Composable
private fun OrderConfirmationCard(shop: ShopStore, session: String, signedIn: Boolean, onOrders: () -> Unit) {
    var order by remember(session) { mutableStateOf<OrderConfirmation?>(null) }
    var gaveUp by remember(session) { mutableStateOf(false) }
    LaunchedEffect(session) {
        order = shop.waitForOrder(session)
        if (order == null) gaveUp = true
    }
    Column(Modifier.fillMaxWidth().cardSurface(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val confirmed = order
        when {
            confirmed != null -> {
                Text("Thank you. Your order ${confirmed.number} is confirmed.", style = Pv.heading, color = Pv.ink)
                Text("Total ${Money.format(confirmed.totalCents)}. Keep the order number for any questions about it.", style = Pv.bodySmall, color = Pv.stone700)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (signedIn) TextButton(onClick = onOrders) { Text("See your orders") }
                    TextButton(onClick = { shop.confirming = null }) { Text("Close") }
                }
            }
            gaveUp -> Text(
                "Your payment went through, and your order is still being recorded. Pull down to check again in a minute.",
                style = Pv.bodySmall,
                color = Pv.stone700,
            )
            else -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(color = Pv.lavender, modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                Text("Confirming your payment…", style = Pv.bodySmall, color = Pv.stone700)
            }
        }
    }
}

/** My orders (KAN-57): a signed-in buyer's shop orders, as on the website's Profile screen. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MyOrdersScreen(shop: ShopStore, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    var orders by remember { mutableStateOf<List<MyOrder>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableStateOf(0) }
    LaunchedEffect(attempt) {
        failed = false
        runCatching { shop.myOrders() }.onSuccess { orders = it }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it; failed = orders == null }
    }
    Scaffold(
        containerColor = Color.Transparent,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = { Text(MY_ORDERS_TITLE, style = Pv.heading, color = Pv.ink) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(painterResource(R.drawable.ic_chevron_left), contentDescription = "Back", tint = Pv.ink) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
            )
        },
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            val list = orders
            when {
                list != null && list.isEmpty() -> Text("No orders yet.", style = Pv.body, color = Pv.stone700)
                list != null -> list.forEach { OrderRow(it) }
                failed -> {
                    Text("Your orders couldn’t be loaded.", style = Pv.body, color = Pv.stone700)
                    TextButton(onClick = { attempt += 1 }) { Text("Try again") }
                }
                else -> CircularProgressIndicator(color = Pv.lavender)
            }
        }
    }
}

@Composable
private fun OrderRow(order: MyOrder) {
    val context = LocalContext.current
    val (ink, fill) = when (order.status) {
        BuyerStatus.Shipped -> Color(0xFF4F6B52) to Color(0xFFE3EDE4)
        BuyerStatus.Refunded -> Pv.stone500 to Color(0xFFF0EEEB)
        BuyerStatus.Paid -> Pv.lavenderDeep to Pv.lavenderTint
    }
    Column(Modifier.fillMaxWidth().cardSurface(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(order.number, style = Pv.itemTitle, color = Pv.ink)
            Text(order.placedOn(), style = Pv.caption, color = Pv.stone500, modifier = Modifier.weight(1f))
            Text(order.status.label.uppercase(), style = Pv.label, color = ink, modifier = Modifier.background(fill, CircleShape).padding(horizontal = 8.dp, vertical = 2.dp))
        }
        order.itemLines.forEach { Text(it, style = Pv.bodySmall, color = Pv.stone700) }
        Text("Total ${Money.format(order.totalCents)}", style = Pv.bodySmall, color = Pv.ink)
        order.trackingLine?.let { line ->
            val link = order.trackingLink
            if (link != null) {
                Text(line, style = Pv.caption, color = Pv.lavenderDeep, modifier = Modifier.clickable {
                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) }
                })
            } else {
                Text(line, style = Pv.caption, color = Pv.stone700)
            }
        }
        order.refundNote?.let { Text(it, style = Pv.caption, color = Pv.terracotta) }
        order.returnNote?.let { Text(it, style = Pv.caption, color = Pv.terracotta) }
    }
}

/** The row on the You tab that opens My orders. */
@Composable
fun MyOrdersRow(onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().cardSurface().clickable(onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(painterResource(R.drawable.ic_bag), contentDescription = null, tint = Pv.ink)
        Text(MY_ORDERS_TITLE, style = Pv.body, color = Pv.ink, modifier = Modifier.weight(1f))
        Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = null, tint = Pv.stone500)
    }
}
