package com.pranaveda.app

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.unit.Velocity
import com.pranaveda.app.ui.chat.KeepScrollInside
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * KAN-91: the ritual sheet moved and bounced when its list reached either end,
 * because the list handed the sheet what was left of the scroll.
 */
class RitualSheetTest {
    private val up = Offset(0f, -120f)
    private val down = Offset(0f, 120f)

    @Test
    fun keepsWhatIsLeftOfADragFromTheSheet() {
        for (left in listOf(up, down)) {
            assertEquals(left, KeepScrollInside.onPostScroll(Offset.Zero, left, NestedScrollSource.UserInput))
        }
    }

    @Test
    fun keepsWhatIsLeftOfAFlingFromTheSheet() = runTest {
        for (left in listOf(Velocity(0f, -4000f), Velocity(0f, 4000f))) {
            assertEquals(left, KeepScrollInside.onPostFling(Velocity.Zero, left))
        }
    }

    @Test
    fun leavesTheListItsOwnScrolling() = runTest {
        for (drag in listOf(up, down)) {
            assertEquals(Offset.Zero, KeepScrollInside.onPreScroll(drag, NestedScrollSource.UserInput))
        }
        assertEquals(Velocity.Zero, KeepScrollInside.onPreFling(Velocity(0f, -4000f)))
    }
}
