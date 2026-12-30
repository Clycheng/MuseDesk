package cc.musedesk.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateListOf
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.lifecycleScope
import cc.musedesk.app.core.OutgoingImageAttachment
import cc.musedesk.app.media.ImageUploadEncoder
import cc.musedesk.app.media.NativeVoiceController
import cc.musedesk.app.state.MuseDeskController
import cc.musedesk.app.ui.screens.LocalAgentAdminStyleActions
import cc.musedesk.app.ui.screens.LocalHostManageActions
import cc.musedesk.app.ui.screens.LocalWorkflowRelayActions
import cc.musedesk.app.ui.screens.MuseDeskRootApp
import kotlinx.coroutines.launch

/**
 * Pure native Jetpack Compose entry activity for MuseDesk Android.
 * Zero WebView overhead — directly drives OkHttp REST/WebSocket, native ASR/TTS, and Photo Picker.
 */
class MainActivity : ComponentActivity() {

    private lateinit var controller: MuseDeskController
    private lateinit var voiceController: NativeVoiceController
    private val pendingImages = mutableStateListOf<OutgoingImageAttachment>()

    private val audioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        voiceController.onAudioPermissionResult(granted)
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> }

    private val photoPickerLauncher = registerForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(4)
    ) { uris ->
        if (uris.isEmpty()) return@registerForActivityResult
        lifecycleScope.launch {
            val encoded = ImageUploadEncoder.encodeUris(this@MainActivity, uris)
            if (encoded.isEmpty()) {
                controller.showToast("图片读取失败，请重新选择")
            } else {
                pendingImages.addAll(encoded.take((4 - pendingImages.size).coerceAtLeast(0)))
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        voiceController = NativeVoiceController(
            context = this,
            requestAudioPermission = {
                audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            },
            onFinalTranscript = { spokenText ->
                val openId = controller.uiState.value.openThreadId ?: return@NativeVoiceController
                controller.sendMessage(
                    threadId = openId,
                    text = spokenText,
                    voiceOrigin = true,
                    attachments = emptyList()
                )
            }
        )

        controller = MuseDeskController(
            context = this,
            onAutoSpeakSummary = { summary, label ->
                voiceController.speakSummary(summary, label)
            }
        )

        requestNotificationPermissionIfNeeded()
        handleNotificationIntent(intent)

        setContent {
            CompositionLocalProvider(
                LocalWorkflowRelayActions provides controller.agentControl.workflowRelay,
                LocalAgentAdminStyleActions provides controller.agentControl.adminAndStyle,
                LocalHostManageActions provides controller.rest.hostManage
            ) {
                MuseDeskRootApp(
                    controller = controller,
                    voiceController = voiceController,
                    pendingImages = pendingImages,
                    onRemovePendingImage = { idx ->
                        if (idx in pendingImages.indices) pendingImages.removeAt(idx)
                    },
                    onClearPendingImages = { pendingImages.clear() },
                    onLaunchPhotoPicker = {
                        photoPickerLauncher.launch(
                            PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                        )
                    }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNotificationIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        controller.onForegroundChanged(true)
    }

    override fun onPause() {
        super.onPause()
        controller.onForegroundChanged(false)
        voiceController.onPause()
    }

    override fun onDestroy() {
        voiceController.release()
        controller.destroy()
        super.onDestroy()
    }

    private fun handleNotificationIntent(intent: Intent?) {
        val threadId = intent?.getStringExtra(ServerUrlValidator.EXTRA_THREAD_ID)?.trim().orEmpty()
        if (threadId.isNotEmpty() && controller.uiState.value.isLoggedIn) {
            controller.openThread(threadId)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}
