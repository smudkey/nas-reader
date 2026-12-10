package com.dongkuifeng.nasreader;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class NasOrigin {
    private static final Pattern ADDRESS = Pattern.compile(
        "(https?)://(\\[[a-f0-9:.]+\\]|[a-z0-9-]+(?:\\.[a-z0-9-]+)*)(?::([0-9]{1,5}))?/?",
        Pattern.CASE_INSENSITIVE);

    static URI parse(String value, boolean allowHttp) {
        Matcher match = ADDRESS.matcher(value == null ? "" : value);
        if (!match.matches()) throw new IllegalArgumentException("只填写书库地址和端口。");
        URI parsed = URI.create(value.toLowerCase(Locale.ROOT));
        int port = parsed.getPort();
        if (parsed.getHost() == null || port == 0 || port > 65535)
            throw new IllegalArgumentException("书库地址或端口无效。");
        String scheme = parsed.getScheme();
        String host = parsed.getHost();
        if (scheme.equals("http") && (!allowHttp || !privateIpv4(host)))
            throw new IllegalArgumentException("HTTP 仅可用于你确认过的私有局域网 IPv4 地址。");
        return URI.create(scheme + "://" + host + (port == -1 || port == defaultPort(scheme) ? "" : ":" + port));
    }

    private static boolean privateIpv4(String host) {
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4) return false;
        int[] octets = new int[4];
        for (int i = 0; i < 4; i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}")) return false;
            octets[i] = Integer.parseInt(parts[i]);
            if (octets[i] > 255) return false;
        }
        return octets[0] == 10 || octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31
            || octets[0] == 192 && octets[1] == 168;
    }

    private static int defaultPort(String scheme) { return "https".equals(scheme) ? 443 : 80; }
    private static int effectivePort(URI value) {
        return value.getPort() < 0 ? defaultPort(value.getScheme()) : value.getPort();
    }

    static boolean matches(URI origin, String value) {
        try {
            URI other = URI.create(value);
            return origin.getScheme().equalsIgnoreCase(other.getScheme())
                && origin.getHost().equalsIgnoreCase(other.getHost())
                && other.getRawUserInfo() == null && effectivePort(origin) == effectivePort(other);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
