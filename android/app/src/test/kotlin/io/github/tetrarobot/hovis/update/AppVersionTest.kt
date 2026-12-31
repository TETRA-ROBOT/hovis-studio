package io.github.tetrarobot.hovis.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppVersionTest {
    @Test fun parsesTagsAndNames() {
        assertEquals("1.2.1", AppVersion.parse("v1.2.1").toString())
        assertEquals("1.2.1", AppVersion.parse("1.2.1").toString())
        assertEquals("1.2.1", AppVersion.parse(" V1.2.1-beta ").toString())
        assertNull(AppVersion.parse("latest"))
        assertNull(AppVersion.parse(""))
        assertNull(AppVersion.parse(null))
    }

    @Test fun comparesNumbersNotText() {
        assertTrue(AppVersion.isNewer("v1.10.0", "1.9.3"))
        assertTrue(AppVersion.isNewer("v1.2.1", "1.2.0"))
        assertTrue(AppVersion.isNewer("v2.0", "1.99.99"))
        assertFalse(AppVersion.isNewer("v1.2.0", "1.2.0"))
        assertFalse(AppVersion.isNewer("v1.2", "1.2.0"))
        assertFalse(AppVersion.isNewer("v1.1.1", "1.2.0"))
    }

    @Test fun unreadableVersions() {
        assertFalse(AppVersion.isNewer("nightly", "1.2.0"))
        assertTrue(AppVersion.isNewer("v1.2.1", null))
    }
}
