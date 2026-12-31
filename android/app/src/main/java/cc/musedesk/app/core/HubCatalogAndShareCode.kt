package cc.musedesk.app.core

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets

const val HUB_SHARE_PREFIX = "MUSEDESK-HUB-V1:"
const val HUB_SHARE_MAX_BYTES = 32 * 1024
const val TEAM_BUNDLE_KIND = "musedesk.team_bundle"
const val TEAM_BUNDLE_SCHEMA_VERSION = 1

data class HubImportPreview(
    val bundleName: String, val description: String, val agentCount: Int, val groupCount: Int,
    val stepTitles: List<String>, val downgradedCount: Int, val warnings: List<String>, val sanitizedBundleJson: JSONObject
)

sealed class HubShareParseResult {
    data class Ok(val preview: HubImportPreview) : HubShareParseResult()
    data class Err(val error: String) : HubShareParseResult()
}

private const val B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
private val B64_URL_RE = Regex("^[A-Za-z0-9_-]+$")
private val HEX8_RE = Regex("^[0-9a-f]{8}$")
private val WHITESPACE_RE = Regex("\\s+")

fun resolveImportWorkspaceId(selectedWorkspaceId: String): String {
    val clean = selectedWorkspaceId.trim()
    return when {
        clean.isEmpty() || clean.equals("all", ignoreCase = true) || clean.equals("ws_shared", ignoreCase = true) ->
            ProtocolParser.GENERAL_WORKSPACE_ID
        else -> clean
    }
}

fun buildHubRecipeBundleJson(recipe: HubSquadRecipe, workspaceId: String): JSONObject {
    val agentsArr = JSONArray()
    val memberRefsArr = JSONArray()
    for (m in recipe.members) {
        memberRefsArr.put(m.localRef)
        val profile = JSONObject()
            .put("summary", m.summary)
            .put("instructions", m.instructions)
            .put("boundSkills", JSONArray(m.boundSkills))
        if (m.presetId.isNotBlank()) profile.put("presetId", m.presetId)
        agentsArr.put(
            JSONObject().put("localRef", m.localRef).put("name", m.name).put("role", m.role)
                .put("grad", m.grad).put("permissionMode", "ask").put("profile", profile)
        )
    }
    val stepsArr = JSONArray()
    for (s in recipe.steps) {
        val obj = JSONObject().put("title", s.title).put("memberRef", s.memberRef)
        if (s.isReviewStep) obj.put("isReviewStep", true)
        if (s.rejectTargetStepIndex != null) obj.put("rejectTargetStepIndex", s.rejectTargetStepIndex)
        stepsArr.put(obj)
    }
    val group = JSONObject()
        .put("name", recipe.name)
        .put("memberRefs", memberRefsArr)
        .put("leadRef", recipe.members.firstOrNull()?.localRef.orEmpty())
        .put("workflow", JSONObject().put("gateMode", "checkpoint").put("maxBounces", recipe.maxBounces).put("steps", stepsArr))
    val bundle = JSONObject()
        .put("schemaVersion", TEAM_BUNDLE_SCHEMA_VERSION).put("kind", TEAM_BUNDLE_KIND)
        .put("bundleName", recipe.name.take(48)).put("description", recipe.desc.take(240))
        .put("agents", agentsArr).put("groups", JSONArray().put(group))
    return buildHubBundleImportBody(bundle, workspaceId)
}

fun buildHubBundleImportBody(sanitizedBundleJson: JSONObject, workspaceId: String): JSONObject =
    JSONObject().put("workspaceId", resolveImportWorkspaceId(workspaceId)).put("bundle", sanitizedBundleJson)

fun fnv1a32Hex(bytes: ByteArray): String {
    var hash: UInt = 0x811c9dc5u
    for (b in bytes) {
        hash = hash xor (b.toInt() and 0xff).toUInt()
        hash *= 0x01000193u
    }
    return hash.toString(16).padStart(8, '0')
}

fun base64UrlEncode(bytes: ByteArray): String {
    val sb = StringBuilder(((bytes.size + 2) / 3) * 4)
    var i = 0
    while (i < bytes.size) {
        val b0 = bytes[i].toInt() and 0xff
        val has1 = i + 1 < bytes.size
        val has2 = i + 2 < bytes.size
        val b1 = if (has1) bytes[i + 1].toInt() and 0xff else 0
        val b2 = if (has2) bytes[i + 2].toInt() and 0xff else 0
        val n = (b0 shl 16) or (b1 shl 8) or b2
        sb.append(B64_CHARS[(n shr 18) and 63]).append(B64_CHARS[(n shr 12) and 63])
        if (has1) sb.append(B64_CHARS[(n shr 6) and 63])
        if (has2) sb.append(B64_CHARS[n and 63])
        i += 3
    }
    return sb.toString().replace('+', '-').replace('/', '_')
}

fun base64UrlDecode(raw: String): ByteArray? {
    if (raw.isEmpty() || !B64_URL_RE.matches(raw)) return null
    val std = raw.replace('-', '+').replace('_', '/')
    val pad = (4 - (std.length % 4)) % 4
    if (pad == 3) return null
    val padded = std + "=".repeat(pad)
    val out = ByteArrayOutputStream((padded.length * 3) / 4)
    var i = 0
    while (i < padded.length) {
        val c0 = B64_CHARS.indexOf(padded[i])
        val c1 = B64_CHARS.indexOf(padded[i + 1])
        val c2 = if (padded[i + 2] == '=') -1 else B64_CHARS.indexOf(padded[i + 2])
        val c3 = if (padded[i + 3] == '=') -1 else B64_CHARS.indexOf(padded[i + 3])
        if (c0 < 0 || c1 < 0 || (padded[i + 2] != '=' && c2 < 0) || (padded[i + 3] != '=' && c3 < 0)) return null
        val n = (c0 shl 18) or (c1 shl 12) or ((if (c2 < 0) 0 else c2) shl 6) or (if (c3 < 0) 0 else c3)
        out.write((n shr 16) and 0xff)
        if (c2 >= 0) out.write((n shr 8) and 0xff)
        if (c3 >= 0) out.write(n and 0xff)
        i += 4
    }
    return out.toByteArray()
}

fun parseHubShareCode(raw: String): HubShareParseResult {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return HubShareParseResult.Err("请粘贴 MUSEDESK-HUB-V1: 分享码")
    if (!trimmed.startsWith(HUB_SHARE_PREFIX)) return HubShareParseResult.Err("分享码需以 MUSEDESK-HUB-V1: 开头")
    if (trimmed.toByteArray(StandardCharsets.UTF_8).size > HUB_SHARE_MAX_BYTES) {
        return HubShareParseResult.Err("分享码超过 32 KB 上限，已拒绝解析")
    }
    val body = WHITESPACE_RE.replace(trimmed.substring(HUB_SHARE_PREFIX.length), "")
    val dotIdx = body.indexOf('.')
    if (dotIdx != 8 || dotIdx >= body.length - 1) return HubShareParseResult.Err("分享码格式损坏或被截断，请检查是否完整复制")
    val givenSum = body.substring(0, 8).lowercase()
    val bytes = base64UrlDecode(body.substring(9))
    if (!HEX8_RE.matches(givenSum) || bytes == null) return HubShareParseResult.Err("分享码编码损坏，请重新复制")
    if (fnv1a32Hex(bytes) != givenSum) return HubShareParseResult.Err("分享码校验和不匹配（可能被篡改或换行截断）")
    val jsonText = runCatching {
        StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes)).toString()
    }.getOrNull() ?: return HubShareParseResult.Err("分享码 UTF-8 内容损坏")
    val obj = runCatching { JSONObject(jsonText) }.getOrNull() ?: return HubShareParseResult.Err("分享码 JSON 格式无效")
    if (obj.optInt("schemaVersion", -1) != TEAM_BUNDLE_SCHEMA_VERSION || obj.optString("kind", "").trim() != TEAM_BUNDLE_KIND) {
        return HubShareParseResult.Err("不支持的班底包格式（需 schemaVersion=1 且 kind=musedesk.team_bundle）")
    }
    val bundleName = obj.optString("bundleName", "").trim()
    if (bundleName.isEmpty() || bundleName.length > 48) return HubShareParseResult.Err("班底名称长度需为 1..48 字")
    val agentsArr = obj.optJSONArray("agents")
    if (agentsArr == null || agentsArr.length() !in 1..12) return HubShareParseResult.Err("班底成员数量需在 1..12 人之间")
    val sanitized = JSONObject(obj.toString())
    val sanitizedAgents = sanitized.getJSONArray("agents")
    val warnings = mutableListOf<String>()
    var downgradedCount = 0
    for (i in 0 until sanitizedAgents.length()) {
        val ag = sanitizedAgents.optJSONObject(i) ?: return HubShareParseResult.Err("第 ${i + 1} 位成员格式无效")
        val agName = ag.optString("name", "").trim().ifEmpty { return HubShareParseResult.Err("第 ${i + 1} 位成员缺少名称") }
        val perm = ag.optString("permissionMode", "").trim().lowercase()
        if (perm != "ask" && perm != "readonly") {
            downgradedCount += 1
            ag.put("permissionMode", "ask")
            warnings.add("成员「$agName」已按安全策略降级为手动审批")
        }
    }
    val groupsArr = sanitized.optJSONArray("groups")
    val stepTitles = mutableListOf<String>()
    val groupCount = groupsArr?.length() ?: 0
    for (gi in 0 until groupCount) {
        val steps = groupsArr?.optJSONObject(gi)?.optJSONObject("workflow")?.optJSONArray("steps") ?: continue
        for (si in 0 until steps.length()) {
            val stTitle = steps.optJSONObject(si)?.optString("title", "").orEmpty().trim()
            if (stTitle.isNotEmpty()) stepTitles.add(stTitle)
        }
    }
    return HubShareParseResult.Ok(
        HubImportPreview(
            bundleName = bundleName, description = obj.optString("description", "").trim(),
            agentCount = sanitizedAgents.length(), groupCount = groupCount, stepTitles = stepTitles,
            downgradedCount = downgradedCount, warnings = warnings, sanitizedBundleJson = sanitized
        )
    )
}
