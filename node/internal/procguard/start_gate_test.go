package procguard

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const allowDetachedStartMarker = "procguard:allow-detached-start"

type importAliases struct {
	importsExec    bool
	osAlias        string
	procguardAlias string
}

func collectImportAliases(file *ast.File) importAliases {
	var out importAliases
	for _, imp := range file.Imports {
		impPath := strings.Trim(imp.Path.Value, `"`)
		switch impPath {
		case "os/exec":
			out.importsExec = true
		case "os":
			if imp.Name != nil {
				out.osAlias = imp.Name.Name
			} else {
				out.osAlias = "os"
			}
		case "github.com/musedesk/musedesk/node/internal/procguard":
			if imp.Name != nil {
				out.procguardAlias = imp.Name.Name
			} else {
				out.procguardAlias = "procguard"
			}
		}
	}
	return out
}

func isForbiddenStartCall(sel *ast.SelectorExpr, aliases importAliases) bool {
	if sel.Sel.Name == "Start" && aliases.importsExec {
		if aliases.procguardAlias != "" {
			if ident, ok := sel.X.(*ast.Ident); ok && ident.Name == aliases.procguardAlias {
				return false
			}
		}
		return true
	}
	if sel.Sel.Name == "StartProcess" && aliases.osAlias != "" {
		if ident, ok := sel.X.(*ast.Ident); ok && ident.Name == aliases.osAlias {
			return true
		}
	}
	return false
}

func scanFileForUnmanagedStart(path, relSlash string) ([]string, error) {
	src, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, path, src, parser.ParseComments)
	if err != nil {
		return nil, err
	}
	aliases := collectImportAliases(file)
	if !aliases.importsExec && aliases.osAlias == "" {
		return nil, nil
	}
	lines := strings.Split(string(src), "\n")
	var violations []string
	ast.Inspect(file, func(n ast.Node) bool {
		call, ok := n.(*ast.CallExpr)
		if !ok {
			return true
		}
		sel, ok := call.Fun.(*ast.SelectorExpr)
		if !ok || !isForbiddenStartCall(sel, aliases) {
			return true
		}
		pos := fset.Position(call.Pos())
		lineText := ""
		if pos.Line >= 1 && pos.Line <= len(lines) {
			lineText = lines[pos.Line-1]
		}
		if strings.Contains(lineText, allowDetachedStartMarker) {
			return true
		}
		violations = append(violations, relSlash+":"+strconvItoa(pos.Line)+": "+strings.TrimSpace(lineText))
		return true
	})
	return violations, nil
}

// TestNoUnmanagedExecStartInNode is a compile-time/CI AST static gate that forbids
// direct os/exec Cmd.Start() and os.StartProcess() calls anywhere in node/ outside
// internal/procguard/ (unless explicitly audited via allowDetachedStartMarker).
func TestNoUnmanagedExecStartInNode(t *testing.T) {
	nodeRoot := filepath.Clean(filepath.Join("..", ".."))
	if _, err := os.Stat(filepath.Join(nodeRoot, "go.mod")); err != nil {
		t.Fatalf("could not locate node/ root from %s: %v", nodeRoot, err)
	}

	var violations []string
	err := filepath.WalkDir(nodeRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			if d.Name() == ".git" || d.Name() == "vendor" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		rel, err := filepath.Rel(nodeRoot, path)
		if err != nil {
			return err
		}
		relSlash := filepath.ToSlash(rel)
		if strings.HasPrefix(relSlash, "internal/procguard/") {
			return nil
		}
		fileViolations, err := scanFileForUnmanagedStart(path, relSlash)
		if err != nil {
			return err
		}
		violations = append(violations, fileViolations...)
		return nil
	})
	if err != nil {
		t.Fatalf("walk node root failed: %v", err)
	}
	if len(violations) > 0 {
		t.Fatalf("direct .Start()/os.StartProcess() bypasses procguard.Start() (must use procguard.Start or audited %s):\n%s",
			allowDetachedStartMarker, strings.Join(violations, "\n"))
	}
}

func strconvItoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}
