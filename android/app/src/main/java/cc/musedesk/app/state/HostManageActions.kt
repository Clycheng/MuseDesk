package cc.musedesk.app.state

import cc.musedesk.app.core.AcceptInviteResult
import cc.musedesk.app.core.HostManageHelpers
import cc.musedesk.app.core.HostManageUiState
import cc.musedesk.app.core.HostSummary
import cc.musedesk.app.core.PairCodeInfo
import cc.musedesk.app.core.TeamInvitePreview
import cc.musedesk.app.data.ApiCallResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Host pairing (POST /api/hosts/pair-code + 2s single-flight poll) and Owner-only unbind (DELETE /api/hosts/:id).
 */
class HostManageActions(
    private val scope: CoroutineScope,
    private val uiState: MutableStateFlow<MuseDeskUiState>,
    private val createPairCodeCall: suspend (serverUrl: String, token: String) -> ApiCallResult<PairCodeInfo>,
    private val listHostsCall: suspend (serverUrl: String, token: String) -> ApiCallResult<List<HostSummary>>,
    private val deleteHostCall: suspend (serverUrl: String, token: String, hostId: String) -> ApiCallResult<Boolean>,
    private val saveCachedHosts: (JSONObject?) -> Unit,
    private val clearHostCache: (String) -> Unit,
    private val setActiveHostId: (String) -> Unit,
    private val onSelectHost: (String) -> Unit,
    private val onClearActiveHost: () -> Unit,
    private val onToast: (String) -> Unit,
    private val nowMs: () -> Long = { System.currentTimeMillis() },
    private val tickDelayMs: Long = 1_000L,
    private val previewInviteCall: suspend (String, String, String) -> ApiCallResult<TeamInvitePreview> = { _, _, _ -> ApiCallResult(false, 501, error = "not_implemented") },
    private val acceptInviteCall: suspend (String, String, String) -> ApiCallResult<AcceptInviteResult> = { _, _, _ -> ApiCallResult(false, 501, error = "not_implemented") }
) {

    private val _manageState = MutableStateFlow(HostManageUiState())
    val manageState: StateFlow<HostManageUiState> = _manageState.asStateFlow()

    private var pairPollJob: Job? = null

    fun currentServerUrl(): String = uiState.value.serverUrl

    fun startPairCode() {
        val s = uiState.value
        if (s.authToken.isBlank()) {
            _manageState.update { it.copy(pairLoading = false, pairError = "当前未登录，请先登录后重试") }
            return
        }
        pairPollJob?.cancel()
        val beforeIds = s.hosts.map { it.id }.toSet()
        pairPollJob = scope.launch {
            _manageState.update {
                it.copy(pairLoading = true, pairError = "", expired = false, pairedHostName = "")
            }
            val res = createPairCodeCall(s.serverUrl, s.authToken)
            val info = res.data
            if (!res.ok || info == null) {
                val msg = res.error.ifBlank { "获取配对码失败，请确认已连接到云端或中继服务" }
                _manageState.update { it.copy(pairLoading = false, pairError = msg, pair = null) }
                return@launch
            }
            val (initCountdown, initExpired) = HostManageHelpers.formatPairCountdown(info.expiresAtMs, nowMs())
            _manageState.update {
                it.copy(pairLoading = false, pairError = "", pair = info, countdownText = initCountdown, expired = initExpired)
            }
            if (initExpired) return@launch

            var tick = 0
            while (isActive) {
                delay(tickDelayMs)
                tick += 1
                val (cd, expired) = HostManageHelpers.formatPairCountdown(info.expiresAtMs, nowMs())
                if (expired) {
                    _manageState.update { it.copy(countdownText = cd, expired = true) }
                    return@launch
                }
                _manageState.update { it.copy(countdownText = cd) }
                if (tick % 2 != 0) continue
                val cur = uiState.value
                if (cur.authToken.isBlank()) return@launch
                val hs = listHostsCall(cur.serverUrl, cur.authToken)
                val latest = hs.data
                if (hs.ok && latest != null) {
                    saveCachedHosts(hs.rawJson)
                    uiState.update { it.copy(hosts = latest) }
                    val added = HostManageHelpers.findNewlyPairedOwnerHost(beforeIds, latest)
                    if (added != null) {
                        pairPollJob = null
                        onToast("已成功接入新电脑「${added.name}」")
                        onSelectHost(added.id)
                        _manageState.update { it.copy(pairedHostName = added.name) }
                        return@launch
                    }
                }
            }
        }
    }

    fun cancelPairPolling() {
        pairPollJob?.cancel()
        pairPollJob = null
        _manageState.update {
            it.copy(pairLoading = false, pairError = "", pair = null, countdownText = "", expired = false, pairedHostName = "")
        }
    }

    fun unbindHost(hostId: String, onDone: (Boolean, String) -> Unit = { _, _ -> }): Boolean {
        val cleanId = hostId.trim()
        val s = uiState.value
        val target = s.hosts.firstOrNull { it.id == cleanId } ?: run { onDone(false, "未找到目标主机"); return false }
        if (target.isNonOwner) {
            val err = "仅主机所有者可解绑自有主机"
            onToast(err); onDone(false, err); return false
        }
        if (s.authToken.isBlank()) {
            val err = "当前登录状态无效，请重新登录后重试"
            onToast(err); onDone(false, err); return false
        }
        if (_manageState.value.unbindingHostId.isNotBlank()) return false

        scope.launch {
            _manageState.update { it.copy(unbindingHostId = cleanId) }
            val res = deleteHostCall(s.serverUrl, s.authToken, cleanId)
            _manageState.update { it.copy(unbindingHostId = "") }
            if (!res.ok) {
                val err = res.error.ifBlank { "解绑主机失败，请稍后重试" }
                onToast(err)
                onDone(false, err)
                return@launch
            }
            clearHostCache(cleanId)
            val cur = uiState.value
            val wasActive = cur.activeHostId == cleanId
            val remaining = cur.hosts.filterNot { it.id == cleanId }
            if (wasActive) {
                val next = HostManageHelpers.pickNextHostAfterUnbind(remaining)
                if (next != null) {
                    uiState.update { it.copy(hosts = remaining) }
                    onSelectHost(next.id)
                } else {
                    onClearActiveHost()
                    setActiveHostId("")
                    uiState.update { HostManageHelpers.clearActiveHostUiState(it, emptyList()) }
                }
            } else {
                uiState.update { it.copy(hosts = remaining) }
            }
            val synced = listHostsCall(s.serverUrl, s.authToken)
            if (synced.ok && synced.rawJson != null) saveCachedHosts(synced.rawJson)
            onToast("已解绑主机「${target.name}」")
            onDone(true, "")
        }
        return true
    }

    fun previewTeamInvite(rawInput: String) {
        val tok = HostManageHelpers.extractInviteToken(rawInput)
        if (tok == null) {
            _manageState.update { it.copy(invitePreviewLoading = false, invitePreview = null, inviteError = "请输入有效的团队邀请链接或邀请令牌") }
            return
        }
        val s = uiState.value
        scope.launch {
            _manageState.update { it.copy(invitePreviewLoading = true, inviteError = "", invitePreview = null, joinedHostName = "") }
            val res = previewInviteCall(s.serverUrl, s.authToken, tok)
            val pv = res.data
            if (!res.ok || pv == null) {
                val msg = res.error.ifBlank { "无法获取邀请详情，请确认链接有效" }
                _manageState.update { it.copy(invitePreviewLoading = false, inviteError = msg, invitePreview = null) }
                return@launch
            }
            if (!pv.valid) {
                _manageState.update { it.copy(invitePreviewLoading = false, invitePreview = pv, inviteError = HostManageHelpers.formatInviteInvalidReason(pv)) }
            } else {
                _manageState.update { it.copy(invitePreviewLoading = false, invitePreview = pv, inviteError = "") }
            }
        }
    }

    fun acceptTeamInvite(rawInput: String): Boolean {
        val tok = HostManageHelpers.extractInviteToken(rawInput)
        if (tok == null) {
            _manageState.update { it.copy(inviteError = "请输入有效的团队邀请链接或邀请令牌") }
            return false
        }
        val s = uiState.value
        if (s.authToken.isBlank()) {
            _manageState.update { it.copy(inviteError = "当前未登录，请先登录后重试") }
            return false
        }
        if (_manageState.value.inviteAccepting) return false
        val previewHostId = _manageState.value.invitePreview?.hostId.orEmpty()
        val previewHostName = _manageState.value.invitePreview?.hostName.orEmpty()
        scope.launch {
            _manageState.update { it.copy(inviteAccepting = true, inviteError = "") }
            val res = acceptInviteCall(s.serverUrl, s.authToken, tok)
            val data = res.data
            if (!res.ok || data == null) {
                val msg = res.error.ifBlank { "接受邀请失败，请稍后重试" }
                _manageState.update { it.copy(inviteAccepting = false, inviteError = msg) }
                onToast(msg)
                return@launch
            }
            val hs = listHostsCall(s.serverUrl, s.authToken)
            val latest = hs.data
            if (hs.ok && latest != null) {
                saveCachedHosts(hs.rawJson)
                uiState.update { it.copy(hosts = latest) }
            }
            val targetId = data.hostId.ifBlank { previewHostId }
            val joinedName = data.hostName
                .ifBlank { latest?.firstOrNull { it.id == targetId }?.name.orEmpty() }
                .ifBlank { previewHostName }
                .ifBlank { "团队主机" }
            onToast("已加入「$joinedName」")
            if (targetId.isNotBlank()) onSelectHost(targetId)
            _manageState.update { it.copy(inviteAccepting = false, joinedHostName = joinedName) }
        }
        return true
    }

    fun clearInviteState() {
        _manageState.update { it.copy(invitePreviewLoading = false, inviteAccepting = false, inviteError = "", invitePreview = null, joinedHostName = "") }
    }
}
