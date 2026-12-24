package scanner

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"justscan-backend/config"

	log "github.com/sirupsen/logrus"
)

// All workers read one copy of the vulnerability databases:
//
//	<cache root>/shared/db/<version>/       Trivy vulnerability database
//	<cache root>/shared/java-db/<version>/  Trivy Java database
//	<cache root>/shared/grype-db/           Grype database
//	<cache root>/worker-N/db                link to the version this worker uses
//	<cache root>/worker-N/fanal/            image-analysis cache of this worker
//
// A refresh downloads into a staging directory and publishes it as a new
// version, so running scans keep the files they opened. A version is removed as
// soon as it is outdated and no worker links to it.
const (
	sharedDatabaseDir     = "shared"
	databaseStagingPrefix = ".staging-"
	trivyMetadataFile     = "metadata.json"

	// legacyBootstrapCache was filled by the container entrypoint of earlier versions.
	legacyBootstrapCache = "bootstrap"
	// sbomFallbackCache is used when Xray cannot export an SBOM.
	sbomFallbackCache = "sbom-fallback"
)

type trivyDatabaseKind struct {
	dir      string // name inside a Trivy cache directory
	file     string
	download string // Trivy flag that downloads only this database
}

var (
	trivyVulnerabilityDB = trivyDatabaseKind{dir: "db", file: "trivy.db", download: "--download-db-only"}
	trivyJavaDB          = trivyDatabaseKind{dir: "java-db", file: "trivy-java.db", download: "--download-java-db-only"}
	trivyDatabaseKinds   = []trivyDatabaseKind{trivyVulnerabilityDB, trivyJavaDB}
)

// databaseStoreLock serializes refreshes and cleanup. It is a channel so that a
// cancelled scan does not have to wait for another worker's download.
var databaseStoreLock = make(chan struct{}, 1)

func lockDatabaseStore(ctx context.Context) error {
	select {
	case databaseStoreLock <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func unlockDatabaseStore() { <-databaseStoreLock }

func sharedDatabaseRoot() string { return filepath.Join(trivyCacheRoot(), sharedDatabaseDir) }

func (k trivyDatabaseKind) storeDir() string { return filepath.Join(sharedDatabaseRoot(), k.dir) }

func (k trivyDatabaseKind) complete(dir string) bool {
	if info, err := os.Stat(filepath.Join(dir, k.file)); err != nil || info.Size() == 0 {
		return false
	}
	_, err := readTrivyDatabaseInfo(dir)
	return err == nil
}

func readTrivyDatabaseInfo(dir string) (TrivyDatabaseInfo, error) {
	payload, err := os.ReadFile(filepath.Join(dir, trivyMetadataFile))
	if err != nil {
		return TrivyDatabaseInfo{}, err
	}
	var metadata struct {
		Version                             int
		UpdatedAt, NextUpdate, DownloadedAt *time.Time
	}
	if err := json.Unmarshal(payload, &metadata); err != nil {
		return TrivyDatabaseInfo{}, err
	}
	return TrivyDatabaseInfo{Version: strconv.Itoa(metadata.Version), UpdatedAt: metadata.UpdatedAt, NextUpdate: metadata.NextUpdate, DownloadedAt: metadata.DownloadedAt}, nil
}

// versions lists the complete published versions, newest first.
func (k trivyDatabaseKind) versions() []string {
	entries, err := os.ReadDir(k.storeDir())
	if err != nil {
		return nil
	}
	var ids []int64
	for _, entry := range entries {
		id, err := strconv.ParseInt(entry.Name(), 10, 64)
		if err == nil && entry.IsDir() && k.complete(filepath.Join(k.storeDir(), entry.Name())) {
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] > ids[j] })
	versions := make([]string, len(ids))
	for i, id := range ids {
		versions[i] = strconv.FormatInt(id, 10)
	}
	return versions
}

func (k trivyDatabaseKind) current() string {
	if versions := k.versions(); len(versions) > 0 {
		return versions[0]
	}
	return ""
}

func (k trivyDatabaseKind) publish(source string) error {
	if !k.complete(source) {
		return fmt.Errorf("%s does not contain a complete Trivy database", source)
	}
	if err := os.MkdirAll(k.storeDir(), 0o755); err != nil {
		return err
	}
	return os.Rename(source, filepath.Join(k.storeDir(), strconv.FormatInt(time.Now().UnixNano(), 10)))
}

// adoptExisting moves the newest database of an earlier JustScan version into
// the store. Those versions kept a full copy per worker plus a bootstrap copy.
func (k trivyDatabaseKind) adoptExisting() {
	candidates := []string{filepath.Join(trivyCacheRoot(), k.dir)}
	for _, cacheDir := range trivyCacheDirs() {
		candidates = append(candidates, filepath.Join(cacheDir, k.dir))
	}
	var best string
	var bestTime time.Time
	for _, candidate := range candidates {
		info, err := os.Lstat(candidate)
		if err != nil || !info.IsDir() || !k.complete(candidate) {
			continue
		}
		metadata, _ := readTrivyDatabaseInfo(candidate)
		if metadata.DownloadedAt != nil && (best == "" || metadata.DownloadedAt.After(bestTime)) {
			best, bestTime = candidate, *metadata.DownloadedAt
		}
	}
	if best == "" {
		return
	}
	if err := k.publish(best); err != nil {
		log.Warnf("Could not reuse the Trivy database in %s: %v", best, err)
		return
	}
	log.Infof("Trivy database %s is now shared by all scanner workers", best)
}

func (k trivyDatabaseKind) refresh(ctx context.Context) error {
	if err := os.MkdirAll(sharedDatabaseRoot(), 0o755); err != nil {
		return err
	}
	// An empty staging directory also makes Trivy download on demand: with an
	// existing database it silently skips the download until NextUpdate.
	staging, err := os.MkdirTemp(sharedDatabaseRoot(), databaseStagingPrefix)
	if err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(staging) }()

	refreshCtx, cancel := context.WithTimeout(ctx, scanCommandTimeout()*2)
	defer cancel()
	stdout, stderr, err := runScanCommand(refreshCtx, trivyBinary(), []string{"--cache-dir", staging, "image", k.download, "--quiet"}, os.Environ())
	if err != nil {
		return fmt.Errorf("trivy db refresh failed for %s: %w — output: %s", k.download, err, strings.TrimSpace(string(stdout)+string(stderr)))
	}
	return k.publish(filepath.Join(staging, k.dir))
}

// link points one worker at the current version. The caller must make sure that
// no scan is running in cacheDir.
func (k trivyDatabaseKind) link(cacheDir string) error {
	version := k.current()
	if version == "" {
		return fmt.Errorf("no Trivy database is available in %s", k.storeDir())
	}
	target, err := filepath.Rel(cacheDir, filepath.Join(k.storeDir(), version))
	if err != nil {
		return err
	}
	link := filepath.Join(cacheDir, k.dir)
	if existing, err := os.Readlink(link); err == nil && existing == target {
		return nil
	} else if err != nil {
		// A real directory is a leftover full copy.
		if err := os.RemoveAll(link); err != nil {
			return err
		}
	}
	temporary := link + ".new"
	_ = os.Remove(temporary)
	if err := os.Symlink(target, temporary); err != nil {
		return err
	}
	return os.Rename(temporary, link)
}

func trivyBinary() string {
	if config.Config != nil && config.Config.Scanner.TrivyPath != "" {
		return config.Config.Scanner.TrivyPath
	}
	return "trivy"
}

// trivyCacheDirs lists the cache directories below the root that belong to a
// worker, the Xray SBOM fallback, or the former container bootstrap.
func trivyCacheDirs() []string {
	entries, err := os.ReadDir(trivyCacheRoot())
	if err != nil {
		return nil
	}
	var dirs []string
	for _, entry := range entries {
		_, isWorker := trivyWorkerCacheID(entry.Name())
		if entry.IsDir() && (isWorker || entry.Name() == legacyBootstrapCache || entry.Name() == sbomFallbackCache) {
			dirs = append(dirs, filepath.Join(trivyCacheRoot(), entry.Name()))
		}
	}
	return dirs
}

// refreshSharedDatabases downloads databases that are missing or outdated.
// The caller holds the store lock.
func refreshSharedDatabases(ctx context.Context) error {
	for _, kind := range trivyDatabaseKinds {
		if kind.current() == "" {
			kind.adoptExisting()
		}
		if version := kind.current(); version != "" {
			info, err := readTrivyDatabaseInfo(filepath.Join(kind.storeDir(), version))
			if err == nil && !trivyDatabaseOutdated(kind, info, time.Now()) {
				continue
			}
		}
		if err := kind.refresh(ctx); err != nil {
			return err
		}
	}
	return nil
}

// trivyDatabaseOutdated applies the configured maximum age. The Java database
// is large and published only every few days, so it is kept until its publisher
// announces the next update.
func trivyDatabaseOutdated(kind trivyDatabaseKind, info TrivyDatabaseInfo, now time.Time) bool {
	maxAge := time.Duration(effectiveScannerSettings().DBMaxAgeHours) * time.Hour
	if !dbNeedsRefresh(info, now, maxAge) {
		return false
	}
	if kind == trivyJavaDB && info.DownloadedAt != nil && info.NextUpdate != nil && now.Before(*info.NextUpdate) {
		return false
	}
	return true
}

// removeUnusedDatabaseVersions deletes outdated versions that no worker links
// to. The caller holds the store lock.
func removeUnusedDatabaseVersions() error {
	var failures []error
	for _, kind := range trivyDatabaseKinds {
		used := map[string]bool{}
		for _, cacheDir := range trivyCacheDirs() {
			if target, err := os.Readlink(filepath.Join(cacheDir, kind.dir)); err == nil {
				used[filepath.Base(target)] = true
			}
		}
		current := kind.current()
		if current == "" {
			continue
		}
		used[current] = true
		entries, err := os.ReadDir(kind.storeDir())
		if err != nil {
			failures = append(failures, err)
			continue
		}
		for _, entry := range entries {
			if !used[entry.Name()] {
				failures = append(failures, os.RemoveAll(filepath.Join(kind.storeDir(), entry.Name())))
			}
		}
	}
	entries, _ := os.ReadDir(sharedDatabaseRoot())
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), databaseStagingPrefix) {
			failures = append(failures, os.RemoveAll(filepath.Join(sharedDatabaseRoot(), entry.Name())))
		}
	}
	return errors.Join(failures...)
}

// EnsureDatabasesFresh prepares cacheDir for a scan: the shared databases are
// refreshed if necessary and linked into the worker's cache directory.
func EnsureDatabasesFresh(ctx context.Context, cacheDir string) (*TrivyRuntimeInfo, error) {
	if err := lockDatabaseStore(ctx); err != nil {
		return nil, err
	}
	err := func() error {
		defer unlockDatabaseStore()
		if err := os.MkdirAll(cacheDir, 0o755); err != nil {
			return fmt.Errorf("failed to create trivy cache dir: %w", err)
		}
		if err := refreshSharedDatabases(ctx); err != nil {
			return err
		}
		return linkSharedDatabases(cacheDir)
	}()
	if err != nil {
		return nil, err
	}
	return GetTrivyRuntimeInfo(ctx, cacheDir)
}

func linkSharedDatabases(cacheDir string) error {
	for _, kind := range trivyDatabaseKinds {
		if err := kind.link(cacheDir); err != nil {
			return err
		}
	}
	return removeUnusedDatabaseVersions()
}

// maintainScannerDatabases keeps the shared databases current while no scans
// run, moves idle workers to the newest version, and removes what is left over.
func maintainScannerDatabases(ctx context.Context, workerCount int) error {
	if err := lockDatabaseStore(ctx); err != nil {
		return err
	}
	refreshErr := refreshSharedDatabases(ctx)
	unlockDatabaseStore()
	if refreshErr != nil {
		return refreshErr
	}
	active := map[string]bool{filepath.Join(trivyCacheRoot(), sbomFallbackCache): true}
	for workerID := range workerCount {
		cacheDir := workerCacheDir(workerID)
		active[cacheDir] = true
		if err := os.MkdirAll(cacheDir, 0o755); err != nil {
			return err
		}
	}
	var failures []error
	for _, cacheDir := range trivyCacheDirs() {
		// A busy worker switches to the new version before its next scan.
		cacheLock := trivyCacheMaintenanceLock(cacheDir)
		if !cacheLock.TryLock() {
			continue
		}
		if active[cacheDir] {
			failures = append(failures, func() error {
				if err := lockDatabaseStore(ctx); err != nil {
					return err
				}
				defer unlockDatabaseStore()
				return linkSharedDatabases(cacheDir)
			}())
		} else {
			// Workers beyond the configured concurrency and the bootstrap copy.
			failures = append(failures, os.RemoveAll(cacheDir))
			log.Infof("Removed unused scanner cache %s", cacheDir)
		}
		cacheLock.Unlock()
	}
	// Earlier versions ran the SBOM fallback directly in the cache root.
	for _, kind := range trivyDatabaseKinds {
		failures = append(failures, os.RemoveAll(filepath.Join(trivyCacheRoot(), kind.dir)))
	}
	failures = append(failures, func() error {
		if err := lockDatabaseStore(ctx); err != nil {
			return err
		}
		defer unlockDatabaseStore()
		return removeUnusedDatabaseVersions()
	}())
	failures = append(failures, maintainGrypeDatabase(ctx))
	return errors.Join(failures...)
}

// startScannerDatabaseMaintenance checks hourly instead of once per maximum age,
// so a failed download is retried soon and changed settings take effect.
func startScannerDatabaseMaintenance(workerCount int) {
	go func() {
		for {
			if err := maintainScannerDatabases(context.Background(), workerCount); err != nil {
				log.Warnf("Scanner database maintenance failed: %v", err)
			}
			time.Sleep(time.Hour)
		}
	}()
}

// grypeDatabaseLock lets scans share the Grype database while an update, which
// replaces the files, waits for them.
var grypeDatabaseLock sync.RWMutex

func grypeDatabaseDir() string { return filepath.Join(sharedDatabaseRoot(), "grype-db") }

// maintainGrypeDatabase updates the shared Grype database, or removes it (about
// 4 GB) when Grype is turned off. Copies kept per worker by earlier versions are
// always removed.
func maintainGrypeDatabase(ctx context.Context) error {
	grypeDatabaseLock.Lock()
	defer grypeDatabaseLock.Unlock()
	enabled := GrypeEnabled()
	for _, cacheDir := range trivyCacheDirs() {
		legacy := filepath.Join(cacheDir, "grype-db")
		if _, err := os.Stat(legacy); err != nil {
			continue
		}
		if _, err := os.Stat(grypeDatabaseDir()); enabled && os.IsNotExist(err) {
			if err := os.MkdirAll(sharedDatabaseRoot(), 0o755); err != nil {
				return err
			}
			if os.Rename(legacy, grypeDatabaseDir()) == nil {
				continue
			}
		}
		if err := os.RemoveAll(legacy); err != nil {
			return err
		}
	}
	if !enabled {
		return os.RemoveAll(grypeDatabaseDir())
	}
	return updateGrypeDatabase(ctx)
}

// ensureGrypeDatabase updates a missing or outdated database before a scan.
func ensureGrypeDatabase(ctx context.Context) error {
	if !grypeDatabaseOutdated(time.Now()) {
		return nil
	}
	grypeDatabaseLock.Lock()
	defer grypeDatabaseLock.Unlock()
	return updateGrypeDatabase(ctx)
}

const grypeCheckMarker = ".justscan-checked"

func grypeDatabaseOutdated(now time.Time) bool {
	info, err := os.Stat(filepath.Join(grypeDatabaseDir(), grypeCheckMarker))
	return err != nil || now.Sub(info.ModTime()) > time.Duration(effectiveScannerSettings().DBMaxAgeHours)*time.Hour
}

func updateGrypeDatabase(ctx context.Context) error {
	if !grypeDatabaseOutdated(time.Now()) {
		return nil
	}
	if err := os.MkdirAll(grypeDatabaseDir(), 0o755); err != nil {
		return err
	}
	updateCtx, cancel := context.WithTimeout(ctx, scanCommandTimeout()*2)
	defer cancel()
	stdout, stderr, err := runScanCommand(updateCtx, grypeBinary(), []string{"db", "update"}, grypeEnvironment(nil))
	if err != nil {
		return fmt.Errorf("grype db update failed: %w — output: %s", err, strings.TrimSpace(string(stdout)+string(stderr)))
	}
	return os.WriteFile(filepath.Join(grypeDatabaseDir(), grypeCheckMarker), nil, 0o644)
}
