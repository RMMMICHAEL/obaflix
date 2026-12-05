package com.nuvio.app.features.auth

import android.content.Intent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.pm.PackageInfoCompat
import com.nuvio.app.integration.obaflix.ObaflixDiagnosticBuffer
import kotlinx.coroutines.delay
import kotlin.time.Duration.Companion.minutes

@Composable
internal fun AuthDiagnostics(buffer: ObaflixDiagnosticBuffer) {
    val context = LocalContext.current
    var preview by remember { mutableStateOf<String?>(null) }
    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        TextButton(onClick = {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            val lines = buffer.previewLines()
            preview = buildString {
                appendLine("Obaflix ${info.versionName} (${PackageInfoCompat.getLongVersionCode(info)})")
                lines.forEach { appendLine(it) }
            }.trimEnd()
        }) {
            Text("Compartilhar diagnóstico")
        }
    }
    preview?.let { report ->
        LaunchedEffect(report) {
            delay(2.minutes)
            preview = null
        }
        AlertDialog(
            onDismissRequest = { preview = null },
            title = { Text("Prévia do diagnóstico") },
            text = {
                Text(report, Modifier.heightIn(max = 280.dp).verticalScroll(rememberScrollState()))
            },
            confirmButton = {
                TextButton(onClick = {
                    preview = null
                    val send = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_TEXT, report)
                    }
                    context.startActivity(Intent.createChooser(send, null))
                }) { Text("Compartilhar") }
            },
            dismissButton = {
                TextButton(onClick = { preview = null }) { Text("Cancelar") }
            },
        )
    }
}
