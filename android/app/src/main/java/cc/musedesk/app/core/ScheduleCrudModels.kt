package cc.musedesk.app.core

import org.json.JSONObject

data class ScheduleCronPreset(val label: String, val cronExpr: String)

data class ScheduleUpsertDraft(
    val id: String = "",
    val name: String = "",
    val threadId: String = "",
    val prompt: String = "",
    val kind: String = "cron",
    val cronExpr: String = "0 9 * * *",
    val runAtMs: Long = 0L,
    val enabled: Boolean = true,
    val fallbackEngine: Boolean = true,
    val notifyChannels: Boolean = true,
    val probeType: String = "",
    val probeConfigJson: String = ""
)

data class ScheduleSheetActions(
    val onRefresh: () -> Unit,
    val onToggle: (String, Boolean) -> Unit,
    val onRunNow: (String) -> Unit,
    val onUpsert: (ScheduleUpsertDraft) -> Unit,
    val onDelete: (String) -> Unit,
    val onClearSaveError: () -> Unit
)

object ScheduleCrudHelper {

    val CRON_PRESETS: List<ScheduleCronPreset> = listOf(
        ScheduleCronPreset("每天 09:00", "0 9 * * *"),
        ScheduleCronPreset("工作日 09:00", "0 9 * * 1-5"),
        ScheduleCronPreset("每小时", "0 * * * *"),
        ScheduleCronPreset("每 30 分钟", "*/30 * * * *")
    )

    fun fromItem(item: ScheduleItem): ScheduleUpsertDraft = ScheduleUpsertDraft(
        id = item.id,
        name = item.name,
        threadId = item.threadId,
        prompt = item.prompt,
        kind = if (item.kind == "once") "once" else "cron",
        cronExpr = item.cronExpr,
        runAtMs = item.runAtMs,
        enabled = item.enabled,
        fallbackEngine = item.fallbackEngine,
        notifyChannels = item.notifyChannels,
        probeType = item.probeType,
        probeConfigJson = item.probeConfigJson
    )

    fun validateDraft(draft: ScheduleUpsertDraft): String? {
        if (draft.name.trim().isEmpty()) return "请输入任务名称"
        if (draft.threadId.trim().isEmpty()) return "请选择目标会话"
        if (draft.prompt.trim().isEmpty()) return "请输入执行指令"
        if (draft.kind != "once" && draft.cronExpr.trim().isEmpty()) return "请输入 Cron 周期表达式"
        return null
    }

    fun buildUpsertBody(draft: ScheduleUpsertDraft): JSONObject {
        val kind = if (draft.kind == "once") "once" else "cron"
        val body = JSONObject()
            .put("name", draft.name.trim())
            .put("threadId", draft.threadId.trim())
            .put("prompt", draft.prompt.trim())
            .put("kind", kind)
            .put("cronExpr", if (kind == "cron") draft.cronExpr.trim() else draft.cronExpr.trim())
            .put("enabled", draft.enabled)
            .put("fallbackEngine", draft.fallbackEngine)
            .put("notifyChannels", draft.notifyChannels)
        val cleanId = draft.id.trim()
        if (cleanId.isNotEmpty()) body.put("id", cleanId)
        if (draft.runAtMs > 0L) body.put("runAtMs", draft.runAtMs)
        val cleanProbe = draft.probeType.trim()
        if (cleanProbe.isNotEmpty()) body.put("probeType", cleanProbe)
        val cleanProbeCfg = draft.probeConfigJson.trim()
        if (cleanProbeCfg.isNotEmpty()) body.put("probeConfigJson", cleanProbeCfg)
        return body
    }

    fun buildDeleteBody(id: String): JSONObject = JSONObject().put("id", id.trim())
}
