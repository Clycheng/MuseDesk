package driver

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

const (
	ErrCodeCloudQuotaExhausted = "cloud_quota_exhausted"
	ErrCodeCloudSeatExpired    = "cloud_seat_expired"
)

type apiCodedError struct {
	Code       string
	HTTPStatus int
	Message    string
}

func (e *apiCodedError) Error() string {
	return e.Message
}

func checkCloudSandboxRunCommand() error {
	if config.IsCloudSandboxMode() {
		return errors.New("access denied: shell command execution is disabled in cloud sandbox mode")
	}
	return nil
}

func filterCloudSandboxTools(defs []apiToolDef) []apiToolDef {
	if !config.IsCloudSandboxMode() || len(defs) == 0 {
		return defs
	}
	out := make([]apiToolDef, 0, len(defs))
	for _, d := range defs {
		if d.Name == "run_command" {
			continue
		}
		out = append(out, d)
	}
	return out
}

func filterCloudSandboxAllowedRoots(roots []string) []string {
	if !config.IsCloudSandboxMode() || len(roots) == 0 {
		return roots
	}
	out := make([]string, 0, len(roots))
	for _, r := range roots {
		if resolved, err := config.ValidateCloudSandboxPath(r); err == nil && resolved != "" {
			out = append(out, resolved)
		}
	}
	return out
}

func resolveSandboxSafeAttachmentsDir(opts SessionOptions) string {
	dir := resolveAttachmentsDir(opts)
	if dir == "" || !config.IsCloudSandboxMode() {
		return dir
	}
	if _, err := config.ValidateCloudSandboxPath(dir); err != nil {
		return ""
	}
	return dir
}

func resolveEmptyWorkspaceRoot(realWorkspace string, allowEmptyRoot bool, allowedRoots []string) (string, string, error) {
	if !allowEmptyRoot {
		return "", "", errors.New("path is required")
	}
	if _, ok := matchingAllowedRoot(realWorkspace, allowedRoots); !ok {
		return "", "", errors.New("access denied: workspace root is outside allowed boundaries")
	}
	return realWorkspace, ".", nil
}

func extractCloudQuotaBodyFields(rawBody string) (code, msg string) {
	var payload struct {
		Code    string `json:"code"`
		Error   any    `json:"error"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal([]byte(strings.TrimSpace(rawBody)), &payload); err != nil {
		return "", ""
	}
	code = strings.TrimSpace(payload.Code)
	msg = strings.TrimSpace(payload.Message)
	switch ev := payload.Error.(type) {
	case string:
		evTrim := strings.TrimSpace(ev)
		if evTrim == ErrCodeCloudQuotaExhausted || evTrim == ErrCodeCloudSeatExpired {
			code = evTrim
		} else if msg == "" {
			msg = evTrim
		}
	case map[string]any:
		if c, ok := ev["code"].(string); ok && strings.TrimSpace(c) != "" {
			code = strings.TrimSpace(c)
		}
		if m, ok := ev["message"].(string); ok && strings.TrimSpace(m) != "" && msg == "" {
			msg = strings.TrimSpace(m)
		}
	}
	return code, msg
}

func parseCloudQuotaHTTP402(status int, rawBody string) (*apiCodedError, bool) {
	if status != http.StatusPaymentRequired {
		return nil, false
	}
	code, msg := extractCloudQuotaBodyFields(rawBody)
	low := strings.ToLower(rawBody + " " + code)
	if strings.Contains(low, ErrCodeCloudSeatExpired) || strings.Contains(low, "seat_expired") || strings.Contains(low, "expired") {
		code = ErrCodeCloudSeatExpired
		if msg == "" {
			msg = "当前云端体验席位已到期，已暂停模型调用；你可在 7 天保留期内一键导出全部文档与班底包，或续费继续使用。"
		}
	} else {
		code = ErrCodeCloudQuotaExhausted
		if msg == "" {
			msg = "当前云端席位预算额度已用尽（触发硬熔断保护），请续费或导出数据切回免费本地版。"
		}
	}
	return &apiCodedError{
		Code:       code,
		HTTPStatus: status,
		Message:    msg,
	}, true
}

func extractAPICodedError(err error) (string, bool) {
	var coded *apiCodedError
	if errors.As(err, &coded) && coded != nil && coded.Code != "" {
		return coded.Code, true
	}
	return "", false
}
