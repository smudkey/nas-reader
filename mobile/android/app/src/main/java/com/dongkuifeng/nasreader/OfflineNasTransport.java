package com.dongkuifeng.nasreader;

import android.content.Context;
import android.webkit.CookieManager;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;
import org.json.JSONTokener;

final class OfflineNasTransport {
    private static final String ID = "[0-9a-f]{32}";
    private static final Pattern GET = Pattern.compile("/api/(?:about|books|statistics\\?(?:lifetime=true|start=[0-9]{4}-[0-9]{2}-[0-9]{2}&end=[0-9]{4}-[0-9]{2}-[0-9]{2})|catalog/summary|catalog/page\\?index=true|catalog/page\\?page=[0-9]+&size=[0-9]+(?:&scope=reading)?|shelves|preferences|mobile/identity|mobile/wishlist|mobile/state/" + ID
        + "|mobile/cover/" + ID + "|versions/" + ID + "/content\\?structure=true(?:&start=[0-9]+&limit=[0-9]+)?)");
    private static final Pattern BOOK_COVER = Pattern.compile("/api/mobile/cover/" + ID);
    private static final Pattern SHELF_ORDER = Pattern.compile("/api/shelves/" + ID + "/books/order");
    private static final Pattern BOOK_METADATA = Pattern.compile("/api/books/" + ID);
    private static final Pattern SHELF_MEMBERSHIP = Pattern.compile("/api/shelves/" + ID + "/books(?:/remove)?");
    private static final Pattern SESSION = Pattern.compile("(?:^|;\\s*)(reader_session=[A-Za-z0-9_-]{43})(?=;|$)");
    private static final Pattern FILE = Pattern.compile("[0-9a-f]{64}_" + ID + "_" + ID + "_[0-9a-f]{32}\\.(?:pdf|epub)");
    private static final long FILE_LIMIT = 300L * 1024 * 1024;
    private static final long JSON_LIMIT = 48L * 1024 * 1024;
    private final Context context;
    private final URI origin;

    private final String mode;
    private final boolean explicit;

    OfflineNasTransport(Context context) {
        NasProfiles profiles = new NasProfiles(context);
        this.context = context;
        origin = profiles.active();
        mode = profiles.mode();
        explicit = false;
    }

    OfflineNasTransport(Context context, URI origin, String mode) {
        this.context = context;
        this.origin = origin;
        this.mode = mode;
        explicit = true;
    }

    private String pendingSession;
    JSONObject identityWithSession(String session) throws Exception {
        pendingSession=session;
        try { return identity(false); }
        finally { pendingSession=null; }
    }

    JSONObject identity(boolean quick) throws Exception {
        return request("/api/mobile/identity", null, quick).getJSONObject("value");
    }

    String login(String username, String password) throws Exception {
        HttpURLConnection conn = connection("/api/auth/login");
        try {
            byte[] data = new JSONObject().put("username", username).put("password", password).toString().getBytes(StandardCharsets.UTF_8);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(data.length);
            try (java.io.OutputStream out = conn.getOutputStream()) { out.write(data); }
            checkResponse(conn);
            try (InputStream input = conn.getInputStream(); ByteArrayOutputStream body = new ByteArrayOutputStream()) {
                copy(input, body, 8192, 10_000L);
                if (!Boolean.TRUE.equals(new JSONObject(new String(body.toByteArray(), StandardCharsets.UTF_8)).opt("ok")))
                    throw new OfflineError("NAS 没有确认登录，请检查书库地址。", 502);
            }
            String session = null;
            for (java.util.Map.Entry<String, java.util.List<String>> field : conn.getHeaderFields().entrySet()) {
                if (!"Set-Cookie".equalsIgnoreCase(field.getKey())) continue;
                for (String value : field.getValue()) {
                    if (!value.startsWith("reader_session=")) continue;
                    if (session != null) throw new OfflineError("NAS 返回了多个登录会话。", 502);
                    session = loginCookie(value, "https".equals(origin.getScheme()));
                    if (session == null) throw new OfflineError("NAS 返回的登录会话不可用，请检查地址或 HTTPS 设置。", 502);
                }
            }
            if (session == null) throw new OfflineError("NAS 没有返回登录会话，请检查反向代理设置。", 502);
            return session;
        } finally { conn.disconnect(); }
    }

    JSObject request(String path, JSONObject body) throws Exception {
        return request(path,body,false);
    }

    private JSObject request(String path, JSONObject body, boolean quick) throws Exception {
        if (NasOrigin.PUBLIC.equals(mode) && body!=null && ("/api/catalog/layout".equals(path) || "/api/catalog/auto-topics".equals(path) || "/api/mobile/import".equals(path)
                || "/api/mobile/sync".equals(path) || "/api/mobile/pdf-text".equals(path)
                || path!=null && BOOK_COVER.matcher(path).matches()))
            throw new OfflineError("公网 HTTP 暂停自动上传和同步。",403);
        boolean reorder = path != null && SHELF_ORDER.matcher(path).matches() && body != null;
        boolean editBook = path != null && BOOK_METADATA.matcher(path).matches() && body != null;
        boolean cover = path != null && BOOK_COVER.matcher(path).matches();
        boolean sync = (cover || "/api/catalog/auto-topics".equals(path) || "/api/catalog/messages".equals(path) || "/api/catalog/layout".equals(path) || "/api/catalog/home".equals(path) || "/api/catalog/notes".equals(path) || "/api/search/text".equals(path) || "/api/smart-shelves".equals(path) || "/api/catalog/pick".equals(path) || "/api/mobile/wishlist".equals(path) || "/api/mobile/sync".equals(path) || "/api/mobile/import".equals(path) || "/api/mobile/pdf-text".equals(path) ||
            "/api/shelves".equals(path) || path != null && SHELF_MEMBERSHIP.matcher(path).matches()) && body != null;
        if (!sync && !reorder && !editBook && (path == null || !GET.matcher(path).matches() || body != null))
            throw new OfflineError("不支持此书库操作。", 400);
        HttpURLConnection conn = open(path);
        try {
            if (quick) { conn.setConnectTimeout(1500); conn.setReadTimeout(1500); }
            if (cover) {
                if (body == null) conn.setConnectTimeout(2500);
                conn.setReadTimeout(body == null ? 4000 : 25000);
            }
            conn.setRequestProperty("Accept", "application/json");
            if (sync || reorder || editBook) {
                byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);
                if (data.length > 400_000) throw new OfflineError("单条记录太长。", 413);
                conn.setRequestMethod(editBook ? "PATCH" : reorder ? "PUT" : "POST");
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setFixedLengthStreamingMode(data.length);
                try (java.io.OutputStream out = conn.getOutputStream()) { out.write(data); }
            }
            checkResponse(conn);
            try (InputStream input = conn.getInputStream(); ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                copy(input, buffer, cover ? 160_000L : JSON_LIMIT, cover ? 15_000L : 120_000L);
                JSObject result = new JSObject();
                result.put("value", new JSONTokener(new String(buffer.toByteArray(), StandardCharsets.UTF_8)).nextValue());
                if (!explicit && "/api/mobile/identity".equals(path))
                    new NasProfiles(context).checkIdentity(origin, mode, result.getJSONObject("value"));
                return result;
            }
        } finally { conn.disconnect(); }
    }

    JSObject download(String library, String version, String format) throws Exception {
        if (library == null || version == null || !library.matches(ID) || !version.matches(ID)
                || !("pdf".equals(format) || "epub".equals(format)))
            throw new OfflineError("文件版本无效。", 400);
        HttpURLConnection connection = open("/api/versions/" + version + "/file" + ("pdf".equals(format) ? "?original=true" : ""));
        File temporary = null;
        try {
            connection.setRequestProperty("Accept-Encoding", "identity");
            checkResponse(connection);
            long length = connection.getContentLength();
            if (length > FILE_LIMIT) throw new OfflineError("文件超过 300 MB，无法下载。", 413);
            byte[] fingerprint = MessageDigest.getInstance("SHA-256").digest(origin.toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(64);
            for (byte b : fingerprint) hex.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
            String name = hex + "_" + library + "_" + version + "_"
                + java.util.UUID.randomUUID().toString().replace("-", "") + "." + format;
            File dir = directory(), file = new File(dir, name);
            temporary = File.createTempFile("download-", ".part", dir);
            long count;
            try (InputStream input = connection.getInputStream(); FileOutputStream out = new FileOutputStream(temporary)) {
                count = copy(input, out, FILE_LIMIT, 900_000L);
                out.getFD().sync();
            }
            if (count < 1 || length >= 0 && count != length || !temporary.renameTo(file)) throw new IOException("Incomplete download");
            JSObject result = new JSObject();
            result.put("key", name);result.put("uri", android.net.Uri.fromFile(file).toString());result.put("bytes", count);
            return result;
        } finally {
            connection.disconnect();
            if (temporary != null && temporary.exists()) temporary.delete();
        }
    }

    void remove(String key) throws Exception {
        if (key == null || !FILE.matcher(key).matches()) throw new OfflineError("文件不存在。", 404);
        File path = new File(directory(), key);
        if (path.exists() && !path.delete()) throw new IOException("Can't remove offline file");
    }

    private File directory() throws IOException {
        File dir = new File(context.getFilesDir(), "offline-books");
        if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) throw new IOException("Can't open offline directory");
        return dir;
    }

    private HttpURLConnection open(String path) throws Exception {
        if (origin == null) throw new OfflineError("请先连接 NAS 并登录书库。", 401);
        String cookie = sessionCookie(pendingSession!=null?pendingSession:CookieManager.getInstance().getCookie(origin + path));
        if (cookie == null) throw new OfflineError("请先连接 NAS 并登录书库。", 401);
        HttpURLConnection conn = connection(path);
        conn.setRequestProperty("Cookie", cookie);
        return conn;
    }

    private HttpURLConnection connection(String path) throws Exception {
        if (!explicit && !origin.toString().equals(new NasProfiles(context).origin()))
            throw new OfflineError("连接已更改，请重新打开书库。",409);
        HttpURLConnection conn = NasProfiles.connect(context,origin,mode,path);
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(5000);conn.setReadTimeout(10000);conn.setUseCaches(false);
        conn.setRequestProperty("X-Requested-With", "NASReader");
        return conn;
    }

    static String loginCookie(String header, boolean https) {
        if (header == null || header.length() > 1024 || header.indexOf('\r') >= 0 || header.indexOf('\n') >= 0) return null;
        String[] parts = header.split(";");
        if (parts.length == 0 || !parts[0].matches("reader_session=[A-Za-z0-9_-]{43}")) return null;
        boolean root = false, httpOnly = false;
        for (int i = 1; i < parts.length; i++) {
            String[] attribute = parts[i].trim().split("=", 2);
            String name = attribute[0].trim().toLowerCase(java.util.Locale.ROOT);
            if ("domain".equals(name) || "secure".equals(name) && !https) return null;
            if ("path".equals(name)) {
                if (root || attribute.length < 2 || !"/".equals(attribute[1].trim())) return null;
                root = true;
            }
            if ("httponly".equals(name) && attribute.length == 1) httpOnly = true;
        }
        return root && httpOnly ? header : null;
    }

    static String sessionCookie(String header) {
        Matcher match = SESSION.matcher(header == null ? "" : header);
        return match.find() ? match.group(1) : null;
    }

    private static void checkResponse(HttpURLConnection c) throws Exception {
        int status = c.getResponseCode();
        if (status == 200) return;
        String message = status == 401 ? "登录已失效，请重新连接 NAS 登录。" : "NAS 未完成操作（" + status + "）。";
        try (InputStream input = c.getErrorStream(); ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
            if (input != null) {
                copy(input, buffer, 8192, 10_000L);
                Object detail = new JSONObject(new String(buffer.toByteArray(), StandardCharsets.UTF_8)).opt("detail");
                if (detail instanceof String) message = (String) detail;
            }
        } catch (Exception ignored) {}
        throw new OfflineError(message, status);
    }

    private static long copy(InputStream input, java.io.OutputStream out, long limit, long timeout) throws Exception {
        long start = android.os.SystemClock.elapsedRealtime(), total = 0;
        byte[] chunk = new byte[32 * 1024];
        for (int n; (n = input.read(chunk)) != -1;) {
            total += n;
            if (total > limit) throw new OfflineError("响应文件过大。", 413);
            if (android.os.SystemClock.elapsedRealtime() - start > timeout) throw new IOException("Offline transport timed out");
            out.write(chunk, 0, n);
        }
        return total;
    }

    static final class OfflineError extends IOException {
        final int status;
        OfflineError(String message, int status) { super(message); this.status = status; }
    }
}
