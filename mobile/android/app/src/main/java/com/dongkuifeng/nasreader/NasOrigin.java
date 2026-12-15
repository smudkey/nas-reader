package com.dongkuifeng.nasreader;

import java.net.InetAddress;
import java.net.URI;
import java.util.Locale;
import java.util.regex.Pattern;

final class NasOrigin {
    static final String LAN="lan", TAIL="tailscale", HTTPS="https", PUBLIC="public";
    private static final Pattern ADDRESS = Pattern.compile(
        "https?://(\\[[a-f0-9:.]+\\]|[a-z0-9-]+(?:\\.[a-z0-9-]+)*)(?::[0-9]{1,5})?/?",
        Pattern.CASE_INSENSITIVE);

    static URI parse(String value, boolean allowHttp) {
        return parse(value, allowHttp && value!=null && value.regionMatches(true,0,"http:",0,5) ? LAN : HTTPS);
    }

    static URI parse(String value, String mode) {
        if (value==null || !ADDRESS.matcher(value).matches()) throw new IllegalArgumentException("只填写书库地址和端口。");
        URI parsed = URI.create(value.toLowerCase(Locale.ROOT));
        int port = parsed.getPort();
        String host=parsed.getHost(),scheme=parsed.getScheme();
        if (host==null || port==0 || port>65535) throw new IllegalArgumentException("书库地址或端口无效。");
        boolean numeric = host.matches("[0-9.]+");
        String kind = numeric ? ipv4(host) : "";
        if (numeric && kind==null || !numeric && !host.startsWith("[") &&
            host.matches("(?i)(?:0x[a-f0-9]+|\\d+)(?:\\.(?:0x[a-f0-9]+|\\d+))*"))
            throw new IllegalArgumentException("IP 地址格式不正确。");
        if (HTTPS.equals(mode)) {
            if (!HTTPS.equals(scheme)) throw new IllegalArgumentException("请输入 HTTPS 地址。");
        } else {
            if (!"http".equals(scheme)) throw new IllegalArgumentException("请切换到 HTTPS 连接方式。");
            if (LAN.equals(mode)) {
                if (!LAN.equals(kind)) throw new IllegalArgumentException("请选择家庭局域网 IPv4 地址。");
            } else if (TAIL.equals(mode)) {
                if (!(TAIL.equals(kind)||host.startsWith("[fd7a:115c:a1e0:")||host.endsWith(".ts.net")||
                    !numeric && host.indexOf('.')<0 && host.indexOf(':')<0 && !"localhost".equals(host)))
                    throw new IllegalArgumentException("请填写 Tailscale 地址或 MagicDNS 名称。");
            } else if (PUBLIC.equals(mode)) {
                if (!PUBLIC.equals(kind) && (numeric||!host.matches("[a-z0-9.-]+\\.[a-z][a-z0-9-]*")||
                    host.matches(".*\\.(?:local|localhost|lan|internal|ts\\.net|home\\.arpa)")))
                    throw new IllegalArgumentException("请填写公网 IPv4 地址或域名。");
            } else throw new IllegalArgumentException("未选择连接方式。");
        }
        return URI.create(scheme + "://" + host + (port == -1 || port == defaultPort(scheme) ? "" : ":" + port));
    }

    static String ipv4(String host) {
        String[] parts=host.split("\\.",-1);
        if (parts.length!=4) return null;
        int[] n=new int[4];
        for (int i=0;i<4;i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}") || (n[i]=Integer.parseInt(parts[i]))>255) return null;
        }
        int a=n[0],b=n[1],c=n[2];
        if (a==10||a==172&&b>=16&&b<=31||a==192&&b==168) return LAN;
        if (a==100&&b>=64&&b<=127) return TAIL;
        if (a==0||a==127||a>=224||a==169&&b==254||a==198&&(b==18||b==19)||
            a==192&&b==0&&(c==0||c==2)||a==198&&b==51&&c==100||a==203&&b==0&&c==113) return "";
        return PUBLIC;
    }

    static boolean tailAddress(InetAddress address) {
        byte[] raw=address.getAddress();
        return raw.length==4 ? TAIL.equals(ipv4(address.getHostAddress())) :
            raw.length==16 && raw[0]==(byte)0xfd && raw[1]==0x7a && raw[2]==0x11 &&
            raw[3]==0x5c && raw[4]==(byte)0xa1 && raw[5]==(byte)0xe0;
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
