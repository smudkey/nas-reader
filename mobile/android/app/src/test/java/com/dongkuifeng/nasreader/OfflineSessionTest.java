package com.dongkuifeng.nasreader;

import static org.junit.Assert.*;
import org.junit.Test;

public class OfflineSessionTest {
    @Test public void acceptsTheNasBase64UrlSessionAndDropsOtherCookies() {
        String value = "aBcd0123Efg-hIJkLM_nOPqrSTuvWXyz00000000001";
        assertEquals(43, value.length());
        assertEquals("reader_session=" + value, OfflineNasTransport.sessionCookie("proxy=other; reader_session=" + value + "; etag=none"));
        assertNull(OfflineNasTransport.sessionCookie("reader_session=" + value + "extra"));
        assertNull(OfflineNasTransport.sessionCookie("other_reader_session=" + value));
    }
}
