package scanner

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	log "github.com/sirupsen/logrus"
)

const scanTempPrefix = "justscan-scan-"

// scanCommandStopGrace is how long a cancelled scanner may take to remove its
// own temporary files before it is killed.
var scanCommandStopGrace = 10 * time.Second

// runScanCommand runs Trivy or Grype with a private temporary directory that is
// removed afterwards. Both tools unpack image layers into TMPDIR and leave them
// behind when they are killed, which happens on every cancelled or timed-out scan.
func runScanCommand(ctx context.Context, path string, args, env []string) (stdout, stderr []byte, err error) {
	tempDir, err := os.MkdirTemp("", scanTempPrefix+"*")
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = os.RemoveAll(tempDir) }()

	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Env = append(append([]string{}, env...), "TMPDIR="+tempDir)
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = scanCommandStopGrace
	var stdoutBuffer, stderrBuffer bytes.Buffer
	cmd.Stdout = &stdoutBuffer
	cmd.Stderr = &stderrBuffer
	err = cmd.Run()
	return stdoutBuffer.Bytes(), stderrBuffer.Bytes(), err
}

// removeAbandonedScanTempDirs deletes temporary directories of scans that were
// interrupted by a crash or restart. The age limit protects running scans of
// another instance on the same host.
func removeAbandonedScanTempDirs(olderThan time.Duration) {
	entries, err := os.ReadDir(os.TempDir())
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-olderThan)
	for _, entry := range entries {
		if !entry.IsDir() || !strings.HasPrefix(entry.Name(), scanTempPrefix) {
			continue
		}
		if info, err := entry.Info(); err != nil || info.ModTime().After(cutoff) {
			continue
		}
		path := filepath.Join(os.TempDir(), entry.Name())
		if err := os.RemoveAll(path); err != nil {
			log.Warnf("Failed to remove abandoned scan directory %s: %v", path, err)
		} else {
			log.Infof("Removed abandoned scan directory %s", path)
		}
	}
}
