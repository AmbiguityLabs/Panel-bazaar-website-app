package com.panelbazaar.bd

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

object AppUpdater {
    private const val MAX_APK_BYTES = 150L * 1024L * 1024L // 150 MB cap
    private val executor = Executors.newSingleThreadExecutor()

    data class UpdateInfo(
        val versionCode: Int,
        val versionName: String,
        val apkUrl: String,
        val changelog: String
    )

    fun checkForUpdate(activity: Activity, silentIfLatest: Boolean = true) {
        val manifestUrl = BuildConfig.UPDATE_MANIFEST_URL.trim()
        if (!manifestUrl.startsWith("https://")) return

        executor.execute {
            val info = fetchManifest(manifestUrl)
            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                if (info == null) {
                    if (!silentIfLatest) {
                        Toast.makeText(activity, "Could not check for updates", Toast.LENGTH_SHORT).show()
                    }
                    return@runOnUiThread
                }
                if (info.versionCode <= BuildConfig.VERSION_CODE) {
                    if (!silentIfLatest) {
                        Toast.makeText(
                            activity,
                            "You are on the latest version (v${BuildConfig.VERSION_NAME})",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    return@runOnUiThread
                }
                promptInstall(activity, info)
            }
        }
    }

    private fun fetchManifest(manifestUrl: String): UpdateInfo? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(manifestUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 5000
                readTimeout = 5000
                instanceFollowRedirects = true
            }
            if (conn.responseCode !in 200..299) return null
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val json = JSONObject(body)
            val versionCode = json.optInt("versionCode", 0)
            val versionName = json.optString("versionName", "").trim()
            val apkUrl = json.optString("apkUrl", "").trim()
            val changelog = json.optString("changelog", "").trim()
            if (versionCode <= 0 || !apkUrl.startsWith("https://")) return null
            UpdateInfo(versionCode, versionName.ifEmpty { versionCode.toString() }, apkUrl, changelog)
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun promptInstall(activity: Activity, info: UpdateInfo) {
        val message = buildString {
            append("Version v${info.versionName} is ready to install over your existing app without losing your login or data.")
            if (info.changelog.isNotEmpty()) {
                append("\n\n")
                append(info.changelog)
            }
        }
        AlertDialog.Builder(activity)
            .setTitle("Update Available")
            .setMessage(message)
            .setPositiveButton("Update Now") { _, _ ->
                startUpdateFlow(activity, info.apkUrl)
            }
            .setNegativeButton("Later", null)
            .show()
    }

    private fun startUpdateFlow(activity: Activity, apkUrl: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
            Toast.makeText(
                activity,
                "Allow app installs from this source, then tap Update again",
                Toast.LENGTH_LONG
            ).show()
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}")
            )
            activity.startActivity(intent)
            return
        }

        Toast.makeText(activity, "Downloading update...", Toast.LENGTH_SHORT).show()
        executor.execute {
            val apkFile = downloadApk(activity, apkUrl)
            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                if (apkFile == null) {
                    Toast.makeText(activity, "Failed to download update APK", Toast.LENGTH_LONG).show()
                    return@runOnUiThread
                }
                val apkUri = FileProvider.getUriForFile(
                    activity,
                    "${activity.packageName}.fileprovider",
                    apkFile
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(apkUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                activity.startActivity(installIntent)
            }
        }
    }

    private fun downloadApk(activity: Activity, apkUrl: String): File? {
        if (!apkUrl.startsWith("https://")) return null
        var conn: HttpURLConnection? = null
        return try {
            val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
            val outFile = File(updatesDir, "update.apk")
            if (outFile.exists()) outFile.delete()

            conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 10000
                readTimeout = 20000
                instanceFollowRedirects = true
            }
            if (conn.responseCode !in 200..299) return null
            if (conn.contentLengthLong > MAX_APK_BYTES) return null

            var total = 0L
            conn.inputStream.use { input ->
                FileOutputStream(outFile).use { output ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        total += read
                        if (total > MAX_APK_BYTES) {
                            outFile.delete()
                            return null
                        }
                        output.write(buf, 0, read)
                    }
                }
            }
            if (outFile.length() == 0L) null else outFile
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }
}
