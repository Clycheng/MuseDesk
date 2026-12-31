package cc.musedesk.app

import android.speech.SpeechRecognizer
import cc.musedesk.app.core.AgentGenesisUiState
import cc.musedesk.app.core.FsEntryItem
import cc.musedesk.app.core.GenesisUploadItem
import cc.musedesk.app.core.WorkspaceFilesState
import cc.musedesk.app.media.mapSpeechErrorToHint
import cc.musedesk.app.media.normalizeVoiceRmsDb
import cc.musedesk.app.media.resolveVoiceCommitTranscript
import cc.musedesk.app.ui.screens.canNavigateUpDir
import cc.musedesk.app.ui.screens.canStartAgentGenesis
import cc.musedesk.app.ui.screens.formatFsEntryMeta
import cc.musedesk.app.ui.screens.isMarkdownPreviewExt
import cc.musedesk.app.ui.screens.shouldAutoOpenConfirmedGenesis
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Wave8MVoiceFilesGenesisRegressionTest {

    @Test
    fun nativeVoicePureHelpersPreserveRmsClampErrorMapAndCancelGuard() {
        assertEquals(0f, normalizeVoiceRmsDb(-5f), 0.0001f)
        assertEquals(0f, normalizeVoiceRmsDb(-2f), 0.0001f)
        assertEquals(0.5f, normalizeVoiceRmsDb(4f), 0.0001f)
        assertEquals(1f, normalizeVoiceRmsDb(10f), 0.0001f)
        assertEquals(1f, normalizeVoiceRmsDb(25f), 0.0001f)

        assertEquals("未识别到语音内容，请靠近麦克风重试", mapSpeechErrorToHint(SpeechRecognizer.ERROR_NO_MATCH))
        assertEquals("未识别到语音内容，请靠近麦克风重试", mapSpeechErrorToHint(SpeechRecognizer.ERROR_SPEECH_TIMEOUT))
        assertEquals("麦克风采集异常，请稍后重试", mapSpeechErrorToHint(SpeechRecognizer.ERROR_AUDIO))
        assertEquals("系统语音服务网络超时，可切换键盘输入", mapSpeechErrorToHint(SpeechRecognizer.ERROR_NETWORK))
        assertEquals("系统语音服务网络超时，可切换键盘输入", mapSpeechErrorToHint(SpeechRecognizer.ERROR_NETWORK_TIMEOUT))
        assertEquals("缺少麦克风权限", mapSpeechErrorToHint(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS))
        assertEquals("语音识别暂不可用，请改用键盘或输入法语音", mapSpeechErrorToHint(SpeechRecognizer.ERROR_CLIENT))

        assertNull(resolveVoiceCommitTranscript("hello", "partial", cancelledByUser = true))
        assertEquals("final text", resolveVoiceCommitTranscript("  final text  ", "partial", cancelledByUser = false))
        assertEquals("partial fallback", resolveVoiceCommitTranscript("   ", " partial fallback ", cancelledByUser = false))
        assertNull(resolveVoiceCommitTranscript(null, "   ", cancelledByUser = false))
    }

    @Test
    fun workspaceFilesSubViewHelpersPreserveNavMarkdownAndMeta() {
        assertFalse(canNavigateUpDir(WorkspaceFilesState(currentPath = "/ws", parentPath = "/ws")))
        assertFalse(canNavigateUpDir(WorkspaceFilesState(currentPath = "/ws", parentPath = "")))
        assertTrue(canNavigateUpDir(WorkspaceFilesState(currentPath = "/ws/sub", parentPath = "/ws")))
        assertTrue(canNavigateUpDir(WorkspaceFilesState(currentPath = "/ws", parentPath = "", pathHistory = listOf("/root"))))

        assertTrue(isMarkdownPreviewExt("md"))
        assertTrue(isMarkdownPreviewExt("MD"))
        assertTrue(isMarkdownPreviewExt(" Markdown "))
        assertFalse(isMarkdownPreviewExt("kt"))
        assertFalse(isMarkdownPreviewExt(""))

        val withExt = FsEntryItem(name = "spec.md", path = "/ws/spec.md", isDir = false, ext = "md", size = 2048L)
        val noExt = FsEntryItem(name = "LICENSE", path = "/ws/LICENSE", isDir = false, ext = "", size = 512L)
        assertEquals("MD · 2 KB", formatFsEntryMeta(withExt))
        assertEquals("512 B", formatFsEntryMeta(noExt))
    }

    @Test
    fun agentGenesisGuardsPreventOfflineStartAndStaleSeqAutoClose() {
        val emptyState = AgentGenesisUiState(prompt = "   ")
        val promptState = AgentGenesisUiState(prompt = "构建竞品分析专家")
        val uploadingOnly = AgentGenesisUiState(
            uploading = true,
            uploadedFiles = listOf(GenesisUploadItem("f1", "a.md", 100L, 50L, done = false))
        )
        val doneFileOnly = AgentGenesisUiState(
            uploading = false,
            uploadedFiles = listOf(GenesisUploadItem("f1", "a.md", 100L, 100L, done = true))
        )

        assertFalse(canStartAgentGenesis(isConnected = false, g = promptState))
        assertFalse(canStartAgentGenesis(isConnected = true, g = emptyState))
        assertFalse(canStartAgentGenesis(isConnected = true, g = uploadingOnly))
        assertTrue(canStartAgentGenesis(isConnected = true, g = promptState))
        assertTrue(canStartAgentGenesis(isConnected = true, g = doneFileOnly))

        assertFalse(shouldAutoOpenConfirmedGenesis(initialSeq = 3L, currentSeq = 3L, confirmedThreadId = "th_1"))
        assertFalse(shouldAutoOpenConfirmedGenesis(initialSeq = 3L, currentSeq = 2L, confirmedThreadId = "th_1"))
        assertFalse(shouldAutoOpenConfirmedGenesis(initialSeq = 3L, currentSeq = 4L, confirmedThreadId = "   "))
        assertTrue(shouldAutoOpenConfirmedGenesis(initialSeq = 3L, currentSeq = 4L, confirmedThreadId = "th_new"))
    }
}
