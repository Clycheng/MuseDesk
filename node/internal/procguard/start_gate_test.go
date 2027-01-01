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

// TestNoUnmanagedExecStartInNode is a compile-time/CI AST static gate that forbids
// direct os/exec Cmd.Start() calls anywhere in node/ outside internal/procguard/
// (unless explicitly audited as a detached self-upgrade spawn via allowDetachedStartMarker).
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

		src, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		fset := token.NewFileSet()
		file, err := parser.ParseFile(fset, path, src, parser.ParseComments)
		if err != nil {
			return err
		}
		importsExec := false
		procguardAlias := ""
		for _, imp := range file.Imports {
			impPath := strings.Trim(imp.Path.Value, `"`)
			if impPath == "os/exec" {
				importsExec = true
			}
			if impPath == "github.com/musedesk/musedesk/node/internal/procguard" {
				if imp.Name != nil {
					procguardAlias = imp.Name.Name
				} else {
					procguardAlias = "procguard"
				}
			}
		}
		if !importsExec {
			return nil
		}
		lines := strings.Split(string(src), "\n")
		ast.Inspect(file, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok || sel.Sel.Name != "Start" {
				return true
			}
			if procguardAlias != "" {
				if ident, ok := sel.X.(*ast.Ident); ok && ident.Name == procguardAlias {
					return true
				}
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
		return nil
	})
	if err != nil {
		t.Fatalf("walk node root failed: %v", err)
	}
	if len(violations) > 0 {
		t.Fatalf("direct .Start() bypasses procguard.Start() (must use procguard.Start or audited %s):\n%s",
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
