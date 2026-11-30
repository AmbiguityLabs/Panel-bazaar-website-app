package com.panelbazaar.bd

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.text.method.ScrollingMovementMethod
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

object AppUpdater {
    private const val PREFS_NAME = "pb_native_prefs"
    private const val PREF_FORCE_UPDATE = "ota_force_update"
    private const val PREF_MIN_VERSION_CODE = "ota_min_version_code"
    private const val MAX_APK_BYTES = 150L * 1024L * 1024L
    private const val BUFFER_BYTES = 64 * 1024
    private const val MAX_REDIRECTS = 8
    private const val RESUME_RECHECK_INTERVAL_MS = 120_000L

    private val executor = Executors.newSingleThreadExecutor()

    @Volatile
    private var remoteOverride: UpdateInfo? = null

    @Volatile
    private var lastFetchedManifest: UpdateInfo? = null

    @Volatile
    private var adminForceUpdate: Boolean = false

    @Volatile
    private var adminMinVersionCode: Int = 0

    @Volatile
    private var lastPromptedVersionCode: Int = -1

    @Volatile
    private var lastCheckTimestampMs: Long = 0L

    @Volatile
    private var isDownloading: Boolean = false

    @Volatile
    private var currentPromptDialog: AlertDialog? = null

    @Volatile
    private var currentPromptWasForce: Boolean = false

    data class UpdateInfo(
        val versionCode: Int,
        val versionName: String,
        val apkUrl: String,
        val changelog: String,
        val forceUpdate: Boolean = false
    )

    private fun loadPersistedPolicy(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        adminForceUpdate = prefs.getBoolean(PREF_FORCE_UPDATE, adminForceUpdate)
        adminMinVersionCode = prefs.getInt(PREF_MIN_VERSION_CODE, adminMinVersionCode)
    }

    private fun persistPolicy(context: Context, forceUpdate: Boolean, minVersionCode: Int) {
        adminForceUpdate = forceUpdate
        adminMinVersionCode = minVersionCode.coerceAtLeast(0)
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(PREF_FORCE_UPDATE, adminForceUpdate)
            .putInt(PREF_MIN_VERSION_CODE, adminMinVersionCode)
            .apply()
    }

    private fun isEffectiveForceUpdate(info: UpdateInfo): Boolean {
        if (info.forceUpdate) return true
        if (adminForceUpdate) return true
        if (adminMinVersionCode > 0 && BuildConfig.VERSION_CODE < adminMinVersionCode) return true
        return false
    }

    private fun resolveBestUpdateInfo(): UpdateInfo? {
        val override = remoteOverride
        val fetched = lastFetchedManifest
        return when {
            override != null && override.apkUrl.startsWith("https://") &&
                (fetched == null || override.versionCode >= fetched.versionCode) -> override
            else -> fetched
        }
    }

    fun syncRemoteConfig(
        activity: Activity,
        versionCode: Int,
        versionName: String,
        apkUrl: String,
        changelog: String,
        forceUpdate: Boolean,
        minVersionCode: Int
    ) {
        persistPolicy(activity, forceUpdate, minVersionCode)
        val cleanUrl = apkUrl.trim()
        if (versionCode > 0 && cleanUrl.startsWith("https://")) {
            remoteOverride = UpdateInfo(
                versionCode = versionCode,
                versionName = versionName.trim().ifEmpty { "1.0.$versionCode" },
                apkUrl = cleanUrl,
                changelog = changelog.trim(),
                forceUpdate = forceUpdate
            )
        } else if (cleanUrl.isEmpty()) {
            remoteOverride = null
        }

        val best = resolveBestUpdateInfo() ?: return
        if (best.versionCode <= BuildConfig.VERSION_CODE) return

        val mustForce = isEffectiveForceUpdate(best)
        val shouldUpgradePrompt = mustForce && (!currentPromptWasForce || currentPromptDialog?.isShowing != true)
        val shouldFreshPrompt = lastPromptedVersionCode != best.versionCode

        if (shouldUpgradePrompt || shouldFreshPrompt) {
            lastPromptedVersionCode = best.versionCode
            activity.runOnUiThread {
                if (!activity.isFinishing && !activity.isDestroyed && !isDownloading) {
                    promptInstall(activity, best)
                }
            }
        }
    }

    fun installRemoteUpdate(
        activity: Activity,
        versionCode: Int,
        versionName: String,
        apkUrl: String,
        changelog: String,
        forceUpdate: Boolean
    ) {
        loadPersistedPolicy(activity)
        val cleanUrl = apkUrl.trim()
        if (!cleanUrl.startsWith("https://")) {
            checkForUpdate(activity, silentIfLatest = false)
            return
        }
        val info = UpdateInfo(
            versionCode = if (versionCode > 0) versionCode else BuildConfig.VERSION_CODE + 1,
            versionName = versionName.trim().ifEmpty { "Latest" },
            apkUrl = cleanUrl,
            changelog = changelog.trim(),
            forceUpdate = forceUpdate
        )
        remoteOverride = info
        activity.runOnUiThread {
            if (!activity.isFinishing && !activity.isDestroyed) {
                promptInstall(activity, info)
            }
        }
    }

    fun onHostResume(activity: Activity) {
        loadPersistedPolicy(activity)
        val best = resolveBestUpdateInfo()
        if (best != null &&
            best.versionCode > BuildConfig.VERSION_CODE &&
            isEffectiveForceUpdate(best) &&
            !isDownloading &&
            currentPromptDialog?.isShowing != true
        ) {
            activity.runOnUiThread {
                if (!activity.isFinishing && !activity.isDestroyed) {
                    promptInstall(activity, best)
                }
            }
            return
        }
        val now = System.currentTimeMillis()
        if (now - lastCheckTimestampMs >= RESUME_RECHECK_INTERVAL_MS && !isDownloading) {
            checkForUpdate(activity, silentIfLatest = true)
        }
    }

    fun checkForUpdate(activity: Activity, silentIfLatest: Boolean = true) {
        loadPersistedPolicy(activity)
        lastCheckTimestampMs = System.currentTimeMillis()

        val manifestUrl = BuildConfig.UPDATE_MANIFEST_URL.trim()
        val githubFallbackUrl = "https://api.github.com/repos/${BuildConfig.GITHUB_REPO}/releases/latest"

        executor.execute {
            val fetched = (if (manifestUrl.startsWith("https://")) fetchManifest(manifestUrl) else null)
                ?: fetchManifest(githubFallbackUrl)

            if (fetched != null) {
                lastFetchedManifest = fetched
            }

            val bestInfo = resolveBestUpdateInfo()

            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                if (bestInfo == null) {
                    if (!silentIfLatest) {
                        Toast.makeText(activity, "Could not check for updates right now", Toast.LENGTH_SHORT).show()
                    }
                    return@runOnUiThread
                }
                if (bestInfo.versionCode <= BuildConfig.VERSION_CODE) {
                    if (!silentIfLatest) {
                        Toast.makeText(
                            activity,
                            "You are on the latest version (v${BuildConfig.VERSION_NAME})",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    return@runOnUiThread
                }

                val mustForce = isEffectiveForceUpdate(bestInfo)
                if (silentIfLatest && !mustForce && lastPromptedVersionCode == bestInfo.versionCode) {
                    return@runOnUiThread
                }
                if (isDownloading) return@runOnUiThread
                if (currentPromptDialog?.isShowing == true && currentPromptWasForce == mustForce) {
                    return@runOnUiThread
                }
                lastPromptedVersionCode = bestInfo.versionCode
                promptInstall(activity, bestInfo)
            }
        }
    }

    private fun openHttpsFollowingRedirects(rawUrl: String, connectMs: Int, readMs: Int): HttpURLConnection? {
        var currentUrl = rawUrl.trim()
        for (hop in 0..MAX_REDIRECTS) {
            if (!currentUrl.startsWith("https://")) return null
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = connectMs
                readTimeout = readMs
                instanceFollowRedirects = false
                useCaches = false
                setRequestProperty("User-Agent", "PanelBazaarBD/${BuildConfig.VERSION_NAME} (Android)")
                setRequestProperty("Accept-Encoding", "identity")
                setRequestProperty("Connection", "keep-alive")
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val location = conn.getHeaderField("Location")?.trim()
                conn.disconnect()
                if (location.isNullOrBlank()) return null
                currentUrl = if (location.startsWith("https://")) {
                    location
                } else {
                    URL(URL(currentUrl), location).toString()
                }
                continue
            }
            return conn
        }
        return null
    }

    private fun fetchManifest(manifestUrl: String): UpdateInfo? {
        var conn: HttpURLConnection? = null
        return try {
            conn = openHttpsFollowingRedirects(manifestUrl, 8000, 10000) ?: return null
            if (conn.responseCode !in 200..299) return null
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val json = JSONObject(body)

            if (json.has("assets") && json.has("tag_name") && !json.has("versionCode")) {
                val assets = json.optJSONArray("assets") ?: return null
                var apkUrl = ""
                var manifestAssetUrl = ""
                for (i in 0 until assets.length()) {
                    val asset = assets.optJSONObject(i) ?: continue
                    val name = asset.optString("name", "").lowercase(Locale.US)
                    val dlUrl = asset.optString("browser_download_url", "").trim()
                    if (name == "update-manifest.json" && dlUrl.startsWith("https://")) {
                        manifestAssetUrl = dlUrl
                    } else if (name.endsWith(".apk") && dlUrl.startsWith("https://") && apkUrl.isEmpty()) {
                        apkUrl = dlUrl
                    }
                }
                if (manifestAssetUrl.isNotEmpty() && manifestAssetUrl != manifestUrl) {
                    val nested = fetchManifest(manifestAssetUrl)
                    if (nested != null) return nested
                }
                if (apkUrl.isEmpty()) return null
                val tag = json.optString("tag_name", "").trim()
                val versionCode = parseVersionCodeFromText(json.optString("name", ""))
                    .takeIf { it > 0 }
                    ?: parseVersionCodeFromText(tag)
                if (versionCode <= 0) return null
                val versionName = tag.removePrefix("v").ifEmpty { "1.0.$versionCode" }
                val changelog = json.optString("body", "").trim()
                return UpdateInfo(versionCode, versionName, apkUrl, changelog, false)
            }

            val versionCode = json.optInt("versionCode", 0)
            val versionName = json.optString("versionName", "").trim()
            val apkUrl = json.optString("apkUrl", "").trim()
            val changelog = json.optString("changelog", "").trim()
            val forceUpdate = json.optBoolean("forceUpdate", false)
            if (versionCode <= 0 || !apkUrl.startsWith("https://")) return null
            UpdateInfo(versionCode, versionName.ifEmpty { "1.0.$versionCode" }, apkUrl, changelog, forceUpdate)
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun parseVersionCodeFromText(raw: String): Int {
        val cleaned = raw.trim()
        val match = Regex("(\\d+)\\.(\\d+)\\.(\\d+)").find(cleaned)
        if (match != null) {
            return match.groupValues[3].toIntOrNull() ?: 0
        }
        return Regex("(\\d+)").findAll(cleaned).lastOrNull()?.groupValues?.get(1)?.toIntOrNull() ?: 0
    }

    private fun dp(context: Context, value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics
        ).toInt()

    private fun wrapInDialogCard(activity: Activity, cardContent: LinearLayout): FrameLayout {
        cardContent.setBackgroundResource(R.drawable.bg_native_card)
        val p = dp(activity, 22)
        cardContent.setPadding(p, p, p, p)
        return FrameLayout(activity).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setPadding(dp(activity, 18), dp(activity, 16), dp(activity, 18), dp(activity, 16))
            addView(
                cardContent,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT
                )
            )
        }
    }

    private fun showStyledDialog(
        activity: Activity,
        rootView: View,
        cancelable: Boolean
    ): AlertDialog {
        val dialog = AlertDialog.Builder(activity)
            .setView(rootView)
            .setCancelable(cancelable)
            .create()
        dialog.window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        dialog.show()
        return dialog
    }

    private fun promptInstall(activity: Activity, info: UpdateInfo) {
        try {
            currentPromptDialog?.dismiss()
        } catch (_: Throwable) {}

        val isForce = isEffectiveForceUpdate(info)
        currentPromptWasForce = isForce

        val card = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
        }

        // Top Icon + Header
        val headerRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val iconFrame = FrameLayout(activity).apply {
            setBackgroundResource(if (isForce) R.drawable.bg_native_badge_warn else R.drawable.bg_native_badge_emerald)
            val size = dp(activity, 46)
            layoutParams = LinearLayout.LayoutParams(size, size).apply {
                marginEnd = dp(activity, 14)
            }
            addView(
                ImageView(activity).apply {
                    setImageResource(if (isForce) R.drawable.ic_warning_circle else R.drawable.ic_update_download)
                    val iconSize = dp(activity, 22)
                    layoutParams = FrameLayout.LayoutParams(iconSize, iconSize, Gravity.CENTER)
                }
            )
        }
        val titleCol = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val policyLabel = TextView(activity).apply {
            text = if (isForce) "REQUIRED SECURITY & FEATURE UPDATE" else "NEW APP VERSION AVAILABLE"
            setTextColor(Color.parseColor(if (isForce) "#F59E0B" else "#10B981"))
            textSize = 10.5f
            setTypeface(typeface, Typeface.BOLD)
            letterSpacing = 0.06f
        }
        val titleTv = TextView(activity).apply {
            text = if (isForce) "Update Required" else "Update Ready to Install"
            setTextColor(Color.parseColor("#F8FAFC"))
            textSize = 18f
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(activity, 2), 0, 0)
        }
        titleCol.addView(policyLabel)
        titleCol.addView(titleTv)
        headerRow.addView(iconFrame)
        headerRow.addView(titleCol)
        card.addView(headerRow)

        // Version Diff Strip
        val versionStrip = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundResource(R.drawable.bg_native_inset)
            setPadding(dp(activity, 14), dp(activity, 11), dp(activity, 14), dp(activity, 11))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(activity, 16)
            }
        }
        val currentVerTv = TextView(activity).apply {
            text = "Installed  v${BuildConfig.VERSION_NAME}"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12f
            typeface = Typeface.MONOSPACE
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val arrowTv = TextView(activity).apply {
            text = "→"
            setTextColor(Color.parseColor("#10B981"))
            textSize = 14f
            setPadding(dp(activity, 8), 0, dp(activity, 8), 0)
        }
        val nextVerTv = TextView(activity).apply {
            text = "v${info.versionName}"
            setTextColor(Color.parseColor("#10B981"))
            textSize = 13f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
        }
        versionStrip.addView(currentVerTv)
        versionStrip.addView(arrowTv)
        versionStrip.addView(nextVerTv)
        card.addView(versionStrip)

        // Description
        val bodyTv = TextView(activity).apply {
            text = if (isForce) {
                "Please update now to keep using Panel Bazaar BD. Your account login, wallet balance, and key vault remain completely safe."
            } else {
                "Install the latest release right inside the app without losing your login session or saved keys."
            }
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 13.5f
            setLineSpacing(dp(activity, 4).toFloat(), 1f)
            setPadding(0, dp(activity, 14), 0, 0)
        }
        card.addView(bodyTv)

        // Optional Changelog Scroll Box
        if (info.changelog.isNotEmpty()) {
            val changelogScroll = ScrollView(activity).apply {
                setBackgroundResource(R.drawable.bg_native_inset)
                setPadding(dp(activity, 12), dp(activity, 10), dp(activity, 12), dp(activity, 10))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    topMargin = dp(activity, 12)
                }
            }
            val changelogTv = TextView(activity).apply {
                text = info.changelog
                setTextColor(Color.parseColor("#94A3B8"))
                textSize = 12.5f
                setLineSpacing(dp(activity, 3).toFloat(), 1f)
                maxLines = 7
                movementMethod = ScrollingMovementMethod()
            }
            changelogScroll.addView(changelogTv)
            card.addView(changelogScroll)
        }

        // Primary CTA Button
        var dialogRef: AlertDialog? = null
        val updateBtn = TextView(activity).apply {
            text = "Update Now"
            gravity = Gravity.CENTER
            setBackgroundResource(R.drawable.bg_native_btn_primary)
            setTextColor(Color.WHITE)
            textSize = 14.5f
            setTypeface(typeface, Typeface.BOLD)
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(activity, 48)
            ).apply {
                topMargin = dp(activity, 18)
            }
            setOnClickListener {
                currentPromptDialog = null
                try { dialogRef?.dismiss() } catch (_: Throwable) {}
                startUpdateFlow(activity, info)
            }
        }
        card.addView(updateBtn)

        if (!isForce) {
            val laterBtn = TextView(activity).apply {
                text = "Remind Me Later"
                gravity = Gravity.CENTER
                setBackgroundResource(R.drawable.bg_native_btn_ghost)
                setTextColor(Color.parseColor("#CBD5E1"))
                textSize = 13.5f
                setTypeface(typeface, Typeface.BOLD)
                isClickable = true
                isFocusable = true
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    dp(activity, 44)
                ).apply {
                    topMargin = dp(activity, 10)
                }
                setOnClickListener {
                    currentPromptDialog = null
                    try { dialogRef?.dismiss() } catch (_: Throwable) {}
                }
            }
            card.addView(laterBtn)
        }

        val dialog = showStyledDialog(activity, wrapInDialogCard(activity, card), cancelable = !isForce)
        dialogRef = dialog
        if (isForce) {
            dialog.setCanceledOnTouchOutside(false)
            dialog.setOnKeyListener { _, keyCode, _ ->
                keyCode == KeyEvent.KEYCODE_BACK
            }
        }
        currentPromptDialog = dialog
    }

    private fun startUpdateFlow(activity: Activity, info: UpdateInfo) {
        val isForce = isEffectiveForceUpdate(info)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
            Toast.makeText(
                activity,
                "Allow app installs from this source, then return to complete the update",
                Toast.LENGTH_LONG
            ).show()
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}")
            )
            activity.startActivity(intent)
            return
        }

        if (isDownloading) {
            Toast.makeText(activity, "Update download already in progress…", Toast.LENGTH_SHORT).show()
            return
        }

        isDownloading = true
        val cancelled = AtomicBoolean(false)

        val card = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
        }

        val headerRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val iconFrame = FrameLayout(activity).apply {
            setBackgroundResource(R.drawable.bg_native_badge_emerald)
            val size = dp(activity, 42)
            layoutParams = LinearLayout.LayoutParams(size, size).apply {
                marginEnd = dp(activity, 12)
            }
            addView(
                ImageView(activity).apply {
                    setImageResource(R.drawable.ic_update_download)
                    val iconSize = dp(activity, 20)
                    layoutParams = FrameLayout.LayoutParams(iconSize, iconSize, Gravity.CENTER)
                }
            )
        }
        val titleCol = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val titleTv = TextView(activity).apply {
            text = "Downloading v${info.versionName}"
            setTextColor(Color.parseColor("#F8FAFC"))
            textSize = 16.5f
            setTypeface(typeface, Typeface.BOLD)
        }
        val subTv = TextView(activity).apply {
            text = "Preparing signed installer package…"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12f
        }
        titleCol.addView(titleTv)
        titleCol.addView(subTv)
        val pctTv = TextView(activity).apply {
            text = "0%"
            setTextColor(Color.parseColor("#10B981"))
            textSize = 15f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
        }
        headerRow.addView(iconFrame)
        headerRow.addView(titleCol)
        headerRow.addView(pctTv)
        card.addView(headerRow)

        val progressBar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            max = 100
            progressDrawable = ContextCompat.getDrawable(activity, R.drawable.bg_native_progress)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(activity, 8)
            ).apply {
                topMargin = dp(activity, 18)
            }
        }
        card.addView(progressBar)

        val statusText = TextView(activity).apply {
            text = "Connecting to release mirror…"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12f
            typeface = Typeface.MONOSPACE
            gravity = Gravity.START
            setPadding(0, dp(activity, 10), 0, 0)
        }
        card.addView(statusText)

        var dialogRef: AlertDialog? = null
        if (!isForce) {
            val cancelBtn = TextView(activity).apply {
                text = "Cancel Download"
                gravity = Gravity.CENTER
                setBackgroundResource(R.drawable.bg_native_btn_ghost)
                setTextColor(Color.parseColor("#CBD5E1"))
                textSize = 13f
                setTypeface(typeface, Typeface.BOLD)
                isClickable = true
                isFocusable = true
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    dp(activity, 42)
                ).apply {
                    topMargin = dp(activity, 16)
                }
                setOnClickListener {
                    cancelled.set(true)
                    try { dialogRef?.dismiss() } catch (_: Throwable) {}
                }
            }
            card.addView(cancelBtn)
        }

        val dialog = showStyledDialog(activity, wrapInDialogCard(activity, card), cancelable = false)
        dialogRef = dialog

        executor.execute {
            val apkFile = downloadApk(activity, info.apkUrl, cancelled) { downloadedBytes, totalBytes, bytesPerSec ->
                activity.runOnUiThread {
                    if (activity.isFinishing || activity.isDestroyed || !dialog.isShowing) return@runOnUiThread
                    val dlMb = String.format(Locale.US, "%.2f", downloadedBytes / (1024.0 * 1024.0))
                    val speedStr = formatSpeed(bytesPerSec)
                    if (totalBytes > 0) {
                        val pct = ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
                        val totalMb = String.format(Locale.US, "%.2f", totalBytes / (1024.0 * 1024.0))
                        progressBar.isIndeterminate = false
                        progressBar.progress = pct
                        pctTv.text = "$pct%"
                        subTv.text = "Transferring update package…"
                        statusText.text = "$dlMb MB / $totalMb MB  ·  $speedStr"
                    } else {
                        progressBar.isIndeterminate = true
                        pctTv.text = "…"
                        statusText.text = "$dlMb MB downloaded  ·  $speedStr"
                    }
                }
            }

            activity.runOnUiThread {
                isDownloading = false
                if (dialog.isShowing) {
                    try {
                        dialog.dismiss()
                    } catch (_: Throwable) {}
                }
                if (activity.isFinishing || activity.isDestroyed || cancelled.get()) return@runOnUiThread

                if (apkFile == null) {
                    showDownloadErrorCard(activity, info, isForce)
                    return@runOnUiThread
                }

                installApkFile(activity, apkFile)
            }
        }
    }

    private fun showDownloadErrorCard(activity: Activity, info: UpdateInfo, isForce: Boolean) {
        val errCard = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
        }
        val header = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val iconFrame = FrameLayout(activity).apply {
            setBackgroundResource(R.drawable.bg_native_badge_warn)
            val size = dp(activity, 44)
            layoutParams = LinearLayout.LayoutParams(size, size).apply {
                marginEnd = dp(activity, 12)
            }
            addView(
                ImageView(activity).apply {
                    setImageResource(R.drawable.ic_warning_circle)
                    val iconSize = dp(activity, 22)
                    layoutParams = FrameLayout.LayoutParams(iconSize, iconSize, Gravity.CENTER)
                }
            )
        }
        val titleTv = TextView(activity).apply {
            text = "Update Download Failed"
            setTextColor(Color.parseColor("#F8FAFC"))
            textSize = 17f
            setTypeface(typeface, Typeface.BOLD)
        }
        header.addView(iconFrame)
        header.addView(titleTv)
        errCard.addView(header)

        val msgTv = TextView(activity).apply {
            text = "Could not finish downloading v${info.versionName}. Please verify your internet connection and retry."
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 13.5f
            setLineSpacing(dp(activity, 4).toFloat(), 1f)
            setPadding(0, dp(activity, 12), 0, 0)
        }
        errCard.addView(msgTv)

        var errDialogRef: AlertDialog? = null
        val retryBtn = TextView(activity).apply {
            text = "Retry Download"
            gravity = Gravity.CENTER
            setBackgroundResource(R.drawable.bg_native_btn_primary)
            setTextColor(Color.WHITE)
            textSize = 14f
            setTypeface(typeface, Typeface.BOLD)
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(activity, 46)
            ).apply {
                topMargin = dp(activity, 16)
            }
            setOnClickListener {
                try { errDialogRef?.dismiss() } catch (_: Throwable) {}
                startUpdateFlow(activity, info)
            }
        }
        errCard.addView(retryBtn)

        if (!isForce) {
            val closeBtn = TextView(activity).apply {
                text = "Close"
                gravity = Gravity.CENTER
                setBackgroundResource(R.drawable.bg_native_btn_ghost)
                setTextColor(Color.parseColor("#CBD5E1"))
                textSize = 13.5f
                setTypeface(typeface, Typeface.BOLD)
                isClickable = true
                isFocusable = true
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    dp(activity, 42)
                ).apply {
                    topMargin = dp(activity, 10)
                }
                setOnClickListener {
                    try { errDialogRef?.dismiss() } catch (_: Throwable) {}
                }
            }
            errCard.addView(closeBtn)
        }

        errDialogRef = showStyledDialog(activity, wrapInDialogCard(activity, errCard), cancelable = !isForce)
    }

    private fun installApkFile(activity: Activity, apkFile: File) {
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

    private fun formatSpeed(bytesPerSec: Long): String {
        return if (bytesPerSec >= 1024L * 1024L) {
            String.format(Locale.US, "%.1f MB/s", bytesPerSec / (1024.0 * 1024.0))
        } else {
            "${(bytesPerSec / 1024L).coerceAtLeast(1L)} KB/s"
        }
    }

    private fun downloadApk(
        activity: Activity,
        apkUrl: String,
        cancelled: AtomicBoolean,
        onProgress: (downloaded: Long, total: Long, speedBps: Long) -> Unit
    ): File? {
        if (!apkUrl.startsWith("https://")) return null
        var conn: HttpURLConnection? = null
        return try {
            val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
            val outFile = File(updatesDir, "update.apk")
            if (outFile.exists()) outFile.delete()

            conn = openHttpsFollowingRedirects(apkUrl, 15000, 45000) ?: return null
            if (conn.responseCode !in 200..299) return null
            val contentLength = conn.contentLengthLong
            if (contentLength > MAX_APK_BYTES) return null

            var total = 0L
            val startTimeMs = System.currentTimeMillis()
            var lastUiUpdateMs = 0L

            BufferedInputStream(conn.inputStream, BUFFER_BYTES).use { input ->
                FileOutputStream(outFile).use { output ->
                    val buf = ByteArray(BUFFER_BYTES)
                    var verifiedHeader = false
                    while (true) {
                        if (cancelled.get()) {
                            outFile.delete()
                            return null
                        }
                        val read = input.read(buf)
                        if (read <= 0) break
                        if (!verifiedHeader) {
                            if (read < 2 || buf[0] != 0x50.toByte() || buf[1] != 0x4B.toByte()) {
                                outFile.delete()
                                return null
                            }
                            verifiedHeader = true
                        }
                        total += read
                        if (total > MAX_APK_BYTES) {
                            outFile.delete()
                            return null
                        }
                        output.write(buf, 0, read)

                        val nowMs = System.currentTimeMillis()
                        if (nowMs - lastUiUpdateMs >= 200L) {
                            lastUiUpdateMs = nowMs
                            val elapsedSec = ((nowMs - startTimeMs).coerceAtLeast(250L)) / 1000.0
                            val speed = (total / elapsedSec).toLong()
                            onProgress(total, contentLength, speed)
                        }
                    }
                    output.flush()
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
