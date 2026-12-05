package com.nuvio.app.integration.obaflix

import android.content.pm.ApplicationInfo
import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import java.io.File

@Composable
internal actual fun obaflixPixQaPlatform(): ObaflixPixQaPlatform? {
    val ctx = LocalContext.current.applicationContext
    return remember(ctx) {
        if (ctx.packageName != "com.obaflix.nativelab.r10" ||
            (ctx.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0
        ) return@remember null
        val path = File(ctx.filesDir, OBAFLIX_PIX_QA_TOKEN_FILE)
        val token = runCatching { if (path.isFile && path.length() in 32L..130L) path.readText().trim() else null }
            .getOrNull()?.takeIf { it.matches(Regex("[A-Za-z0-9_-]{32,128}")) } ?: return@remember null
        ObaflixPixQaPlatform(token) { encoded ->
            runCatching {
                val bytes = Base64.decode(encoded, Base64.NO_WRAP)
                check(bytes.size in 16..49_152)
                val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
                check(size.outWidth in 1..512 && size.outHeight in 1..512 && size.outMimeType == "image/png")
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
            }.getOrNull()
        }
    }
}

internal actual fun obaflixDecodePixPng(encoded: String): androidx.compose.ui.graphics.ImageBitmap? = runCatching {
    val bytes = Base64.decode(encoded, Base64.NO_WRAP)
    check(bytes.size in 16..49_152)
    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
    check(size.outWidth in 1..512 && size.outHeight in 1..512 && size.outMimeType == "image/png")
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
}.getOrNull()
