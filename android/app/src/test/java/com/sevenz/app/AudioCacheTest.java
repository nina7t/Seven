package com.sevenz.app;

import org.junit.Test;
import static org.junit.Assert.assertEquals;

public class AudioCacheTest {
    @Test public void boundsFirstRequestAndSeekToActualFileSize() {
        assertEquals(3934450L, AudioCache.remainingStreamBytes("rr1.googlevideo.com", "3934450", 0));
        assertEquals(2934450L, AudioCache.remainingStreamBytes("rr1.googlevideo.com", "3934450", 1000000));
    }

    @Test public void leavesUnknownSizesAndOtherHostsUnchanged() {
        assertEquals(-1L, AudioCache.remainingStreamBytes("example.com", "3934450", 0));
        assertEquals(-1L, AudioCache.remainingStreamBytes("fakegooglevideo.com", "3934450", 0));
        assertEquals(-1L, AudioCache.remainingStreamBytes(null, "3934450", 0));
        assertEquals(-1L, AudioCache.remainingStreamBytes("rr1.googlevideo.com", null, 0));
        assertEquals(-1L, AudioCache.remainingStreamBytes("rr1.googlevideo.com", "bad", 0));
        assertEquals(-1L, AudioCache.remainingStreamBytes("rr1.googlevideo.com", "99999999999999999999", 0));
    }

    @Test public void neverCreatesAnEmptyOrNegativeRange() {
        assertEquals(-1L, AudioCache.remainingStreamBytes("rr1.googlevideo.com", "0", 0));
        assertEquals(-1L, AudioCache.remainingStreamBytes("rr1.googlevideo.com", "100", 100));
        assertEquals(-1L, AudioCache.remainingStreamBytes("rr1.googlevideo.com", "100", 101));
        assertEquals(-1L, AudioCache.remainingStreamBytes("rr1.googlevideo.com", "100", -1));
    }
}
