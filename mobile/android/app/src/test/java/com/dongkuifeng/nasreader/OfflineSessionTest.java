package com.dongkuifeng.nasreader;

import static org.junit.Assert.*;
import org.junit.Test;

public class OfflineSessionTest {
    @Test public void acceptsOnlyTheServerSessionCookieOnTheConfiguredHost() {
        String header = "reader_session=" + "aBcd0123Efg-hIJkLM_nOPqrSTuvWXyz00000000001";
        assertEquals(header + "; HttpOnly; Path=/; SameSite=strict",
            OfflineNasTransport.loginCookie(header + "; HttpOnly; Path=/; SameSite=strict", false));
        assertNull(OfflineNasTransport.loginCookie(header + "; HttpOnly; Path=/; Secure", false));
        assertNull(OfflineNasTransport.loginCookie(header + "; HttpOnly; Path=/; Domain=.example.org", true));
        assertNull(OfflineNasTransport.loginCookie(header + "; HttpOnly; Path=/api", true));
        assertNull(OfflineNasTransport.loginCookie(header + "; Path=/", true));
        assertNull(OfflineNasTransport.loginCookie("unrelated=x; Path=/; HttpOnly", true));
        assertNull(OfflineNasTransport.loginCookie(header + "; Path=/; Path=/api; HttpOnly", true));
    }

    @Test public void acceptsTheNasBase64UrlSessionAndDropsOtherCookies() {
        String value = "aBcd0123Efg-hIJkLM_nOPqrSTuvWXyz00000000001";
        assertEquals(43, value.length());
        assertEquals("reader_session=" + value, OfflineNasTransport.sessionCookie("proxy=other; reader_session=" + value + "; etag=none"));
        assertNull(OfflineNasTransport.sessionCookie("reader_session=" + value + "extra"));
        assertNull(OfflineNasTransport.sessionCookie("other_reader_session=" + value));
    }
}
