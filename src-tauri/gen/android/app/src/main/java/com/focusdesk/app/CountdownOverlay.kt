package com.focusdesk.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import java.util.Locale

/**
 * Native floating countdown used on Android. The webview cannot draw over
 * other apps, so the visible widget is a real WindowManager view driven by a
 * small JavaScript bridge. The app's React timer remains authoritative: this
 * class only mirrors state, runs a local ticker so the numbers keep moving
 * while the app is backgrounded, and forwards button presses back to JS.
 */
class CountdownOverlay(private val activity: Activity) {
    private val windowManager = activity.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private var webView: WebView? = null

    private var rootView: View? = null
    private var timeText: TextView? = null
    private var toggleButton: Button? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    private var status = "idle"
    private var endAt = 0L
    private var lastRemaining = 0L
    private var ticking = false

    // Drag state: pointer position when the gesture started and the view's
    // position at that moment, so dragging never jumps the widget.
    private var dragPointerX = 0f
    private var dragPointerY = 0f
    private var dragOriginX = 0
    private var dragOriginY = 0

    private val ticker = object : Runnable {
        override fun run() {
            if (!ticking) return
            if (status == "running" && endAt > 0) {
                val left = ((endAt - System.currentTimeMillis()) / 1000).coerceAtLeast(0)
                lastRemaining = left
                renderTime(left)
                if (left <= 0L) {
                    status = "finished"
                    endAt = 0L
                    renderTime(0)
                    dispatchAction("finish")
                }
            }
            mainHandler.postDelayed(this, 250)
        }
    }

    fun attach(webView: WebView) {
        this.webView = webView
        webView.addJavascriptInterface(Bridge(), "CountdownNative")
    }

    private fun dp(value: Float): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, activity.resources.displayMetrics).toInt()

    fun canDrawOverlays(): Boolean = Settings.canDrawOverlays(activity)

    fun requestPermission() {
        if (canDrawOverlays()) return
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + activity.packageName),
            )
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.startActivity(intent)
        } catch (_: Exception) {
            // Some OEM skins block the settings intent; the JS side will still
            // see canDrawOverlays() == false and keep showing guidance.
        }
    }

    @SuppressLint("InflateParams", "ClickableViewAccessibility")
    private fun buildView(): View {
        val density = activity.resources.displayMetrics.density
        fun px(dip: Float) = (dip * density).toInt()

        val card = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(dp(180f), LinearLayout.LayoutParams.WRAP_CONTENT)
        }
        val background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = px(18f).toFloat()
            setColor(Color.argb(222, 28, 42, 52))
            setStroke(px(1f), Color.argb(90, 210, 230, 240))
        }
        card.background = background
        card.setPadding(px(14f), px(12f), px(14f), px(12f))

        val time = TextView(activity).apply {
            text = "30:00"
            setTextColor(Color.rgb(240, 248, 252))
            textSize = 26f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, px(8f))
            isSingleLine = true
        }
        timeText = time

        val actions = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }

        fun smallButton(label: String): Button = Button(activity).apply {
            text = label
            textSize = 12f
            setTextColor(Color.rgb(236, 246, 251))
            setBackground(GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = px(10f).toFloat()
                setColor(Color.argb(180, 92, 132, 150))
            })
            layoutParams = LinearLayout.LayoutParams(0, px(34f), 1f).apply {
                rightMargin = px(6f)
            }
            isAllCaps = false
        }

        val toggle = smallButton("暂停")
        val stop = smallButton("停止")
        toggleButton = toggle
        actions.addView(toggle)
        actions.addView(stop)

        card.addView(time)
        card.addView(actions)

        // Dragging: only the card background owns touch handling; buttons keep
        // their own click behaviour because they consume ACTION_DOWN first.
        card.setOnTouchListener { _, event ->
            val params = layoutParams ?: return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    dragPointerX = event.rawX
                    dragPointerY = event.rawY
                    dragOriginX = params.x
                    dragOriginY = params.y
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    params.x = dragOriginX + (event.rawX - dragPointerX).toInt()
                    params.y = dragOriginY + (event.rawY - dragPointerY).toInt()
                    try { windowManager.updateViewLayout(card, params) } catch (_: Exception) {}
                    true
                }
                else -> false
            }
        }
        toggle.setOnClickListener { dispatchAction(if (status == "paused") "resume" else "pause") }
        stop.setOnClickListener { dispatchAction("stop") }

        return card
    }

    private fun overlayType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

    @SuppressLint("RtlHardcoded")
    private fun show() {
        if (!canDrawOverlays()) return
        mainHandler.post {
            try {
                if (rootView == null) {
                    val view = buildView()
                    rootView = view
                    val params = WindowManager.LayoutParams(
                        dp(180f),
                        WindowManager.LayoutParams.WRAP_CONTENT,
                        overlayType(),
                        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                        android.graphics.PixelFormat.TRANSLUCENT,
                    )
                    params.gravity = Gravity.TOP or Gravity.START
                    val metrics = activity.resources.displayMetrics
                    params.x = (metrics.widthPixels - dp(180f) - dp(12f)).coerceAtLeast(0)
                    params.y = dp(72f)
                    layoutParams = params
                    windowManager.addView(view, params)
                }
                renderTime(lastRemaining)
                renderToggle()
                if (!ticking) {
                    ticking = true
                    mainHandler.post(ticker)
                }
            } catch (_: Exception) {
                // Permission may have been revoked between the check and addView.
            }
        }
    }

    fun hide() {
        mainHandler.post {
            ticking = false
            mainHandler.removeCallbacks(ticker)
            val view = rootView
            if (view != null) {
                try { windowManager.removeView(view) } catch (_: Exception) {}
                rootView = null
                layoutParams = null
                timeText = null
                toggleButton = null
            }
        }
    }

    private fun renderTime(seconds: Long) {
        val h = seconds / 3600
        val m = (seconds % 3600) / 60
        val s = seconds % 60
        val text = if (h > 0) {
            String.format(Locale.getDefault(), "%02d:%02d:%02d", h, m, s)
        } else {
            String.format(Locale.getDefault(), "%02d:%02d", m, s)
        }
        timeText?.text = text
    }

    private fun renderToggle() {
        toggleButton?.text = if (status == "paused") "恢复" else "暂停"
    }

    private fun dispatchAction(action: String) {
        val view = webView ?: return
        val escaped = action.replace("'", "\\'")
        view.post {
            view.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('countdown-native-action',{detail:'$escaped'}));",
                null,
            )
        }
    }

    /** Called by JS whenever the React countdown state changes. */
    fun syncState(json: String) {
        try {
            val data = JSONObject(json)
            status = data.optString("status", "idle")
            endAt = data.optLong("endAt", 0L)
            lastRemaining = data.optLong("remainingSeconds", 0L).coerceAtLeast(0)
            if (status == "idle") {
                hide()
                return
            }
            mainHandler.post {
                renderTime(lastRemaining)
                renderToggle()
            }
            show()
        } catch (_: Exception) {
            // Ignore malformed snapshots; the next tick will carry fresh state.
        }
    }

    fun destroy() {
        hide()
        webView = null
    }

    private inner class Bridge {
        @JavascriptInterface
        fun canDraw(): Boolean = this@CountdownOverlay.canDrawOverlays()

        @JavascriptInterface
        fun requestPermission() {
            mainHandler.post { this@CountdownOverlay.requestPermission() }
        }

        @JavascriptInterface
        fun sync(stateJson: String) {
            this@CountdownOverlay.syncState(stateJson)
        }

        @JavascriptInterface
        fun hide() {
            this@CountdownOverlay.hide()
        }
    }
}
