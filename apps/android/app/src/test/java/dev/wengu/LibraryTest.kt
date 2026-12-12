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
        val head = Head("space", 1, "1d0c9ef1-a636-4bad-a4b1-c59fd8189d44")
        head.validate(head)
        assertThrows(ProbeError::class.java) { Head("space", 0, "").validate(head) }
        assertThrows(ProbeError::class.java) { head.copy(space = "new").validate(head) }
        assertThrows(ProbeError::class.java) { head.copy(tip = "2d0c9ef1-a636-4bad-a4b1-c59fd8189d44").validate(head) }
    }
}
