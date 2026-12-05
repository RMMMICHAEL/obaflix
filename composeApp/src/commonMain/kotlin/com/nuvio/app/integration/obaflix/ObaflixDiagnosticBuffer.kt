package com.nuvio.app.integration.obaflix

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlin.time.Clock
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Instant
import kotlin.time.TimeMark
import kotlin.time.TimeSource

internal class ObaflixDiagnosticBuffer(
    private val time: TimeSource = TimeSource.Monotonic,
    private val now: () -> Instant = { Clock.System.now() },
) {
    private data class Entry(val expires: TimeMark, val line: String)

    private val entries = MutableStateFlow<List<Entry>>(emptyList())

    fun openedSignIn() = record("Entrada aberta")

    fun event(event: LabDiagnosticEvent) = record(event.name)

    fun media3(state: LabMedia3State, value: Boolean? = null) {
        record(if (value == null) "MEDIA3 ${state.name}" else "MEDIA3 ${state.name}=$value")
    }

    fun ad(provider: LabAdProvider, format: LabAdFormat, stage: LabAdStage) =
        record("ANUNCIO ${provider.name} ${format.name} ${stage.name}")

    fun networkFailure(path: String, error: Throwable) {
        val step = stepFor(path) ?: return
        val failure = generateSequence(error) { it.cause }.take(8)
            .firstNotNullOfOrNull(ObaflixHostFallback::classify)
        val label = when (failure) {
            HostFailure.DNS -> "DNS"
            HostFailure.TIMEOUT -> "Tempo limite"
            HostFailure.CONNECT -> "Conexão"
            HostFailure.TLS -> "Conexão segura"
            else -> return
        }
        record("$step · $label")
    }

    fun httpStatus(path: String, status: Int) {
        val step = stepFor(path) ?: return
        if (status in 400..599) record("$step · HTTP $status")
    }

    fun previewLines(): List<String> {
        entries.update { list -> list.filterNot { it.expires.hasPassedNow() } }
        return entries.value.map { it.line }
    }

    private fun record(label: String) {
        val entry = Entry(time.markNow() + 30.minutes, "${now()} · $label")
        entries.update { list -> list.filterNot { it.expires.hasPassedNow() }.takeLast(47) + entry }
    }

    private fun stepFor(path: String): String? = when (path) {
        "/api/auth/csrf" -> "Preparar entrada"
        "/api/auth/callback/credentials" -> "Enviar entrada"
        "/api/auth/session" -> "Verificar sessão"
        "/api/auth/cadastro" -> "Criar conta"
        "/api/desktop-auth/google-native" -> "Iniciar entrada com Google"
        "/api/desktop-auth/exchange" -> "Concluir entrada com Google"
        else -> null
    }
}

internal enum class LabDiagnosticEvent {
    PLAY_TOQUE, PAUSA_TOQUE, PLAY_CONTROLADOR, PAUSA_CONTROLADOR, CONTROLE_INDISPONIVEL,
    FONTE_SOLICITADA, FONTE_ALTERADA, FONTE_MANTIDA, FONTE_P2P_SOLICITADA,
    APP_ON_RESUME, APP_ON_PAUSE, APP_ON_STOP,
    PLAYER_ON_START, PLAYER_ON_STOP, PLAYER_PAUSA_LIFECYCLE,
    ANUNCIO_INTERSTICIAL_RETORNO, ANUNCIO_RECOMPENSADO_RESULTADO_SDK,
}

internal enum class LabMedia3State {
    BUFFERING, READY, PLAY_INTENCAO_COMPOSE, PLAY_INTENCAO_ON_START,
    PLAY_COMANDO, PLAY_FOCO_PERDIDO, PLAY_RUIDO, PLAY_FIM_ITEM,
    PLAY_ESPERA_REMOTA, PLAY_SUPRESSAO_PROLONGADA, PLAY_OUTRO,
    SUPRESSAO_NENHUMA, SUPRESSAO_FOCO_TRANSITORIO, SUPRESSAO_SAIDA_INADEQUADA, SUPRESSAO_OUTRA,
}

internal enum class LabAdProvider { LEVELPLAY, UNITY, ADMOB }
internal enum class LabAdFormat { INTERSTICIAL, RECOMPENSADO }
internal enum class LabAdStage { SOLICITADO, EXIBIDO, FECHADO, RECOMPENSA_SDK, TIMEOUT_ATE_EXIBIR, FALHA_EXIBICAO }

internal fun LabDiagnosticEvent.record() { ObaflixSession.diagnostics?.event(this) }

internal fun LabAdStage.recordFor(provider: LabAdProvider, format: LabAdFormat) {
    ObaflixSession.diagnostics?.ad(provider, format, this)
}
