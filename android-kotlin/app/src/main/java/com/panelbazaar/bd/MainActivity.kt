package com.panelbazaar.bd

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import androidx.webkit.WebViewAssetLoader
import com.google.firebase.messaging.FirebaseMessaging
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private lateinit var progressBar: ProgressBar
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private val bgExecutor = Executors.newSingleThreadScheduledExecutor()

    private val baseHost: String? by lazy {
        Uri.parse(BuildConfig.WEB_APP_URL).host?.lowercase()
    }

    @Volatile
    private var currentPageTrusted = false

    // Standalone mode: the built web app is bundled in the APK and served from a
    // virtual https origin, so no hosting is needed. Only used when WEB_APP_URL
    // points at that virtual host (the default).
    private val assetLoader: WebViewAssetLoader by lazy {
        WebViewAssetLoader.Builder()
            .setDomain(STANDALONE_HOST)
            .addPathHandler("/", SpaAssetPathHandler(this))
            .build()
    }

    private val tokenReadyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (currentPageTrusted) {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('pb:fcm-token-ready'));",
                    null
                )
            }
        }
    }

    private val requestNotifPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        NotificationHelper.ensureChannels(this)
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        NotificationHelper.ensureChannels(this)
        requestNotificationPermissionIfNeeded()
        initFcmTokenQuietly()

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }
        swipeRefresh = SwipeRefreshLayout(this).apply {
            setColorSchemeColors(ContextCompat.getColor(this@MainActivity, R.color.brand_accent))
            setProgressBackgroundColorSchemeColor(Color.parseColor("#111114"))
        }
        webView = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
        }
        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = false
            max = 100
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                8
            )
        }

        swipeRefresh.addView(webView)
        root.addView(swipeRefresh)
        root.addView(progressBar)
        setContentView(root)

        configureWebView()

        swipeRefresh.setOnRefreshListener {
            webView.reload()
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        val startPath = NotificationHelper.sanitizePath(
            intent?.getStringExtra(NotificationHelper.EXTRA_TARGET_PATH)
        )
        loadAppPath(startPath)
        AppUpdater.checkForUpdate(this, silentIfLatest = true)
    }

    override fun onStart() {
        super.onStart()
        ContextCompat.registerReceiver(
            this,
            tokenReadyReceiver,
            IntentFilter(MyFirebaseMessagingService.ACTION_FCM_TOKEN_UPDATED),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
    }

    override fun onStop() {
        try {
            unregisterReceiver(tokenReadyReceiver)
        } catch (_: Throwable) {
            // Receiver already unregistered
        }
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        NotificationHelper.clearUnreadBadge(this)
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        NotificationHelper.clearUnreadBadge(this)
        val path = intent.getStringExtra(NotificationHelper.EXTRA_TARGET_PATH)
        if (!path.isNullOrBlank()) {
            loadAppPath(NotificationHelper.sanitizePath(path))
        }
    }

    override fun onDestroy() {
        bgExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun loadAppPath(path: String) {
        val base = BuildConfig.WEB_APP_URL.trimEnd('/')
        val target = "$base$path"
        currentPageTrusted = isTrustedUrl(target)
        webView.loadUrl(target)
    }

    private fun isTrustedUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val uri = Uri.parse(url)
        return uri.scheme.equals("https", ignoreCase = true) &&
            !baseHost.isNullOrBlank() &&
            uri.host?.lowercase() == baseHost
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
        }

        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): android.webkit.WebResourceResponse? {
                val uri = request?.url ?: return null
                if (baseHost == STANDALONE_HOST && uri.host?.lowercase() == STANDALONE_HOST) {
                    return assetLoader.shouldInterceptRequest(uri)
                }
                return null
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                currentPageTrusted = isTrustedUrl(url)
                super.onPageStarted(view, url, favicon)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                currentPageTrusted = isTrustedUrl(url)
                swipeRefresh.isRefreshing = false
                CookieManager.getInstance().flush()
                super.onPageFinished(view, url)
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return true
                if (scheme == "https" && uri.host?.lowercase() == baseHost) {
                    return false
                }
                if (scheme == "https" || scheme == "http" || scheme == "mailto" || scheme == "tel") {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Throwable) {
                        Toast.makeText(this@MainActivity, "No app found to open link", Toast.LENGTH_SHORT).show()
                    }
                    return true
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress in 1..99) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return try {
                    val intent = fileChooserParams?.createIntent()
                        ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "image/*"
                        }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Throwable) {
                    filePathCallback = null
                    false
                }
            }
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                requestNotifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun initFcmTokenQuietly() {
        try {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
                if (!token.isNullOrBlank()) {
                    getSharedPreferences("pb_native_prefs", MODE_PRIVATE)
                        .edit()
                        .putString("fcm_token", token)
                        .apply()
                    runOnUiThread {
                        if (currentPageTrusted && ::webView.isInitialized) {
                            webView.evaluateJavascript(
                                "window.dispatchEvent(new CustomEvent('pb:fcm-token-ready'));",
                                null
                            )
                        }
                    }
                }
            }
            FirebaseMessaging.getInstance().subscribeToTopic("all_users")
        } catch (_: Throwable) {
            // Firebase google-services.json not bundled yet; local notifications still work
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun isNativeApp(): Boolean = true

        @JavascriptInterface
        fun getAppVersionCode(): Int = BuildConfig.VERSION_CODE

        @JavascriptInterface
        fun getAppVersionName(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun checkForUpdate() {
            if (!currentPageTrusted) return
            runOnUiThread {
                AppUpdater.checkForUpdate(this@MainActivity, silentIfLatest = false)
            }
        }

        @JavascriptInterface
        fun getFcmToken(): String {
            if (!currentPageTrusted) return ""
            return getSharedPreferences("pb_native_prefs", MODE_PRIVATE)
                .getString("fcm_token", "") ?: ""
        }

        @JavascriptInterface
        fun copyToClipboard(text: String) {
            if (!currentPageTrusted) return
            runOnUiThread {
                val clipboard = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("Panel Bazaar", text))
                webView.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
            }
        }

        @JavascriptInterface
        fun hapticFeedback() {
            if (!currentPageTrusted) return
            runOnUiThread {
                webView.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            }
        }

        @JavascriptInterface
        fun shareText(title: String, text: String) {
            if (!currentPageTrusted) return
            runOnUiThread {
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                startActivity(Intent.createChooser(sendIntent, title.ifBlank { "Share" }))
            }
        }

        @JavascriptInterface
        fun getUnreadBadgeCount(): Int {
            if (!currentPageTrusted) return 0
            return NotificationHelper.getUnreadBadgeCount(applicationContext)
        }

        @JavascriptInterface
        fun clearBadge() {
            if (!currentPageTrusted) return
            NotificationHelper.clearUnreadBadge(applicationContext)
        }

        @JavascriptInterface
        fun showNotification(
            title: String,
            body: String,
            channelId: String,
            targetPath: String,
            imageUrl: String,
            copyText: String
        ) {
            if (!currentPageTrusted) return
            try {
                bgExecutor.execute {
                    NotificationHelper.showNotification(
                        context = applicationContext,
                        title = title,
                        body = body,
                        channelId = channelId,
                        targetPath = targetPath,
                        imageUrl = imageUrl,
                        copyText = copyText
                    )
                }
            } catch (_: Throwable) {
                // Ignore if activity executor is already shutting down
            }
        }

        @JavascriptInterface
        fun scheduleNotification(
            title: String,
            body: String,
            channelId: String,
            targetPath: String,
            delaySeconds: Int
        ) {
            if (!currentPageTrusted) return
            val safeDelay = delaySeconds.coerceIn(1, 300)
            try {
                bgExecutor.schedule({
                    NotificationHelper.showNotification(
                        context = applicationContext,
                        title = title,
                        body = body,
                        channelId = channelId,
                        targetPath = targetPath
                    )
                }, safeDelay.toLong(), TimeUnit.SECONDS)
            } catch (_: Throwable) {
                // Ignore if activity executor is already shutting down
            }
        }

        @JavascriptInterface
        fun authenticateBiometric(callbackName: String) {
            if (!currentPageTrusted) return
            if (!callbackName.matches(Regex("^[A-Za-z0-9_]{1,64}$"))) return
            runOnUiThread {
                val bm = BiometricManager.from(this@MainActivity)
                val authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL
                if (bm.canAuthenticate(authenticators) != BiometricManager.BIOMETRIC_SUCCESS) {
                    webView.evaluateJavascript("window.$callbackName && window.$callbackName(false);", null)
                    return@runOnUiThread
                }
                val prompt = BiometricPrompt(
                    this@MainActivity,
                    ContextCompat.getMainExecutor(this@MainActivity),
                    object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                            webView.evaluateJavascript("window.$callbackName && window.$callbackName(true);", null)
                        }

                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                            webView.evaluateJavascript("window.$callbackName && window.$callbackName(false);", null)
                        }
                    }
                )
                val info = BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Verify Identity")
                    .setSubtitle("Unlock your Panel Bazaar BD vault")
                    .setAllowedAuthenticators(authenticators)
                    .build()
                prompt.authenticate(info)
            }
        }
    }

    companion object {
        const val STANDALONE_HOST = "appassets.androidplatform.net"
    }
}
