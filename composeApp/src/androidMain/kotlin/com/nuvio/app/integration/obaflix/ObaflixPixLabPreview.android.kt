package com.nuvio.app.integration.obaflix

import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.core.graphics.drawable.toBitmap

@Composable
internal actual fun obaflixPixLabInstalledBanks(): List<ObaflixPixLabBank> {
    val context = LocalContext.current
    return remember(context) {
        val pm = context.packageManager
        listOf("com.nu.production" to "Nubank", "br.com.intermedium" to "Inter", "com.picpay" to "PicPay")
            .mapNotNull { (pkg, label) ->
                val launcher = pm.getLaunchIntentForPackage(pkg) ?: return@mapNotNull null
                val icon = runCatching { pm.getApplicationIcon(pkg).toBitmap(72, 72).asImageBitmap() }.getOrNull()
                ObaflixPixLabBank(label, icon) { runCatching { context.startActivity(Intent(launcher).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true }.getOrDefault(false) }
            }
    }
}
