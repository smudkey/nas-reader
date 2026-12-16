package com.dongkuifeng.nasreader;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.ResultReceiver;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

public final class ReaderActivity extends AppCompatActivity {
    private WebView web;
    private URI origin;
    private String routeMode;
    private LocalReadingVoice readingVoice;
    private AlertDialog errorDialog;
    private ValueCallback<Uri[]> pendingUpload;
    private final androidx.activity.result.ActivityResultLauncher<Intent> upload =
        registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            if (pendingUpload == null) return;
            pendingUpload.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.getResultCode(), result.getData()));
            pendingUpload = null;
        });

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        String address = getIntent().getStringExtra("origin");
        try {
            NasProfiles profiles=new NasProfiles(this);
            origin = profiles.selected(address);
            routeMode = profiles.mode();
            NasProfiles.startReader();
        } catch (IllegalArgumentException e) {
            finish();
            return;
        }
        String requestedPath = getIntent().getStringExtra("readPath");
        final boolean onlineBook = isReadingRoute(requestedPath);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R)
            getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(true);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightNavigationBars(true);
        web = new WebView(this);
        web.setBackgroundColor(0xfff8f6f0);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xfff8f6f0);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
            androidx.core.graphics.Insets edges = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        setContentView(root);
        ViewCompat.requestApplyInsets(root);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true); // The NAS reader HTML, isolated from the local Capacitor bridge.
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        installCompatibility();
        web.setWebViewClient(new WebViewClient() {
            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                if (!isReadingRoute(url)) {
                    view.setKeepScreenOn(false);
                    if (readingVoice != null) readingVoice.stop(null);
                    String page = Uri.parse(url).getFragment();
                    if (onlineBook && page != null && page.matches("/library(?:/.*)?")) finish();
                }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                boolean allowed = NasOrigin.matches(origin, request.getUrl().toString());
                if (!allowed && request.isForMainFrame()) showError("已阻止跳转到书库之外的地址。");
                return !allowed;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return !NasOrigin.matches(origin, url); // Android 6 callback.
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (NasOrigin.matches(origin, request.getUrl().toString())) {
                    try {
                        if (NasOrigin.PUBLIC.equals(routeMode)&&!NasProfiles.isPublic()) throw new java.io.IOException();
                        NasProfiles.checkRoute(ReaderActivity.this, origin, routeMode);
                        return null;
                    } catch (java.io.IOException e) {
                        runOnUiThread(()->{if(!isFinishing()) finish();});
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError("暂时无法打开书库，请检查 NAS 和网络。");
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() >= 400) showError("书库暂时不可用，可重试或返回连接页。");
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (NasOrigin.matches(origin, error.getUrl())) showError("无法验证书库的 HTTPS 证书，请在 NAS 上检查证书。");
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingUpload != null) pendingUpload.onReceiveValue(null);
                pendingUpload = callback;
                Intent intent = params.createIntent();
                intent.setType("*/*"); // The NAS validates the uploaded document formats separately.
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                try { upload.launch(intent); }
                catch (ActivityNotFoundException e) { pendingUpload = null; callback.onReceiveValue(null); }
                return true;
            }
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (!onlineBook && web.canGoBack()) web.goBack();
                else if (onlineBook && isReadingRoute(web.getUrl())) {
                    // Let the reader finish its last (possibly short) interval before teardown.
                    web.postDelayed(ReaderActivity.this::finish,350);
                    web.evaluateJavascript("window.dispatchEvent(new Event('pagehide'))", ignored->finish());
                } else finish();
            }
        });
        String path = requestedPath;
        if (path == null || !("/#/settings/tasks".equals(path) || path.matches("/#/read/[0-9a-f]{32}/[0-9a-f]{32}(?:\\?(?:restart=1|note=[a-zA-Z0-9_-]{1,80}|section=[0-9]{1,7}&hit=[0-9]{1,9}\\.[0-9]{1,9}\\.[0-9]{1,3}))?"))) path = "/";
        if (state == null || web.restoreState(state) == null) web.loadUrl(origin + path);
    }

    private void installCompatibility() {
        if ("/#/settings/tasks".equals(getIntent().getStringExtra("readPath")) && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "NasTaskWindow", Collections.singleton(origin.toString()),
                (view, message, source, mainFrame, reply) -> {
                    String address = view.getUrl();
                    if (mainFrame && address != null && NasOrigin.matches(origin, source.toString())
                            && "/settings/tasks".equals(Uri.parse(address).getFragment())
                            && "close".equals(message.getData())) finish();
                });
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            ResultReceiver receiver=getIntent().getParcelableExtra("recordReceiver");
            if(receiver!=null&&isReadingRoute(getIntent().getStringExtra("readPath"))){
                WebViewCompat.addWebMessageListener(web,"NasDeviceReading",Collections.singleton(origin.toString()),
                    (view,message,source,mainFrame,reply)->{
                        if(!mainFrame||!NasOrigin.matches(origin,source.toString()))return;
                        String value=message.getData();
                        if(value==null||value.length()>300000)return;
                        Bundle data=new Bundle();
                        data.putString("payload",value);
                        receiver.send(0,data);
                    });
            }
            WebViewCompat.addWebMessageListener(web, "NasReaderSpeech", Collections.singleton(origin.toString()),
                (view, message, source, mainFrame, reply) -> {
                    if (!mainFrame || !NasOrigin.matches(origin, source.toString())) return;
                    String data = message.getData();
                    if (data == null || data.length() > 2000) return;
                    try {
                        org.json.JSONObject request = new org.json.JSONObject(data);
                        String id = request.getString("id");
                        String action = request.getString("action");
                        if ("stop".equals(action)) {
                            if (readingVoice != null) readingVoice.stop(id);
                        } else if ("speak".equals(action) && isReadingRoute(view.getUrl())) {
                            if (readingVoice == null) readingVoice = new LocalReadingVoice(this);
                            readingVoice.speak(id, request.getString("text"), request.getString("language"),
                                (float) request.getDouble("rate"), (float) request.optDouble("pitch", 1), request.optString("voiceId", ""), error -> {
                                    if (web != view || isDestroyed()) return;
                                    String response = "{\"id\":" + org.json.JSONObject.quote(id) + ",\"ok\":" + (error == null)
                                        + (error == null ? "" : ",\"error\":" + org.json.JSONObject.quote(error)) + "}";
                                    reply.postMessage(response);
                                });
                        }
                    } catch (org.json.JSONException ignored) { /* Ignore malformed document messages. */ }
                });
            WebViewCompat.addWebMessageListener(web, "NasReaderVoiceProfiles", Collections.singleton(origin.toString()),
                (view, message, source, mainFrame, reply) -> {
                    if (!mainFrame || !NasOrigin.matches(origin, source.toString()) || !isReadingRoute(view.getUrl())) return;
                    String data = message.getData();
                    if (data == null || data.length() > 200) return;
                    try {
                        org.json.JSONObject request = new org.json.JSONObject(data);
                        String id = request.getString("id");
                        if (!id.matches("[0-9]{1,14}") || !"voices".equals(request.getString("action"))) return;
                        if (readingVoice == null) readingVoice = new LocalReadingVoice(this);
                        readingVoice.voices((voices,error) -> {
                            if (web != view || isDestroyed() || !isReadingRoute(view.getUrl())) return;
                            String response = "{\"id\":" + org.json.JSONObject.quote(id) + ",\"ok\":" + (error == null)
                                + (error == null ? ",\"voices\":" + voices.toString() : ",\"error\":" + org.json.JSONObject.quote(error)) + "}";
                            reply.postMessage(response);
                        });
                    } catch (org.json.JSONException ignored) { /* Ignore malformed document messages. */ }
                });
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "NasReadingBars", Collections.singleton(origin.toString()),
                (view, message, source, mainFrame, reply) -> {
                    if (!mainFrame || !NasOrigin.matches(origin, source.toString())) return;
                    if ("show".equals(message.getData())) ReadingSystemBars.set(getWindow(), false);
                    else if ("hide".equals(message.getData()) && isReadingRoute(view.getUrl()))
                        ReadingSystemBars.set(getWindow(), true);
                });
            WebViewCompat.addDocumentStartJavaScript(web, ReadingSystemBars.EVENT, Collections.singleton(origin.toString()));
            WebViewCompat.addWebMessageListener(web, "NasReaderWake", Collections.singleton(origin.toString()),
                (view, message, source, mainFrame, reply) -> {
                    if (!mainFrame || !NasOrigin.matches(origin, source.toString())) return;
                    if ("off".equals(message.getData())) view.setKeepScreenOn(false);
                    else if ("on".equals(message.getData()) && isReadingRoute(view.getUrl())) view.setKeepScreenOn(true);
                });
        }
        try (InputStream input = getAssets().open("public/nas-web-compat.js"); ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[8192];
            for (int count; (count = input.read(chunk)) != -1;) buffer.write(chunk, 0, count);
            WebViewCompat.addDocumentStartJavaScript(web,
                new String(buffer.toByteArray(), StandardCharsets.UTF_8), Collections.singleton(origin.toString()));
        } catch (java.io.IOException e) {
            android.util.Log.w("NasReader", "Compatibility resources are unavailable", e);
        }
    }

    private static boolean isReadingRoute(String address) {
        if (address == null) return false;
        String fragment = Uri.parse(address).getFragment();
        return fragment != null && fragment.matches("/read/[0-9a-f]{32}/[0-9a-f]{32}(?:\\?.*)?");
    }

    private void showError(String message) {
        if (isFinishing() || isDestroyed() || errorDialog != null && errorDialog.isShowing()) return;
        errorDialog = new AlertDialog.Builder(this).setTitle("NAS 书库").setMessage(message)
            .setPositiveButton("返回手机书库", (dialog, button) -> finish()).show();
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }
    @Override protected void onPause() {
        super.onPause();
        if (readingVoice != null) readingVoice.stop(null);
        if (web != null) { web.onPause(); CookieManager.getInstance().flush(); }
    }
    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }
    @Override protected void onStop() {
        super.onStop();
        if(!isFinishing()&&!isChangingConfigurations()&&NasOrigin.PUBLIC.equals(routeMode)) {
            NasProfiles.endTemporary();
            finish();
        }
    }
    @Override protected void onDestroy() {
        if(!isChangingConfigurations())NasProfiles.stopReader();
        if (readingVoice != null) readingVoice.close();
        if (errorDialog != null) errorDialog.dismiss();
        if (pendingUpload != null) { pendingUpload.onReceiveValue(null); pendingUpload = null; }
        if (web != null) {
            web.stopLoading();
            if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
