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
}
