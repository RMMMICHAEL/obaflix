package com.nuvio.app.integration.obaflix

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
import com.nuvio.app.features.addons.httpRequestRaw
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

internal const val OBAFLIX_PIX_QA_LOCAL_URL = "http://127.0.0.1:4397/api/teste/premium-pix/real"
internal const val OBAFLIX_PIX_QA_TOKEN_FILE = "premium-pix-qa-token"
internal const val OBAFLIX_PIX_QA_PLANO_CENTAVOS = 2490
internal const val OBAFLIX_PIX_QA_TAXA_CENTAVOS = 99
internal const val OBAFLIX_PIX_QA_TOTAL_CENTAVOS = OBAFLIX_PIX_QA_PLANO_CENTAVOS + OBAFLIX_PIX_QA_TAXA_CENTAVOS
internal fun obaflixPixQaMoeda(centavos: Int): String = "R$ " + (centavos / 100) + "," + (centavos % 100).toString().padStart(2, '0')
internal class ObaflixPixQaPlatform(val token: String, val decodePng: (String) -> ImageBitmap?)
internal data class ObaflixPixQaPayload(val code: String, val png: String)

@Composable
internal expect fun obaflixPixQaPlatform(): ObaflixPixQaPlatform?

internal expect fun obaflixDecodePixPng(encoded: String): ImageBitmap?

internal fun obaflixPixQaParse(value: String): ObaflixPixQaPayload? = runCatching {
    require(value.length <= 88_000)
    val obj = Json.parseToJsonElement(value).jsonObject
    fun str(key: String) = obj[key]?.jsonPrimitive?.contentOrNull
    require(str("modo") == "qa-real" && str("status") == "AGUARDANDO")
    require(str("plano") == "trimestral" && str("metodo") == "pix" && str("moeda") == "BRL")
    require(obj["valorCentavos"]?.jsonPrimitive?.intOrNull == OBAFLIX_PIX_QA_TOTAL_CENTAVOS)
    require(obj["valorPlanoCentavos"]?.jsonPrimitive?.intOrNull == OBAFLIX_PIX_QA_PLANO_CENTAVOS)
    require(obj["taxaPagamentoCentavos"]?.jsonPrimitive?.intOrNull == OBAFLIX_PIX_QA_TAXA_CENTAVOS)
    val code = requireNotNull(str("copiaECola"))
    require(code.startsWith("000201") && code.length in 25..1200 && code.all { it >= ' ' && it != '\u007F' })
    require(code == str("qrCode"))
    val png = requireNotNull(str("qrCodePngBase64"))
    require(png.length in 32..65_536 && png.startsWith("iVBORw0KGgo"))
    ObaflixPixQaPayload(code, png)
}.getOrNull()

internal suspend fun obaflixPixQaGerar(
    platform: ObaflixPixQaPlatform, email: String, name: String, cpf: String, phone: String,
): ObaflixPixQaPayload? = withTimeout(24_000L) {
    val json = buildJsonObject {
        put("email", email); put("nome", name); put("documento", cpf); put("telefone", phone)
    }.toString()
    // ADB reverse loopback only. Never send production session cookies or follow redirects.
    val response = httpRequestRaw("POST", OBAFLIX_PIX_QA_LOCAL_URL,
        mapOf("Authorization" to "Bearer ${platform.token}", "Content-Type" to "application/json"),
        json, followRedirects = false, maxResponseBodyBytes = 88_000)
    if (response.status == 200) obaflixPixQaParse(response.body) else null
}
