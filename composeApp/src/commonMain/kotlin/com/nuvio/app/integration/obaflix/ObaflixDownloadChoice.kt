package com.nuvio.app.integration.obaflix

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import com.nuvio.app.core.ui.DialogSurface
import com.nuvio.app.core.ui.NuvioToastController
import com.nuvio.app.isIos

internal const val OBAFLIX_CORTES_SITE = "https://obaflix.vercel.app/cortes"

private enum class DownloadDialog { CHOICE, CORTES }

@Composable
internal fun rememberObaflixDownloadChoice(
    contentId: String?,
    isEpisode: Boolean,
    openCortes: ((String) -> Unit)? = null,
    downloadFull: () -> Unit,
): () -> Unit {
    if (isIos || contentId?.startsWith("obaflix:") != true) return downloadFull

    val dialog = remember(contentId) { mutableStateOf<DownloadDialog?>(null) }
    val uriHandler = LocalUriHandler.current
    when (dialog.value) {
        DownloadDialog.CHOICE -> DialogSurface(
            onDismissRequest = { dialog.value = null },
            title = "O que você quer baixar?",
        ) {
            Button(modifier = Modifier.fillMaxWidth(), onClick = {
                dialog.value = null
                downloadFull()
            }) { Text(if (isEpisode) "Baixar episódio completo" else "Baixar filme completo") }
            OutlinedButton(
                modifier = Modifier.fillMaxWidth(),
                onClick = { dialog.value = DownloadDialog.CORTES },
            ) { Text("Baixar cortes") }
            TextButton(onClick = { dialog.value = null }) { Text("Cancelar") }
        }
        DownloadDialog.CORTES -> DialogSurface(
            onDismissRequest = { dialog.value = DownloadDialog.CHOICE },
            title = "Obaflix Cortes para Windows",
            message = "Para recortar cenas, use o Obaflix Cortes em um computador com Windows. O recorte não é feito neste celular.",
        ) {
            Button(modifier = Modifier.fillMaxWidth(), onClick = {
                try {
                    if (openCortes == null) uriHandler.openUri(OBAFLIX_CORTES_SITE)
                    else openCortes(OBAFLIX_CORTES_SITE)
                    dialog.value = null
                } catch (_: IllegalArgumentException) {
                    NuvioToastController.show("Não foi possível abrir o site do Obaflix Cortes.")
                }
            }) { Text("Conhecer o Obaflix Cortes") }
            TextButton(onClick = { dialog.value = DownloadDialog.CHOICE }) { Text("Voltar") }
        }
        null -> Unit
    }
    return { dialog.value = DownloadDialog.CHOICE }
}
