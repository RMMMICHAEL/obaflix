package com.nuvio.app.integration.obaflix

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState

@Composable
private fun observePremiumEntry(fromAdChoice: Boolean = false): PremiumEntry {
    val adsRequired by ObaflixRights.adsRequired.collectAsState()
    val eligibility by ObaflixAdEligibility.flow.collectAsState()
    return premiumEntry(ObaflixPremium.channel, adsRequired, eligibility, ObaflixPremium.demoMode, fromAdChoice)
}

@Composable
internal fun ObaflixRemoveAdsCta(fromAdChoice: Boolean = false, onCheckout: () -> Unit = {}) {
    if (observePremiumEntry(fromAdChoice) == PremiumEntry.HIDDEN) return
    OutlinedButton(onClick = {
        if (ObaflixPremium.open(fromAdChoice) == PremiumEntry.CHECKOUT) onCheckout()
    }) { Text("Remover anúncios", color = if (fromAdChoice) Color.White else Color.Unspecified) }
}

/** The single reusable "SEJA PREMIUM" banner (Home, Search, Library). Draws nothing, and takes no space, when not offered. */
@Composable
internal fun ObaflixPremiumCta(modifier: Modifier = Modifier, horizontalPadding: androidx.compose.ui.unit.Dp = 16.dp) {
    val entry = observePremiumEntry()
    if (entry == PremiumEntry.HIDDEN) return
    val shape = RoundedCornerShape(22.dp)
    Box(modifier = modifier.fillMaxWidth().padding(horizontal = horizontalPadding, vertical = 8.dp)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 64.dp)
                .clip(shape)
                .background(Brush.horizontalGradient(listOf(Color(0xFFC62828), Color(0xFF4A0B0B))))
                .background(Brush.radialGradient(listOf(Color.White.copy(alpha = 0.14f), Color.Transparent), center = Offset(80f, 0f), radius = 420f))
                .clickable { ObaflixPremium.open() }
                .padding(horizontal = 18.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CrownIcon(Modifier.size(30.dp))
            Spacer(Modifier.width(14.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text("SEJA PREMIUM", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp, maxLines = 1)
                Text(if (entry == PremiumEntry.PREVIEW) "Conheça os planos" else "Remova os anúncios", color = Color.White.copy(alpha = 0.88f), fontSize = 13.sp, maxLines = 1)
            }
            Text("›", color = Color.White, fontSize = 30.sp)
        }
    }
}

@Composable
internal fun CrownIcon(modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        val crown = Path().apply {
            moveTo(w * 0.08f, h * 0.78f)
            lineTo(w * 0.04f, h * 0.28f)
            lineTo(w * 0.30f, h * 0.52f)
            lineTo(w * 0.50f, h * 0.16f)
            lineTo(w * 0.70f, h * 0.52f)
            lineTo(w * 0.96f, h * 0.28f)
            lineTo(w * 0.92f, h * 0.78f)
            close()
        }
        drawPath(crown, Color.White)
        drawRect(Color.White, topLeft = Offset(w * 0.08f, h * 0.84f), size = androidx.compose.ui.geometry.Size(w * 0.84f, h * 0.10f))
    }
}

@Composable
internal fun ObaflixPremiumHost(modifier: Modifier = Modifier) {
    val session = ObaflixSession.current
    if (session != null && ObaflixPremium.channel != PremiumChannel.UNAVAILABLE) {
        val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
        if (lifecycle.isAtLeast(Lifecycle.State.STARTED)) {
            LaunchedEffect(session) { ObaflixRights.ensureLoaded() }
        }
    }
    val page by ObaflixPremium.page.collectAsState()
    if (page == PremiumEntry.HIDDEN) return
    val channel = ObaflixPremium.channel
    if (session == null || channel == PremiumChannel.UNAVAILABLE) {
        LaunchedEffect(Unit) { ObaflixPremium.close() }
        return
    }
    when (page) {
        PremiumEntry.CHECKOUT -> if (channel == PremiumChannel.DIRECT && !ObaflixPremium.demoMode) {
            LaunchedEffect(session) { ObaflixDirectPix.refresh(session) }
            androidx.compose.runtime.key(session.userId) {
                ObaflixPremiumPlanScreen(
                    onClose = ObaflixPremium::close,
                    modifier = modifier,
                    pixLabEmail = session.email,
                    directSession = session,
                )
            }
        } else {
            LaunchedEffect(Unit) { ObaflixPremium.close() }
        }
        PremiumEntry.PREVIEW -> if (observePremiumEntry(fromAdChoice = true) == PremiumEntry.PREVIEW) {
            ObaflixPremiumPlanScreen(
                onClose = ObaflixPremium::close,
                modifier = modifier,
                pixLabEmail = session.email,
                enablePixLab = channel == PremiumChannel.LAB_PREVIEW,
            )
        } else {
            LaunchedEffect(Unit) { ObaflixPremium.close() }
        }
        PremiumEntry.HIDDEN -> Unit
    }
}
