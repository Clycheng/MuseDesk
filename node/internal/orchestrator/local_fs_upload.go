package orchestrator

import (
	"encoding/base64"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (o *Orchestrator) cleanupExpiredUploadsLocked(now time.Time) {
	for id, sess := range o.fsUploads {
		if sess == nil {
			delete(o.fsUploads, id)
			continue
		}
		if now.Sub(sess.updatedAt) > uploadSessionTTL {
			if sess.file != nil {
				_ = sess.file.Close()
			}
			if sess.tmpPath != "" {
				_ = os.Remove(sess.tmpPath)
			}
			delete(o.fsUploads, id)
		}
	}
}

func (o *Orchestrator) abortUploadSessionLocked(requestID string) {
	if o.fsUploads == nil {
		return
	}
	if sess, ok := o.fsUploads[requestID]; ok {
		if sess != nil {
			if sess.file != nil {
				_ = sess.file.Close()
			}
			if sess.tmpPath != "" {
				_ = os.Remove(sess.tmpPath)
			}
		}
		delete(o.fsUploads, requestID)
	}
}

func (o *Orchestrator) validateSingleFrameUpload(requestID, dirPath, workspacePath, fileName string, declaredSize int64, dataBase64 string) (realDir, safeName string, raw []byte, errMsg string) {
	if strings.TrimSpace(requestID) == "" {
		return "", "", nil, "缺少上传请求标识"
	}
	if declaredSize <= 0 {
		return "", "", nil, "不支持上传空文件（0 B）"
	}
	if declaredSize > maxLocalUploadBytes {
		return "", "", nil, "文件超过 25 MiB 直传上限"
	}
	var err error
	if realDir, err = o.validateUploadDir(dirPath, workspacePath); err != nil {
		return "", "", nil, err.Error()
	}
	if safeName, err = sanitizeUploadFileName(fileName); err != nil {
		return "", "", nil, err.Error()
	}
	if isSensitiveLocalPath(filepath.Join(realDir, safeName)) {
		return "", "", nil, "出于安全策略，已拦截敏感凭证/密钥文件的上传"
	}
	raw, err = base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		return "", "", nil, "文件内容解码失败"
	}
	if len(raw) <= 0 {
		return "", "", nil, "不支持上传空文件（0 B）"
	}
	if int64(len(raw)) > maxLocalUploadBytes {
		return "", "", nil, "文件超过 25 MiB 直传上限"
	}
	if int64(len(raw)) != declaredSize {
		return "", "", nil, "文件大小校验不一致，请重试"
	}
	return realDir, safeName, raw, ""
}

// handleFSUploadFile writes a single-frame (<= 4 MiB) direct upload to an allowlisted local directory.
func (o *Orchestrator) handleFSUploadFile(requestID, dirPath, workspacePath, fileName string, declaredSize int64, dataBase64 string) {
	fail := func(msg string) {
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{"ok": false, "requestId": requestID, "error": msg})
	}
	realDir, safeName, raw, errMsg := o.validateSingleFrameUpload(requestID, dirPath, workspacePath, fileName, declaredSize, dataBase64)
	if errMsg != "" {
		fail(errMsg)
		return
	}
	finalPath, savedName, renamed, f, err := allocateUniqueUploadFile(realDir, safeName)
	if err != nil {
		fail(err.Error())
		return
	}
	if _, werr := f.Write(raw); werr != nil {
		_ = f.Close()
		_ = os.Remove(finalPath)
		fail("写入本机文件失败，请检查磁盘空间与权限")
		return
	}
	if cerr := f.Close(); cerr != nil {
		_ = os.Remove(finalPath)
		fail("保存本机文件失败")
		return
	}
	var modTimeMs int64
	if st, serr := os.Stat(finalPath); serr == nil {
		modTimeMs = st.ModTime().UnixMilli()
	}
	o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
		"ok": true, "requestId": requestID, "dirPath": realDir, "savedName": savedName,
		"savedPath": finalPath, "renamed": renamed, "size": int64(len(raw)), "modTimeMs": modTimeMs,
	})
}

func (o *Orchestrator) initChunkUploadSession(requestID, dirPath, workspacePath, fileName string, totalSize int64, totalChunks int, now time.Time) (*pendingFSUpload, string) {
	realDir, verr := o.validateUploadDir(dirPath, workspacePath)
	if verr != nil {
		return nil, verr.Error()
	}
	safeName, nerr := sanitizeUploadFileName(fileName)
	if nerr != nil {
		return nil, nerr.Error()
	}
	if isSensitiveLocalPath(filepath.Join(realDir, safeName)) {
		return nil, "出于安全策略，已拦截敏感凭证/密钥文件的上传"
	}
	tmpFile, terr := os.CreateTemp(realDir, uploadTmpPrefix+"*.tmp")
	if terr != nil {
		return nil, "无法在目标目录创建上传临时文件，请检查目录权限"
	}
	_ = os.Chmod(tmpFile.Name(), 0o600)
	return &pendingFSUpload{
		requestID: requestID, realDir: realDir, safeName: safeName, totalSize: totalSize,
		totalChunks: totalChunks, tmpPath: tmpFile.Name(), file: tmpFile, updatedAt: now,
	}, ""
}

func (o *Orchestrator) finalizeChunkUploadSession(requestID string, sess *pendingFSUpload) {
	failResult := func(msg string) {
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{"ok": false, "requestId": requestID, "error": msg})
	}
	if cerr := sess.file.Close(); cerr != nil {
		_ = os.Remove(sess.tmpPath)
		failResult("关闭上传临时文件失败")
		return
	}
	defer func() { _ = os.Remove(sess.tmpPath) }()
	if sess.written != sess.totalSize {
		failResult("文件分片大小校验不一致，请重试")
		return
	}
	finalPath, savedName, renamed, dst, aerr := allocateUniqueUploadFile(sess.realDir, sess.safeName)
	if aerr != nil {
		failResult(aerr.Error())
		return
	}
	src, serr := os.Open(sess.tmpPath)
	if serr != nil {
		_ = dst.Close()
		_ = os.Remove(finalPath)
		failResult("读取上传临时文件失败")
		return
	}
	copied, cpyErr := io.Copy(dst, src)
	_ = src.Close()
	closeErr := dst.Close()
	if cpyErr != nil || closeErr != nil || copied != sess.written {
		_ = os.Remove(finalPath)
		failResult("保存最终上传文件失败")
		return
	}
	var modTimeMs int64
	if st, statErr := os.Stat(finalPath); statErr == nil {
		modTimeMs = st.ModTime().UnixMilli()
	}
	o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
		"ok": true, "requestId": requestID, "dirPath": sess.realDir, "savedName": savedName,
		"savedPath": finalPath, "renamed": renamed, "size": copied, "modTimeMs": modTimeMs,
	})
}

func validateChunkParams(requestID string, totalSize int64, chunkIndex, totalChunks int, dataBase64 string) ([]byte, string) {
	if strings.TrimSpace(requestID) == "" {
		return nil, "缺少上传请求标识"
	}
	if totalSize <= 0 {
		return nil, "不支持上传空文件（0 B）"
	}
	if totalSize > maxLocalUploadBytes {
		return nil, "文件超过 25 MiB 直传上限"
	}
	if totalChunks < 1 || totalChunks > maxUploadTotalChunks || chunkIndex < 0 || chunkIndex >= totalChunks {
		return nil, "上传分片参数无效"
	}
	raw, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		return nil, "分片数据解码失败"
	}
	if len(raw) == 0 {
		return nil, "不支持上传空分片"
	}
	return raw, ""
}

// handleFSUploadChunk receives sequential 1 MiB raw chunks for direct uploads up to 25 MiB.
func (o *Orchestrator) handleFSUploadChunk(
	requestID, dirPath, workspacePath, fileName string,
	totalSize int64, chunkIndex, totalChunks int, dataBase64 string,
) {
	fail := func(msg string) {
		o.fsUploadsMu.Lock()
		o.abortUploadSessionLocked(requestID)
		o.fsUploadsMu.Unlock()
		o.sendEnv("fs.uploadFile.ack", "", "", map[string]any{"ok": false, "requestId": requestID, "chunkIndex": chunkIndex, "error": msg})
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{"ok": false, "requestId": requestID, "error": msg})
	}
	raw, errMsg := validateChunkParams(requestID, totalSize, chunkIndex, totalChunks, dataBase64)
	if errMsg != "" {
		fail(errMsg)
		return
	}

	o.fsUploadsMu.Lock()
	if o.fsUploads == nil {
		o.fsUploads = map[string]*pendingFSUpload{}
	}
	now := time.Now()
	o.cleanupExpiredUploadsLocked(now)

	var sess *pendingFSUpload
	if chunkIndex == 0 {
		o.abortUploadSessionLocked(requestID)
		o.fsUploadsMu.Unlock()
		var initErr string
		sess, initErr = o.initChunkUploadSession(requestID, dirPath, workspacePath, fileName, totalSize, totalChunks, now)
		if initErr != "" {
			fail(initErr)
			return
		}
		o.fsUploadsMu.Lock()
		o.fsUploads[requestID] = sess
	} else {
		var ok bool
		if sess, ok = o.fsUploads[requestID]; !ok || sess == nil {
			o.fsUploadsMu.Unlock()
			fail("上传会话不存在或已过期，请重试")
			return
		}
	}

	if chunkIndex != sess.nextChunk || totalChunks != sess.totalChunks || totalSize != sess.totalSize {
		o.fsUploadsMu.Unlock()
		fail("上传分片顺序异常，请重试")
		return
	}
	if sess.written+int64(len(raw)) > maxLocalUploadBytes || sess.written+int64(len(raw)) > sess.totalSize {
		o.fsUploadsMu.Unlock()
		fail("文件超过 25 MiB 直传上限")
		return
	}
	if _, werr := sess.file.Write(raw); werr != nil {
		o.fsUploadsMu.Unlock()
		fail("写入分片数据失败，请检查磁盘空间与权限")
		return
	}
	sess.written += int64(len(raw))
	sess.nextChunk++
	sess.updatedAt = now
	receivedBytes := sess.written
	isFinal := sess.nextChunk == sess.totalChunks
	if isFinal {
		delete(o.fsUploads, requestID)
	}
	o.fsUploadsMu.Unlock()

	o.sendEnv("fs.uploadFile.ack", "", "", map[string]any{
		"ok": true, "requestId": requestID, "chunkIndex": chunkIndex, "receivedBytes": receivedBytes,
	})
	if isFinal {
		o.finalizeChunkUploadSession(requestID, sess)
	}
}
