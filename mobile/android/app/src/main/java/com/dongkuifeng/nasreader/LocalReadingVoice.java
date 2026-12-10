package com.dongkuifeng.nasreader;

import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class LocalReadingVoice {
    interface Result { void finish(String error); }
    interface CatalogResult { void finish(JSONArray voices, String error); }
    private static final class Request {
        final String id, text, language, token, voiceId;
        final float rate, pitch;
        final Result result;
        Request(String id, String text, String language, float rate, float pitch, String token, String voiceId, Result result) {
            this.id = id; this.text = text; this.language = language; this.rate = rate; this.pitch = pitch;
            this.token = token; this.voiceId = voiceId; this.result = result;
        }
    }
    private final Context app;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final List<CatalogResult> catalogs = new ArrayList<>();
    private TextToSpeech engine;
    private boolean ready;
    private long sequence, initialization;
    private Request pending;

    LocalReadingVoice(Context context) { app = context.getApplicationContext(); }

    // Access through a main-thread activity or a UI-thread dispatch.
    void speak(String id, String text, String language, float rate, float pitch, String voiceId, Result result) {
        if (id == null || !id.matches("[0-9a-f-]{1,48}") || text == null || text.trim().isEmpty() || text.length() > 200
                || !("zh".equals(language) || "en".equals(language)) || !between(rate,.75f,2f)
                || !between(pitch,.85f,1.3f) || voiceId == null || voiceId.length() > 200) {
            result.finish("朗读请求无效。");
            return;
        }
        stop(null);
        Request request = new Request(id, text, language, rate, pitch, "reading-" + ++sequence, voiceId, result);
        pending = request;
        if (ready) play(request); else ensureEngine();
    }

    void voices(CatalogResult result) {
        if (ready) { result.finish(voiceCatalog(), null); return; }
        if (catalogs.size() >= 8) { result.finish(new JSONArray(), "系统仍在读取音色，请稍后重试。"); return; }
        catalogs.add(result);
        ensureEngine();
    }

    private void ensureEngine() {
        if (engine != null) return;
        long attempt = ++initialization;
        engine = new TextToSpeech(app, status -> ui.post(() -> {
            if (engine == null || attempt != initialization) return;
            if (status != TextToSpeech.SUCCESS) {
                close("系统语音无法启动，请在安卓设置中检查文字转语音服务。");
                return;
            }
            ready = true;
            engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String token) {}
                @Override public void onDone(String token) { ui.post(() -> finish(token, null)); }
                @Override public void onError(String token) { ui.post(() -> finish(token, "系统未能播放本地语音。")); }
                @Override public void onStop(String token, boolean interrupted) { ui.post(() -> finish(token, "本地朗读已暂停。")); }
            });
            if (!catalogs.isEmpty()) handleCatalogs(voiceCatalog(), null);
            if (pending != null) play(pending);
        }));
        ui.postDelayed(() -> {
            if (!ready && initialization == attempt) close("系统语音未响应，请检查安卓文字转语音设置。");
        }, 10000);
    }

    private static boolean between(float value, float min, float max) {
        return !Float.isNaN(value) && !Float.isInfinite(value) && value >= min && value <= max;
    }
    private static boolean local(Voice voice) {
        return !voice.isNetworkConnectionRequired() && voice.getName().length() <= 200
            && (voice.getFeatures() == null || !voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED));
    }
    private static String tag(Voice voice) {
        String tag = voice.getLocale().toLanguageTag();
        return tag.startsWith("cmn") ? "zh" + tag.substring(3) : tag;
    }
    private static int rank(Voice voice) {
        String tag = tag(voice);
        int group = tag.equalsIgnoreCase("zh-CN") ? 4000 : tag.startsWith("zh") || tag.startsWith("yue") ? 3000 : tag.startsWith("en") ? 2000 : 1000;
        return group + voice.getQuality();
    }
    private List<Voice> installedVoices() {
        Set<Voice> source = engine.getVoices();
        List<Voice> voices = new ArrayList<>();
        if (source != null) for (Voice voice : source) if (local(voice)) voices.add(voice);
        Collections.sort(voices, (a, b) -> rank(a) == rank(b) ? a.getName().compareTo(b.getName()) : Integer.compare(rank(b), rank(a)));
        return voices;
    }
    private JSONArray voiceCatalog() {
        JSONArray catalog = new JSONArray();
        try {
            for (Voice voice : installedVoices()) {
                catalog.put(new JSONObject().put("id",voice.getName()).put("name",voice.getName()).put("lang",tag(voice))
                    .put("premium",voice.getQuality() >= Voice.QUALITY_HIGH));
                if (catalog.length() >= 120) break;
            }
        } catch (JSONException | RuntimeException ignored) { /* Default playback still handles engine failures. */ }
        return catalog;
    }
    private void handleCatalogs(JSONArray voices, String error) {
        List<CatalogResult> ready = new ArrayList<>(catalogs);
        catalogs.clear();
        for (CatalogResult result : ready) result.finish(voices, error);
    }
    private void play(Request request) {
        try {
            List<Voice> voices = installedVoices();
            Voice selected = null, fallback = null;
            for (Voice candidate : voices) {
                String lang = tag(candidate);
                if (fallback == null && (lang.startsWith(request.language) || ("zh".equals(request.language) && lang.startsWith("yue")))) fallback = candidate;
                if (candidate.getName().equals(request.voiceId)) { selected = candidate; break; }
            }
            Voice voice = request.voiceId.isEmpty() ? fallback : selected;
            if (voice == null || engine.setVoice(voice) != TextToSpeech.SUCCESS
                    || (!request.voiceId.isEmpty() && (engine.getVoice() == null || !request.voiceId.equals(engine.getVoice().getName())))) {
                if (!request.voiceId.isEmpty()) {
                    finish(request.token, "系统未能使用所选音色。请选择其他音色，或在安卓设置中安装后刷新。");
                    return;
                }
                finish(request.token, request.language.equals("zh") ?
                    "找不到可离线使用的中文语音，请先在安卓设置中安装。" :
                    "找不到可离线使用的英文语音，请先在安卓设置中安装。");
                return;
            }
            if (engine.setSpeechRate(request.rate) != TextToSpeech.SUCCESS || engine.setPitch(request.pitch) != TextToSpeech.SUCCESS) {
                finish(request.token, "系统语音引擎拒绝了语速或音调设置。请检查安卓文字转语音设置。");
                return;
            }
            if (engine.speak(request.text, TextToSpeech.QUEUE_FLUSH, new Bundle(), request.token) != TextToSpeech.SUCCESS)
                finish(request.token, "系统拒绝了本地朗读，请检查设备语音设置。");
        } catch (RuntimeException error) { finish(request.token, "系统暂时无法播放本地语音。"); }
    }

    private void finish(String token, String error) {
        if (pending == null || !pending.token.equals(token)) return;
        Request request = pending;
        pending = null;
        request.result.finish(error);
    }

    void stop(String id) {
        if (pending == null || (id != null && !pending.id.equals(id))) return;
        Request request = pending;
        pending = null;
        if (engine != null && ready) engine.stop();
        request.result.finish("本地朗读已暂停。");
    }

    void close() { close("本地朗读已停止。"); }
    private void close(String error) {
        initialization++;
        Request request = pending;
        pending = null;
        if (engine != null) {
            engine.stop();
            engine.shutdown();
            engine = null;
        }
        ready = false;
        handleCatalogs(new JSONArray(), error);
        if (request != null) request.result.finish(error);
    }
}
