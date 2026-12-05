package com.nuvio.app.integration.obaflix

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/** The cheapest ad-free offer of the server's public catalog: nothing here is hard-coded, price included. */
internal data class PremiumOffer(
    val planoPrecoId: String,
    val priceCents: Long,
    val days: Int?,
    val months: Int?,
) {
    val priceLabel: String
        get() = "R$ " + (priceCents / 100) + "," + (priceCents % 100).toString().padStart(2, '0')

    val periodLabel: String
        get() = when {
            days != null -> "$days dias"
            months == 12 -> "1 ano"
            months == 1 -> "1 mês"
            months != null -> "$months meses"
            else -> ""
        }
}

internal object ObaflixPremiumParse {
    private val json = Json { ignoreUnknownKeys = true }

    private fun planos(plansJson: String): List<JsonObject> = try {
        json.parseToJsonElement(plansJson).jsonObject["planos"]?.jsonArray?.map { it.jsonObject }.orEmpty()
    } catch (_: Exception) {
        emptyList()
    }

    /** The one plan the app sells; it is picked by this id, never by price or displayed name. */
    const val PLAN_ID = "seja-premium"

    /**
     * Whether this account still sees ads: the server's `anunciosObrigatorios` from `/api/billing/me`, computed from the
     * account's effective rights. Absent or unreadable -> null, and null never shows an offer.
     */
    fun adsRequired(meJson: String): Boolean? = try {
        json.parseToJsonElement(meJson).jsonObject["anunciosObrigatorios"]?.jsonPrimitive?.booleanOrNull
    } catch (_: Exception) {
        null
    }

    /** The 30-day BRL price of the [PLAN_ID] plan, from `/api/billing/plans?oferta=seja-premium`. Nothing else qualifies. */
    fun offer(plansJson: String): PremiumOffer? =
        planos(plansJson)
            .firstOrNull { it["id"]?.jsonPrimitive?.contentOrNull == PLAN_ID && it["compravel"]?.jsonPrimitive?.booleanOrNull == true }
            ?.get("precos")?.jsonArray?.map { it.jsonObject }.orEmpty()
            .filter { it["moeda"]?.jsonPrimitive?.contentOrNull == "BRL" && it["duracaoDias"]?.jsonPrimitive?.longOrNull == 30L }
            .mapNotNull { p ->
                val id = p["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                val cents = p["precoCentavos"]?.jsonPrimitive?.longOrNull ?: return@mapNotNull null
                PremiumOffer(id, cents, 30, null)
            }
            .firstOrNull()

    fun errorMessage(body: String): String? = try {
        json.parseToJsonElement(body).jsonObject["error"]?.jsonPrimitive?.contentOrNull
    } catch (_: Exception) {
        null
    }
}

/** Server-side commercial rights for the signed-in account, loaded once per session and again after a payment. */
internal object ObaflixRights {
    private val _adsRequired = MutableStateFlow<Boolean?>(null)
    private val _offer = MutableStateFlow<PremiumOffer?>(null)
    private var loaded = false

    val adsRequired: StateFlow<Boolean?> get() = _adsRequired
    val offer: StateFlow<PremiumOffer?> get() = _offer

    /** Network seam, replaced in tests. */
    internal var get: suspend (String) -> Pair<Int, String> = { path ->
        ObaflixSession.authedRequest("GET", path).let { it.status to it.body }
    }

    suspend fun ensureLoaded() {
        if (!loaded) refresh(retryOnce = true)
    }

    suspend fun refresh(retryOnce: Boolean = false): Boolean? {
        val session = ObaflixSession.current
        if (session == null) {
            reset()
            return null
        }
        return coroutineScope {
            val offers = async {
                val plans = getBody("/api/billing/plans?oferta=${ObaflixPremiumParse.PLAN_ID}", retryOnce)
                val offer = plans?.let { runCatching { ObaflixPremiumParse.offer(it) }.getOrNull() }
                if (ObaflixSession.current === session) _offer.value = offer
                plans != null
            }
            val adsRequired = readStatus(session, retryOnce)
            val plansLoaded = offers.await()
            if (ObaflixSession.current !== session) return@coroutineScope null
            loaded = adsRequired != null && (plansLoaded || ObaflixPremium.channel == PremiumChannel.LAB_PREVIEW)
            adsRequired
        }
    }

    suspend fun refreshStatus(): Boolean? = ObaflixSession.current?.let { readStatus(it) }

    private suspend fun readStatus(session: ObaflixStoredSession, retryOnce: Boolean = false): Boolean? {
        val adsRequired = getBody("/api/billing/me", retryOnce)?.let(ObaflixPremiumParse::adsRequired)
        if (ObaflixSession.current !== session) return null
        _adsRequired.value = adsRequired
        return adsRequired
    }

    private suspend fun getBody(path: String, retryOnce: Boolean): String? {
        val body = getBody(path)
        if (body != null || !retryOnce) return body
        delay(1_000)
        return getBody(path)
    }

    private suspend fun getBody(path: String): String? = try {
        get(path).takeIf { it.first == 200 }?.second
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    fun reset() {
        ObaflixDirectPix.clear()
        ObaflixPremium.close()
        loaded = false
        _adsRequired.value = null
        _offer.value = null
    }
}

internal enum class PremiumChannel { UNAVAILABLE, DIRECT, LAB_PREVIEW }

internal enum class PremiumEntry { HIDDEN, PREVIEW, CHECKOUT }

internal fun premiumEntry(
    channel: PremiumChannel,
    adsRequired: Boolean?,
    eligibility: ObaflixAdEligibility.State,
    demo: Boolean,
    fromAdChoice: Boolean = false,
): PremiumEntry {
    if (channel == PremiumChannel.UNAVAILABLE || adsRequired == false ||
        eligibility == ObaflixAdEligibility.State.INELIGIBLE
    ) return PremiumEntry.HIDDEN
    val adGateConfirmed = eligibility == ObaflixAdEligibility.State.ELIGIBLE
    if (channel == PremiumChannel.LAB_PREVIEW) {
        // A server-confirmed ad decision need not wait for the slower offer request.
        return if (adsRequired == true || adGateConfirmed) {
            PremiumEntry.PREVIEW
        } else {
            PremiumEntry.HIDDEN
        }
    }
    if (adsRequired != true && !(fromAdChoice && adGateConfirmed)) return PremiumEntry.HIDDEN
    return if (demo) PremiumEntry.PREVIEW else PremiumEntry.CHECKOUT
}

// Draft only. These display values have no backend price identifiers and cannot create an order.
internal data class PremiumDraftPlan(val name: String, val price: String, val period: String, val highlighted: Boolean = false)

internal val premiumDraftPlans = listOf(
    PremiumDraftPlan("Mensal", "R$ 9,90", "30 dias"),
    PremiumDraftPlan("Trimestral", "R$ 24,90", "90 dias", highlighted = true),
    PremiumDraftPlan("Anual", "R$ 59,90", "1 ano", highlighted = true),
)

internal object ObaflixPremium {
    private val _page = MutableStateFlow(PremiumEntry.HIDDEN)
    val page: StateFlow<PremiumEntry> get() = _page

    /** Android selects the channel from the manifest before showing any Premium UI. */
    @kotlin.concurrent.Volatile
    var channel: PremiumChannel = PremiumChannel.UNAVAILABLE

    /** The direct APK's visual-homologation flag uses the read-only preview. */
    @kotlin.concurrent.Volatile
    var demoMode: Boolean = false

    fun open(fromAdChoice: Boolean = false): PremiumEntry {
        if (ObaflixSession.current == null) return PremiumEntry.HIDDEN
        val entry = premiumEntry(channel, ObaflixRights.adsRequired.value, ObaflixAdEligibility.state, demoMode, fromAdChoice)
        if (entry == PremiumEntry.CHECKOUT && _page.value != entry) ObaflixDirectPix.clear()
        if (entry != PremiumEntry.HIDDEN) _page.value = entry
        return entry
    }

    fun close() {
        _page.value = PremiumEntry.HIDDEN
    }
}

internal fun ObaflixPremiumParse.createdOrder(body: String): Pair<String, String>? = try {
    val o = Json.parseToJsonElement(body).jsonObject
    val id = o["pedidoId"]?.jsonPrimitive?.contentOrNull
    val code = o["pix"]?.jsonObject?.get("copiaECola")?.jsonPrimitive?.contentOrNull
    if (id != null && !code.isNullOrBlank()) id to code else null
} catch (_: Exception) {
    null
}

internal fun ObaflixPremiumParse.orderStatus(body: String): String? = try {
    Json.parseToJsonElement(body).jsonObject["status"]?.jsonPrimitive?.contentOrNull
} catch (_: Exception) {
    null
}
