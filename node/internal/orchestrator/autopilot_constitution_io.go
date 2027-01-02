package orchestrator

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

var autopilotConstitutionWriteMu sync.Mutex

func trimValidUTF8Prefix(raw []byte) string {
	b := raw
	for len(b) > 0 && !utf8.Valid(b) {
		b = b[:len(b)-1]
	}
	return string(b)
}

func (o *Orchestrator) emitAutopilotConstitutionPayload(p protocol.AutopilotConstitutionPayload) {
	body := map[string]any{
		"threadId": p.ThreadID, "constitutionPath": p.ConstitutionPath,
		"found": p.Found, "content": p.Content, "sha256": p.SHA256,
		"sizeBytes": p.SizeBytes, "truncated": p.Truncated,
		"action": p.Action, "saved": p.Saved,
	}
	if p.ErrorCode != "" {
		body["errorCode"] = p.ErrorCode
	}
	if p.Error != "" {
		body["error"] = p.Error
	}
	o.sendEnv(protocol.EnvelopeTypeRuntimeAutopilotConstitution, p.ThreadID, "", body)
}

func (o *Orchestrator) resolveAutopilotConstitutionTarget(threadID, rawPath string) (tid, wsRoot, cleanPath, errCode, errMsg string) {
	tid = strings.TrimSpace(threadID)
	ap, ok := o.loadThreadAutopilot(tid)
	if !ok {
		return tid, "", "", protocol.ErrCodeConstitutionNotFound, "free group not found"
	}
	o.mu.Lock()
	if th := o.threads[tid]; th != nil {
		wsRoot = firstNonEmpty(strings.TrimSpace(th.WorkspacePath), strings.TrimSpace(o.defaultWorkspace))
	}
	o.mu.Unlock()
	cleanPath, err := validateAutopilotConstitutionRelPath(firstNonEmpty(strings.TrimSpace(rawPath), ap.Config.ConstitutionPath))
	if err != nil {
		return tid, wsRoot, strings.TrimSpace(rawPath), protocol.ErrCodeConstitutionInvalidPath, err.Error()
	}
	if candidate := filepath.Join(wsRoot, filepath.FromSlash(cleanPath)); wsRoot == "" || !isEvolutionSubpath(wsRoot, candidate) || config.IsSensitiveLocalPath(candidate) {
		return tid, wsRoot, cleanPath, protocol.ErrCodeConstitutionInvalidPath, "constitutionPath outside workspace or sensitive"
	}
	return tid, wsRoot, cleanPath, "", ""
}

func readConstitutionDiskSnapshot(wsRoot, cleanPath string) (found bool, content, shaHex string, sizeBytes int64, truncated bool, errCode, errMsg string) {
	realRoot, err := filepath.EvalSymlinks(wsRoot)
	if err != nil {
		return false, "", "", 0, false, protocol.ErrCodeConstitutionInvalidPath, "workspace root invalid"
	}
	candidate := filepath.Join(wsRoot, filepath.FromSlash(cleanPath))
	linfo, lerr := os.Lstat(candidate)
	if lerr != nil {
		if os.IsNotExist(lerr) {
			if aerr := verifyNoSymlinkEscapeAncestor(wsRoot, realRoot, filepath.Dir(candidate)); aerr != nil {
				return false, "", "", 0, false, protocol.ErrCodeConstitutionInvalidPath, aerr.Error()
			}
			return false, "", "", 0, false, "", ""
		}
		return false, "", "", 0, false, protocol.ErrCodeConstitutionInvalidPath, lerr.Error()
	}
	if linfo.Mode()&os.ModeSymlink != 0 || !linfo.Mode().IsRegular() {
		return false, "", "", 0, false, protocol.ErrCodeConstitutionInvalidPath, "constitution target must be a regular file"
	}
	realTarget, rerr := filepath.EvalSymlinks(candidate)
	if rerr != nil || !isEvolutionSubpath(realRoot, realTarget) || config.IsSensitiveLocalPath(realTarget) {
		return false, "", "", 0, false, protocol.ErrCodeConstitutionInvalidPath, "constitution path escapes workspace"
	}
	f, err := os.Open(realTarget)
	if err != nil {
		return false, "", "", 0, false, protocol.ErrCodeConstitutionInvalidPath, err.Error()
	}
	defer func() { _ = f.Close() }()
	raw, err := io.ReadAll(io.LimitReader(f, protocol.MaxAutopilotConstitutionBytes+1))
	if err != nil {
		return false, "", "", 0, false, protocol.ErrCodeConstitutionInvalidPath, err.Error()
	}
	if len(raw) > protocol.MaxAutopilotConstitutionBytes {
		return true, trimValidUTF8Prefix(raw[:protocol.MaxAutopilotConstitutionBytes]), "", linfo.Size(), true, "", ""
	}
	if !utf8.Valid(raw) {
		return true, "", "", int64(len(raw)), false, protocol.ErrCodeConstitutionInvalidUTF8, "constitution file is not valid UTF-8"
	}
	return true, string(raw), sha256HexBytes(raw), int64(len(raw)), false, "", ""
}

// ReadAutopilotConstitution performs a lock-free sandboxed read of the group constitution file.
func (o *Orchestrator) ReadAutopilotConstitution(threadID, rawPath string) protocol.AutopilotConstitutionPayload {
	tid, wsRoot, cleanPath, errCode, errMsg := o.resolveAutopilotConstitutionTarget(threadID, rawPath)
	p := protocol.AutopilotConstitutionPayload{ThreadID: tid, ConstitutionPath: cleanPath, Action: "read", ErrorCode: errCode, Error: errMsg}
	if errCode == "" {
		p.Found, p.Content, p.SHA256, p.SizeBytes, p.Truncated, p.ErrorCode, p.Error = readConstitutionDiskSnapshot(wsRoot, cleanPath)
		if p.ErrorCode == "" {
			o.applyAutopilotContextMeta(tid, cleanPath, p.Found, nil)
		}
	}
	o.emitAutopilotConstitutionPayload(p)
	return p
}

func atomicWriteConstitutionFile(wsRoot, cleanPath, content string) (string, string, string) {
	realRoot, err := filepath.EvalSymlinks(wsRoot)
	if err != nil {
		return "", protocol.ErrCodeConstitutionInvalidPath, "workspace root invalid"
	}
	parentDir := filepath.Dir(filepath.Join(wsRoot, filepath.FromSlash(cleanPath)))
	if err := verifyNoSymlinkEscapeAncestor(wsRoot, realRoot, parentDir); err != nil {
		return "", protocol.ErrCodeConstitutionInvalidPath, err.Error()
	}
	if err := os.MkdirAll(parentDir, 0o755); err != nil {
		return "", protocol.ErrCodeConstitutionInvalidPath, err.Error()
	}
	realParent, err := filepath.EvalSymlinks(parentDir)
	if err != nil || !isSameOrSubpath(realRoot, realParent) || config.IsSensitiveLocalPath(realParent) {
		return "", protocol.ErrCodeConstitutionInvalidPath, "constitution parent escapes workspace"
	}
	finalTarget := filepath.Join(realParent, filepath.Base(cleanPath))
	if !isEvolutionSubpath(realRoot, finalTarget) || config.IsSensitiveLocalPath(finalTarget) {
		return "", protocol.ErrCodeConstitutionInvalidPath, "constitution target outside workspace"
	}
	if linfo, lerr := os.Lstat(finalTarget); lerr == nil && (linfo.Mode()&os.ModeSymlink != 0 || !linfo.Mode().IsRegular()) {
		return "", protocol.ErrCodeConstitutionInvalidPath, "constitution target must be a regular file"
	}
	tmp, err := os.CreateTemp(realParent, ".musedesk-const-*.tmp")
	if err != nil {
		return "", protocol.ErrCodeConstitutionInvalidPath, err.Error()
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	if err := tmp.Chmod(0o644); err != nil {
		_ = tmp.Close()
		return "", protocol.ErrCodeConstitutionInvalidPath, err.Error()
	}
	_, werr := tmp.WriteString(content)
	if cerr := tmp.Close(); werr != nil {
		return "", protocol.ErrCodeConstitutionInvalidPath, werr.Error()
	} else if cerr != nil {
		return "", protocol.ErrCodeConstitutionInvalidPath, cerr.Error()
	}
	if err := os.Rename(tmpName, finalTarget); err != nil {
		return "", protocol.ErrCodeConstitutionInvalidPath, err.Error()
	}
	cleanup = false
	return sha256HexBytes([]byte(content)), "", ""
}

// SaveAutopilotConstitution validates, enforces optimistic SHA-256 locking, and atomically writes the constitution file.
func (o *Orchestrator) SaveAutopilotConstitution(threadID, rawPath, content, expectedSha256 string) protocol.AutopilotConstitutionPayload {
	tid, wsRoot, cleanPath, errCode, errMsg := o.resolveAutopilotConstitutionTarget(threadID, rawPath)
	p := protocol.AutopilotConstitutionPayload{ThreadID: tid, ConstitutionPath: cleanPath, Action: "save", ErrorCode: errCode, Error: errMsg}
	switch {
	case errCode != "":
	case !utf8.ValidString(content):
		p.ErrorCode, p.Error = protocol.ErrCodeConstitutionInvalidUTF8, "content must be valid UTF-8"
	case len(content) > protocol.MaxAutopilotConstitutionBytes:
		p.ErrorCode, p.Error = protocol.ErrCodeConstitutionTooLarge, fmt.Sprintf("content exceeds %d bytes", protocol.MaxAutopilotConstitutionBytes)
	default:
		p = o.saveAutopilotConstitutionLockedDisk(tid, wsRoot, cleanPath, content, strings.TrimSpace(expectedSha256))
	}
	if p.Saved {
		o.applyAutopilotContextMeta(tid, cleanPath, true, nil)
		if row, okRow := o.getOrInitThreadRunRow(tid); okRow {
			o.broadcastRuntimeState(row)
		}
		o.MarkSyncDirty()
	}
	o.emitAutopilotConstitutionPayload(p)
	return p
}

func (o *Orchestrator) saveAutopilotConstitutionLockedDisk(tid, wsRoot, cleanPath, content, expSha string) protocol.AutopilotConstitutionPayload {
	autopilotConstitutionWriteMu.Lock()
	defer autopilotConstitutionWriteMu.Unlock()
	p := protocol.AutopilotConstitutionPayload{ThreadID: tid, ConstitutionPath: cleanPath, Action: "save"}
	found, curContent, curSha, curSize, truncated, errCode, errMsg := readConstitutionDiskSnapshot(wsRoot, cleanPath)
	if errCode != "" {
		p.Found, p.SizeBytes, p.ErrorCode, p.Error = found, curSize, errCode, errMsg
		return p
	}
	if truncated {
		p.Found, p.Content, p.SizeBytes, p.Truncated = true, curContent, curSize, true
		p.ErrorCode, p.Error = protocol.ErrCodeConstitutionTruncated, "constitution file exceeds 32 KiB; edit locally"
		return p
	}
	if (found && (expSha == "" || !strings.EqualFold(expSha, curSha))) || (!found && expSha != "") {
		p.Found, p.Content, p.SHA256, p.SizeBytes = found, curContent, curSha, curSize
		p.ErrorCode, p.Error = protocol.ErrCodeConstitutionConflict, "constitution file changed on disk; reload latest before saving"
		return p
	}
	newSha, wCode, wMsg := atomicWriteConstitutionFile(wsRoot, cleanPath, content)
	if wCode != "" {
		p.ErrorCode, p.Error = wCode, wMsg
		return p
	}
	p.Found, p.Saved, p.Content, p.SHA256, p.SizeBytes = true, true, content, newSha, int64(len(content))
	return p
}
