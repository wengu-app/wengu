package dev.wengu

import org.junit.Assert.*
import org.junit.Test

class LibraryTest {
    @Test fun serverChecks() {
        assertEquals("example.org", origin("https://example.org/").host)
        listOf("http://example.org", "https://user@example.org", "https://example.org/a",
            "https://example.org?query", "https://example.org:70000").forEach {
            assertThrows(ProbeError::class.java) { origin(it) }
        }
    }
}
