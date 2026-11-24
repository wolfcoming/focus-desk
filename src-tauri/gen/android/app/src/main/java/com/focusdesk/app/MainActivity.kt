package com.focusdesk.app

import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.WebView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  // Disable Wry's WebView.goBack() handler. Android back is owned by
  // Tauri AppPlugin + JS onBackButtonPress (see src/android/App.tsx).
  override val handleBackNavigation: Boolean = false

  private var countdownOverlay: CountdownOverlay? = null

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    countdownOverlay = CountdownOverlay(this).also { it.attach(webView) }
  }

  override fun onDestroy() {
    countdownOverlay?.destroy()
    countdownOverlay = null
    super.onDestroy()
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    // Match Android web shell --surface so status/nav/page share one color.
    val pageSurface = Color.parseColor("#f4f8fb")
    WindowCompat.setDecorFitsSystemWindows(window, true)
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    @Suppress("DEPRECATION")
    window.statusBarColor = pageSurface
    @Suppress("DEPRECATION")
    window.navigationBarColor = pageSurface

    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.isAppearanceLightStatusBars = true
    controller.isAppearanceLightNavigationBars = true

    findViewById<View>(android.R.id.content).setBackgroundColor(pageSurface)
  }
}
