package com.pranaveda.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import coil3.compose.SubcomposeAsyncImage
import com.pranaveda.app.model.AnswerOption
import com.pranaveda.app.model.BreathworkPattern
import com.pranaveda.app.model.ChatCard
import com.pranaveda.app.model.DoshaProfileCard
import com.pranaveda.app.model.Principle
import com.pranaveda.app.model.RecommendationResult
import com.pranaveda.app.model.YogaPose
import com.pranaveda.app.model.cautions
import com.pranaveda.app.practice.BookmarkButton
import com.pranaveda.app.practice.BreathworkPacerScreen
import com.pranaveda.app.practice.GuidedPracticeScreen
import com.pranaveda.app.ui.theme.Pv
import com.pranaveda.app.ui.theme.cardSurface
import kotlin.math.roundToInt

@Composable
fun CardView(card: ChatCard, onOption: (String) -> Unit) {
    when (card) {
        is ChatCard.Ritual -> RitualCard(card.result)
        is ChatCard.Breathwork -> BreathworkCard(card.note, card.pattern, principle = card.principle)
        is ChatCard.DoshaProfile -> DoshaCard(card.profile)
        is ChatCard.Options -> OptionsList(card.options, onOption)
        is ChatCard.Unsupported -> Unit
    }
}

/** Small uppercase monospace label, as on the web app's cards. */
@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier, heading: Boolean = false) {
    // A card's title is a heading, so TalkBack can jump between cards; metadata labels are not.
    Text(text.uppercase(), style = Pv.label, color = Pv.stone500, modifier = if (heading) modifier.semantics { heading() } else modifier)
}

private val italicSmall: TextStyle = Pv.bodySmall.copy(fontStyle = FontStyle.Italic)

/**
 * G13: how to adapt a practice for one of the user's conditions, in the
 * theme's warm accent. Shows nothing when there is no note.
 */
@Composable
fun CautionNote(text: String?, modifier: Modifier = Modifier, label: String? = null) {
    if (text == null) return
    val line = label?.let { "$it: $text" } ?: text
    Row(
        modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = "Caution. $line" },
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("⚠", style = Pv.bodySmall, color = Pv.terracotta)
        Text(line, style = Pv.bodySmall, color = Pv.terracotta)
    }
}

/** G12: the principle a card's practice rests on, from the Practice Library. The server adds it only when Amrita cited one that exists. */
@Composable
fun PrincipleNote(principle: Principle?, modifier: Modifier = Modifier) {
    if (principle == null) return
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("🌿", style = Pv.bodySmall, modifier = Modifier.clearAndSetSemantics {})
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append("Rooted in: ") }
                append(principle.statement)
            },
            style = Pv.bodySmall,
            color = Pv.stone700,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RitualCard(result: RecommendationResult) {
    var showingDetail by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().cardSurface(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SectionLabel("Ritual", Modifier.weight(1f))
            result.yogaPractice.durationMinutes?.let { SectionLabel("$it min") }
            BookmarkButton(result)
        }
        Text(result.yogaPractice.title, style = Pv.headingLarge, color = Pv.ink, modifier = Modifier.semantics { heading() })
        result.primaryEnergy?.let { Text(it, style = italicSmall, color = Pv.lavenderDeep) }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            items(result.yogaPractice.poses) { PoseThumbnail(it) }
        }
        result.breathwork?.let {
            Text("🌬  ${it.name} · ${it.rhythm}", style = Pv.bodySmall, color = Pv.stone700)
        }
        PrincipleNote(result.principle)
        result.cautions.forEach { (name, caution) -> CautionNote(caution, label = name) }
        Button(
            onClick = { showingDetail = true },
            colors = ButtonDefaults.buttonColors(containerColor = Pv.lavender, contentColor = Color.White),
        ) {
            Text("BEGIN PRACTICE", style = Pv.label)
        }
    }
    if (showingDetail) RitualSheet(result) { showingDetail = false }
}

/** The whole ritual in a sheet, with the way into its guided practice. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RitualSheet(result: RecommendationResult, onDismiss: () -> Unit) {
    var guiding by remember { mutableStateOf(false) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Pv.warmWhite,
    ) {
        RitualDetail(result, onBegin = { guiding = true })
    }
    if (guiding) GuidedPracticeScreen(result) { guiding = false }
}

@Composable
private fun PoseThumbnail(pose: YogaPose) {
    Column(Modifier.width(150.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        PoseImage(pose.imageUrl, Modifier.width(150.dp).height(100.dp).clip(RoundedCornerShape(12.dp)))
        Text(pose.nameEnglish, style = Pv.itemTitle, color = Pv.ink, maxLines = 2)
        pose.duration?.let { Text(it, style = Pv.caption, color = Pv.stone500) }
    }
}

/**
 * A pose picture, or a quiet placeholder while it loads or if it cannot. It
 * fills the size it is given and is cropped to it, so pictures of any shape
 * (Triangle's scene is 16:9) never spill out of their tile.
 */
@Composable
fun PoseImage(url: String?, modifier: Modifier = Modifier) {
    SubcomposeAsyncImage(
        model = url,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier = modifier,
        loading = { Box(Modifier.background(Pv.lavenderTint)) },
        error = {
            Box(Modifier.background(Pv.lavenderTint), contentAlignment = Alignment.Center) {
                Text("🪷", color = Pv.lavender)
            }
        },
    )
}

/**
 * Stops a list handing its sheet what is left of a scroll at either end, which
 * would drag or throw the sheet (KAN-91). The sheet's handle still drags.
 */
internal object KeepScrollInside : NestedScrollConnection {
    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset = available

    override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity = available
}

@Composable
private fun RitualDetail(result: RecommendationResult, onBegin: () -> Unit) {
    LazyColumn(
        // The full height, not part of it: a shorter sheet's place depends on its
        // top padding, which depends on its place, and it bounced without end (KAN-91).
        Modifier.nestedScroll(KeepScrollInside).fillMaxHeight(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(start = 16.dp, end = 16.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        item {
            Row(verticalAlignment = Alignment.Top) {
                Text(result.yogaPractice.title, style = Pv.display, color = Pv.ink, modifier = Modifier.weight(1f))
                BookmarkButton(result)
            }
        }
        item {
            Button(
                onClick = onBegin,
                enabled = result.yogaPractice.poses.isNotEmpty(),
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.buttonColors(containerColor = Pv.lavender, contentColor = Color.White),
            ) {
                Text("▶  BEGIN GUIDED PRACTICE", style = Pv.label, modifier = Modifier.padding(vertical = 6.dp))
            }
        }
        result.summary?.let { item { Text(it, style = Pv.body, color = Pv.stone700) } }
        itemsIndexed(result.yogaPractice.poses) { index, pose ->
            Column(Modifier.fillMaxWidth().cardSurface(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PoseImage(pose.imageUrl, Modifier.fillMaxWidth().height(200.dp).clip(RoundedCornerShape(14.dp)))
                SectionLabel("Posture ${index + 1}" + (pose.duration?.let { " · $it" } ?: ""))
                Text(pose.nameEnglish, style = Pv.heading, color = Pv.ink)
                pose.nameSanskrit?.let { Text(it, style = italicSmall, color = Pv.lavenderDeep) }
                CautionNote(pose.caution)
                pose.instructions?.let { Text(it, style = Pv.bodySmall, color = Pv.stone700) }
            }
        }
        result.breathwork?.let { item { BreathworkCard(null, it, result) } }
    }
}

@Composable
private fun BreathworkCard(note: String?, pattern: BreathworkPattern, result: RecommendationResult? = null, principle: Principle? = null) {
    var pacing by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().cardSurface(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionLabel("Breathwork")
        Text(pattern.name, style = Pv.heading, color = Pv.ink)
        pattern.sanskritName?.let { Text(it, style = italicSmall, color = Pv.lavenderDeep) }
        Text("${pattern.rhythm} · ${pattern.cycles} cycles", style = Pv.bodySmall, color = Pv.stone700)
        note?.let { Text(it, style = Pv.bodySmall, color = Pv.stone700) }
        PrincipleNote(principle)
        CautionNote(pattern.caution)
        Button(
            onClick = { pacing = true },
            colors = ButtonDefaults.buttonColors(containerColor = Pv.lavender, contentColor = Color.White),
        ) {
            Text("BEGIN BREATHWORK", style = Pv.label)
        }
    }
    // The ritual it belongs to, if any, is saved with the practice log.
    if (pacing) BreathworkPacerScreen(pattern, result) { pacing = false }
}

@Composable
private fun DoshaCard(profile: DoshaProfileCard) {
    Column(Modifier.fillMaxWidth().cardSurface(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SectionLabel("Your Prakriti")
        Text(listOfNotNull(profile.primary, profile.secondary).joinToString("–"), style = Pv.headingLarge, color = Pv.ink)
        DoshaBar("Vata", profile.balance.vata, Pv.lavender)
        DoshaBar("Pitta", profile.balance.pitta, Pv.terracotta)
        DoshaBar("Kapha", profile.balance.kapha, Pv.sage)
        profile.essence?.let { Text(it, style = Pv.bodySmall, color = Pv.stone700) }
    }
}

// Colour is never the only carrier of meaning: each bar is labelled.
@Composable
private fun DoshaBar(name: String, percent: Double, color: Color) {
    val whole = percent.roundToInt()
    Row(
        Modifier.clearAndSetSemantics { contentDescription = "$name $whole%" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(name, style = Pv.bodySmall, color = Pv.ink)
        Box(Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(4.dp)).background(Pv.stone200.copy(alpha = 0.4f))) {
            Box(
                Modifier.fillMaxWidth((percent / 100).toFloat().coerceIn(0f, 1f)).height(8.dp)
                    .clip(RoundedCornerShape(4.dp)).background(color.copy(alpha = 0.7f)),
            )
        }
        Text("$whole%", style = Pv.caption, color = Pv.ink)
    }
}

@Composable
private fun OptionsList(options: List<AnswerOption>, onPick: (String) -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        options.forEach { option ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(shape)
                    .background(Color.White.copy(alpha = 0.7f))
                    .border(1.dp, Pv.lavenderTint, shape)
                    .clickable { onPick(option.label) }
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                option.emoji?.let { Text(it, style = Pv.body) }
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(option.label, style = Pv.itemTitle, color = Pv.ink)
                    option.description?.let { Text(it, style = Pv.caption, color = Pv.stone500) }
                }
            }
        }
    }
}
