package scanner

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
)

// Trivy's filesystem scan cache uses BoltDB. Scans take a shared lock for
// their worker cache while maintenance takes an exclusive lock before running
// `trivy clean`, preventing a cleanup from racing an active scan.
var trivyCacheMaintenanceLocks sync.Map // map[string]*sync.RWMutex

func trivyCacheMaintenanceLock(cacheDir string) *sync.RWMutex {
	value, _ := trivyCacheMaintenanceLocks.LoadOrStore(filepath.Clean(cacheDir), &sync.RWMutex{})
	return value.(*sync.RWMutex)
}

func withTrivyCacheUse(cacheDir string, fn func()) {
	lock := trivyCacheMaintenanceLock(cacheDir)
	lock.RLock()
	defer lock.RUnlock()
	fn()
}

// startTrivyScanCacheCleanup runs once at startup and then on the configured
// interval. It removes only Trivy's image-analysis cache, retaining the
// vulnerability and Java databases needed for fast, reliable scanning.
func startTrivyScanCacheCleanup() {
	go func() {
		for {
			// 0 pauses the cleanup; keep watching so it can be enabled again.
			hours := effectiveScannerSettings().ScanCacheCleanupHours
			if hours <= 0 {
				time.Sleep(time.Hour)
				continue
			}
			if err := cleanupTrivyScanCaches(context.Background()); err != nil {
				log.Warnf("Trivy scan-cache cleanup failed: %v", err)
			}
			time.Sleep(time.Duration(hours) * time.Hour)
		}
	}()
}

func cleanupTrivyScanCaches(ctx context.Context) error {
	removeAbandonedScanTempDirs(24 * time.Hour)
	var failures []error
	for _, cacheDir := range trivyCacheDirs() {
		lock := trivyCacheMaintenanceLock(cacheDir)
		lock.Lock()
		failures = append(failures, cleanTrivyScanCache(ctx, cacheDir))
		lock.Unlock()
	}
	return errors.Join(failures...)
}

func trivyWorkerCacheID(name string) (int, bool) {
	if !strings.HasPrefix(name, "worker-") {
		return 0, false
	}
	id, err := strconv.Atoi(strings.TrimPrefix(name, "worker-"))
	return id, err == nil && id >= 0
}

func cleanTrivyScanCache(ctx context.Context, cacheDir string) error {
	cleanCtx, cancel := context.WithTimeout(ctx, scanCommandTimeout())
	defer cancel()
	cmd := exec.CommandContext(cleanCtx, trivyBinary(), "--cache-dir", cacheDir, "clean", "--scan-cache")
	cmd.Env = os.Environ()
	var output bytes.Buffer
	cmd.Stdout = &output
	cmd.Stderr = &output
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("clean scan cache %s: %w — output: %s", cacheDir, err, strings.TrimSpace(output.String()))
	}
	log.Infof("Trivy scan cache cleaned: %s", cacheDir)
	return nil
}
