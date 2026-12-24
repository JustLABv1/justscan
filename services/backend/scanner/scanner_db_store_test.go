package scanner

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"justscan-backend/config"
)

// fakeScannerBinary acts as Trivy and Grype. Database downloads write a small
// file and are recorded in $CALLS.
const fakeScannerBinary = `#!/bin/sh
echo "$*" >> "$CALLS"
[ -n "$FAIL" ] && { echo "registry unavailable" >&2; exit 1; }
case "$*" in
  *--version*) echo "Version: 0.99.0"; exit 0 ;;
  *--download-db-only*) dir="$2/db"; file=trivy.db ;;
  *--download-java-db-only*) dir="$2/java-db"; file=trivy-java.db ;;
  "db update") mkdir -p "$GRYPE_DB_CACHE_DIR/6"; exit 0 ;;
  leak) mkdir -p "$TMPDIR/layers"; echo "$TMPDIR" > "$CALLS.tmp"; trap '' TERM; exec sleep 5 ;;
  *) exit 0 ;;
esac
mkdir -p "$dir"; echo new > "$dir/$file"
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf '{"Version":2,"UpdatedAt":"%s","NextUpdate":"%s","DownloadedAt":"%s"}' "$now" "$now" "$now" > "$dir/metadata.json"
`

type databaseStoreFixture struct {
	t     *testing.T
	root  string
	calls string
}

func newDatabaseStoreFixture(t *testing.T, grype bool) *databaseStoreFixture {
	t.Helper()
	directory := t.TempDir()
	f := &databaseStoreFixture{t: t, root: filepath.Join(directory, "cache"), calls: filepath.Join(directory, "calls")}
	binary := filepath.Join(directory, "scanner")
	if err := os.WriteFile(binary, []byte(fakeScannerBinary), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CALLS", f.calls)
	t.Setenv("TRIVY_CACHE_DIR", f.root)
	previous := config.Config
	conf := &config.RestfulConf{}
	conf.Scanner.EnableTrivy = true
	conf.Scanner.EnableGrype = grype
	conf.Scanner.TrivyPath, conf.Scanner.GrypePath = binary, binary
	conf.Scanner.DBMaxAgeHours = 24
	config.Config = conf
	t.Cleanup(func() { config.Config = previous })
	return f
}

func (f *databaseStoreFixture) database(cacheDir string, kind trivyDatabaseKind, content string, age, nextUpdate time.Duration) {
	f.t.Helper()
	dir := filepath.Join(f.root, cacheDir, kind.dir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		f.t.Fatal(err)
	}
	downloaded := time.Now().Add(-age).UTC()
	metadata := fmt.Sprintf(`{"Version":2,"UpdatedAt":%q,"NextUpdate":%q,"DownloadedAt":%q}`, downloaded.Format(time.RFC3339Nano), time.Now().Add(nextUpdate).UTC().Format(time.RFC3339Nano), downloaded.Format(time.RFC3339Nano))
	for name, value := range map[string]string{kind.file: content, trivyMetadataFile: metadata} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(value), 0o644); err != nil {
			f.t.Fatal(err)
		}
	}
}

func (f *databaseStoreFixture) read(path ...string) string {
	content, err := os.ReadFile(filepath.Join(append([]string{f.root}, path...)...))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(content))
}

func (f *databaseStoreFixture) exists(path ...string) bool {
	_, err := os.Lstat(filepath.Join(append([]string{f.root}, path...)...))
	return err == nil
}

func (f *databaseStoreFixture) downloads() int {
	content, _ := os.ReadFile(f.calls)
	return strings.Count(string(content), "--download")
}

func (f *databaseStoreFixture) versions(kind trivyDatabaseKind) int {
	entries, _ := os.ReadDir(kind.storeDir())
	return len(entries)
}

func TestDatabaseMaintenanceReplacesDuplicatesWithoutDownloading(t *testing.T) {
	f := newDatabaseStoreFixture(t, false)
	for dir, age := range map[string]time.Duration{"worker-0": 3 * time.Hour, "worker-1": time.Hour, "worker-5": 5 * time.Hour, "bootstrap": 2 * time.Hour, "": 6 * time.Hour} {
		f.database(dir, trivyVulnerabilityDB, "vuln "+dir, age, time.Hour)
		f.database(dir, trivyJavaDB, "java "+dir, age, time.Hour)
	}
	if err := os.MkdirAll(filepath.Join(f.root, "worker-0", "grype-db", "6"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := maintainScannerDatabases(context.Background(), 2); err != nil {
		t.Fatal(err)
	}
	if f.downloads() != 0 {
		t.Fatal("downloaded although a fresh database existed")
	}
	for _, worker := range []string{"worker-0", "worker-1"} {
		if f.read(worker, "db", "trivy.db") != "vuln worker-1" || f.read(worker, "java-db", "trivy-java.db") != "java worker-1" {
			t.Fatalf("%s does not use the newest existing database", worker)
		}
		if _, err := os.Readlink(filepath.Join(f.root, worker, "db")); err != nil {
			t.Fatalf("%s still holds its own copy", worker)
		}
	}
	for _, leftover := range []string{"worker-5", "bootstrap", "db", "java-db", "worker-0/grype-db"} {
		if f.exists(leftover) {
			t.Errorf("%s was not removed", leftover)
		}
	}
	if f.versions(trivyVulnerabilityDB) != 1 || f.versions(trivyJavaDB) != 1 {
		t.Fatal("more than one copy is stored")
	}
}

func TestDatabaseRefreshKeepsVersionOfRunningScan(t *testing.T) {
	f := newDatabaseStoreFixture(t, false)
	ctx := context.Background()
	f.database("worker-0", trivyVulnerabilityDB, "old", 23*time.Hour, -time.Hour)
	if err := maintainScannerDatabases(ctx, 2); err != nil {
		t.Fatal(err)
	}
	if f.downloads() != 1 || f.read("worker-1", "java-db", "trivy-java.db") != "new" {
		t.Fatal("the missing Java database was not downloaded exactly once")
	}

	config.Config.Scanner.DBMaxAgeHours = 1
	busy := trivyCacheMaintenanceLock(workerCacheDir(0))
	busy.RLock()
	if err := maintainScannerDatabases(ctx, 2); err != nil {
		t.Fatal(err)
	}
	if f.read("worker-0", "db", "trivy.db") != "old" || f.read("worker-1", "db", "trivy.db") != "new" {
		t.Fatal("the running scan lost its database or the idle worker was not updated")
	}
	busy.RUnlock()
	if _, err := EnsureDatabasesFresh(ctx, workerCacheDir(0)); err != nil {
		t.Fatal(err)
	}
	if f.read("worker-0", "db", "trivy.db") != "new" || f.versions(trivyVulnerabilityDB) != 1 {
		t.Fatal("the outdated version was not replaced and removed")
	}
	if f.downloads() != 2 {
		t.Fatalf("%d downloads, want 2", f.downloads())
	}
}

func TestDatabaseRefreshFailureKeepsStoreClean(t *testing.T) {
	f := newDatabaseStoreFixture(t, false)
	f.database("worker-0", trivyVulnerabilityDB, "old", 48*time.Hour, -time.Hour)
	f.database("worker-0", trivyJavaDB, "old", time.Hour, time.Hour)
	t.Setenv("FAIL", "1")
	if _, err := EnsureDatabasesFresh(context.Background(), workerCacheDir(0)); err == nil || !strings.Contains(err.Error(), "registry unavailable") {
		t.Fatalf("error = %v", err)
	}
	entries, _ := os.ReadDir(sharedDatabaseRoot())
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), databaseStagingPrefix) {
			t.Fatal("staging directory was left behind")
		}
	}
	if f.versions(trivyVulnerabilityDB) != 1 {
		t.Fatal("the previous database was lost")
	}
}

func TestTrivyDatabaseOutdated(t *testing.T) {
	newDatabaseStoreFixture(t, false)
	now := time.Now()
	at := func(offset time.Duration) *time.Time { value := now.Add(offset); return &value }
	old := TrivyDatabaseInfo{DownloadedAt: at(-30 * time.Hour), NextUpdate: at(time.Hour)}
	if !trivyDatabaseOutdated(trivyVulnerabilityDB, old, now) {
		t.Error("the vulnerability database must respect the maximum age")
	}
	if trivyDatabaseOutdated(trivyJavaDB, old, now) {
		t.Error("the Java database has no newer version yet")
	}
	old.NextUpdate = at(-time.Hour)
	if !trivyDatabaseOutdated(trivyJavaDB, old, now) {
		t.Error("a newer Java database is available")
	}
	if !trivyDatabaseOutdated(trivyJavaDB, TrivyDatabaseInfo{NextUpdate: at(time.Hour)}, now) {
		t.Error("a missing Java database is outdated")
	}
}

func TestGrypeDatabaseIsSharedAndRemovedWhenDisabled(t *testing.T) {
	f := newDatabaseStoreFixture(t, true)
	for _, worker := range []string{"worker-0", "worker-1"} {
		if err := os.MkdirAll(filepath.Join(f.root, worker, "grype-db", "6"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		if err := maintainGrypeDatabase(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if !f.exists("shared", "grype-db", "6") || f.exists("worker-0", "grype-db") || f.exists("worker-1", "grype-db") {
		t.Fatal("the Grype database is not shared")
	}
	if calls, _ := os.ReadFile(f.calls); strings.Count(string(calls), "db update") != 1 {
		t.Fatalf("unexpected updates:\n%s", calls)
	}
	config.Config.Scanner.EnableGrype = false
	if err := maintainGrypeDatabase(context.Background()); err != nil {
		t.Fatal(err)
	}
	if f.exists("shared", "grype-db") {
		t.Fatal("the database of a disabled scanner was kept")
	}
}

func TestRunScanCommandRemovesTemporaryFilesAfterKill(t *testing.T) {
	f := newDatabaseStoreFixture(t, false)
	previous := scanCommandStopGrace
	scanCommandStopGrace = 50 * time.Millisecond
	t.Cleanup(func() { scanCommandStopGrace = previous })
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	go func() {
		for ctx.Err() == nil {
			if content, _ := os.ReadFile(f.calls + ".tmp"); len(content) > 0 {
				cancel()
			}
			time.Sleep(5 * time.Millisecond)
		}
	}()
	if _, _, err := runScanCommand(ctx, trivyBinary(), []string{"leak"}, os.Environ()); err == nil {
		t.Fatal("the command was not stopped")
	}
	directory, err := os.ReadFile(f.calls + ".tmp")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(strings.TrimSpace(string(directory))); !os.IsNotExist(err) {
		t.Fatalf("temporary directory still exists: %v", err)
	}
}
