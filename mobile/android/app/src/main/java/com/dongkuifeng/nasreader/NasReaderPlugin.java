package com.dongkuifeng.nasreader;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;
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
            catch (NasProfiles.RouteError e) { call.reject(e.getMessage(),"route"); }
            catch (SSLException e) { call.reject("无法验证 NAS 的 HTTPS 证书。", "tls"); }
            catch (Exception e) { call.reject("暂时连不上 NAS，或无法读取所选文件。请联网后重试。", "network"); }
        });
    }

    private NasProfiles profiles() { return new NasProfiles(getContext()); }
    private volatile int backgroundCount;

    @Override protected void handleOnStop() {
        backgroundCount++;
        NasProfiles.background();
    }

    @PluginMethod public void getProfile(PluginCall call) { call.resolve(profiles().info()); }

    @PluginMethod public void saveProfile(PluginCall call) {
        if (busy.get()) { call.reject("连接处理中，请稍后再试。"); return; }
        try {
            NasProfiles p=profiles();
            String mode=call.getString("mode","");
            URI origin=NasOrigin.parse(call.getString("origin"),mode);
            p.ensureSeparateHost(origin,mode);
            p.save(origin,mode);
            call.resolve(p.info());
        } catch (IllegalArgumentException e) { call.reject(e.getMessage()); }
    }

    @PluginMethod public void testConnection(PluginCall call) {
        offlinePool.execute(() -> {
            try {
                String mode=call.getString("mode","");
                URI origin=NasOrigin.parse(call.getString("origin"),mode);
                JSObject out=new JSObject();
                out.put("needsSetup",probe(origin,mode));
                call.resolve(out);
            } catch (Exception e) { rejectLogin(call,e); }
        });
    }

    @PluginMethod public void selectConnection(PluginCall call) {
        NasProfiles p=profiles();
        if (!p.automatic() || !busy.compareAndSet(false,true)) { call.resolve(p.info()); return; }
        offlinePool.execute(() -> {
            try { p.switchIfAvailable(); call.resolve(p.info()); }
            catch(Exception e) { rejectLogin(call,e); }
            finally { busy.set(false); }
        });
    }

    @PluginMethod public void setAutomatic(PluginCall call) {
        NasProfiles p=profiles();
        p.setAutomatic(Boolean.TRUE.equals(call.getBoolean("enabled",false)));
        call.resolve(p.info());
    }

    @PluginMethod public void endTemporary(PluginCall call) {
        NasProfiles.endTemporary();
        call.resolve(profiles().info());
    }

    @PluginMethod public void openOnlineBook(PluginCall call) {
        String book = call.getString("book", ""), version = call.getString("version", ""), origin = call.getString("origin", "");
        if (!book.matches("[0-9a-f]{32}") || !version.matches("[0-9a-f]{32}")) {
            call.reject("图书或 NAS 地址已变化，请刷新书库。");
            return;
        }
        String query = Boolean.TRUE.equals(call.getBoolean("restart", false)) ? "?restart=1" : "";
        String passage = call.getString("passage", "");
        if (passage.matches("note=[a-zA-Z0-9_-]{1,80}") || passage.matches("section=[0-9]{1,7}&hit=[0-9]{1,9}\\.[0-9]{1,9}\\.[0-9]{1,3}")) query = "?" + passage;
        openReader(call, origin, "/#/read/" + book + "/" + version + query);
    }

    @PluginMethod public void loginNas(PluginCall call) {
        final URI origin;
        final NasProfiles p=profiles();
        final String mode=call.getString("mode","");
        final boolean temporary=NasOrigin.PUBLIC.equals(mode);
        final int foreground=backgroundCount;
        final boolean link=!temporary && Boolean.TRUE.equals(call.getBoolean("link",false));
        String username=call.getString("username","admin"),password=call.getString("password","");
        try {
            origin=NasOrigin.parse(call.getString("origin"),mode);
            p.ensureSeparateHost(origin,mode);
            if(temporary && !origin.toString().equals(call.getString("confirmedOrigin","")))
                throw new IllegalArgumentException("请确认本次公网 HTTP 地址和明文传输风险。");
            if(password.isEmpty()&&!p.canResume(origin,mode))
                throw new IllegalArgumentException("首次连接此地址请填写密码。");
        } catch (IllegalArgumentException e) { call.reject(e.getMessage()); return; }
        if (password.length()>4096) { call.reject("密码过长。","400"); return; }
        if (!busy.compareAndSet(false,true)) { call.reject("正在连接书库。"); return; }
        offlinePool.execute(() -> {
            try {
                OfflineNasTransport transport=new OfflineNasTransport(getContext(),origin,mode);
                String session=null;
                if(!password.isEmpty()) {
                    if(probe(origin,mode)) throw new OfflineNasTransport.OfflineError("请先在 NAS 网页端完成首次设置。",409);
                    if(temporary && foreground!=backgroundCount) throw new IllegalArgumentException("本次授权已过期。");
                    session=transport.login(username,password);
                }
                JSONObject who=transport.identityWithSession(session);
                if(!username.equals(who.optString("username","admin")))
                    throw new IllegalArgumentException("账号不符，切换账号请填写密码。");
                NasProfiles.identity(who);
                if(link)p.verifyAssociation(mode,who);
                if(session==null) {
                    p.activate(origin,mode,who,link);
                    busy.set(false);call.resolve(p.info());return;
                }
                final String cookie=temporary?session.split(";",2)[0]+"; HttpOnly; Path=/":session;
                getActivity().runOnUiThread(() -> CookieManager.getInstance().setCookie(origin+"/",cookie,applied -> {
                    try {
                        if(!Boolean.TRUE.equals(applied)) { call.reject("无法保存登录会话，请检查 NAS 地址。"); return; }
                        if(temporary && foreground!=backgroundCount) {
                            NasProfiles.clearCookie(origin);call.reject("本次授权已过期。");return;
                        }
                        p.activate(origin,mode,who,link);
                        if(!temporary)offlinePool.execute(()->CookieManager.getInstance().flush());
                        call.resolve(p.info());
                    } finally { busy.set(false); }
                }));
            } catch(Exception e) { busy.set(false);rejectLogin(call,e); }
        });
    }

    private static void rejectLogin(PluginCall call, Exception error) {
        if (error instanceof OfflineNasTransport.OfflineError) {
            OfflineNasTransport.OfflineError e = (OfflineNasTransport.OfflineError) error;
            call.reject(e.getMessage(), Integer.toString(e.status));
        } else if (error instanceof SSLException) call.reject("无法验证 NAS 的 HTTPS 证书。", "tls");
        else if (error instanceof NasProfiles.RouteError || error instanceof IllegalArgumentException) call.reject(error.getMessage(),"address");
        else if (error instanceof java.net.UnknownHostException) call.reject("无法解析地址，请检查域名或 MagicDNS。","dns");
        else if (error instanceof java.net.SocketTimeoutException) call.reject("连接超时，请检查 NAS 地址、端口和网络。","timeout");
        else if (error instanceof org.json.JSONException)
            call.reject("此地址没有返回 NAS 书库的状态，请检查端口或反向代理设置。", "response");
        else call.reject("暂时连不上 NAS，请检查连接后重试。", "network");
    }

    @PluginMethod public void connect(PluginCall call) {
        if (!Boolean.TRUE.equals(call.getBoolean("tasks", false))) { call.reject("请在手机设置中登录 NAS。"); return; }
        openReader(call, call.getString("origin"), "/#/settings/tasks");
    }

    @PluginMethod public void openReleasePage(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW,
                        Uri.parse("https://github.com/smudkey/nas-reader/releases/latest")));
                call.resolve();
            } catch (ActivityNotFoundException | SecurityException error) {
                call.reject("无法打开发行页。");
            }
        });
    }

    @PluginMethod public void openBackupPage(PluginCall call) {
        final NasProfiles p=profiles();
        final URI origin=p.active();
        if (origin==null||NasProfiles.isPublic()) {call.reject("请先通过非公网 HTTP 方式登录。");return;}
        offlinePool.execute(() -> {
            try {NasProfiles.checkRoute(getContext(),origin,p.mode());}
            catch(Exception e){rejectLogin(call,e);return;}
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
        });
    }

    private void openReader(PluginCall call, String target, String path) {
        final URI origin;
        try {
            origin = profiles().selected(target);
            if(NasProfiles.isPublic()&&!path.startsWith("/#/read/"))throw new IllegalArgumentException("临时连接不支持导入任务。");
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }
        if (!busy.compareAndSet(false, true)) { call.reject("正在连接书库。"); return; }
        getBridge().execute(() -> {
            try {
                probe(origin,profiles().mode());
                getActivity().runOnUiThread(() -> {
                    if (getActivity().isFinishing() || getActivity().isDestroyed()) { busy.set(false); return; }
                    if(!origin.toString().equals(profiles().origin())) {busy.set(false);call.reject("连接已变化，请重试。");return;}
                    NasProfiles.startReader();
                    Intent intent=new Intent(getContext(),ReaderActivity.class)
                        .putExtra("origin", origin.toString()).putExtra("readPath", path);
                    String reading=call.getString("reading","");
                    if(path.startsWith("/#/read/")&&reading.matches("[0-9a-f]{32}")){
                        intent.putExtra("recordReceiver",new ResultReceiver(new Handler(Looper.getMainLooper())){
                            @Override protected void onReceiveResult(int code, Bundle data){
                                if(data==null||getActivity()==null||getActivity().isDestroyed())return;
                                JSObject event=new JSObject();
                                event.put("reading",reading);
                                event.put("payload",data.getString("payload",""));
                                notifyListeners("deviceReading",event);
                            }
                        });
                    }
                    getActivity().startActivity(intent);
                    busy.set(false);
                    call.resolve();
                });
            } catch (Exception e) {
                busy.set(false);
                rejectLogin(call,e);
            }
        });
    }

    private boolean probe(URI origin,String mode) throws Exception {
        HttpURLConnection connection=NasProfiles.connect(getContext(),origin,mode,"/api/auth/status");
        long deadline = android.os.SystemClock.elapsedRealtime() + 10000;
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(5000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300 || connection.getContentLength() > MAX_RESPONSE)
                throw new org.json.JSONException("NAS status response");
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                byte[] chunk = new byte[1024];
                for (int count; (count = input.read(chunk)) != -1;) {
                    if (android.os.SystemClock.elapsedRealtime() > deadline || buffer.size() + count > MAX_RESPONSE)
                        throw new org.json.JSONException("NAS status response limit");
                    buffer.write(chunk, 0, count);
                }
                JSONObject payload = new JSONObject(new String(buffer.toByteArray(), StandardCharsets.UTF_8));
                if (!(payload.opt("needs_setup") instanceof Boolean) || !(payload.opt("authenticated") instanceof Boolean))
                    throw new org.json.JSONException("NAS status payload");
                return payload.getBoolean("needs_setup");
            }
        } finally {
            connection.disconnect();
        }
    }
}
