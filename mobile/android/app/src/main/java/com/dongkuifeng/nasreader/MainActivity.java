package com.dongkuifeng.nasreader;

import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Bundle;
import android.os.Build;
import android.view.ViewGroup;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private ConnectivityManager.NetworkCallback routeListener;

    @Override public void onCreate(Bundle state) {
        registerPlugin(NasReaderPlugin.class);
        super.onCreate(state);
        // VPN -> Wi-Fi can change the default route without an online event in WebView.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            ConnectivityManager manager = getSystemService(ConnectivityManager.class);
            ConnectivityManager.NetworkCallback listener = new ConnectivityManager.NetworkCallback() {
                private Network current = manager.getActiveNetwork();
                @Override public void onAvailable(Network network) {
                    if (network.equals(current)) return;
                    current = network;
                    routeChanged();
                }
                @Override public void onLost(Network network) {
                    if (!network.equals(current)) return;
                    current = null;
                    routeChanged();
                }
                private void routeChanged() {
                    runOnUiThread(() -> {
                        if (routeListener == this && bridge != null && !isFinishing())
                            bridge.triggerWindowJSEvent("nas-network-change");
                    });
                }
            };
            try {
                manager.registerDefaultNetworkCallback(listener);
                routeListener = listener;
            } catch (RuntimeException unavailable) {
                // Foreground checks and manual refresh still work without a callback.
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && bridge != null) {
            WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
            getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING);
            ViewCompat.setOnApplyWindowInsetsListener(bridge.getWebView(), (view, insets) -> {
                androidx.core.graphics.Insets edges = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
                ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) view.getLayoutParams();
                if (params.leftMargin != edges.left || params.topMargin != edges.top ||
                    params.rightMargin != edges.right || params.bottomMargin != edges.bottom) {
                    params.setMargins(edges.left, edges.top, edges.right, edges.bottom);
                    view.setLayoutParams(params);
                }
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(bridge.getWebView());
        }
        ReadingSystemBars.initialize(getWindow());
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (bridge == null) { finish(); return; }
                // A preview owns an unsaved draft, so dismiss it before navigating away.
                bridge.getWebView().evaluateJavascript(
                    "(() => {const dialog=document.querySelector('dialog.desk-preview[open],dialog.ui-editor[open],dialog.preview-wait[open]');"
                    + "if(!dialog)return false;dialog.dispatchEvent(new Event('cancel',{cancelable:true}));return true;})()",
                    handled -> {
                        if ("true".equals(handled) || isFinishing() || isDestroyed()) return;
                        if (bridge != null && bridge.getWebView().canGoBack()) bridge.getWebView().goBack();
                        else finish();
                    });

            }
        });
    }

    @Override public void onDestroy() {
        if (routeListener != null) {
            getSystemService(ConnectivityManager.class).unregisterNetworkCallback(routeListener);
            routeListener = null;
        }
        super.onDestroy();
    }
}
