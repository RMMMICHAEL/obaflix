package com.nuvio.app.features.details.components

import android.content.Intent
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext

@Composable
internal actual fun DetailShareButton(type: String, title: String) {
    if ((type != "movie" && type != "series") || title.isBlank()) return

    val context = LocalContext.current
    FilledTonalIconButton(onClick = {
        val send = Intent(Intent.ACTION_SEND).apply {
            this.type = "text/plain"
            putExtra(
                Intent.EXTRA_TEXT,
                "Olha só o que estou assistindo no Obaflix: $title.\n\n" +
                    "Quer assistir também? Baixe na Play Store: https://play.google.com/store/apps/details?id=com.obaflix\n\n" +
                    "Pra baixar em outros aparelhos, acesse nosso site: https://obaflix.vercel.app/",
            )
        }
        context.startActivity(Intent.createChooser(send, null))
    }) {
        Icon(Icons.Default.Share, contentDescription = "Compartilhar")
    }
}
