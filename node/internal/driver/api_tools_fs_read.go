package driver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
)

func isBinarySample(data []byte) bool {
	if len(data) == 0 {
		return false
	}
	sample := data
	if len(sample) > 8192 {
		sample = sample[:8192]
	}
	if bytes.IndexByte(sample, 0) >= 0 {
		return true
	}
	invalidBytes := 0
	for i := 0; i < len(sample); {
		r, size := utf8.DecodeRune(sample[i:])
		if r == utf8.RuneError && size == 1 {
			invalidBytes++
		}
		i += size
	}
	return float64(invalidBytes)/float64(len(sample)) > 0.10
}

func shouldSkipWalkEntry(p string, d fs.DirEntry, allowedRoots []string) (bool, error) {
	if config.IsSensitiveLocalPath(p) {
		if d.IsDir() {
			return true, filepath.SkipDir
		}
		return true, nil
	}
	// Skip symlinks pointing outside allowed workspace roots or to sensitive paths.
	if d.Type()&os.ModeSymlink != 0 {
		resolved, rerr := filepath.EvalSymlinks(p)
		if rerr != nil || config.IsSensitiveLocalPath(resolved) {
			if d.IsDir() {
				return true, filepath.SkipDir
			}
			return true, nil
		}
		if _, okRoot := matchingAllowedRoot(filepath.Clean(resolved), allowedRoots); !okRoot {
			if d.IsDir() {
				return true, filepath.SkipDir
			}
			return true, nil
		}
	}
	return false, nil
}

type fsListEntry struct {
	rel   string
	isDir bool
	size  int64
}

func formatFSListOutput(displayRel string, entries []fsListEntry, truncated bool) string {
	sort.Slice(entries, func(i, j int) bool {
		return entries[i].rel < entries[j].rel
	})
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("Directory: %s (%d entries)\n", displayRel, len(entries)))
	for _, e := range entries {
		if e.isDir {
			sb.WriteString(fmt.Sprintf("[DIR]  %s/\n", e.rel))
		} else {
			sb.WriteString(fmt.Sprintf("[FILE] %s (%s)\n", e.rel, humanBytes(int(e.size))))
		}
	}
	if truncated {
		sb.WriteString(fmt.Sprintf("\n[truncated at %d entries; narrow with path or max_depth]\n", apiMaxListEntries))
	}
	return sb.String()
}

func (s *apiSession) toolFSList(args map[string]any) (string, error) {
	targetDir, displayRel, err := resolveWorkspaceReadPath(s.opts, argString(args, "path"), true, false)
	if err != nil {
		return "", err
	}
	st, err := os.Stat(targetDir)
	if err != nil {
		return "", err
	}
	if !st.IsDir() {
		return "", fmt.Errorf("%s is a file, not a directory", displayRel)
	}
	maxDepth := argInt(args, "max_depth", 2)
	if maxDepth < 1 {
		maxDepth = 1
	}
	if maxDepth > 5 {
		maxDepth = 5
	}

	realWorkspace, _ := evalExistingPath(s.opts.WorkspacePath)
	allowedRoots := resolveAllowedWorkspaceRoots(s.opts, realWorkspace)
	var entries []fsListEntry
	truncated := false

	walkErr := filepath.WalkDir(targetDir, func(p string, d fs.DirEntry, wErr error) error {
		if wErr != nil || p == targetDir {
			return nil
		}
		if skip, skipErr := shouldSkipWalkEntry(p, d, allowedRoots); skip {
			return skipErr
		}
		relToStart, err := filepath.Rel(targetDir, p)
		if err != nil {
			return nil
		}
		depth := strings.Count(filepath.ToSlash(relToStart), "/") + 1
		if depth > maxDepth {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if len(entries) >= apiMaxListEntries {
			truncated = true
			return fs.SkipAll
		}
		relDisp := formatWorkspaceDisplayPath(p, realWorkspace)
		var sz int64
		if !d.IsDir() {
			if info, ierr := d.Info(); ierr == nil {
				sz = info.Size()
			}
		}
		entries = append(entries, fsListEntry{
			rel:   relDisp,
			isDir: d.IsDir(),
			size:  sz,
		})
		if d.IsDir() && depth == maxDepth {
			return filepath.SkipDir
		}
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, fs.SkipAll) {
		return "", walkErr
	}
	return formatFSListOutput(displayRel, entries, truncated), nil
}

func (s *apiSession) toolFSRead(args map[string]any) (string, error) {
	rawPath := strings.TrimSpace(argString(args, "path"))
	targetPath, displayRel, matchedSpill, err := s.resolveSessionSpillReadPath(rawPath)
	if !matchedSpill {
		targetPath, displayRel, err = resolveWorkspaceReadPath(s.opts, rawPath, false, true)
	}
	if err != nil {
		return "", err
	}
	info, err := os.Stat(targetPath)
	if err != nil {
		return "", err
	}
	if info.IsDir() {
		return "", fmt.Errorf("%s is a directory; use fs_list instead", displayRel)
	}

	// Read up to 2 MiB + 1 byte to inspect binary/text safely without unbounded allocation.
	f, err := os.Open(targetPath)
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()

	head := make([]byte, 8192)
	nHead, _ := f.Read(head)
	head = head[:nHead]
	if isBinarySample(head) {
		meta := map[string]any{
			"isBinary":  true,
			"path":      displayRel,
			"ext":       strings.ToLower(filepath.Ext(targetPath)),
			"sizeBytes": info.Size(),
			"note":      "Binary file detected; raw bytes are omitted to avoid garbled output.",
		}
		b, _ := json.MarshalIndent(meta, "", "  ")
		return string(b), nil
	}

	if info.Size() > apiMaxSearchFileBytes {
		return "", fmt.Errorf("file %s is too large (%s > 2 MB) for direct text read", displayRel, humanBytes(int(info.Size())))
	}
	raw, err := os.ReadFile(targetPath)
	if err != nil {
		return "", err
	}
	text := strings.TrimPrefix(string(raw), "\uFEFF")
	text = strings.ReplaceAll(text, "\r\n", "\n")
	lines := strings.Split(text, "\n")
	totalLines := len(lines)

	startLine := argInt(args, "start_line", 1)
	if startLine < 1 {
		startLine = 1
	}
	endLine := argInt(args, "end_line", startLine+apiDefaultReadLines-1)
	if endLine < startLine {
		endLine = startLine
	}
	if endLine-startLine+1 > apiMaxReadLines {
		endLine = startLine + apiMaxReadLines - 1
	}
	if startLine > totalLines {
		return fmt.Sprintf("File: %s (totalLines=%d)\nRequested start_line %d exceeds file length.", displayRel, totalLines, startLine), nil
	}
	if endLine > totalLines {
		endLine = totalLines
	}

	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("File: %s (lines %d-%d of %d)\n", displayRel, startLine, endLine, totalLines))
	for i := startLine; i <= endLine; i++ {
		sb.WriteString(fmt.Sprintf("%4d | %s\n", i, lines[i-1]))
	}
	if endLine < totalLines {
		sb.WriteString(fmt.Sprintf("\n[more lines available: pass start_line=%d to continue reading]\n", endLine+1))
	}
	return sb.String(), nil
}

func matchesSearchTerm(text string, isRegex bool, re *regexp.Regexp, lowQuery string) bool {
	if isRegex {
		return re.MatchString(text)
	}
	return strings.Contains(strings.ToLower(text), lowQuery)
}

func appendSearchFileHits(p, relSlash string, isRegex bool, re *regexp.Regexp, lowQuery string, hits []string) ([]string, bool) {
	info, err := os.Stat(p)
	if err != nil || info.IsDir() || info.Size() <= 0 || info.Size() > apiMaxSearchFileBytes {
		return hits, false
	}
	raw, err := os.ReadFile(p)
	if err != nil || isBinarySample(raw) {
		return hits, false
	}
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")
	for idx, line := range lines {
		if matchesSearchTerm(line, isRegex, re, lowQuery) {
			hits = append(hits, fmt.Sprintf("%s:%d: %s", relSlash, idx+1, compactToolSummary(line, 220)))
			if len(hits) >= apiMaxSearchHits {
				return hits, true
			}
		}
	}
	return hits, false
}

func (s *apiSession) toolFSSearch(ctx context.Context, args map[string]any) (string, error) {
	query := strings.TrimSpace(argString(args, "query"))
	if query == "" {
		return "", fmt.Errorf("query is required")
	}
	isRegex := argBool(args, "is_regex")
	var re *regexp.Regexp
	var lowQuery string
	if isRegex {
		var err error
		re, err = regexp.Compile(query)
		if err != nil {
			return "", fmt.Errorf("invalid regex pattern: %w", err)
		}
	} else {
		lowQuery = strings.ToLower(query)
	}

	rootDir, displayRel, err := resolveWorkspaceReadPath(s.opts, argString(args, "path"), true, false)
	if err != nil {
		return "", err
	}
	realWorkspace, _ := evalExistingPath(s.opts.WorkspacePath)
	allowedRoots := resolveAllowedWorkspaceRoots(s.opts, realWorkspace)

	var hits []string
	truncated := false

	walkErr := filepath.WalkDir(rootDir, func(p string, d fs.DirEntry, wErr error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if wErr != nil {
			return nil
		}
		if skip, skipErr := shouldSkipWalkEntry(p, d, allowedRoots); skip {
			return skipErr
		}
		if d.IsDir() {
			return nil
		}

		relSlash := formatWorkspaceDisplayPath(p, realWorkspace)

		// Filename match
		if matchesSearchTerm(relSlash, isRegex, re, lowQuery) {
			hits = append(hits, fmt.Sprintf("[FILE] %s", relSlash))
			if len(hits) >= apiMaxSearchHits {
				truncated = true
				return fs.SkipAll
			}
		}

		var hitLimit bool
		hits, hitLimit = appendSearchFileHits(p, relSlash, isRegex, re, lowQuery, hits)
		if hitLimit {
			truncated = true
			return fs.SkipAll
		}
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, fs.SkipAll) {
		return "", walkErr
	}

	if len(hits) == 0 {
		return fmt.Sprintf("No matches found for %q in %s.", query, displayRel), nil
	}
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("Found %d match(es) for %q in %s:\n", len(hits), query, displayRel))
	for _, h := range hits {
		sb.WriteString(h)
		sb.WriteByte('\n')
	}
	if truncated {
		sb.WriteString(fmt.Sprintf("\n[truncated at %d matches; narrow query or path]\n", apiMaxSearchHits))
	}
	return sb.String(), nil
}

func (s *apiSession) toolSkillRead(args map[string]any) (string, error) {
	name := strings.TrimSpace(argString(args, "name"))
	if name == "" && s.opts.SkillList != nil {
		return s.opts.SkillList(), nil
	}
	if name != "" && s.opts.SkillRead != nil {
		return s.opts.SkillRead(name)
	}
	skillsDir := strings.TrimSpace(s.opts.SkillsDir)
	if skillsDir == "" {
		return "", fmt.Errorf("skills directory is not configured")
	}
	if name == "" {
		realRoot, err := evalExistingPath(skillsDir)
		if err != nil {
			return "No installed skills directory found.", nil
		}
		entries, err := os.ReadDir(realRoot)
		if err != nil {
			return "", err
		}
		var lines []string
		for _, e := range entries {
			if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			skillMD, rErr := resolveSkillFile(realRoot, e.Name())
			if rErr != nil {
				continue
			}
			desc := extractSkillDescription(skillMD)
			if desc != "" {
				lines = append(lines, fmt.Sprintf("- %s: %s", e.Name(), desc))
			} else {
				lines = append(lines, fmt.Sprintf("- %s", e.Name()))
			}
		}
		sort.Strings(lines)
		if len(lines) == 0 {
			return "No installed skills found.", nil
		}
		return fmt.Sprintf("Installed skills (%d):\n%s", len(lines), strings.Join(lines, "\n")), nil
	}

	skillPath, err := resolveSkillFile(skillsDir, name)
	if err != nil {
		return "", err
	}
	raw, err := os.ReadFile(skillPath)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("# Skill: %s\n\n%s", name, string(raw)), nil
}

func extractSkillDescription(skillMDPath string) string {
	raw, err := os.ReadFile(skillMDPath)
	if err != nil {
		return ""
	}
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")
	for _, line := range lines {
		trim := strings.TrimSpace(line)
		if strings.HasPrefix(strings.ToLower(trim), "description:") {
			val := strings.TrimSpace(trim[len("description:"):])
			val = strings.Trim(val, `"'`)
			return compactToolSummary(val, 140)
		}
	}
	for _, line := range lines {
		trim := strings.TrimSpace(line)
		if trim == "" || trim == "---" || strings.HasPrefix(trim, "#") {
			continue
		}
		return compactToolSummary(trim, 140)
	}
	return ""
}

func (s *apiSession) toolMemorySearch(ctx context.Context, args map[string]any) (string, error) {
	query := strings.TrimSpace(argString(args, "query"))
	if query == "" {
		return "", fmt.Errorf("query is required")
	}
	limit := argInt(args, "limit", 6)
	if limit < 1 {
		limit = 1
	}
	if limit > 20 {
		limit = 20
	}
	if s.opts.MemorySearch == nil {
		return "Local memory search index is unavailable in this session.", nil
	}
	res, err := s.opts.MemorySearch(ctx, query, limit)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(res) == "" {
		return fmt.Sprintf("No matching historical sessions or shared docs found for %q.", query), nil
	}
	return res, nil
}
