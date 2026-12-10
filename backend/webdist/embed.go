package webdist

import (
	"embed"
	"io/fs"
	"path"
	"strings"
)

//go:embed all:*
var Embedded embed.FS

// ReadFallbackHTML returns the built SPA index.html when present,
// or falls back to placeholder.html on a clean clone before web/dist is copied.
func ReadFallbackHTML() ([]byte, error) {
	if data, err := Embedded.ReadFile("index.html"); err == nil {
		return data, nil
	}
	return Embedded.ReadFile("placeholder.html")
}

// OpenAsset opens an embedded static asset safely, blocking Go source files
// such as embed.go from ever being served over HTTP.
func OpenAsset(requestPath string) (fs.File, error) {
	clean := strings.TrimPrefix(path.Clean("/"+requestPath), "/")
	if clean == "" || clean == "." || strings.HasSuffix(strings.ToLower(clean), ".go") {
		return nil, fs.ErrNotExist
	}
	f, err := Embedded.Open(clean)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil || info.IsDir() {
		_ = f.Close()
		return nil, fs.ErrNotExist
	}
	return f, nil
}
