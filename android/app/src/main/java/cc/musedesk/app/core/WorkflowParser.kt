package cc.musedesk.app.core

import org.json.JSONObject

/**
 * Pure JSON parser for MuseDesk Node group workflow state (`node/internal/protocol/workflow.go`).
 */
object WorkflowParser {

    fun parseWorkflowOverview(wfObj: JSONObject?): WorkflowOverview? {
        if (wfObj == null) return null
        val stepsArr = wfObj.optJSONArray("steps") ?: return null
        if (stepsArr.length() == 0) return null
        val steps = ArrayList<WorkflowStepSummary>(stepsArr.length())
        for (i in 0 until stepsArr.length()) {
            val s = stepsArr.optJSONObject(i) ?: continue
            val title = s.optString("title", "").trim().ifEmpty { "阶段 ${i + 1}" }
            steps.add(
                WorkflowStepSummary(
                    stepId = s.optString("stepId", "step_${i + 1}").trim().ifEmpty { "step_${i + 1}" },
                    title = title,
                    agentId = s.optString("agentId", "").trim(),
                    status = s.optString("status", "pending").trim().ifEmpty { "pending" },
                    isReviewStep = s.optBoolean("isReviewStep", false),
                    bounceCount = s.optInt("bounceCount", 0).coerceAtLeast(0),
                    lastRejectReason = s.optString("lastRejectReason", "").trim()
                )
            )
        }
        if (steps.isEmpty()) return null
        val idx = wfObj.optInt("currentStepIndex", 0).coerceIn(0, steps.lastIndex)
        val rawGate = wfObj.optString("gateMode", "checkpoint").trim().lowercase()
        val gateMode = if (rawGate == "auto") "auto" else "checkpoint"
        return WorkflowOverview(
            status = wfObj.optString("status", "idle").trim().ifEmpty { "idle" },
            gateMode = gateMode,
            goal = wfObj.optString("goal", "").trim(),
            currentStepIndex = idx,
            maxBounces = wfObj.optInt("maxBounces", 2).coerceIn(1, 5),
            blockedReason = wfObj.optString("blockedReason", "").trim(),
            steps = steps
        )
    }
}
