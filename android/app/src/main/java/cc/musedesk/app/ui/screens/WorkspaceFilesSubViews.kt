package cc.musedesk.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cc.musedesk.app.core.FsEntryItem
import cc.musedesk.app.core.WorkspaceFilesState
import cc.musedesk.app.core.WorkspaceUploadState
import cc.musedesk.app.core.formatFileSizeBytes
import cc.musedesk.app.state.MuseDeskUiState
import cc.musedesk.app.ui.components.HairlineDivider
import cc.musedesk.app.ui.components.NativeMarkdownView
import cc.musedesk.app.ui.theme.LocalMuseDeskColors

internal fun canNavigateUpDir(fs: WorkspaceFilesState): Boolean =
    (fs.parentPath.isNotBlank() && fs.parentPath != fs.currentPath) || fs.pathHistory.isNotEmpty()

internal fun isMarkdownPreviewExt(ext: String): Boolean {
    val clean = ext.trim().lowercase()
    return clean == "md" || clean == "markdown"
}

internal fun formatFsEntryMeta(entry: FsEntryItem): String =
    listOfNotNull(entry.ext.trim().uppercase().takeIf { it.isNotEmpty() }, formatFileSizeBytes(entry.size)).joinToString(" · ")

@Composable
internal fun WorkspaceUploadBanner(upload: WorkspaceUploadState, onCancelUpload: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    if (upload.uploading) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)
                .clip(RoundedCornerShape(10.dp)).background(colors.bgCanvas).padding(horizontal = 10.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "上传中：${upload.fileName} (${formatFileSizeBytes(upload.sentBytes)} / ${formatFileSizeBytes(upload.totalBytes)})",
                    color = colors.inkPrimary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)
                )
                Text("取消", color = colors.danger, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clickable { onCancelUpload() }.padding(start = 8.dp))
            }
            LinearProgressIndicator(
                progress = { upload.progressFraction.coerceAtLeast(0.05f) },
                color = colors.accent, trackColor = colors.bgSecondaryFill,
                modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp))
            )
        }
    } else if (upload.error.isNotBlank()) {
        Text(upload.error, color = colors.danger, fontSize = 11.sp, modifier = Modifier.padding(vertical = 3.dp))
    }
}

@Composable
internal fun FsEntryRow(entry: FsEntryItem, onClick: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 11.dp, horizontal = 2.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = when {
                entry.isDir -> Icons.Rounded.Folder
                entry.isImage -> Icons.Rounded.Image
                else -> Icons.Rounded.Description
            },
            contentDescription = null,
            tint = if (entry.isDir) colors.accent else colors.inkSecondary,
            modifier = Modifier.size(20.dp)
        )
        Spacer(Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(entry.name, color = colors.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!entry.isDir) {
                Text(formatFsEntryMeta(entry), color = colors.inkTertiary, fontSize = 11.sp)
            }
        }
        if (entry.isDir) {
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, contentDescription = null, tint = colors.inkTertiary, modifier = Modifier.size(18.dp))
        }
    }
}

@Composable
internal fun FilePreviewPane(state: MuseDeskUiState, onBack: () -> Unit, onCopy: () -> Unit) {
    val colors = LocalMuseDeskColors.current
    val fs = state.filesState
    val canCopy = !fs.reading && fs.previewContent.isNotBlank()

    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "返回目录", tint = colors.inkPrimary)
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(fs.previewName.ifBlank { "文件预览" }, color = colors.inkPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(formatFileSizeBytes(fs.previewSize), color = colors.inkTertiary, fontSize = 11.sp)
        }
        IconButton(onClick = onCopy, enabled = canCopy) {
            Icon(Icons.Rounded.ContentCopy, contentDescription = "复制内容", tint = if (canCopy) colors.accent else colors.inkTertiary, modifier = Modifier.size(20.dp))
        }
    }
    HairlineDivider()
    when {
        fs.reading -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
        }
        fs.readError.isNotBlank() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text(fs.readError, color = colors.danger, fontSize = 13.sp, modifier = Modifier.padding(16.dp))
        }
        fs.previewContent.isBlank() -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("该文件为空", color = colors.inkSecondary, fontSize = 13.sp)
        }
        else -> Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 10.dp)) {
            if (isMarkdownPreviewExt(fs.previewExt)) {
                NativeMarkdownView(markdown = fs.previewContent, textColor = colors.inkPrimary)
            } else {
                Text(
                    fs.previewContent,
                    color = colors.inkPrimary, fontSize = 12.sp, lineHeight = 18.sp, fontFamily = FontFamily.Monospace,
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                )
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}
