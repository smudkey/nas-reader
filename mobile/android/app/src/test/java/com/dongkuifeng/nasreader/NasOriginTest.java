package com.dongkuifeng.nasreader;

import static org.junit.Assert.*;
import java.net.URI;
import org.junit.Test;

public class NasOriginTest {
    @Test public void httpNeedsExplicitOptInAndCanonicalPrivateIpv4() {
        assertEquals("http://192.168.1.12:8080", NasOrigin.parse("http://192.168.1.12:8080", true).toString());
        for (String invalid : new String[]{"http://8.8.8.8", "http://172.32.0.1", "http://192.168.001.2", "http://127.0.0.1", "http://0xc0a80101", "http://nas.local"}) {
            assertThrows(IllegalArgumentException.class, () -> NasOrigin.parse(invalid, true));
        }
        assertThrows(IllegalArgumentException.class, () -> NasOrigin.parse("http://10.1.0.1", false));
    }

    @Test public void validationAndNavigationUseExactOrigin() {
        URI origin = NasOrigin.parse("https://NAS.example:443/", false);
        assertEquals("https://nas.example", origin.toString());
        assertTrue(NasOrigin.matches(origin, "https://nas.example:443/api/books?q=book"));
        assertFalse(NasOrigin.matches(origin, "https://nas.example.evil.org"));
        assertFalse(NasOrigin.matches(origin, "https://nas.example:8080"));
        assertFalse(NasOrigin.matches(origin, "http://nas.example"));
        for (String invalid : new String[]{"https://nas.example/path", "https://a@nas.example", "https://nas.example?x=y", "https://nas.example:0", "https://nas.example:65536"}) {
            assertThrows(IllegalArgumentException.class, () -> NasOrigin.parse(invalid, true));
        }
    }
    @Test public void modesAreIsolated() throws Exception {
        for (String host : new String[]{"100.64.0.1","100.127.255.254","[fd7a:115c:a1e0::1]","my-nas","nas.home.ts.net"}) {
            String url="http://"+host+":8765";
            assertEquals(url,NasOrigin.parse(url,"tailscale").toString());
            for (String other : new String[]{"lan","https","public"})
                assertThrows(IllegalArgumentException.class,()->NasOrigin.parse(url,other));
        }
        for(String host:new String[]{"100.63.255.255","100.128.0.1","[fd7a:115c:a1e1::1]","nas.example.org","localhost","10.0.0.1"})
            assertThrows(IllegalArgumentException.class,()->NasOrigin.parse("http://"+host,"tailscale"));
        assertTrue(NasOrigin.tailAddress(java.net.InetAddress.getByName("fd7a:115c:a1e0::7")));
        assertFalse(NasOrigin.tailAddress(java.net.InetAddress.getByName("100.128.0.1")));
        assertEquals("http://books.example.org",NasOrigin.parse("http://books.example.org","public").toString());
    }
}
