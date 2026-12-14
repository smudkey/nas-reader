package com.dongkuifeng.nasreader;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.webkit.CookieManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.SSLException;
import org.json.JSONObject;

@CapacitorPlugin(name = "NasReader")
public final class NasReaderPlugin extends Plugin {
    private static final int MAX_RESPONSE = 8192;
    private LocalReadingVoice readingVoice;
    private final AtomicBoolean busy = new AtomicBoolean();
    private final java.util.concurrent.ExecutorService offlinePool = java.util.concurrent.Executors.newFixedThreadPool(2);

    @PluginMethod public void speakReadingChunk(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (getActivity().isFinishing() || getActivity().isDestroyed()) { call.reject("阅读窗口已关闭。"); return; }
            if (readingVoice == null) readingVoice = new LocalReadingVoice(getContext());
            readingVoice.speak(call.getString("id"), call.getString("text"), call.getString("language"),
                call.getFloat("rate", 1f), call.getFloat("pitch", 1f), call.getString("voiceId", ""), error -> { if (error == null) call.resolve(); else call.reject(error); });
        });
    }

    @PluginMethod public void listReadingVoices(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (getActivity().isFinishing() || getActivity().isDestroyed()) { call.reject("阅读窗口已关闭。"); return; }
            if (readingVoice == null) readingVoice = new LocalReadingVoice(getContext());
            readingVoice.voices((voices,error) -> {
                if (error != null) { call.reject(error); return; }
                JSObject data = new JSObject();
                data.put("voices", voices);
                call.resolve(data);
            });
        });
    }

    @PluginMethod public void stopReadingSpeech(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (readingVoice != null) readingVoice.stop(call.getString("id"));
            call.resolve();
        });
    }

    @Override protected void handleOnPause() {
        if (readingVoice != null) readingVoice.stop(null);
    }

    @Override protected void handleOnDestroy() {
        if (readingVoice != null) readingVoice.close();
    }

    @PluginMethod public void setReadingFullscreen(PluginCall call) {
        final boolean fullscreen = Boolean.TRUE.equals(call.getBoolean("fullscreen", false));
        getActivity().runOnUiThread(() -> {
            ReadingSystemBars.set(getActivity().getWindow(), fullscreen);
            call.resolve();
        });
    }

    @PluginMethod public void setReadingKeepScreenOn(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().setKeepScreenOn(enabled);
            call.resolve();
        });
    }

    @PluginMethod public void offlineRequest(PluginCall call) {
        offline(call, transport -> transport.request(call.getString("path"), call.getObject("body")));
    }

    @PluginMethod public void downloadOffline(PluginCall call) {
        offline(call, transport -> transport.download(call.getString("library"), call.getString("version"), call.getString("format")));
    }

    @PluginMethod public void removeOffline(PluginCall call) {
        offline(call, transport -> { transport.remove(call.getString("key")); return new JSObject(); });
    }

    private interface OfflineTask { JSObject run(OfflineNasTransport transport) throws Exception; }

    private void offline(PluginCall call, OfflineTask task) {
        offlinePool.execute(() -> {
            try { call.resolve(task.run(new OfflineNasTransport(getContext()))); }
            catch (OfflineNasTransport.OfflineError e) { call.reject(e.getMessage(), Integer.toString(e.status)); }
            catch (SSLException e) { call.reject("无法验证 NAS 的 HTTPS 证书。", "tls"); }
            catch (Exception e) { call.reject("暂时连不上 NAS，或无法读取所选文件。请联网后重试。", "network"); }
        });
    }

    @PluginMethod public void getProfile(PluginCall call) {
        JSObject result = new JSObject();
        result.put("origin", getContext().getSharedPreferences("nas-reader", Context.MODE_PRIVATE).getString("origin", ""));
        call.resolve(result);
    }

    @PluginMethod public void saveProfile(PluginCall call) {
        try {
            URI origin = NasOrigin.parse(call.getString("origin"), Boolean.TRUE.equals(call.getBoolean("allowHttp", false)));
            remember(origin);
            call.resolve();
        } catch (IllegalArgumentException e) { call.reject(e.getMessage()); }
    }

    @PluginMethod public void openOnlineBook(PluginCall call) {
        String book = call.getString("book", ""), version = call.getString("version", ""), origin = call.getString("origin", "");
        if (!book.matches("[0-9a-f]{32}") || !version.matches("[0-9a-f]{32}")
                || !origin.equals(getContext().getSharedPreferences("nas-reader", Context.MODE_PRIVATE).getString("origin", ""))) {
            call.reject("图书或 NAS 地址已变化，请刷新书库。");
            return;
        }
        String query = Boolean.TRUE.equals(call.getBoolean("restart", false)) ? "?restart=1" : "";
        String passage = call.getString("passage", "");
        if (passage.matches("note=[a-zA-Z0-9_-]{1,80}") || passage.matches("section=[0-9]{1,7}&hit=[0-9]{1,9}\\.[0-9]{1,9}\\.[0-9]{1,3}")) query = "?" + passage;
        openReader(call, origin, origin.startsWith("http://"), "/#/read/" + book + "/" + version + query);
    }

    @PluginMethod public void loginNas(PluginCall call) {
        final URI origin;
        try {
            origin = NasOrigin.parse(call.getString("origin"), Boolean.TRUE.equals(call.getBoolean("allowHttp", false)));
        } catch (IllegalArgumentException e) { call.reject(e.getMessage()); return; }
        String username = call.getString("username", "admin");
        String password = call.getString("password", "");
        if (password.length() > 4096) { call.reject("密码过长。", "400"); return; }
        if (!busy.compareAndSet(false, true)) { call.reject("正在连接书库。"); return; }
        offlinePool.execute(() -> {
            try {
                OfflineNasTransport transport = new OfflineNasTransport(getContext(), origin);
                if (password.isEmpty()) {
                    transport.request("/api/mobile/identity", null);
                    remember(origin); busy.set(false); call.resolve();
                    return;
                }
                if (probe(origin)) throw new OfflineNasTransport.OfflineError("请先在 NAS 网页端完成首次设置。", 409);
                String cookie = transport.login(username, password);
                getActivity().runOnUiThread(() -> CookieManager.getInstance().setCookie(origin + "/", cookie, applied -> {
                    if (!Boolean.TRUE.equals(applied)) {
                        busy.set(false); call.reject("无法保存登录会话，请检查 NAS 地址和 HTTPS 设置。", "502"); return;
                    }
                    offlinePool.execute(() -> {
                        try {
                            CookieManager.getInstance().flush();
                            transport.request("/api/mobile/identity", null);
                            remember(origin); call.resolve();
                        } catch (Exception e) { rejectLogin(call, e); }
                        finally { busy.set(false); }
                    });
                }));
            } catch (Exception e) {
                busy.set(false); rejectLogin(call, e);
            }
        });
    }

    private static void rejectLogin(PluginCall call, Exception error) {
        if (error instanceof OfflineNasTransport.OfflineError) {
            OfflineNasTransport.OfflineError e = (OfflineNasTransport.OfflineError) error;
            call.reject(e.getMessage(), Integer.toString(e.status));
        } else if (error instanceof SSLException) call.reject("无法验证 NAS 的 HTTPS 证书。", "tls");
        else if (error instanceof IllegalArgumentException || error instanceof org.json.JSONException)
            call.reject("此地址没有返回 NAS 书库的状态，请检查端口或反向代理设置。", "response");
        else call.reject("暂时连不上 NAS，请检查连接后重试。", "network");
    }

    @PluginMethod public void connect(PluginCall call) {
        if (!Boolean.TRUE.equals(call.getBoolean("tasks", false))) { call.reject("请在手机设置中登录 NAS。"); return; }
        openReader(call, call.getString("origin"), Boolean.TRUE.equals(call.getBoolean("allowHttp", false)), "/#/settings/tasks");
    }

    @PluginMethod public void openBackupPage(PluginCall call) {
        String saved = getContext().getSharedPreferences("nas-reader", Context.MODE_PRIVATE).getString("origin", "");
        if (saved.isEmpty()) { call.reject("请先配置 NAS 地址。"); return; }
        final URI origin;
        try { origin = NasOrigin.parse(saved, saved.startsWith("http://")); }
        catch (IllegalArgumentException e) { call.reject(e.getMessage()); return; }
        getActivity().runOnUiThread(() -> {
            try {
                Intent browser = new Intent(Intent.ACTION_VIEW, Uri.parse(origin + "/#/settings/backup"));
                browser.addCategory(Intent.CATEGORY_BROWSABLE);
                getActivity().startActivity(browser);
                call.resolve();
            } catch (ActivityNotFoundException e) {
                call.reject("没有可用的浏览器，请手动打开 NAS 书库。");
            }
        });
    }

    private void remember(URI origin) {
        getContext().getSharedPreferences("nas-reader", Context.MODE_PRIVATE).edit().putString("origin", origin.toString()).apply();
    }

    private void openReader(PluginCall call, String target, boolean allowHttp, String path) {
        final URI origin;
        try {
            origin = NasOrigin.parse(target, allowHttp);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }
        if (!busy.compareAndSet(false, true)) { call.reject("正在连接书库。"); return; }
        getBridge().execute(() -> {
            try {
                probe(origin);
                getActivity().runOnUiThread(() -> {
                    if (getActivity().isFinishing() || getActivity().isDestroyed()) { busy.set(false); return; }
                    remember(origin);
                    getActivity().startActivity(new Intent(getContext(), ReaderActivity.class)
                        .putExtra("origin", origin.toString()).putExtra("readPath", path));
                    busy.set(false);
                    call.resolve();
                });
            } catch (Exception e) {
                busy.set(false);
                if (e instanceof SSLException) call.reject("无法验证 HTTPS 证书，请检查证书是否受手机信任、是否与地址匹配。");
                else if (e instanceof IllegalArgumentException || e instanceof org.json.JSONException)
                    call.reject("此地址没有返回 NAS 书库的状态，请检查端口或反向代理设置。");
                else call.reject("暂时连不上书库。请确认手机能访问 NAS，并检查地址和端口。");
            }
        });
    }

    private static boolean probe(URI origin) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) origin.resolve("/api/auth/status").toURL().openConnection();
        long deadline = android.os.SystemClock.elapsedRealtime() + 10000;
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(5000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300 || connection.getContentLength() > MAX_RESPONSE)
                throw new IllegalArgumentException("NAS status response");
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                byte[] chunk = new byte[1024];
                for (int count; (count = input.read(chunk)) != -1;) {
                    if (android.os.SystemClock.elapsedRealtime() > deadline || buffer.size() + count > MAX_RESPONSE)
                        throw new IllegalArgumentException("NAS status response limit");
                    buffer.write(chunk, 0, count);
                }
                JSONObject payload = new JSONObject(new String(buffer.toByteArray(), StandardCharsets.UTF_8));
                if (!(payload.opt("needs_setup") instanceof Boolean) || !(payload.opt("authenticated") instanceof Boolean))
                    throw new IllegalArgumentException("NAS status payload");
                return payload.getBoolean("needs_setup");
            }
        } finally {
            connection.disconnect();
        }
    }
}
