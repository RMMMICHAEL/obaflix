package com.nuvio.app.integration.obaflix

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.AccountBox
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Phone
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Brush
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay

internal const val obaflixPixLabCode = "OBAFLIX LAB - PIX SIMULADO - NAO PAGAR"

// Version 3-M fixture encodes only obaflixPixLabCode (plain text, not a Pix payload).
private val labQr = listOf(
    "11111110000100011011101111111",
    "10000010000110000100101000001",
    "10111010110100101110101011101",
    "10111010111000001001001011101",
    "10111010101001110001101011101",
    "10000010100011111111001000001",
    "11111110101010101010101111111",
    "00000000100011010100100000000",
    "10111110011010110111001111100",
    "01111000111100011011000010001",
    "01000111011100000001111100001",
    "10001001101100101010000101111",
    "11001110011110001101101110110",
    "00110001101101110001001101111",
    "00000110111011111101101101111",
    "00111100011111010001110000101",
    "10100111101000110001001100010",
    "11010100010010011010101010101",
    "10111110000010000011101001110",
    "10000001100000101010001110110",
    "10101011011000001010111111100",
    "00000000101101110110100010110",
    "11111110011101111101101011100",
    "10000010101011010111100011001",
    "10111010100100110000111110010",
    "10111010111000011010110000000",
    "10111010111110000010100110110",
    "10000010000101101001001111011",
    "11111110100011101011100101110",
)

internal data class ObaflixPixLabBank(val name: String, val icon: ImageBitmap?, val open: () -> Boolean)

@Composable
internal expect fun obaflixPixLabInstalledBanks(): List<ObaflixPixLabBank>

internal fun obaflixPixLabValidName(value: String): Boolean =
    value.trim().split(Regex("\\s+")).let { parts ->
        parts.size >= 2 && parts.all { p -> p.any(Char::isLetter) && p.all { it.isLetter() || it == '-' || it == '\'' } }
    }

internal fun obaflixPixLabValidContact(name: String, cpf: String, phone: String): Boolean =
    obaflixPixLabValidName(name) && cpf.length == 11 && cpf.all(Char::isDigit) && phone.length in 10..11 && phone.all(Char::isDigit)

internal fun obaflixPixCpfValid(cpf: String): Boolean {
    if (cpf.length != 11 || cpf.any { it !in '0'..'9' } || cpf.all { it == cpf.first() }) return false
    fun check(count: Int) = (cpf.take(count).mapIndexed { i, c -> (c - '0') * (count + 1 - i) }.sum() * 10 % 11) % 10
    return check(9) == cpf[9] - '0' && check(10) == cpf[10] - '0'
}

internal fun obaflixPixPhoneValid(phone: String): Boolean =
    phone.length in 10..11 && phone.all { it in '0'..'9' } &&
        (phone.take(2).toIntOrNull() ?: 0) in 11..99 && phone[2] != '0'

internal fun obaflixPixMaskedField(phone: Boolean): VisualTransformation = VisualTransformation { text ->
    val raw = text.text
    val out = StringBuilder()
    val forward = IntArray(raw.length + 1)
    val reverse = mutableListOf(0)
    fun emit(c: Char, offset: Int) { out.append(c); reverse.add(offset) }
    if (phone && raw.isNotEmpty()) { emit('(', 0); forward[0] = 1 }
    raw.forEachIndexed { i, c ->
        emit(c, i + 1)
        val n = i + 1
        when {
            phone && n == 2 -> { emit(')', n); emit(' ', n) }
            phone && n == (if (raw.length == 11) 7 else 6) -> if (n < raw.length) emit('-', n)
            !phone && n in listOf(3, 6) -> emit('.', n)
            !phone && n == 9 -> emit('-', n)
        }
        forward[n] = out.length
    }
    TransformedText(AnnotatedString(out.toString()), object : OffsetMapping {
        override fun originalToTransformed(offset: Int) = forward[offset.coerceIn(0, raw.length)]
        override fun transformedToOriginal(offset: Int) = reverse[offset.coerceIn(0, out.length)]
    })
}

@Composable
internal fun ObaflixPixLabPreview(
    plan: PremiumDraftPlan, email: String?, directSession: ObaflixStoredSession? = null,
    canSwitchToQuarterly: Boolean = true, onSwitchToQuarterly: () -> Unit, onBack: () -> Unit,
    modifier: Modifier = Modifier, directAvailable: Boolean = true,
) {
    // Payer data stays in memory until one explicit request to a private QA server, or offline simulation.
    var name by remember { mutableStateOf("") }
    var cpf by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var showCode by remember { mutableStateOf(false) }
    var requestStarted by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf<ObaflixPixQaPayload?>(null) }
    var pendingImage by remember { mutableStateOf<ImageBitmap?>(null) }
    val directMode = directSession != null
    var directOrderId by remember { mutableStateOf<String?>(null) }
    var directPaid by remember { mutableStateOf(false) }
    val pixPlan = DirectPixPlan.fromLabel(plan.name)
    val directQuote = ObaflixDirectPix.quoteFor(directSession, pixPlan)
    val canDirectPurchase = directMode && directAvailable && directQuote != null
    val candidate = if (directMode) null else obaflixPixQaPlatform()
    val qa = candidate?.takeIf { plan.name == "Trimestral" && !email.isNullOrBlank() }
    val cpfError = (qa != null || directMode) && cpf.length == 11 && !obaflixPixCpfValid(cpf)
    val phoneError = (qa != null || directMode) && phone.length >= 10 && !obaflixPixPhoneValid(phone)
    val validContact = obaflixPixLabValidContact(name, cpf, phone) &&
        ((qa == null && !directMode) || (obaflixPixCpfValid(cpf) && obaflixPixPhoneValid(phone)))
    val scope = rememberCoroutineScope()
    var chooseBank by remember { mutableStateOf(false) }
    LaunchedEffect(directSession, directOrderId) {
        val owner = directSession ?: return@LaunchedEffect
        val order = directOrderId ?: return@LaunchedEffect
        repeat(45) {
            delay(4_000)
            val confirmed = try { ObaflixDirectPix.confirmed(owner, order) }
                catch (e: CancellationException) { throw e } catch (_: Exception) { false }
            if (confirmed) { directPaid = true; return@LaunchedEffect }
        }
    }
    var feedback by remember { mutableStateOf("") }
    val clipboard = LocalClipboardManager.current
    val banks = if (showCode) obaflixPixLabInstalledBanks() else emptyList()
    val red = Color(0xFFD62936)
    val white = Color(0xFFF8F8F9)
    val muted = Color(0xFFB9B9C0)
    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = white, unfocusedTextColor = white,
        focusedBorderColor = red, unfocusedBorderColor = Color(0xFF56565D),
        focusedLabelColor = white, unfocusedLabelColor = muted, cursorColor = white,
        focusedContainerColor = Color(0xFF151517), unfocusedContainerColor = Color(0xFF151517),
    )
    fun copyCode() {
        clipboard.setText(AnnotatedString(pending?.code ?: obaflixPixLabCode)); feedback = if (directMode) "Código Pix copiado." else "Código de teste copiado."
    }
    Box(modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0xFF101013), Color(0xFF080809)))).safeDrawingPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 460.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(13.dp),
        ) {
            IconButton(onClick = { if (showCode) { showCode = false; feedback = "" } else onBack() }) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, "Voltar", tint = white)
            }
            Text("Pagamento por Pix", color = white, fontWeight = FontWeight.ExtraBold, fontSize = 28.sp)
            ObaflixCheckoutPlanCard(
                plan,
                showOffer = !showCode && canSwitchToQuarterly && !(directMode && requestStarted),
                onSwitchToQuarterly = onSwitchToQuarterly,
            )
            if (!showCode && directMode && !canDirectPurchase && pending == null) {
                Text("Pix indisponível para este plano no momento. Volte à tela de planos.", color = muted)
                if (feedback.isNotBlank()) Text(feedback, color = muted)
            } else if (!showCode) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Icon(Icons.Default.Email, null, tint = red, modifier = Modifier.size(21.dp))
                    Text("E-mail da conta: ${email ?: "conta de teste"}", color = white, fontWeight = FontWeight.Medium)
                }
                if (!directMode) {
                    Text(if (qa == null) "Simulação • sem cobrança. Use dados fictícios." else "Teste Cakto • não pague o código.", color = Color(0xFFFFA0A5), fontSize = 12.sp)
                }
                OutlinedTextField(name, { name = it.take(120) }, Modifier.fillMaxWidth(), label = { Text("Nome completo") }, singleLine = true, colors = fieldColors,
                    shape = RoundedCornerShape(10.dp), leadingIcon = { Icon(Icons.Default.Person, null, tint = muted) })
                OutlinedTextField(cpf, { cpf = it.filter { c -> c in '0'..'9' }.take(11) }, Modifier.fillMaxWidth(), label = { Text("CPF") }, singleLine = true,
                    visualTransformation = obaflixPixMaskedField(phone = false), isError = cpfError,
                    shape = RoundedCornerShape(10.dp), leadingIcon = { Icon(Icons.Default.AccountBox, null, tint = muted) },
                    supportingText = { Text(if (cpfError) "CPF inválido. Confira os dígitos." else "11 dígitos", color = muted) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), colors = fieldColors)
                OutlinedTextField(phone, { value ->
                    val d = value.filter { c -> c in '0'..'9' }
                    phone = (if (d.length in 12..13 && d.startsWith("55")) d.drop(2) else d).take(11)
                }, Modifier.fillMaxWidth(), label = { Text("Telefone com DDD") }, singleLine = true,
                    visualTransformation = obaflixPixMaskedField(phone = true), isError = phoneError,
                    shape = RoundedCornerShape(10.dp), leadingIcon = { Icon(Icons.Default.Phone, null, tint = muted) },
                    supportingText = { Text(if (phoneError) "Confira o DDD e o número." else "DDD + número, sem +55", color = muted) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), colors = fieldColors)
                if (qa == null && !directMode) TextButton(onClick = { name = "Pessoa de Teste"; cpf = "00000000000"; phone = "11900000000" }) {
                    Text("Preencher dados de teste", color = muted)
                }
                if (!directMode || directQuote != null) ObaflixCheckoutSummary(plan, false, directQuote)
                Button(
                    onClick = {
                        if (pending != null) showCode = true
                        else if (qa == null && !directMode) { showCode = true; name = ""; cpf = ""; phone = "" }
                        else if (!requestStarted && (!directMode || canDirectPurchase)) {
                            requestStarted = true
                            busy = true
                            val fields = Triple(name.trim(), cpf, phone)
                            name = ""; cpf = ""; phone = ""
                            scope.launch {
                                var order: DirectPixPending? = null
                                val response = try {
                                    if (directSession != null && pixPlan != null) {
                                        order = ObaflixDirectPix.create(directSession, fields.first, fields.second, fields.third, pixPlan, directQuote)
                                        order?.let { ObaflixPixQaPayload(it.code, it.png) }
                                    } else if (qa != null) {
                                        obaflixPixQaGerar(qa, email.orEmpty(), fields.first, fields.second, fields.third)
                                    } else null
                                }
                                catch (_: TimeoutCancellationException) { null }
                                catch (e: CancellationException) { throw e }
                                catch (_: Exception) { null }
                                val picture = response?.let { if (directMode) obaflixDecodePixPng(it.png) else qa?.decodePng?.invoke(it.png) }
                                directOrderId = order?.orderId
                                if (response != null && picture != null) {
                                    pending = response; pendingImage = picture; showCode = true
                                } else feedback = "Não foi possível confirmar a geração. Não tente novamente; fale com quem está acompanhando o teste."
                                busy = false
                            }
                        }
                    },
                    enabled = !busy && (!directMode || canDirectPurchase) && (pending != null || (!requestStarted && validContact)),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp)
                        .clip(RoundedCornerShape(22.dp)).background(Color(0xFF57080E)).padding(bottom = 4.dp),
                    shape = RoundedCornerShape(22.dp),
                    contentPadding = PaddingValues(0.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Color.Transparent, contentColor = white),
                ) {
                    Box(
                        Modifier.fillMaxWidth().heightIn(min = 54.dp).clip(RoundedCornerShape(22.dp))
                            .background(Brush.linearGradient(listOf(Color(0xFFEF383E), Color(0xFFAB081A))))
                            .padding(horizontal = 12.dp, vertical = 9.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(if (busy) "Gerando…" else if (pending != null) (if (directMode) "Ver código Pix" else "Ver Pix de teste") else "Gerar Pix e continuar",
                            Modifier.fillMaxWidth().padding(horizontal = 28.dp), fontWeight = FontWeight.ExtraBold,
                            fontSize = 17.sp, textAlign = TextAlign.Center)
                        Icon(Icons.AutoMirrored.Filled.ArrowForward, null, modifier = Modifier.align(Alignment.CenterEnd).size(24.dp))
                    }
                }
                ObaflixCheckoutFooter()
                if (feedback.isNotBlank()) Text(feedback, color = muted)
            } else if (directMode && directPaid) {
                Text("Premium ativado", color = white, fontWeight = FontWeight.Bold)
                Text("Os anúncios foram removidos da sua conta.", color = muted)
                val uriHandler = LocalUriHandler.current
                val url = "$OBAFLIX_CORTES_SITE/checkout?planoId=cortes-pro"
                Text("Oferta opcional: Obaflix Cortes Pro para Windows.", color = white, fontWeight = FontWeight.Bold)
                Text("Compra separada. Seu Premium continua ativo mesmo se voc\u00ea n\u00e3o aceitar.", color = muted)
                OutlinedButton(onClick = {
                    runCatching { uriHandler.openUri(url) }.onFailure {
                        feedback = "N\u00e3o foi poss\u00edvel abrir a oferta."
                    }
                }) { Text("Ver oferta do Cortes Pro") }
                TextButton(onClick = onBack) { Text("Agora n\u00e3o") }
                if (feedback.isNotBlank()) Text(feedback, color = muted)
            } else {
                Text(if (directMode) "Aguardando pagamento" else if (pending == null) "Aguardando pagamento (simulação)" else "Pix de teste pendente", color = white, fontWeight = FontWeight.Medium)
                Text(if (directMode) "O Premium só é liberado após a confirmação do pagamento." else if (pending == null) "Este QR Code é de teste. Não pode ser pago e não libera o Premium." else "Código real. Não confirme o pagamento no banco. A geração não libera o Premium.", color = muted)
                val actualImage = pendingImage
                if (actualImage != null) Image(actualImage, if (directMode) "QR Code Pix" else "QR Code real de teste, não pague", Modifier.align(Alignment.CenterHorizontally).size(188.dp))
                else if (!directMode) Canvas(
                    Modifier.align(Alignment.CenterHorizontally).size(188.dp).background(Color.White)
                        .semantics { contentDescription = "QR Code simulado, sem valor" }
                ) {
                    val step = size.width / (labQr.size + 8)
                    labQr.forEachIndexed { y, line -> line.forEachIndexed { x, cell ->
                        if (cell == '1') drawRect(Color.Black, Offset((x + 4) * step, (y + 4) * step), Size(step, step))
                    } }
                }
                Button(
                    onClick = { if (banks.isEmpty()) { copyCode(); feedback = if (directMode) "Código copiado. Abra seu banco manualmente." else "Código de teste copiado. Abra seu banco manualmente." } else chooseBank = true },
                    modifier = Modifier.fillMaxWidth(), colors = ButtonDefaults.buttonColors(containerColor = red, contentColor = white),
                ) { Text("Copiar Pix e abrir banco") }
                OutlinedButton(onClick = { copyCode() }, modifier = Modifier.fillMaxWidth()) { Text("Copiar código", color = white) }
                if (feedback.isNotBlank()) Text(feedback, color = muted)
            }
            Spacer(Modifier.height(12.dp))
        }
    }
    if (chooseBank) {
        AlertDialog(
            onDismissRequest = { chooseBank = false },
            title = { Text("Escolher banco") },
            text = {
                Column(
                    Modifier.fillMaxWidth().heightIn(max = 360.dp).verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        "Ao abrir o banco, o código já estará copiado. No app do banco, vá em Pix → Copia e Cola e cole o código.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (!directMode) {
                        if (pending == null) Text("Simula\u00e7\u00e3o: este c\u00f3digo n\u00e3o pode ser pago.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                        else Text("Pix de teste. N\u00e3o confirme o pagamento.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    banks.forEach { bank ->
                        OutlinedButton(
                            onClick = {
                                chooseBank = false
                                copyCode()
                                if (!bank.open()) feedback = "Código copiado. Abra o app do banco e cole em Pix → Copia e Cola."
                            },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
                        ) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) {
                                    bank.icon?.let { Image(it, null, Modifier.size(28.dp)) }
                                }
                                Spacer(Modifier.width(12.dp))
                                Text(bank.name, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                                Spacer(Modifier.width(12.dp))
                                Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(18.dp))
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { chooseBank = false }) { Text("Cancelar") } },
        )
    }
}
