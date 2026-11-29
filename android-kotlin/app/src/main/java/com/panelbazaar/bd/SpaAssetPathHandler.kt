package com.panelbazaar.bd

import android.content.Context
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream

/**
 * Serves the bundled web app (APK assets) as a single-page app:
 *  - existing files are served as-is
 *  - unknown paths without a file extension (e.g. /orders, /topup/123) fall back to index.html
 *  - requests under /api/ have no backend in standalone mode, so it fails fast with a JSON 404
 */
class SpaAssetPathHandler(context: Context) : WebViewAssetLoader.PathHandler {
    private val assets = WebViewAssetLoader.AssetsPathHandler(context)

    override fun handle(path: String): WebResourceResponse? {
        if (path.startsWith("api/")) {
            return WebResourceResponse(
                "application/json",
                "utf-8",
                404,
                "Not Found",
                mapOf("Cache-Control" to "no-store"),
                ByteArrayInputStream("{\"error\":\"No backend in standalone app\"}".toByteArray())
            )
        }
        val clean = path.trimStart('/')
        val direct = if (clean.isEmpty()) null else assets.handle(clean)
        if (direct != null) return direct
        val lastSegment = clean.substringAfterLast('/')
        return if (!lastSegment.contains('.')) assets.handle("index.html") else null
    }
}
