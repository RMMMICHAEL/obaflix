package com.nuvio.app.integration.obaflix

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val checkoutWhite = Color(0xFFF8F8F9)
private val checkoutMuted = Color(0xFFCBC8CB)
private val checkoutRed = Color(0xFFFF4053)
internal const val OBAFLIX_LAB_CORTES_CENTAVOS = 4700

internal data class ObaflixCheckoutAmounts(val base: Int, val extra: Int, val fee: Int) {
    val total: Int get() = base + extra + fee
}

internal fun obaflixCheckoutAmounts(plan: String, withCortes: Boolean): ObaflixCheckoutAmounts? {
    val base = when(plan) { "Mensal" -> 990; "Trimestral" -> OBAFLIX_PIX_QA_PLANO_CENTAVOS; "Anual" -> 5990; else -> return null }
    return ObaflixCheckoutAmounts(base, if (withCortes) OBAFLIX_LAB_CORTES_CENTAVOS else 0,
        if (plan == "Trimestral") OBAFLIX_PIX_QA_TAXA_CENTAVOS else 0)
}

@Composable
private fun CheckoutCrown(modifier: Modifier) {
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        val p = Path().apply {
            moveTo(0f, h * .25f); lineTo(w * .27f, h * .50f); lineTo(w * .50f, h * .06f)
            lineTo(w * .72f, h * .50f); lineTo(w, h * .25f); lineTo(w * .89f, h * .82f)
            lineTo(w * .11f, h * .82f); close()
        }
        drawPath(p, checkoutWhite)
        drawRect(checkoutWhite, Offset(w * .12f, h * .88f), Size(w * .76f, h * .08f))
    }
}

@Composable
internal fun ObaflixCheckoutPlanCard(plan: PremiumDraftPlan, showOffer: Boolean, onSwitchToQuarterly: () -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    Column(
        Modifier.fillMaxWidth().background(Brush.linearGradient(listOf(Color(0xFF48141A), Color(0xFF161216), Color(0xFF251317))), shape)
            .border(1.dp, Color(0xFF8E444B), shape).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            CheckoutCrown(Modifier.size(38.dp))
            Box(Modifier.width(1.dp).height(47.dp).background(Color(0xFF78575C)))
            Column(Modifier.weight(1f)) {
                Text("Premium Obaflix", color = checkoutWhite, fontWeight = FontWeight.ExtraBold, fontSize = 21.sp)
                Text(plan.name + " \u2022 " + plan.price, color = checkoutWhite, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text("Pagamento \u00fanico \u2022 sem renova\u00e7\u00e3o autom\u00e1tica", color = checkoutMuted, fontSize = 12.sp)
            }
        }
        if (showOffer && (plan.name == "Mensal" || plan.name == "Trimestral")) {
            Column(Modifier.fillMaxWidth().background(Color(0xFF511F25), RoundedCornerShape(11.dp)).padding(8.dp)) {
                Text("OFERTA EM DESTAQUE", color = checkoutWhite, fontWeight = FontWeight.ExtraBold, fontSize = 11.sp,
                    modifier = Modifier.background(Color(0xFFCD1029), RoundedCornerShape(7.dp)).padding(horizontal = 7.dp, vertical = 4.dp))
                Spacer(Modifier.height(4.dp))
                Text(if (plan.name == "Mensal") "Por R$ 15,00 a mais, leve 90 dias. Economize 16% sobre tr\u00eas compras de 30 dias."
                    else "Economize 16% em rela\u00e7\u00e3o ao mensal", color = Color(0xFFFFACB4), fontSize = 12.sp)
                if (plan.name == "Mensal") {
                    TextButton(
                        onClick = onSwitchToQuarterly,
                        modifier = Modifier.align(Alignment.End).heightIn(min = 48.dp),
                        colors = ButtonDefaults.textButtonColors(contentColor = checkoutWhite),
                    ) { Text("Alterar", fontWeight = FontWeight.Bold, fontSize = 13.sp) }
                }
            }
        }
    }
}

@Composable
internal fun ObaflixCheckoutBump(selected: Boolean, enabled: Boolean, onToggle: () -> Unit) {
    val shape = RoundedCornerShape(15.dp)
    Column(Modifier.fillMaxWidth().background(Brush.linearGradient(listOf(Color(0xFF50161D), Color(0xFF231216), Color(0xFF56151D))), shape)
        .border(1.5.dp, checkoutRed, shape).toggleable(value = selected, enabled = enabled, role = Role.Checkbox, onValueChange = { onToggle() })
        .padding(10.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text("OFERTA COMPLEMENTAR", color = checkoutWhite, fontSize = 11.sp, fontWeight = FontWeight.ExtraBold,
            modifier = Modifier.background(Color(0xFFC51128), RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 4.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Checkbox(checked = selected, onCheckedChange = null, enabled = enabled,
                colors = CheckboxDefaults.colors(checkedColor = Color(0xFFE21327), uncheckedColor = checkoutRed, checkmarkColor = checkoutWhite))
            Column(Modifier.weight(1f)) {
                Text("Adicionar Obaflix Cortes", color = checkoutWhite, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                Text("Recorte uma cena ou v\u00e1rias de uma vez. Para Windows.", color = checkoutMuted, fontSize = 12.sp)
            }
            Text(obaflixPixQaMoeda(OBAFLIX_LAB_CORTES_CENTAVOS), color = checkoutWhite, fontWeight = FontWeight.ExtraBold, fontSize = 15.sp)
        }
        if (!enabled) Text("O adicional ainda n\u00e3o est\u00e1 dispon\u00edvel no Pix real.", color = checkoutMuted, fontSize = 11.sp)
    }
}

@Composable
internal fun ObaflixCheckoutSummary(plan: PremiumDraftPlan, withCortes: Boolean, quote: ObaflixCheckoutAmounts? = null) {
    val amounts = quote ?: obaflixCheckoutAmounts(plan.name, withCortes) ?: return
    val shape = RoundedCornerShape(15.dp)
    Column(Modifier.fillMaxWidth().background(Color(0xFF171719), shape).border(1.dp, Color(0xFF494649), shape).padding(13.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Text("Resumo do pedido", color = checkoutWhite, fontWeight = FontWeight.Bold, fontSize = 16.sp)
        CheckoutAmountRow("Plano " + plan.name, amounts.base)
        if (amounts.extra != 0) CheckoutAmountRow("Obaflix Cortes", amounts.extra)
        if (amounts.fee != 0) CheckoutAmountRow("Taxa de pagamento", amounts.fee)
        HorizontalDivider(color = Color(0xFF615E61))
        CheckoutAmountRow("Total", amounts.total, total = true)
    }
}

@Composable
private fun CheckoutAmountRow(label: String, amount: Int, total: Boolean = false) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), color = checkoutWhite, fontWeight = if (total) FontWeight.Bold else FontWeight.Normal,
            fontSize = if (total) 17.sp else 13.sp)
        Text(obaflixPixQaMoeda(amount), color = if (total) checkoutRed else checkoutWhite,
            fontSize = if (total) 20.sp else 13.sp, fontWeight = if (total) FontWeight.ExtraBold else FontWeight.Medium)
    }
}

@Composable
internal fun ObaflixCheckoutFooter() {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
        Text("Compra segura", color = checkoutWhite, fontSize = 10.sp)
        Text("Acesso r\u00e1pido", color = checkoutWhite, fontSize = 10.sp)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon(Icons.Default.Lock, null, tint = checkoutRed, modifier = Modifier.size(14.dp))
            Text("Dados protegidos", color = checkoutWhite, fontSize = 10.sp)
        }
    }
}
