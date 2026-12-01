package com.pranaveda.app.ui.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import com.pranaveda.app.BuildConfig
import com.pranaveda.app.ui.theme.Pv
import com.pranaveda.app.ui.theme.cardSurface
import com.pranaveda.app.usage.UsageStore

/** On by default; off means nothing is recorded or sent. Worded as on the website. */
@Composable
fun UsageCard(usage: UsageStore) {
    Column(Modifier.fillMaxWidth().cardSurface(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().toggleable(value = usage.isOn, role = Role.Switch, onValueChange = usage::switch),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Share anonymous usage counts", style = Pv.body, color = Pv.ink, modifier = Modifier.weight(1f))
            Switch(checked = usage.isOn, onCheckedChange = null, colors = SwitchDefaults.colors(checkedTrackColor = Pv.lavender))
        }
        Text(
            buildAnnotatedString {
                append("Counts of when PranaVeda is opened, a message is sent, or a practice starts and finishes, so we can see what helps. Never what you say or practise, and never tied to your account. ")
                withLink(LinkAnnotation.Url("${BuildConfig.PV_API_BASE_URL}/privacy", TextLinkStyles(SpanStyle(color = Pv.lavenderDeep, textDecoration = TextDecoration.Underline)))) { append("Privacy") }
            },
            style = Pv.bodySmall,
            color = Pv.stone700,
        )
    }
}
