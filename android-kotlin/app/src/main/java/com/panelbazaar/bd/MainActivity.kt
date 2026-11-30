package com.panelbazaar.bd

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import androidx.webkit.WebViewAssetLoader
import com.google.firebase.messaging.FirebaseMessaging
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private lateinit var progressBar: ProgressBar
    private lateinit var externalNavBar: LinearLayout
    private lateinit var externalDomainText: TextView
    private lateinit var externalSubText: TextView
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorDetailText: TextView
    private lateinit var splashOverlay: LinearLayout
    private var splashDismissed = false
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private val bgExecutor = Executors.newSingleThreadScheduledExecutor()
    private var lastRequestedPath: String = "/"

    private val baseHost: String? by lazy {
        Uri.parse(BuildConfig.WEB_APP_URL).host?.lowercase()
    }

    private val isStandaloneMode: Boolean by lazy {
        baseHost == STANDALONE_HOST
    }

    @Volatile
    private var currentPageTrusted = false

    @Volatile
    private var activePaymentFlow = false

    @Volatile
    private var activePaymentHost: String? = null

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

        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        NotificationHelper.ensureChannels(this)
        requestNotificationPermissionIfNeeded()
        initFcmTokenQuietly()

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#050608"))
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        swipeRefresh = SwipeRefreshLayout(this).apply {
            setColorSchemeColors(ContextCompat.getColor(this@MainActivity, R.color.brand_accent))
            setProgressBackgroundColorSchemeColor(Color.parseColor("#12151E"))
        }
        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#050608"))
        }
        swipeRefresh.setOnChildScrollUpCallback { _, _ ->
            errorOverlay.visibility != View.VISIBLE && webView.scrollY > 0
        }

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = false
            max = 100
            progressDrawable = ContextCompat.getDrawable(this@MainActivity, R.drawable.bg_native_progress)
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                dp(3)
            )
        }

        // Branded initial splash overlay (fades out once WebView commits first paint)
        val splashIconBox = FrameLayout(this).apply {
            setBackgroundResource(R.drawable.bg_native_inset)
            val boxSize = dp(72)
            layoutParams = LinearLayout.LayoutParams(boxSize, boxSize).apply {
                bottomMargin = dp(18)
            }
            addView(
                ImageView(this@MainActivity).apply {
                    setImageResource(R.drawable.ic_brand_emblem)
                    val iconSize = dp(34)
                    layoutParams = FrameLayout.LayoutParams(iconSize, iconSize, Gravity.CENTER)
                }
            )
        }
        val splashTitle = TextView(this).apply {
            text = getString(R.string.app_name)
            setTextColor(Color.parseColor("#F8FAFC"))
            textSize = 21f
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
        }
        val splashSub = TextView(this).apply {
            text = "Instant Digital Store & Key Vault"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12.5f
            gravity = Gravity.CENTER
            setPadding(0, dp(4), 0, dp(22))
        }
        val splashLoader = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            progressDrawable = ContextCompat.getDrawable(this@MainActivity, R.drawable.bg_native_progress)
            layoutParams = LinearLayout.LayoutParams(dp(110), dp(3))
        }
        splashOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#050608"))
            setPadding(dp(24), dp(24), dp(24), dp(24))
            addView(splashIconBox)
            addView(splashTitle)
            addView(splashSub)
            addView(splashLoader)
        }

        // Elevated OLED Error Card Overlay
        val errorIconWrap = FrameLayout(this).apply {
            setBackgroundResource(R.drawable.bg_native_badge_warn)
            val badgeSize = dp(56)
            layoutParams = LinearLayout.LayoutParams(badgeSize, badgeSize).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = dp(16)
            }
            addView(
                ImageView(this@MainActivity).apply {
                    setImageResource(R.drawable.ic_wifi_off)
                    val iconSize = dp(26)
                    layoutParams = FrameLayout.LayoutParams(iconSize, iconSize, Gravity.CENTER)
                }
            )
        }
        val errorTitle = TextView(this).apply {
            text = "Connection Interrupted"
            setTextColor(Color.parseColor("#F8FAFC"))
            textSize = 18.5f
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
        }
        errorDetailText = TextView(this).apply {
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 13f
            gravity = Gravity.CENTER
            setLineSpacing(dp(4).toFloat(), 1f)
            setPadding(0, dp(8), 0, dp(20))
        }
        val retryBtn = TextView(this).apply {
            text = "Retry Connection"
            gravity = Gravity.CENTER
            setBackgroundResource(R.drawable.bg_native_btn_primary)
            setTextColor(Color.WHITE)
            textSize = 14f
            setTypeface(typeface, Typeface.BOLD)
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(48)
            )
            setOnClickListener {
                errorOverlay.visibility = View.GONE
                loadAppPath(lastRequestedPath)
            }
        }
        val homeFallbackBtn = TextView(this).apply {
            text = "Reload Store Home"
            gravity = Gravity.CENTER
            setBackgroundResource(R.drawable.bg_native_btn_ghost)
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 13.5f
            setTypeface(typeface, Typeface.BOLD)
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(44)
            ).apply {
                topMargin = dp(10)
            }
            setOnClickListener {
                errorOverlay.visibility = View.GONE
                loadAppPath("/")
            }
        }
        val errorCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundResource(R.drawable.bg_native_card)
            val cardPad = dp(24)
            setPadding(cardPad, cardPad, cardPad, cardPad)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            addView(errorIconWrap)
            addView(errorTitle)
            addView(errorDetailText)
            addView(retryBtn)
            addView(homeFallbackBtn)
        }
        errorOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#050608"))
            setPadding(dp(24), dp(24), dp(24), dp(24))
            visibility = View.GONE
            addView(errorCard)
        }

        val contentContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#050608"))
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
            addView(
                errorOverlay,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
            addView(
                splashOverlay,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }

        val extBackBtn = ImageButton(this).apply {
            setImageResource(R.drawable.ic_nav_back)
            setBackgroundResource(R.drawable.bg_native_icon_btn)
            contentDescription = "Back"
            scaleType = ImageView.ScaleType.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(38), dp(38))
            setOnClickListener {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    loadAppPath("/")
                }
            }
        }
        val extLockIcon = ImageView(this).apply {
            setImageResource(R.drawable.ic_shield_lock)
            layoutParams = LinearLayout.LayoutParams(dp(14), dp(14)).apply {
                marginEnd = dp(6)
            }
        }
        externalDomainText = TextView(this).apply {
            setTextColor(Color.parseColor("#F8FAFC"))
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        externalSubText = TextView(this).apply {
            text = "Secured In-App Session"
            setTextColor(Color.parseColor("#10B981"))
            textSize = 10.5f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        val extDomainRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(extLockIcon)
            addView(externalDomainText)
        }
        val extTitleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), 0, dp(8), 0)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            addView(extDomainRow)
            addView(externalSubText)
        }
        val extRefreshBtn = ImageButton(this).apply {
            setImageResource(R.drawable.ic_nav_refresh)
            setBackgroundResource(R.drawable.bg_native_icon_btn)
            contentDescription = "Reload page"
            scaleType = ImageView.ScaleType.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(38), dp(38)).apply {
                marginEnd = dp(8)
            }
            setOnClickListener {
                webView.reload()
            }
        }
        val extStoreBtn = TextView(this).apply {
            text = "Store"
            gravity = Gravity.CENTER
            setBackgroundResource(R.drawable.bg_native_btn_ghost)
            setTextColor(Color.parseColor("#10B981"))
            textSize = 12.5f
            setTypeface(typeface, Typeface.BOLD)
            setPadding(dp(14), 0, dp(14), 0)
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                dp(38)
            )
            setOnClickListener {
                loadAppPath("/")
            }
        }
        val extBarRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(8), dp(12), dp(8))
            addView(extBackBtn)
            addView(extTitleCol)
            addView(extRefreshBtn)
            addView(extStoreBtn)
        }
        val extBottomDivider = View(this).apply {
            setBackgroundColor(Color.parseColor("#1F2430"))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1))
        }
        externalNavBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0B0D12"))
            visibility = View.GONE
            addView(extBarRow)
            addView(extBottomDivider)
        }

        val webContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            addView(
                swipeRefresh,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
            addView(progressBar)
        }

        val shellLayout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
            addView(
                externalNavBar,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
            )
            addView(webContainer)
        }

        swipeRefresh.addView(contentContainer)
        root.addView(shellLayout)
        setContentView(root)

        configureWebView()

        swipeRefresh.setOnRefreshListener {
            val hadError = errorOverlay.visibility == View.VISIBLE
            errorOverlay.visibility = View.GONE
            if (hadError || webView.url.isNullOrBlank() || webView.url == "about:blank") {
                loadAppPath(lastRequestedPath)
            } else {
                webView.reload()
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else if (!currentPageTrusted) {
                    loadAppPath("/")
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        val deepLinkPath = extractDeepLinkPath(intent?.data)
        val startPath = deepLinkPath ?: NotificationHelper.sanitizePath(
            intent?.getStringExtra(NotificationHelper.EXTRA_TARGET_PATH)
        )
        loadAppPath(startPath)
        splashOverlay.postDelayed({ dismissSplash() }, 3500L)
        AppUpdater.checkForUpdate(this, silentIfLatest = true)
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()

    private fun dismissSplash() {
        if (splashDismissed || !::splashOverlay.isInitialized) return
        splashDismissed = true
        if (splashOverlay.visibility != View.VISIBLE) return
        splashOverlay.animate()
            .alpha(0f)
            .setDuration(200L)
            .withEndAction {
                splashOverlay.visibility = View.GONE
            }
            .start()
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
        AppUpdater.onHostResume(this)
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        NotificationHelper.clearUnreadBadge(this)
        val deepLinkPath = extractDeepLinkPath(intent.data)
        if (!deepLinkPath.isNullOrBlank()) {
            activePaymentFlow = false
            activePaymentHost = null
            loadAppPath(deepLinkPath)
            return
        }
        val path = intent.getStringExtra(NotificationHelper.EXTRA_TARGET_PATH)
        if (!path.isNullOrBlank()) {
            loadAppPath(NotificationHelper.sanitizePath(path))
        }
    }

    override fun onDestroy() {
        bgExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun extractDeepLinkPath(data: Uri?): String? {
        if (data == null) return null
        if (!data.scheme.equals("panelbazaar", ignoreCase = true)) return null
        val hostPart = data.host?.trim('/').orEmpty()
        val pathPart = data.path?.trim('/').orEmpty()
        val combined = when {
            hostPart.isNotEmpty() && pathPart.isNotEmpty() -> "/$hostPart/$pathPart"
            hostPart.isNotEmpty() -> "/$hostPart"
            pathPart.isNotEmpty() -> "/$pathPart"
            else -> "/"
        }
        val query = data.encodedQuery?.takeIf { it.isNotBlank() }?.let { "?$it" }.orEmpty()
        return "$combined$query"
    }

    private fun loadAppPath(path: String) {
        lastRequestedPath = path.ifBlank { "/" }
        val base = BuildConfig.WEB_APP_URL.trimEnd('/')
        val target = "$base$lastRequestedPath"
        currentPageTrusted = isTrustedUrl(target)
        if (currentPageTrusted) {
            activePaymentFlow = false
            activePaymentHost = null
        }
        webView.loadUrl(target)
    }

    private fun isTrustedUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val uri = Uri.parse(url)
        return uri.scheme.equals("https", ignoreCase = true) &&
            !baseHost.isNullOrBlank() &&
            uri.host?.lowercase() == baseHost
    }

    private fun hostMatchesDomain(host: String?, domain: String): Boolean {
        val h = host?.lowercase() ?: return false
        val d = domain.lowercase()
        return h == d || h.endsWith(".$d")
    }

    private fun isPaymentGatewayHost(host: String?): Boolean {
        val h = host?.lowercase() ?: return false
        val active = activePaymentHost
        if (!active.isNullOrBlank() && hostMatchesDomain(h, active)) return true
        return KNOWN_PAYMENT_DOMAINS.any { hostMatchesDomain(h, it) }
    }

    private fun buildStoreCallbackPath(uri: Uri): String? {
        val path = uri.path ?: "/"
        val query = uri.encodedQuery?.takeIf { it.isNotBlank() }?.let { "?$it" }.orEmpty()
        val host = uri.host?.lowercase().orEmpty()

        val isCallbackRoute =
            path.startsWith("/topup-success") ||
                path.startsWith("/topup_success") ||
                path.startsWith("/add-fund") ||
                path.startsWith("/transactions") ||
                path.startsWith("/orders")

        if (isCallbackRoute) {
            val normalizedPath = if (path.startsWith("/topup_success")) "/topup-success" else path
            return "$normalizedPath$query"
        }

        val hasPaymentParams =
            uri.getQueryParameter("session_id") != null ||
                uri.getQueryParameter("txn_id") != null ||
                uri.getQueryParameter("transaction_id") != null

        val isKnownStoreDomain =
            host.endsWith(".pages.dev") ||
                host.endsWith(".netlify.app") ||
                host.endsWith(".great-site.net") ||
                host.endsWith(".page.gd")

        if (isKnownStoreDomain || (hasPaymentParams && !isPaymentGatewayHost(host))) {
            val safePath = if (path.isBlank()) "/" else path
            return "$safePath$query"
        }

        return null
    }

    private fun updateExternalNavBar(url: String?, trusted: Boolean) {
        if (trusted || url.isNullOrBlank() || url == "about:blank") {
            externalNavBar.visibility = View.GONE
        } else {
            val host = try { Uri.parse(url).host?.lowercase() } catch (_: Throwable) { null }
            externalDomainText.text = host ?: "External Page"
            externalSubText.text = if (isPaymentGatewayHost(host)) "Secured Payment Checkout" else "In-App Browser"
            externalNavBar.visibility = View.VISIBLE
        }
    }

    private fun isOAuthUrl(uri: Uri): Boolean {
        if (!uri.scheme.equals("https", ignoreCase = true)) return false
        val host = uri.host?.lowercase() ?: return false
        if (hostMatchesDomain(host, "accounts.google.com")) return true
        val path = uri.path.orEmpty()
        return hostMatchesDomain(host, "supabase.co") && path.startsWith("/auth/v1/authorize")
    }

    private fun openCustomTab(url: String) {
        try {
            val colorParams = CustomTabColorSchemeParams.Builder()
                .setToolbarColor(Color.parseColor("#0A0B0E"))
                .setNavigationBarColor(Color.parseColor("#0A0B0E"))
                .build()
            val customTabsIntent = CustomTabsIntent.Builder()
                .setDefaultColorSchemeParams(colorParams)
                .setShowTitle(true)
                .setUrlBarHidingEnabled(true)
                .build()
            customTabsIntent.launchUrl(this, Uri.parse(url))
        } catch (_: Throwable) {
            webView.loadUrl(url)
        }
    }

    private fun handleUriNavigation(uri: Uri, isForMainFrame: Boolean): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return true

        if (scheme == "panelbazaar") {
            extractDeepLinkPath(uri)?.let { path ->
                activePaymentFlow = false
                activePaymentHost = null
                loadAppPath(path)
            }
            return true
        }

        if (scheme == "https" && uri.host?.lowercase() == baseHost) {
            activePaymentFlow = false
            activePaymentHost = null
            return false
        }

        if (!isForMainFrame && (scheme == "https" || scheme == "http")) {
            return false
        }

        if (scheme == "https" && isOAuthUrl(uri)) {
            openCustomTab(uri.toString())
            return true
        }

        if (scheme == "https" && activePaymentFlow) {
            buildStoreCallbackPath(uri)?.let { callbackPath ->
                activePaymentFlow = false
                activePaymentHost = null
                loadAppPath(callbackPath)
                return true
            }
            return false
        }

        if (scheme == "https" && isPaymentGatewayHost(uri.host)) {
            activePaymentFlow = true
            return false
        }

        if (scheme == "intent") {
            try {
                val parsedIntent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    parsedIntent.addFlags(Intent.FLAG_ACTIVITY_REQUIRE_NON_BROWSER)
                }
                try {
                    startActivity(parsedIntent)
                    return true
                } catch (_: Throwable) {
                    val fallbackUrl = parsedIntent.getStringExtra("browser_fallback_url")
                    if (!fallbackUrl.isNullOrBlank() && (fallbackUrl.startsWith("https://") || fallbackUrl.startsWith("http://"))) {
                        webView.loadUrl(fallbackUrl)
                        return true
                    }
                }
            } catch (_: Throwable) {
                // Fall through
            }
            return true
        }

        if (scheme == "mailto" || scheme == "tel" ||
            scheme == "bkash" || scheme == "nagad" || scheme == "rocket" || scheme == "upay" ||
            scheme == "whatsapp" || scheme == "tg" || scheme == "fb-messenger"
        ) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            } catch (_: Throwable) {
                Toast.makeText(this@MainActivity, "App not installed on device", Toast.LENGTH_SHORT).show()
            }
            return true
        }

        if ((scheme == "https" || scheme == "http") && EXTERNAL_SOCIAL_DOMAINS.any { hostMatchesDomain(uri.host, it) }) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    val appIntent = Intent(Intent.ACTION_VIEW, uri).apply {
                        addFlags(Intent.FLAG_ACTIVITY_REQUIRE_NON_BROWSER)
                    }
                    startActivity(appIntent)
                    return true
                } catch (_: Throwable) {
                    // No native app installed — open inside in-app WebView instead of Chrome
                    return false
                }
            }
            return false
        }

        // Keep all remaining https/http links strictly inside the in-app WebView
        if (scheme == "https" || scheme == "http") {
            return false
        }

        return true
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
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            useWideViewPort = true
            loadWithOverviewMode = true
            if (isStandaloneMode) {
                cacheMode = WebSettings.LOAD_NO_CACHE
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            try {
                val request = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mimetype)
                    addRequestHeader("User-Agent", userAgent)
                    val cookies = CookieManager.getInstance().getCookie(url)
                    if (!cookies.isNullOrBlank()) {
                        addRequestHeader("cookie", cookies)
                    }
                    val fileName = URLUtil.guessFileName(url, contentDisposition, mimetype)
                    setTitle(fileName)
                    setDescription("Downloading file…")
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                }
                val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(request)
                Toast.makeText(this@MainActivity, "Downloading inside app…", Toast.LENGTH_SHORT).show()
            } catch (_: Throwable) {
                Toast.makeText(this@MainActivity, "Could not start download", Toast.LENGTH_SHORT).show()
            }
        }

        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): android.webkit.WebResourceResponse? {
                val uri = request?.url ?: return null
                if (isStandaloneMode && uri.host?.lowercase() == STANDALONE_HOST) {
                    return assetLoader.shouldInterceptRequest(uri)
                }
                return null
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                val trusted = isTrustedUrl(url)
                currentPageTrusted = trusted
                if (trusted) {
                    activePaymentFlow = false
                    activePaymentHost = null
                }
                updateExternalNavBar(url, trusted)
                swipeRefresh.isEnabled = trusted || !activePaymentFlow
                errorOverlay.visibility = View.GONE
                super.onPageStarted(view, url, favicon)
            }

            override fun onPageCommitVisible(view: WebView?, url: String?) {
                swipeRefresh.isRefreshing = false
                dismissSplash()
                super.onPageCommitVisible(view, url)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                val trusted = isTrustedUrl(url)
                currentPageTrusted = trusted
                if (trusted) {
                    activePaymentFlow = false
                    activePaymentHost = null
                }
                updateExternalNavBar(url, trusted)
                swipeRefresh.isEnabled = trusted || !activePaymentFlow
                swipeRefresh.isRefreshing = false
                progressBar.visibility = View.GONE
                dismissSplash()
                CookieManager.getInstance().flush()
                if (isStandaloneMode && trusted && view != null) {
                    view.evaluateJavascript(
                        "if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister();});});}",
                        null
                    )
                }
                super.onPageFinished(view, url)
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    swipeRefresh.isEnabled = true
                    swipeRefresh.isRefreshing = false
                    progressBar.visibility = View.GONE
                    dismissSplash()
                    errorDetailText.text = error?.description?.toString()
                        ?: "Check your internet connection and try again."
                    errorOverlay.visibility = View.VISIBLE
                }
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                swipeRefresh.isEnabled = true
                swipeRefresh.isRefreshing = false
                progressBar.visibility = View.GONE
                dismissSplash()
                errorDetailText.text = "Display renderer restarted. Tap Retry Connection to reload."
                errorOverlay.visibility = View.VISIBLE
                return true
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                return handleUriNavigation(uri, request.isForMainFrame)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun getDefaultVideoPoster(): Bitmap {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val href = view?.hitTestResult?.extra
                if (!href.isNullOrBlank()) {
                    val uri = try { Uri.parse(href) } catch (_: Throwable) { null }
                    if (uri != null) {
                        if (!handleUriNavigation(uri, true)) {
                            webView.loadUrl(href)
                        }
                        return false
                    }
                }
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val tempWebView = WebView(this@MainActivity)
                tempWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        tempView: WebView?,
                        request: WebResourceRequest?
                    ): Boolean {
                        val targetUri = request?.url
                        if (targetUri != null && !handleUriNavigation(targetUri, true)) {
                            this@MainActivity.webView.loadUrl(targetUri.toString())
                        }
                        tempView?.post { tempView.destroy() }
                        return true
                    }
                }
                transport.webView = tempWebView
                resultMsg.sendToTarget()
                return true
            }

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
        fun openInAppAuth(authUrl: String) {
            if (!currentPageTrusted) return
            val parsed = try { Uri.parse(authUrl) } catch (_: Throwable) { null } ?: return
            if (!parsed.scheme.equals("https", ignoreCase = true)) return
            runOnUiThread {
                openCustomTab(authUrl)
            }
        }

        @JavascriptInterface
        fun preparePaymentCheckout(checkoutUrl: String) {
            if (!currentPageTrusted) return
            val parsed = try { Uri.parse(checkoutUrl) } catch (_: Throwable) { null } ?: return
            if (!parsed.scheme.equals("https", ignoreCase = true)) return
            val host = parsed.host?.lowercase()?.takeIf { it.isNotBlank() } ?: return
            activePaymentHost = host
            activePaymentFlow = true
        }

        @JavascriptInterface
        fun openPaymentCheckout(checkoutUrl: String) {
            if (!currentPageTrusted) return
            val parsed = try { Uri.parse(checkoutUrl) } catch (_: Throwable) { null } ?: return
            if (!parsed.scheme.equals("https", ignoreCase = true)) return
            val host = parsed.host?.lowercase()?.takeIf { it.isNotBlank() } ?: return
            activePaymentHost = host
            activePaymentFlow = true
            runOnUiThread {
                swipeRefresh.isEnabled = false
                webView.loadUrl(checkoutUrl)
            }
        }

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
        fun syncRemoteUpdateConfig(
            versionCode: Int,
            versionName: String,
            apkUrl: String,
            changelog: String,
            forceUpdate: Boolean,
            minVersionCode: Int
        ) {
            if (!currentPageTrusted) return
            AppUpdater.syncRemoteConfig(
                activity = this@MainActivity,
                versionCode = versionCode,
                versionName = versionName,
                apkUrl = apkUrl,
                changelog = changelog,
                forceUpdate = forceUpdate,
                minVersionCode = minVersionCode
            )
        }

        @JavascriptInterface
        fun installRemoteUpdate(
            versionCode: Int,
            versionName: String,
            apkUrl: String,
            changelog: String,
            forceUpdate: Boolean
        ) {
            if (!currentPageTrusted) return
            AppUpdater.installRemoteUpdate(
                activity = this@MainActivity,
                versionCode = versionCode,
                versionName = versionName,
                apkUrl = apkUrl,
                changelog = changelog,
                forceUpdate = forceUpdate
            )
        }

        @JavascriptInterface
        fun setLauncherIconStyle(style: String) {
            if (!currentPageTrusted) return
            LauncherIconManager.applyIconStyle(applicationContext, style)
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
        private val KNOWN_PAYMENT_DOMAINS = listOf(
            "verifytaka.com",
            "bkash.com",
            "bka.sh",
            "mynagad.com",
            "nagad.com.bd",
            "sslcommerz.com",
            "uddoktapay.com",
            "rupantorpay.com",
            "piprapay.com",
            "aamarpay.com",
            "shurjopay.com.bd",
            "paystation.com.bd"
        )
        private val EXTERNAL_SOCIAL_DOMAINS = listOf(
            "wa.me",
            "whatsapp.com",
            "t.me",
            "telegram.me",
            "facebook.com",
            "fb.com",
            "youtube.com",
            "youtu.be",
            "m.me"
        )
    }
}
