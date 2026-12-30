package cc.musedesk.app.core

/**
 * Pure Kotlin formatting, swipe-snap, and voice fallback helpers for Wave 6H (`US-03A8`).
 * Free of Android framework dependencies for direct JVM unit testing.
 */
object UiPolishHelpers {

    const val TAB_APPROVALS_LABEL = "待拍板"
    const val TAB_PROFILE_LABEL = "我"
    const val APPROVALS_EMPTY_TEXT = "全部处理完了，AI 团队正在后台推进"

    private val ASR_FALLBACK_KEYWORDS = listOf(
        "未启用系统语音识别",
        "无法初始化系统语音识别",
        "启动语音识别失败",
        "语音识别暂不可用",
        "未授予麦克风权限",
        "改用键盘",
        "键盘输入"
    )

    fun formatApprovalsHeaderTitle(pendingCount: Int): String =
        if (pendingCount <= 0) TAB_APPROVALS_LABEL else "$TAB_APPROVALS_LABEL ($pendingCount)"

    fun formatChatSubtitle(
        thread: ThreadSummary,
        agentNames: Map<String, String>,
        workspaceName: String
    ): String {
        if (thread.typingAgentIds.isNotEmpty()) {
            val who = thread.typingAgentIds.mapNotNull { agentNames[it] }.joinToString("、").ifBlank { "AI" }
            return "$who 正在思考…"
        }
        val ws = workspaceName.trim().ifEmpty { "通用空间" }
        return if (thread.type == "group" && thread.members.isNotEmpty()) {
            "${thread.members.size} 位成员 · $ws"
        } else {
            ws
        }
    }

    fun shouldFallbackVoiceToKeyboard(errorHint: String): Boolean {
        val clean = errorHint.trim()
        if (clean.isEmpty()) return false
        return ASR_FALLBACK_KEYWORDS.any { clean.contains(it) }
    }

    fun clampSwipeOffset(rawOffsetPx: Float, maxRevealPx: Float): Float {
        if (maxRevealPx <= 0f) return 0f
        return rawOffsetPx.coerceIn(-maxRevealPx, 0f)
    }

    fun resolveSwipeTargetOffset(currentOffsetPx: Float, maxRevealPx: Float): Float {
        if (maxRevealPx <= 0f) return 0f
        return if (currentOffsetPx <= -(maxRevealPx * 0.42f)) -maxRevealPx else 0f
    }
}
