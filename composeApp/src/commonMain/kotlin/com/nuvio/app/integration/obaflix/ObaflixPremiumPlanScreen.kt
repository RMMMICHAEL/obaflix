package com.nuvio.app.integration.obaflix

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.OndemandVideo
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.nuvio.app.core.ui.NuvioToastController

private val planRed = Color(0xFFF13840)
private val planAccent = Color(0xFFDD2732)
private val planDivider = Color.White.copy(alpha = 0.23f)

@Composable
internal fun ObaflixPremiumPlanScreen(
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    pixLabEmail: String? = null,
    enablePixLab: Boolean = false,
    directSession: ObaflixStoredSession? = null,
) {
    var selected by remember { mutableIntStateOf(1) }
    var checkoutOpen by remember { mutableStateOf(false) }
    val quotes by ObaflixDirectPix.quotes.collectAsState()
    val adsRequired by ObaflixRights.adsRequired.collectAsState()
    val eligibility by ObaflixAdEligibility.flow.collectAsState()
    val selectedPix = DirectPixPlan.fromLabel(premiumDraftPlans[selected].name)
    val directAvailable = directSession == null ||
        (adsRequired != false && eligibility != ObaflixAdEligibility.State.INELIGIBLE &&
            selectedPix != null && quotes[selectedPix] != null && ObaflixDirectPix.quoteFor(directSession, selectedPix) != null)
    val directLoading = directSession != null && selectedPix != null && selectedPix !in quotes
    val canSwitchToQuarterly = directSession == null ||
        (quotes[DirectPixPlan.QUARTER] != null && ObaflixDirectPix.quoteFor(directSession, DirectPixPlan.QUARTER) != null)
    if ((enablePixLab || directSession != null) && checkoutOpen) {
        ObaflixPixLabPreview(
            modifier = modifier,
            plan = premiumDraftPlans[selected],
            email = pixLabEmail,
            directSession = directSession,
            directAvailable = directAvailable,
            canSwitchToQuarterly = canSwitchToQuarterly,
            onSwitchToQuarterly = {
                val quarterly = premiumDraftPlans.indexOfFirst { it.name == "Trimestral" }
                if (quarterly >= 0) selected = quarterly
            },
            onBack = { checkoutOpen = false },
        )
        return
    }
    val labels = listOf("30 dias de acesso", "90 dias de acesso", "12 meses de acesso")
    Box(
        modifier = modifier.fillMaxSize().background(
            Brush.verticalGradient(listOf(Color(0xFF101013), Color(0xFF09090B), Color(0xFF0E0A0C)))
        ).safeDrawingPadding(),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier.widthIn(max = 460.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.fillMaxWidth().height(48.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                IconButton(onClick = onClose) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, "Voltar", tint = Color.White, modifier = Modifier.size(24.dp))
                }
                IconButton(onClick = onClose) {
                    Icon(Icons.Outlined.Close, "Fechar", tint = Color.White, modifier = Modifier.size(26.dp))
                }
            }
            Spacer(Modifier.height(2.dp))
            CrownIcon(Modifier.size(49.dp))
            Spacer(Modifier.height(6.dp))
            Text("Premium Obaflix", color = Color.White, fontSize = 29.sp, fontWeight = FontWeight.ExtraBold, textAlign = TextAlign.Center)
            Spacer(Modifier.height(6.dp))
            Text("Mais filmes, séries e conteúdo, sem anúncios.", color = Color.White,
                textAlign = TextAlign.Center, fontSize = 14.sp, lineHeight = 18.sp)
            Spacer(Modifier.height(16.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                PlanBenefit(Icons.Outlined.Block, "Sem\nanúncios", Modifier.weight(1f))
                PlanRule(40)
                PlanBenefit(Icons.Outlined.OndemandVideo, "Mais\nfluidez", Modifier.weight(1f))
                PlanRule(40)
                PlanBenefit(Icons.Outlined.Devices, "Assista em\ntodos os dispositivos", Modifier.weight(1.26f))
            }
            Spacer(Modifier.height(20.dp))
            premiumDraftPlans.forEachIndexed { index, plan ->
                if (index != 0) Spacer(Modifier.height(if (index == 1) 9.dp else 14.dp))
                PlanTile(plan, labels[index], index, selected == index) { selected = index }
            }
            Spacer(Modifier.height(23.dp))
            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(if (directAvailable) Color(0xFF57080E) else Color(0xFF29292D))
                .padding(bottom = 4.dp)) {
                Button(
                    enabled = directAvailable,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp),
                    shape = RoundedCornerShape(22.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Color.Transparent, contentColor = Color.White),
                    contentPadding = PaddingValues(0.dp),
                    onClick = {
                        when {
                            directSession != null -> if (ObaflixDirectPix.quoteFor(directSession, selectedPix) != null) checkoutOpen = true
                            enablePixLab -> checkoutOpen = true
                            else -> NuvioToastController.show("Prévia dos planos. Nenhuma cobrança será feita.")
                        }
                    },
                ) {
                    Row(
                        Modifier.fillMaxWidth().then(
                            if (directAvailable) Modifier.background(Brush.linearGradient(listOf(Color(0xFFEF383E), Color(0xFFAB081A))))
                            else Modifier
                        )
                            .heightIn(min = 54.dp).padding(horizontal = 12.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center,
                    ) {
                        Text(if (directAvailable) "Continuar para o pagamento" else "Plano indisponível", fontWeight = FontWeight.ExtraBold,
                            fontSize = 17.sp, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                        Icon(Icons.AutoMirrored.Filled.ArrowForward, null, modifier = Modifier.size(24.dp))
                    }
                }
            }
            if (!directAvailable) {
                Spacer(Modifier.height(8.dp))
                Text(
                    if (directLoading) "Consultando a disponibilidade deste plano…"
                    else "Pix indisponível para este plano no momento. Tente mais tarde.",
                    color = Color(0xFFE3E3E4),
                    textAlign = TextAlign.Center,
                    fontSize = 13.sp,
                )
            }
            Spacer(Modifier.height(23.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                PlanTrust(Icons.Outlined.VerifiedUser, "Compra segura", Modifier.weight(1f))
                PlanRule(22)
                PlanTrust(Icons.Outlined.Sync, "Cancele\nquando quiser", Modifier.weight(1.1f))
                PlanRule(22)
                PlanTrust(Icons.Outlined.Lock, "Seus dados\nprotegidos", Modifier.weight(1f))
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun PlanTile(plan: PremiumDraftPlan, period: String, index: Int, selected: Boolean, select: () -> Unit) {
    val isFeatured = index == 1
    val shape = RoundedCornerShape(15.dp)
    Box(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().padding(top = if (isFeatured) 10.dp else 0.dp).clip(shape)
                .background(Brush.horizontalGradient(if (isFeatured) {
                    listOf(Color(0xFF450F13), Color(0xFF29080A), Color(0xFF410F13))
                } else {
                    listOf(Color(0xFF171719), Color(0xFF131315))
                }))
                .border(if (isFeatured || selected) 1.8.dp else 1.dp, if (isFeatured || selected) planRed else Color(0xFF3C3C3E), shape)
                .selectable(selected = selected, onClick = select, role = Role.RadioButton)
                .heightIn(min = if (isFeatured) 84.dp else if (index == 2) 72.dp else 63.dp)
                .padding(start = 16.dp, end = 14.dp, top = if (isFeatured) 13.dp else 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(21.dp).border(1.8.dp, if (selected) planRed else Color(0xFF6E6E70), CircleShape),
                contentAlignment = Alignment.Center) {
                if (selected) Box(Modifier.size(12.dp).clip(CircleShape).background(Color.White))
            }
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(plan.name, color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.ExtraBold)
                Text(period, color = Color(0xFFE3E3E4), fontSize = 11.sp, lineHeight = 14.sp)
            }
            Spacer(Modifier.width(3.dp))
            Column(horizontalAlignment = Alignment.End) {
                Text(plan.price, color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.ExtraBold)
                if (index != 0) {
                    Spacer(Modifier.height(4.dp))
                    PlanPill(if (isFeatured) "ECONOMIZE 16%" else "Economize 50%", isFeatured)
                }
            }
        }
        if (isFeatured) {
            Row(Modifier.padding(start = 22.dp).clip(RoundedCornerShape(18.dp))
                .background(Brush.horizontalGradient(listOf(Color(0xFFE54044), Color(0xFF922128))))
                .padding(horizontal = 12.dp, vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                CrownIcon(Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("OFERTA EM DESTAQUE", color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun PlanPill(text: String, featured: Boolean) {
    val shape = CircleShape
    Box(Modifier.clip(shape).background(Brush.horizontalGradient(listOf(
        if (featured) Color(0xFFD93E45) else Color(0xFFA33940), Color(0xFF9D3037)
    ))).padding(horizontal = 9.dp, vertical = 3.dp)) {
        Text(text, color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

@Composable
private fun PlanBenefit(icon: ImageVector, label: String, modifier: Modifier) {
    Column(modifier.padding(horizontal = 2.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(icon, null, modifier = Modifier.size(31.dp), tint = planAccent)
        Spacer(Modifier.height(4.dp))
        Text(label, color = Color.White, textAlign = TextAlign.Center, fontSize = 11.sp, lineHeight = 13.sp)
    }
}

@Composable
private fun PlanTrust(icon: ImageVector, label: String, modifier: Modifier) {
    Row(modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = planAccent, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(4.dp))
        Text(label, color = Color.White, fontSize = 9.sp, lineHeight = 11.sp)
    }
}

@Composable
private fun PlanRule(height: Int) {
    Box(Modifier.height(height.dp).width(1.dp).background(planDivider))
}
