package com.nuvio.app.integration.obaflix

import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.time.Clock
import kotlin.time.Instant

internal data class DirectPixPending(val orderId: String, val code: String, val png: String)

internal enum class DirectPixPlan(val wire: String, val base: Int) {
    QUARTER("trimestral", OBAFLIX_PIX_QA_PLANO_CENTAVOS),
    ANNUAL("anual", 5990),
    MONTHLY("mensal", 990);

    companion object {
        fun fromLabel(label: String) = entries.firstOrNull { it.wire.equals(label, ignoreCase = true) }
    }
}

internal object ObaflixDirectPix {
    private const val PATH = "/api/billing/premium-pix"
    private val orderId = Regex("[A-Za-z0-9_-]{10,80}")
    private val qr = Regex("000201[!-~]{20,2042}")
    private val image = Regex("[A-Za-z0-9+/]+={0,2}")
    private val availableAccount = MutableStateFlow<String?>(null)
    val account: StateFlow<String?> = availableAccount
    private val availableQuotes = MutableStateFlow<Map<DirectPixPlan, ObaflixCheckoutAmounts>>(emptyMap())
    val quotes: StateFlow<Map<DirectPixPlan, ObaflixCheckoutAmounts>> = availableQuotes
    private var validatedSession: ObaflixStoredSession? = null
    fun clear() {
        validatedSession = null
        availableQuotes.value = emptyMap()
        availableAccount.value = null
    }

    internal var request: suspend (String, String, String) -> Pair<Int, String> = { method, path, body ->
        ObaflixSession.authedRequest(method, path, body).let { it.status to it.body }
    }

    private fun amounts(obj: JsonObject, plan: DirectPixPlan): ObaflixCheckoutAmounts? {
        val fee = obj["taxaPagamentoCentavos"]?.jsonPrimitive?.intOrNull ?: return null
        if (fee !in 0..(Int.MAX_VALUE - plan.base) || obj["moeda"]?.jsonPrimitive?.contentOrNull != "BRL" ||
            obj["valorPlanoCentavos"]?.jsonPrimitive?.intOrNull != plan.base ||
            obj["valorCentavos"]?.jsonPrimitive?.intOrNull != plan.base + fee
        ) return null
        if (plan == DirectPixPlan.QUARTER && fee != OBAFLIX_PIX_QA_TAXA_CENTAVOS) return null
        if (plan != DirectPixPlan.QUARTER && obj["metodo"]?.jsonPrimitive?.contentOrNull != "pix") return null
        return ObaflixCheckoutAmounts(plan.base, 0, fee)
    }

    internal fun quoteValid(body: String): Boolean = quote(body, DirectPixPlan.QUARTER) != null

    internal fun quote(body: String, plan: DirectPixPlan): ObaflixCheckoutAmounts? = runCatching {
        require(body.length <= 8192)
        val obj = Json.parseToJsonElement(body).jsonObject
        require(obj["disponivel"]?.jsonPrimitive?.booleanOrNull == true && obj["plano"]?.jsonPrimitive?.contentOrNull == plan.wire)
        amounts(obj, plan)
    }.getOrNull()

    internal fun pending(
        body: String,
        now: Instant = Clock.System.now(),
        plan: DirectPixPlan = DirectPixPlan.QUARTER,
        expected: ObaflixCheckoutAmounts = ObaflixCheckoutAmounts(OBAFLIX_PIX_QA_PLANO_CENTAVOS, 0, OBAFLIX_PIX_QA_TAXA_CENTAVOS),
    ): DirectPixPending? = runCatching {
        require(body.length <= 88_000)
        val obj = Json.parseToJsonElement(body).jsonObject
        fun str(k: String) = obj[k]?.jsonPrimitive?.contentOrNull.orEmpty()
        require(str("status") == "AGUARDANDO")
        require(amounts(obj, plan) == expected)
        require(if (plan == DirectPixPlan.QUARTER) str("plano") in listOf("", plan.wire) else str("plano") == plan.wire)
        val id = str("pedidoId")
        val code = str("copiaECola")
        val png = str("qrCodePngBase64")
        require(orderId.matches(id) && qr.matches(code) && code == str("qrCode"))
        require(png.length in 32..65_536 && png.startsWith("iVBORw0KGgo") && image.matches(png))
        require(Instant.parse(str("expiraEm")) > now)
        DirectPixPending(id, code, png)
    }.getOrNull()

    fun availableFor(session: ObaflixStoredSession?): Boolean =
        ObaflixPremium.channel == PremiumChannel.DIRECT && session != null &&
            session === validatedSession && session.userId == availableAccount.value && ObaflixRights.adsRequired.value != false

    fun quoteFor(session: ObaflixStoredSession?, plan: DirectPixPlan?): ObaflixCheckoutAmounts? =
        if (availableFor(session) && plan != null) availableQuotes.value[plan] else null

    private suspend fun refreshPlan(session: ObaflixStoredSession, plan: DirectPixPlan) {
        val path = if (plan == DirectPixPlan.QUARTER) PATH else "$PATH?plano=${plan.wire}"
        val response = try { request("GET", path, "") }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { null }
        if (ObaflixSession.current === session && validatedSession === session && ObaflixPremium.channel == PremiumChannel.DIRECT) {
            val offer = if (response?.first == 200) quote(response.second, plan) else null
            availableQuotes.update { if (offer == null) it - plan else it + (plan to offer) }
            availableAccount.value = session.userId.takeIf { availableQuotes.value.isNotEmpty() }
        }
    }

    suspend fun refresh(session: ObaflixStoredSession) = coroutineScope {
        if (ObaflixPremium.channel != PremiumChannel.DIRECT || ObaflixSession.current !== session) return@coroutineScope
        if (validatedSession !== session) {
            clear()
            validatedSession = session
        }
        launch { refreshPlan(session, DirectPixPlan.QUARTER) }
        launch { refreshPlan(session, DirectPixPlan.ANNUAL) }
        launch { refreshPlan(session, DirectPixPlan.MONTHLY) }
        Unit
    }

    suspend fun create(
        session: ObaflixStoredSession, fullName: String, cpf: String, phone: String,
        plan: DirectPixPlan = DirectPixPlan.QUARTER,
        displayed: ObaflixCheckoutAmounts? = quoteFor(session, plan),
    ): DirectPixPending? {
        val expected = quoteFor(session, plan) ?: return null
        if (displayed != expected || ObaflixSession.current !== session) return null
        val body = buildJsonObject {
            put("nome", fullName.trim()); put("documento", cpf); put("telefone", phone)
            if (plan != DirectPixPlan.QUARTER) {
                put("plano", plan.wire)
                put("valorCentavos", expected.total)
            }
        }.toString()
        val response = request("POST", PATH, body)
        return if (ObaflixSession.current === session && response.first == 201) pending(response.second, plan = plan, expected = expected) else null
    }

    suspend fun confirmed(session: ObaflixStoredSession, id: String): Boolean {
        if (ObaflixPremium.channel != PremiumChannel.DIRECT || !orderId.matches(id) ||
            ObaflixSession.current !== session) return false
        val response = request("GET", "/api/billing/orders/$id", "")
        if (response.first != 200 || ObaflixPremiumParse.orderStatus(response.second) != "PAGO" ||
            ObaflixSession.current !== session) return false
        return ObaflixRights.refreshStatus() == false && ObaflixSession.current === session
    }
}
