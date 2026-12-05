package com.nuvio.app.integration.obaflix.ads

import com.nuvio.app.integration.obaflix.LabDiagnosticEvent
import com.nuvio.app.integration.obaflix.record

import androidx.activity.ComponentActivity
import androidx.lifecycle.withResumed
import com.nuvio.app.integration.obaflix.ObaflixAdEligibility
import com.nuvio.app.integration.obaflix.ObaflixAdPresenter
import com.nuvio.app.integration.obaflix.ObaflixAdProviderChoice
import java.lang.ref.WeakReference
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Compose host for the official interstitial: shows the Unity ad over [activity] when the server
 * asked for one. It only reports what happened; the server decides (via `/api/ads/complete`).
 */
internal class UnityAdPresenter(activity: ComponentActivity) : ObaflixAdPresenter {
    private val ref = WeakReference(activity)

    override suspend fun show(): Boolean = withContext(Dispatchers.Main) {
        val activity = ref.get()?.takeIf { !it.isFinishing && !it.isDestroyed } ?: return@withContext false
        if (!ObaflixAdEligibility.allowsAds) return@withContext false
        // The server may have picked AdMob. Anything short of consent + init + a loaded ad falls through to Unity, untouched.
        ObaflixAdProviderChoice.refresh()
        if (ObaflixAdMob.interstitialSelecionado(activity) && ObaflixAdMob.aguardar(activity)) {
            val admob = ObaflixAds.admobInterstitial(activity)
            admob.preload()
            withTimeoutOrNull(ADMOB_WAIT_MS) { while (!admob.pronto) delay(250) }
            if (admob.pronto) return@withContext exibir(activity, admob)
        }
        ObaflixAds.aguardarMediacao(activity)
        val provider = ObaflixAds.provider(activity)
        provider.initialize()
        provider.preload()
        // The SDK loads asynchronously; the official provider has no "ready" callback, so poll briefly.
        withTimeoutOrNull(LOAD_WAIT_MS) { while (!provider.pronto) delay(250) }
        if (!provider.pronto) return@withContext false
        exibir(activity, provider)
    }

    private suspend fun exibir(activity: ComponentActivity, provider: InterstitialAdProvider): Boolean {
        var opened = false
        val outcome = suspendCancellableCoroutine { cont ->
            provider.show(ActivityAdHost(activity), aoAbrir = { opened = true }) { result ->
                if (cont.isActive) cont.resume(result)
            }
        }
        // Official rule: once the ad opened, only our Activity regaining the foreground proves it was dismissed.
        if (opened) activity.lifecycle.withResumed { LabDiagnosticEvent.ANUNCIO_INTERSTICIAL_RETORNO.record() }
        provider.preload()
        return outcome != AdShowOutcome.NAO_EXIBIDO
    }

    override suspend fun confirmar(finalidade: String, alternativaDoRewarded: Boolean): Boolean {
        val activity = ref.get()?.takeIf { !it.isFinishing && !it.isDestroyed } ?: return false
        val alvo = textoDoAnuncio(finalidade)
        return if (alternativaDoRewarded) {
            activity.confirmarAnuncio(
                "Anúncio com recompensa indisponível",
                "Você pode assistir a um anúncio comum para liberar $alvo.",
                "Assistir anúncio comum",
            )
        } else {
            // Same screen layer as the playback question (X, "Assistir anúncio e continuar", "REMOVER ANÚNCIOS"), not a dialog.
            com.nuvio.app.integration.obaflix.ObaflixAdChoice.ask(
                com.nuvio.app.integration.obaflix.ObaflixAdChoice.messageFor(alvo),
            )
        }
    }

    private companion object {
        const val LOAD_WAIT_MS = 10_000L
        const val ADMOB_WAIT_MS = 6_000L
    }
}
