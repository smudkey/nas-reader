package com.dongkuifeng.nasreader;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.webkit.CookieManager;
import com.getcapacitor.JSObject;
import org.json.JSONObject;
import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;

/** Address selection stays native. Storage keys remain stable across confirmed
 * routes to one library; HTTP requests always use the actual endpoint. */
final class NasProfiles {
    private static final String[] ORDER={NasOrigin.LAN,NasOrigin.TAIL,NasOrigin.HTTPS};
    private static volatile URI temporary;
    private static volatile boolean readerOpen;
    private final Context context;
    private final SharedPreferences prefs;
    NasProfiles(Context ctx) {
        context=ctx.getApplicationContext();
        prefs=context.getSharedPreferences("nas-reader", Context.MODE_PRIVATE);
        String legacy=prefs.getString("origin","");
        if (!legacy.isEmpty()&&!prefs.contains("mode")) {
            String m=legacy.startsWith("https:")?NasOrigin.HTTPS:NasOrigin.LAN;
            prefs.edit().putString("mode",m).putString("address."+m,legacy).apply();
        }
    }

    String mode() {return temporary!=null?NasOrigin.PUBLIC:prefs.getString("mode",NasOrigin.LAN);}
    String address(String key) {return prefs.getString("address."+key,"");}
    String storage(String key) {return prefs.getString("storage."+key,address(key));}
    String origin() {URI temp=temporary;return temp!=null?temp.toString():prefs.getString("origin","");}
    String canonical() {return temporary!=null||origin().isEmpty()?origin():storage(mode());}
    boolean automatic() {return temporary==null && prefs.getBoolean("auto",false);}
    URI active() {
        String current=origin();
        return current.isEmpty()?null:NasOrigin.parse(current,mode());
    }
    URI selected(String requested) {
        URI selected=active();
        if (selected==null||(!selected.toString().equals(requested)&&!canonical().equals(requested)))
            throw new IllegalArgumentException("书库地址已改变，请刷新后重试。");
        return selected;
    }

    synchronized JSObject info() {
        JSObject out=new JSObject(),saved=new JSObject();
        int linked=0;
        for (String key:ORDER) {
            saved.put(key,address(key));
            if (!canonical().isEmpty()&&canonical().equals(storage(key))&&prefs.contains("account."+key)
                    && prefs.getString("account."+key,"").equals(prefs.getString("account."+mode(),""))) linked++;
        }
        saved.put(NasOrigin.PUBLIC,address(NasOrigin.PUBLIC));
        out.put("addresses",saved);out.put("linked",linked);
        out.put("origin",origin());out.put("storageOrigin",canonical());out.put("mode",mode());
        out.put("temporary",temporary!=null);out.put("automatic",automatic());
        out.put("autoEnabled",prefs.getBoolean("auto",false));
        return out;
    }

    // Editing one slot never authorizes transport to it, or transfers its previous association.
    void save(URI uri,String key) {
        if (address(key).equals(uri.toString()))return;
        SharedPreferences.Editor change=prefs.edit().putString("address."+key,uri.toString())
            .remove("account."+key).remove("storage."+key);
        if (key.equals(prefs.getString("mode",""))) change.remove("origin");
        if (origin().isEmpty()&&!NasOrigin.PUBLIC.equals(key))change.putString("mode",key);
        change.apply();
    }

    static String identity(JSONObject value) {
        String library=value.optString("library",""),user=value.optString("username","admin");
        if(!library.matches("[a-f0-9]{32}")||value.optInt("protocol")!=1)
            throw new IllegalArgumentException("未取得书库身份。");
        return library+"|"+value.optString("role","admin")+"|"+user;
    }

    // The pre-profile APK stored only an origin. Bind it on its first authenticated reply.
    void checkIdentity(URI uri,String key,JSONObject response) throws OfflineNasTransport.OfflineError {
        if(NasOrigin.PUBLIC.equals(key))return;
        String actual=identity(response),expected=prefs.getString("account."+key,"");
        if(!uri.toString().equals(address(key))||(!expected.isEmpty()&&!expected.equals(actual)))
            throw new OfflineNasTransport.OfflineError("书库或账号已变化，请在设置中重新登录。",409);
        if(expected.isEmpty()&&uri.toString().equals(origin()))
            prefs.edit().putString("account."+key,actual).apply();
    }

    void verifyAssociation(String key,JSONObject response) {
        String scope=canonical();
        if(scope.isEmpty()||mode().equals(key))return;
        if(prefs.getString("account."+mode(),"").isEmpty())
            throw new IllegalArgumentException("请先登录原书库以确认关联，或关闭智能切换后单独登录。");
        if (!identity(response).equals(prefs.getString("account."+mode(),"")))
            throw new IllegalArgumentException("与当前书库或账号不符，无法关联。请核对账号或关闭智能切换后单独登录。");
    }

    void activate(URI uri,String key,JSONObject response,boolean link) {
        String account=identity(response);
        if (NasOrigin.PUBLIC.equals(key)) {
            save(uri,key);
            prefs.edit().remove("origin").apply();
            temporary=uri;
            return;
        }
        String scope=uri.toString();
        if (scope.equals(address(key))&&account.equals(prefs.getString("account."+key,"")))
            scope=storage(key);
        if(link && !canonical().isEmpty()) {
            for(String candidate:ORDER) {
                if (!key.equals(candidate)&&canonical().equals(storage(candidate))&&account.equals(prefs.getString("account."+candidate,""))) {
                    scope=storage(candidate);
                    break;
                }
            }
        }
        SharedPreferences.Editor change=prefs.edit().putString("address."+key,uri.toString())
            .putString("account."+key,account).putString("storage."+key,scope)
            .putString("origin",uri.toString()).putString("mode",key).putBoolean("auto",link);
        // WebView cookies are host-scoped. Never attempt to use a session on
        // another port or protocol on the same host after signing in.
        for(String other:ORDER) {
            if(!key.equals(other)&&!address(other).isEmpty()&&URI.create(address(other)).getHost().equals(uri.getHost()))
                change.remove("account."+other);
        }
        change.apply();
    }

    boolean canResume(URI uri,String key) {
        return !NasOrigin.PUBLIC.equals(key)&&address(key).equals(uri.toString())&&
            (prefs.contains("account."+key)||uri.toString().equals(origin()));
    }

    void setAutomatic(boolean enabled) {
        SharedPreferences.Editor change=prefs.edit().putBoolean("auto",enabled);
        String account=prefs.getString("account."+mode(),"");
        if(enabled&&!isPublic()&&!origin().isEmpty()&&!account.isEmpty()) {
            String scope=canonical();
            for(String key:ORDER) {
                if(account.equals(prefs.getString("account."+key,""))) {
                    scope=storage(key);
                    break;
                }
            }
            for(String key:ORDER)
                if(account.equals(prefs.getString("account."+key,"")))change.putString("storage."+key,scope);
        }
        change.apply();
    }

    void switchIfAvailable() {
        if(!automatic()||readerOpen||info().optInt("linked")<2)return;
        String current=mode(),initial=origin(),scope=canonical(),account=prefs.getString("account."+current,"");
        if (initial.isEmpty()||account.isEmpty())return;
        for(String candidate:ORDER) {
            if (!scope.equals(storage(candidate))||!account.equals(prefs.getString("account."+candidate,""))) continue;
            try {
                URI uri=NasOrigin.parse(address(candidate),candidate);
                OfflineNasTransport client=new OfflineNasTransport(context,uri,candidate);
                JSONObject who=client.identity(true);
                if(!identity(who).equals(account))continue;
                if(automatic()&&origin().equals(initial)&&address(candidate).equals(uri.toString())&&
                   account.equals(prefs.getString("account."+candidate,""))&&!current.equals(candidate))
                    prefs.edit().putString("mode",candidate).putString("origin",uri.toString()).apply();
                return;
            } catch(Exception ignored) { /* Keep local data and try the next confirmed address. */ }
        }
    }

    static void startReader() {readerOpen=true;}
    static void stopReader() {readerOpen=false;}
    static void background() {if(!readerOpen)endTemporary();}
    static boolean isPublic() {return temporary!=null;}
    static void endTemporary() {
        URI last=temporary;temporary=null;
        if(last!=null)clearCookie(last);
    }
    static void clearCookie(URI last) {
        CookieManager.getInstance().setCookie(last+"/","reader_session=; Path=/; Max-Age=0; HttpOnly");
    }

    void ensureSeparateHost(URI uri,String key) {
        if(temporary!=null)throw new IllegalArgumentException("请先结束本次公网连接。");
        for(String candidate:ORDER) {
            if(!key.equals(candidate)&&!address(candidate).isEmpty()&&URI.create(address(candidate)).getHost().equals(uri.getHost()))
                throw new IllegalArgumentException("此主机已用于其他连接方式，请使用已保存的连接。");
        }
    }

    static final class RouteError extends IOException {
        RouteError(String text){super(text);}
    }

    // Only a usable VPN interface and a matching route may carry tailnet HTTP.
    // The CGNAT prefix alone is shared with ISP networks.
    static Network checkRoute(Context context,URI uri,String key) throws IOException {
        if(NasOrigin.HTTPS.equals(key)||NasOrigin.LAN.equals(key))return null;
        String hostname=uri.getHost().replace("[","").replace("]","");
        if(NasOrigin.PUBLIC.equals(key)) {
            for(InetAddress addr:InetAddress.getAllByName(hostname)){
                if(addr.getAddress().length==4?!NasOrigin.PUBLIC.equals(NasOrigin.ipv4(addr.getHostAddress())):
                    (addr.getAddress()[0]&0xe0)!=0x20)
                    throw new RouteError("此名称未解析到公网地址，请切换连接方式。");
            }
            return null;
        }
        ConnectivityManager cm=context.getSystemService(ConnectivityManager.class);
        Network network=cm.getActiveNetwork();
        NetworkCapabilities caps=network==null?null:cm.getNetworkCapabilities(network);
        LinkProperties links=network==null?null:cm.getLinkProperties(network);
        if(caps==null||!caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)||links==null)
            throw new RouteError("请先在手机上连接 Tailscale，并允许 NAS 书库使用该 VPN。");
        boolean tail=false;
        for(android.net.LinkAddress local:links.getLinkAddresses())
            if(NasOrigin.tailAddress(local.getAddress()))tail=true;
        if(!tail)throw new RouteError("当前 VPN 没有 Tailscale 专网地址，请检查手机的 VPN 连接。");
        InetAddress[] targets=network.getAllByName(hostname);
        if(targets.length==0)throw new UnknownHostException();
        for(InetAddress target:targets){
            if(!NasOrigin.tailAddress(target)) throw new RouteError("该名称未解析到 Tailscale 专网，请使用 NAS 的专网 IP。");
            boolean routed=false;
            for(RouteInfo route:links.getRoutes())if(route.matches(target)){routed=true;break;}
            if(!routed)throw new RouteError("没有到此 NAS 的专网路由，请检查 Tailscale 和设备地址。");
        }
        return network;
    }

    static java.net.HttpURLConnection connect(Context context, URI uri, String mode, String path) throws IOException {
        Network vpn=checkRoute(context,uri,mode);
        java.net.URL url=uri.resolve(path).toURL();
        return (java.net.HttpURLConnection)(vpn==null?url.openConnection():vpn.openConnection(url));
    }
}
