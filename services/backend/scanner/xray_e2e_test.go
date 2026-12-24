package scanner

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/uptrace/bun"

	"justscan-backend/config"
	"justscan-backend/database"
	"justscan-backend/functions/blockedpolicy"
	"justscan-backend/pkg/crypto"
	"justscan-backend/pkg/models"
)

// These tests run complete Xray scans through the worker against a simulated
// Artifactory and a real PostgreSQL. They need an empty, disposable database:
//
//	JUSTSCAN_TEST_DATABASE_URL=postgres://user:pass@localhost:5432/scratch go test ./scanner -run XrayEndToEnd
const testDatabaseEnv = "JUSTSCAN_TEST_DATABASE_URL"

var testDatabaseOnce = sync.OnceValues(func() (*bun.DB, error) {
	parsed, err := url.Parse(os.Getenv(testDatabaseEnv))
	if err != nil {
		return nil, err
	}
	port, err := strconv.Atoi(parsed.Port())
	if err != nil {
		return nil, err
	}
	password, _ := parsed.User.Password()
	return database.StartPostgres(parsed.Hostname(), port, parsed.User.Username(), password, strings.TrimPrefix(parsed.Path, "/")), nil
})

const (
	fakeChildDigest  = "sha256:c111111111111111111111111111111111111111111111111111111111111111"
	fakeConfigDigest = "sha256:c222222222222222222222222222222222222222222222222222222222222222"
	fakeLayerDigest  = "sha256:c333333333333333333333333333333333333333333333333333333333333333"
	fakeCachePath    = "team/app/sha256__c111111111111111111111111111111111111111111111111111111111111111/manifest.json"
)

type fakeArtifactory struct {
	mu            sync.Mutex
	registryError func(path string) (int, any)
	// statuses are returned in order; the last one repeats. The list restarts
	// at afterTrigger once scanArtifact was called.
	statuses     []map[string]any
	afterTrigger []map[string]any
	triggered    int
	missing      bool // Xray does not know the artifact
	violations   []map[string]any
	exported     []map[string]any
	exportStatus int
	noSBOM       bool
	// production switches to the replies recorded from a production Xray.
	production bool
	issues     []any
	pages      []int
	requests   []string
}

func (f *fakeArtifactory) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.requests = append(f.requests, r.Method+" "+r.URL.Path)
	reply := func(status int, value any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(value)
	}
	if user, pass, ok := r.BasicAuth(); !ok || user != "scanner" || pass != "secret" {
		reply(http.StatusUnauthorized, map[string]string{"error": "bad credentials"})
		return
	}
	var body map[string]any
	if r.Method == http.MethodPost {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}

	if strings.HasPrefix(r.URL.Path, "/v2/") {
		if f.registryError != nil {
			if status, payload := f.registryError(r.URL.Path); status != 0 {
				reply(status, payload)
				return
			}
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/manifests/1.0"):
			w.Header().Set("Content-Type", "application/vnd.oci.image.index.v1+json")
			w.Header().Set("Docker-Content-Digest", "sha256:index")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"mediaType": "application/vnd.oci.image.index.v1+json",
				"manifests": []any{
					map[string]any{"digest": "sha256:other", "platform": map[string]any{"os": "linux", "architecture": "arm64"}},
					map[string]any{"digest": fakeChildDigest, "platform": map[string]any{"os": "linux", "architecture": "amd64"}},
				},
			})
		case strings.HasSuffix(r.URL.Path, "/manifests/"+fakeChildDigest):
			w.Header().Set("Content-Type", "application/vnd.oci.image.manifest.v1+json")
			w.Header().Set("Docker-Content-Digest", fakeChildDigest)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"mediaType": "application/vnd.oci.image.manifest.v1+json",
				"config":    map[string]any{"digest": fakeConfigDigest},
				"layers":    []any{map[string]any{"digest": fakeLayerDigest}},
			})
		case strings.HasSuffix(r.URL.Path, "/blobs/"+fakeConfigDigest):
			reply(http.StatusOK, map[string]any{"architecture": "amd64", "os": "linux", "config": map[string]any{"User": "app"}})
		case strings.HasSuffix(r.URL.Path, "/blobs/"+fakeLayerDigest):
			_, _ = w.Write([]byte("layer"))
		default:
			reply(http.StatusNotFound, map[string]any{"errors": []any{map[string]any{"code": "MANIFEST_UNKNOWN"}}})
		}
		return
	}

	switch r.URL.Path {
	case "/artifactory/api/search/checksum":
		if f.missing {
			reply(http.StatusOK, map[string]any{"results": []any{}})
			return
		}
		reply(http.StatusOK, map[string]any{"results": []any{map[string]any{"uri": "http://" + r.Host + "/artifactory/api/storage/docker-remote-cache/" + fakeCachePath}}})
	case "/xray/api/v1/artifact/status":
		if f.production && body["repo"] == "docker-remote" {
			// The remote key answers for any path, but never gets scanned.
			reply(http.StatusOK, map[string]any{"overall": xrayStatus("NOT_SCANNED", time.Now())})
			return
		}
		if f.missing || body["repo"] != "docker-remote-cache" || body["path"] != fakeCachePath {
			reply(http.StatusNotFound, map[string]string{"error": "artifact not found"})
			return
		}
		status := f.statuses[0]
		if len(f.statuses) > 1 {
			f.statuses = f.statuses[1:]
		}
		reply(http.StatusOK, map[string]any{"overall": status})
	case "/xray/api/v1/scanArtifact":
		f.triggered++
		if f.afterTrigger != nil {
			f.statuses = f.afterTrigger
		}
		reply(http.StatusOK, map[string]string{"info": "Scan of artifact is in progress"})
	case "/xray/api/v2/summary/artifact":
		paths, _ := body["paths"].([]any)
		if f.missing || len(paths) != 1 || paths[0] != "default/docker-remote-cache/"+fakeCachePath {
			reply(http.StatusOK, map[string]any{"artifacts": []any{}, "errors": []any{map[string]any{"identifier": paths[0], "error": "Artifact doesn't exist or not indexed/cached in Xray"}}})
			return
		}
		if f.issues != nil {
			reply(http.StatusOK, map[string]any{"artifacts": []any{map[string]any{
				"general": map[string]any{"name": "team/app:sha256__c111", "pkg_type": "Docker", "path": "default/docker-remote-cache/" + strings.TrimSuffix(fakeCachePath, "manifest.json")},
				"issues":  f.issues,
			}}})
			return
		}
		reply(http.StatusOK, map[string]any{"artifacts": []any{map[string]any{
			"general": map[string]any{"name": "team/app:sha256__c111", "path": "default/docker-remote-cache/" + strings.TrimSuffix(fakeCachePath, "/manifest.json")},
			"issues": []any{
				fakeXrayIssue("XRAY-1", "CVE-2026-0001", "Critical", "9.8/CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", "deb://debian:bookworm:openssl:3.0.11-1", "deb://debian:bookworm:libssl3:3.0.11-1"),
				fakeXrayIssue("XRAY-2", "CVE-2026-0002", "High", "7.5/CVSS:3.1/AV:N", "npm://@babel/traverse:7.1.0"),
				fakeXrayIssue("XRAY-3", "", "Low", "", "gav://org.apache.logging.log4j:log4j-core:2.17.0"),
			},
		}}})
	case "/xray/api/v1/violations":
		pagination, _ := body["pagination"].(map[string]any)
		page, _ := pagination["offset"].(float64)
		limit, _ := pagination["limit"].(float64)
		f.pages = append(f.pages, int(page))
		start := max(0, (int(page)-1)*int(limit))
		end := min(len(f.violations), start+int(limit))
		rows := []map[string]any{}
		if start < end {
			rows = f.violations[start:end]
		}
		reply(http.StatusOK, map[string]any{"total_violations": len(f.violations), "violations": rows})
	case "/xray/api/v2/component/exportDetails":
		if f.exportStatus != 0 {
			reply(f.exportStatus, map[string]string{"error": "denied"})
			return
		}
		if exportPath, _ := body["path"].(string); f.production && strings.HasPrefix(exportPath, "default/") {
			reply(http.StatusNotFound, map[string]string{"error": "failed to resolve requested path"})
			return
		}
		if body["violations"] == true && f.production && len(f.exported) == 0 {
			reply(http.StatusOK, map[string]any{})
			return
		}
		if body["violations"] == true {
			reply(http.StatusOK, map[string]any{"violations": f.exported})
			return
		}
		if f.noSBOM {
			reply(http.StatusInternalServerError, map[string]string{"error": "Failed to export component details"})
			return
		}
		components := []any{
			map[string]any{"bom-ref": "a", "type": "library", "name": "openssl", "version": "3.0.11-1"},
			map[string]any{"bom-ref": "b", "type": "library", "name": "libssl3", "version": "3.0.11-1"},
		}
		if f.production {
			components = []any{
				map[string]any{"bom-ref": "a", "type": "library", "name": "3.24:libcrypto3", "version": "3.5.9-r1", "purl": "pkg:alpine/3.24%3Alibcrypto3@3.5.9-r1"},
				map[string]any{"bom-ref": "b", "type": "library", "name": "3.24:zlib", "version": "1.3.2-r1", "purl": "pkg:alpine/3.24%3Azlib@1.3.2-r1"},
			}
		}
		sbom, _ := json.Marshal(map[string]any{"bomFormat": "CycloneDX", "specVersion": "1.5", "components": components, "dependencies": []any{map[string]any{"ref": "a", "dependsOn": []string{"b"}}}})
		var archive bytes.Buffer
		writer := zip.NewWriter(&archive)
		file, _ := writer.Create("sbom.json")
		_, _ = file.Write(sbom)
		_ = writer.Close()
		w.Header().Set("Content-Type", "application/zip")
		_, _ = w.Write(archive.Bytes())
	case "/xray/api/v1/ignore_rules":
		if f.production {
			reply(http.StatusForbidden, map[string]string{"error": "forbidden"})
			return
		}
		reply(http.StatusOK, map[string]any{"total_count": 1, "data": []any{map[string]any{
			"id": "rule-1", "notes": "accepted until upgrade", "is_expired": false,
			"ignore_filters": map[string]any{"cves": []string{"CVE-2026-0002"}, "watches": []string{"prod-watch"}},
		}}})
	default:
		reply(http.StatusNotFound, map[string]string{"error": "unknown endpoint"})
	}
}

func fakeXrayIssue(issueID, cve, severity, cvss string, componentIDs ...string) map[string]any {
	components := make([]any, 0, len(componentIDs))
	for _, id := range componentIDs {
		components = append(components, map[string]any{"component_id": id, "fixed_versions": []string{"[9.9]"}})
	}
	issue := map[string]any{"issue_id": issueID, "summary": issueID + " summary", "severity": severity, "components": components}
	if cve != "" {
		issue["cves"] = []any{map[string]any{"cve": cve, "cvss_v3": cvss}}
	}
	return issue
}

// fakeViolation matches the documented response of POST /api/v1/violations.
func fakeViolation(issueID, watch, component string, blocking bool) map[string]any {
	return map[string]any{
		"description": issueID + " violates a policy", "severity": "Critical", "type": "Security",
		"infected_components": []string{component}, "created": "2026-03-24T14:54:42+02:00",
		"watch_name": watch, "issue_id": issueID, "violation_details_url": "http://xray.test/" + issueID,
		"impacted_artifacts": []string{"default/docker-remote-cache/" + fakeCachePath},
		"matched_policies":   []any{map[string]any{"policy": "block-critical", "rule": "no-critical", "is_blocking": blocking, "is_ignored": false}},
	}
}

func xrayStatus(status string, at time.Time) map[string]any {
	return map[string]any{"status": status, "time": at.Format(time.RFC3339)}
}

type xrayEndToEnd struct {
	t      *testing.T
	db     *bun.DB
	server *fakeArtifactory
	scan   *models.Scan
	org    uuid.UUID
}

func newXrayEndToEnd(t *testing.T, mode string, fake *fakeArtifactory) *xrayEndToEnd {
	t.Helper()
	if os.Getenv(testDatabaseEnv) == "" {
		t.Skipf("set %s to an empty PostgreSQL database to run Xray end-to-end tests", testDatabaseEnv)
	}
	db, err := testDatabaseOnce()
	if err != nil {
		t.Fatal(err)
	}
	poll, blocked, grace, missing := xraySummaryPollInterval, xrayBlockedSummaryWaitWindow, xrayExistingResultGrace, xrayIndexRequestDelay
	xraySummaryPollInterval, xrayBlockedSummaryWaitWindow = 20*time.Millisecond, 60*time.Millisecond
	xrayExistingResultGrace, xrayIndexRequestDelay = 200*time.Millisecond, 60*time.Millisecond
	previousConfig := config.Config
	copied := config.RestfulConf{}
	if previousConfig != nil {
		copied = *previousConfig
	}
	copied.Encryption.Key = "xray-end-to-end-test"
	copied.Scanner.EnableTrivy = false
	copied.Scanner.XrayProviderTimeoutSeconds = 2
	config.Config = &copied
	t.Cleanup(func() {
		xraySummaryPollInterval, xrayBlockedSummaryWaitWindow, xrayExistingResultGrace, xrayIndexRequestDelay = poll, blocked, grace, missing
		config.Config = previousConfig
	})

	httpServer := httptest.NewServer(fake)
	t.Cleanup(httpServer.Close)
	ctx := context.Background()
	insert := func(model any) {
		t.Helper()
		if _, err := db.NewInsert().Model(model).Exec(ctx); err != nil {
			t.Fatal(err)
		}
	}
	registry := &models.Registry{ID: uuid.New(), Name: "xray-" + uuid.NewString(), URL: httpServer.URL, XrayArtifactoryID: "default", XrayMode: mode, AuthType: models.RegistryAuthBasic, ScanProvider: models.ScanProviderArtifactoryXray, Username: "scanner", CreatedByID: uuid.New(), OwnerType: "system"}
	if registry.Password, err = crypto.Encrypt(crypto.KeyFromString(copied.Encryption.Key), "secret"); err != nil {
		t.Fatal(err)
	}
	insert(registry)
	org := &models.Org{ID: uuid.New(), Name: "org-" + uuid.NewString()}
	if _, err := db.NewRaw("INSERT INTO orgs (id, name, created_by_id) VALUES (?, ?, ?)", org.ID, org.Name, uuid.New()).Exec(ctx); err != nil {
		t.Fatal(err)
	}
	insert(&models.OrgPolicy{ID: uuid.New(), OrgID: org.ID, Name: "Xray gate", Rules: models.PolicyRuleList{{Type: "xray_policy_block"}}, IncludeSuppressed: true, UpdatedAt: time.Now()})
	scan := &models.Scan{ID: uuid.New(), ImageName: "docker-remote/team/app", ImageTag: "1.0", Platform: "linux/amd64", ScanProvider: models.ScanProviderArtifactoryXray, ScanSource: "registry", Status: models.ScanStatusPending, CurrentStep: models.ScanStepQueued, RegistryID: &registry.ID, OwnerType: "system", CreatedAt: time.Now()}
	insert(scan)
	insert(&models.OrgScan{OrgID: org.ID, ScanID: scan.ID})
	return &xrayEndToEnd{t: t, db: db, server: fake, scan: scan, org: org.ID}
}

func (e *xrayEndToEnd) run() *models.Scan {
	e.t.Helper()
	processScan(ScanJob{ScanID: e.scan.ID, DB: e.db}, "")
	return e.load()
}

func (e *xrayEndToEnd) load() *models.Scan {
	e.t.Helper()
	scan := &models.Scan{}
	if err := e.db.NewSelect().Model(scan).Where("id = ?", e.scan.ID).Scan(context.Background()); err != nil {
		e.t.Fatal(err)
	}
	return scan
}

func (e *xrayEndToEnd) findings() map[string]models.Vulnerability {
	e.t.Helper()
	var rows []models.Vulnerability
	if err := e.db.NewSelect().Model(&rows).Where("scan_id = ?", e.scan.ID).Scan(context.Background()); err != nil {
		e.t.Fatal(err)
	}
	result := make(map[string]models.Vulnerability, len(rows))
	for _, row := range rows {
		result[row.VulnID+" "+row.PkgName+" "+row.InstalledVersion] = row
	}
	return result
}

// compliance waits for the asynchronous evaluation; "" means it never ran.
func (e *xrayEndToEnd) compliance(wait time.Duration) string {
	e.t.Helper()
	deadline := time.Now().Add(wait)
	for {
		var status string
		_ = e.db.NewRaw("SELECT status FROM compliance_results WHERE scan_id = ?", e.scan.ID).Scan(context.Background(), &status)
		if status != "" || time.Now().After(deadline) {
			return status
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func (e *xrayEndToEnd) output() string {
	var lines []string
	_ = e.db.NewRaw("SELECT output::text FROM scan_step_logs WHERE scan_id = ? ORDER BY started_at", e.scan.ID).Scan(context.Background(), &lines)
	return strings.Join(lines, "\n")
}

func (e *xrayEndToEnd) requireStatus(scan *models.Scan, status, external string) {
	e.t.Helper()
	if scan.Status != status || scan.ExternalStatus != external {
		e.t.Fatalf("status %q / %q, want %q / %q\nerror: %s\n%s", scan.Status, scan.ExternalStatus, status, external, scan.ErrorMessage, e.output())
	}
}

func TestXrayEndToEndFullModeRescansAndImportsPolicyContext(t *testing.T) {
	earlier := time.Now().Add(-24 * time.Hour)
	exported := fakeViolation("XRAY-1", "prod-watch", "deb://debian:bookworm:openssl:3.0.11-1", true)
	exported["cves"] = []any{map[string]any{"cve": "CVE-2026-0001"}}
	ignored := fakeViolation("XRAY-2", "prod-watch", "npm://@babel/traverse:7.1.0", true)
	ignored["is_ignored"] = true
	fake := &fakeArtifactory{
		statuses:     []map[string]any{xrayStatus("DONE", earlier)},
		afterTrigger: []map[string]any{xrayStatus("PENDING", time.Now()), xrayStatus("SCANNING", time.Now()), xrayStatus("DONE", time.Now().Add(time.Second))},
		exported:     []map[string]any{exported, ignored},
	}
	e := newXrayEndToEnd(t, models.XrayModeFull, fake)
	scan := e.run()
	e.requireStatus(scan, models.ScanStatusCompleted, "completed")
	if fake.triggered != 1 {
		t.Fatalf("scanArtifact called %d times", fake.triggered)
	}
	if scan.ImageDigest != fakeChildDigest || scan.Architecture != "amd64" {
		t.Fatalf("digest %q architecture %q", scan.ImageDigest, scan.Architecture)
	}
	if scan.CriticalCount != 2 || scan.HighCount != 1 || scan.LowCount != 1 || scan.SuppressedCount != 1 {
		t.Fatalf("counts C%d H%d L%d S%d\n%s", scan.CriticalCount, scan.HighCount, scan.LowCount, scan.SuppressedCount, e.output())
	}
	findings := e.findings()
	openssl, ok := findings["CVE-2026-0001 openssl 3.0.11-1"]
	if !ok || !openssl.XrayIsBlocking || openssl.XrayWatchName != "prod-watch" || openssl.CVSSScore != 9.8 {
		t.Fatalf("openssl finding: %+v", findings)
	}
	if findings["CVE-2026-0001 libssl3 3.0.11-1"].XrayIsBlocking {
		t.Fatal("violation leaked to a component it does not name")
	}
	if _, ok := findings["CVE-2026-0002 @babel/traverse 7.1.0"]; !ok {
		t.Fatalf("npm scope lost: %+v", findings)
	}
	if _, ok := findings["XRAY-3 org.apache.logging.log4j:log4j-core 2.17.0"]; !ok {
		t.Fatalf("maven coordinates lost: %+v", findings)
	}
	if got := e.compliance(3 * time.Second); got != "fail" {
		t.Fatalf("organization policy = %q, want fail", got)
	}
	var components int
	if err := e.db.NewRaw("SELECT count(*) FROM sbom_components WHERE scan_id = ?", scan.ID).Scan(context.Background(), &components); err != nil || components != 2 {
		t.Fatalf("sbom components = %d (%v)\n%s", components, err, e.output())
	}
}

func TestXrayEndToEndFullModeImportsExistingResult(t *testing.T) {
	fake := &fakeArtifactory{statuses: []map[string]any{xrayStatus("DONE", time.Now().Add(-time.Hour))}}
	e := newXrayEndToEnd(t, models.XrayModeFull, fake)
	e.requireStatus(e.run(), models.ScanStatusCompleted, "completed")
	if got := e.compliance(3 * time.Second); got != "pass" {
		t.Fatalf("organization policy = %q, want pass", got)
	}
}

func TestXrayEndToEndFullModeRetriesEarlierFailure(t *testing.T) {
	fake := &fakeArtifactory{
		statuses:     []map[string]any{xrayStatus("FAILED", time.Now().Add(-time.Hour))},
		afterTrigger: []map[string]any{xrayStatus("FAILED", time.Now().Add(-time.Hour)), xrayStatus("SCANNING", time.Now()), xrayStatus("DONE", time.Now())},
	}
	e := newXrayEndToEnd(t, models.XrayModeFull, fake)
	e.requireStatus(e.run(), models.ScanStatusCompleted, "completed")
}

func TestXrayEndToEndFullModeReportsRepeatedFailure(t *testing.T) {
	fake := &fakeArtifactory{statuses: []map[string]any{xrayStatus("FAILED", time.Now().Add(-time.Hour))}}
	e := newXrayEndToEnd(t, models.XrayModeFull, fake)
	scan := e.run()
	e.requireStatus(scan, models.ScanStatusFailed, "failed")
	if !strings.Contains(scan.ErrorMessage, "FAILED") {
		t.Fatalf("error %q", scan.ErrorMessage)
	}
}

func TestXrayEndToEndLimitedModeWaitsForProvider(t *testing.T) {
	fake := &fakeArtifactory{
		statuses:     []map[string]any{xrayStatus("NOT_SCANNED", time.Now()), xrayStatus("PENDING", time.Now()), xrayStatus("PARTIAL", time.Now())},
		exportStatus: http.StatusForbidden,
	}
	e := newXrayEndToEnd(t, models.XrayModeLimited, fake)
	scan := e.run()
	e.requireStatus(scan, models.ScanStatusCompleted, "completed_partial")
	if fake.triggered != 0 {
		t.Fatal("Limited mode requested a scan")
	}
	if scan.CriticalCount != 2 {
		t.Fatalf("critical = %d", scan.CriticalCount)
	}
}

func TestXrayEndToEndTimesOutWhenProviderNeverFinishes(t *testing.T) {
	e := newXrayEndToEnd(t, models.XrayModeLimited, &fakeArtifactory{statuses: []map[string]any{xrayStatus("SCANNING", time.Now())}})
	scan := e.run()
	e.requireStatus(scan, models.ScanStatusFailed, "failed")
	if scan.ErrorMessage == "" {
		t.Fatal("timeout has no explanation")
	}
}

func TestXrayEndToEndCancelStopsWaiting(t *testing.T) {
	e := newXrayEndToEnd(t, models.XrayModeLimited, &fakeArtifactory{statuses: []map[string]any{xrayStatus("SCANNING", time.Now())}})
	done := make(chan struct{})
	go func() { processScan(ScanJob{ScanID: e.scan.ID, DB: e.db}, ""); close(done) }()
	for deadline := time.Now().Add(time.Second); e.load().ExternalStatus != "SCANNING" && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
	CancelScan(e.scan.ID)
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("cancelled scan kept polling")
	}
	// The cancel request owns the terminal state; the worker must not turn a
	// cancellation into a failure.
	if scan := e.load(); scan.Status != models.ScanStatusRunning || scan.ErrorMessage != "" {
		t.Fatalf("worker finalized a cancelled scan: %q %q", scan.Status, scan.ErrorMessage)
	}
}

func xrayBlocked(string) (int, any) {
	return http.StatusForbidden, map[string]any{"errors": []any{map[string]any{
		"code":    "DENIED",
		"message": "Artifact download request rejected: " + fakeCachePath + " was not downloaded due to the download blocking policy configured in Xray for docker-remote-cache.",
		"detail":  map[string]any{"manifest": "1.0"},
	}}}
}

func TestXrayEndToEndBlockedDownloadKeepsPolicyEvidence(t *testing.T) {
	fake := &fakeArtifactory{registryError: xrayBlocked, exportStatus: http.StatusForbidden, violations: []map[string]any{
		fakeViolation("XRAY-1", "prod-watch", "deb://debian:bookworm:openssl:3.0.11-1", true),
		fakeViolation("XRAY-1", "prod-watch", "deb://debian:bookworm:libssl3:3.0.11-1", true),
		fakeViolation("XRAY-2", "audit-watch", "npm://@babel/traverse:7.1.0", false),
	}}
	e := newXrayEndToEnd(t, models.XrayModeLimited, fake)
	scan := e.run()
	e.requireStatus(scan, models.ScanStatusFailed, models.ScanExternalStatusBlockedByXrayPolicy)
	findings := e.findings()
	for _, key := range []string{"CVE-2026-0001 openssl 3.0.11-1", "CVE-2026-0001 libssl3 3.0.11-1"} {
		if !findings[key].XrayIsBlocking || len(findings[key].XrayViolationPaths) != 1 {
			t.Fatalf("%s lost its blocking context: %+v", key, findings[key])
		}
	}
	if finding := findings["CVE-2026-0002 @babel/traverse 7.1.0"]; finding.XrayIsBlocking || finding.XrayWatchName != "audit-watch" {
		t.Fatalf("audit violation: %+v", finding)
	}
	details, err := blockedpolicy.BuildDetails(context.Background(), e.db, scan.ID, scan.ExternalStatus, scan.ErrorMessage)
	if err != nil || details == nil || len(details.MatchedWatches) != 2 {
		t.Fatalf("details %+v (%v) from %q", details, err, scan.ErrorMessage)
	}
	if got := e.compliance(3 * time.Second); got != "fail" {
		t.Fatalf("organization policy = %q, want fail", got)
	}
}

func TestXrayEndToEndBlockedWithoutSummaryUsesViolations(t *testing.T) {
	fake := &fakeArtifactory{registryError: xrayBlocked, missing: true, exportStatus: http.StatusNotFound, violations: []map[string]any{
		fakeViolation("XRAY-1", "prod-watch", "deb://debian:bookworm:openssl:3.0.11-1", true),
		fakeViolation("XRAY-1", "second-watch", "deb://debian:bookworm:openssl:3.0.11-1", false),
	}}
	e := newXrayEndToEnd(t, models.XrayModeFull, fake)
	scan := e.run()
	e.requireStatus(scan, models.ScanStatusFailed, models.ScanExternalStatusBlockedByXrayPolicy)
	finding, ok := e.findings()["XRAY-1 openssl 3.0.11-1"]
	if !ok || !finding.XrayIsBlocking || len(finding.XrayWatchNames) != 2 || scan.CriticalCount != 1 {
		t.Fatalf("findings %+v", e.findings())
	}
}

func TestXrayEndToEndBlockedWithoutEvidenceIsNotEvaluated(t *testing.T) {
	e := newXrayEndToEnd(t, models.XrayModeLimited, &fakeArtifactory{registryError: xrayBlocked, missing: true, exportStatus: http.StatusNotFound})
	e.requireStatus(e.run(), models.ScanStatusFailed, models.ScanExternalStatusBlockedByXrayPolicy)
	if got := e.compliance(300 * time.Millisecond); got != "" {
		t.Fatalf("organization policy = %q without any evidence", got)
	}
}

func TestXrayEndToEndMissingPermissionIsNotAPolicyBlock(t *testing.T) {
	e := newXrayEndToEnd(t, models.XrayModeLimited, &fakeArtifactory{registryError: func(string) (int, any) {
		return http.StatusForbidden, map[string]any{"errors": []any{map[string]any{"code": "DENIED", "message": "requested access to the resource is denied"}}}
	}})
	scan := e.run()
	e.requireStatus(scan, models.ScanStatusFailed, "failed")
	if !strings.Contains(scan.ErrorMessage, "requested access to the resource is denied") {
		t.Fatalf("error %q", scan.ErrorMessage)
	}
}

func TestXrayEndToEndNotFoundExplainsVirtualRepositories(t *testing.T) {
	e := newXrayEndToEnd(t, models.XrayModeLimited, &fakeArtifactory{registryError: func(string) (int, any) {
		return http.StatusNotFound, map[string]any{"errors": []any{map[string]any{"code": "MANIFEST_UNKNOWN"}}}
	}})
	scan := e.run()
	e.requireStatus(scan, models.ScanStatusFailed, "failed")
	if !strings.Contains(scan.ErrorMessage, "virtual repositories") {
		t.Fatalf("error %q", scan.ErrorMessage)
	}
}

// The replies follow a recorded scan of an Alpine image on a production Xray.
func TestXrayEndToEndProductionReplies(t *testing.T) {
	component := func(name, version, fixed string) map[string]any {
		return map[string]any{"component_id": "3.24:" + name, "version": version, "pkg_type": "alpine", "fixed_versions": []string{fixed}}
	}
	fake := &fakeArtifactory{
		production: true,
		statuses:   []map[string]any{xrayStatus("DONE", time.Now().Add(-48*time.Hour))},
		issues: []any{
			map[string]any{"issue_id": "XRAY-1", "summary": "one", "severity": "High", "cves": []any{map[string]any{"cve": "CVE-2026-0001", "cvss_v3": "7.5/CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H"}},
				"components": []any{component("libcrypto3", "3.5.9-r1", "3.5.9-r2"), component("libssl3", "3.5.9-r1", "3.5.9-r2")}},
			map[string]any{"issue_id": "XRAY-2", "summary": "two", "severity": "Critical", "cves": []any{map[string]any{"cve": "CVE-2026-0002"}},
				"components": []any{component("zlib", "1.3.2-r1", "1.4-r0")}},
		},
	}
	e := newXrayEndToEnd(t, models.XrayModeFull, fake)
	scan := e.run()
	e.requireStatus(scan, models.ScanStatusCompleted, "completed")
	findings := e.findings()
	for _, key := range []string{"CVE-2026-0001 libcrypto3 3.5.9-r1", "CVE-2026-0001 libssl3 3.5.9-r1", "CVE-2026-0002 zlib 1.3.2-r1"} {
		if _, ok := findings[key]; !ok {
			t.Fatalf("missing %q in %v", key, findings)
		}
	}
	if len(findings) != 3 || scan.CriticalCount != 1 || scan.HighCount != 2 {
		t.Fatalf("%d findings, counts %d/%d", len(findings), scan.CriticalCount, scan.HighCount)
	}
	output := e.output()
	if strings.Contains(output, "violation context export failed") || !strings.Contains(output, "no watch or policy violations") {
		t.Fatalf("an empty violation export must not be reported as a failure:\n%s", output)
	}
	var links int
	if err := e.db.NewRaw("SELECT count(*) FROM vulnerability_component_links l JOIN vulnerabilities v ON v.id = l.vulnerability_id WHERE v.scan_id = ?", scan.ID).Scan(context.Background(), &links); err != nil || links != 2 {
		t.Fatalf("%d findings linked to the SBOM, %v", links, err)
	}

	// The violations API still attaches a match the export does not contain.
	fake.violations = []map[string]any{fakeViolation("XRAY-2", "prod-watch", "alpine://3.24:zlib:1.3.2-r1", true)}
	if result, err := RefreshXrayPolicyViolations(context.Background(), e.db, e.load()); err != nil || result.ViolationCount != 1 {
		t.Fatalf("refresh: %+v, %v", result, err)
	}
	if finding := e.findings()["CVE-2026-0002 zlib 1.3.2-r1"]; !finding.XrayIsBlocking || finding.XrayWatchName != "prod-watch" {
		t.Fatalf("violation not attached: %+v", finding)
	}
	fake.violations = nil
	if result, err := RefreshXrayPolicyViolations(context.Background(), e.db, e.load()); err != nil || result.ViolationCount != 0 {
		t.Fatalf("refresh without violations: %+v, %v", result, err)
	}
}

func TestXrayEndToEndPolicyRefresh(t *testing.T) {
	fake := &fakeArtifactory{statuses: []map[string]any{xrayStatus("DONE", time.Now().Add(-time.Hour))}}
	e := newXrayEndToEnd(t, models.XrayModeLimited, fake)
	e.requireStatus(e.run(), models.ScanStatusCompleted, "completed")

	// 150 rows need two pages; the one that matches comes last.
	fake.pages = nil
	for i := range 149 {
		fake.violations = append(fake.violations, fakeViolation(fmt.Sprintf("XRAY-9%03d", i), "prod-watch", "npm://other:1.0.0", false))
	}
	fake.violations = append(fake.violations, fakeViolation("XRAY-1", "prod-watch", "deb://debian:bookworm:openssl:3.0.11-1", true))
	for attempt := range 2 { // the second refresh must still match
		result, err := RefreshXrayPolicyViolations(context.Background(), e.db, e.load())
		if err != nil || result.ViolationCount != 150 {
			t.Fatalf("refresh %d: %+v, %v", attempt, result, err)
		}
		if finding := e.findings()["CVE-2026-0001 openssl 3.0.11-1"]; !finding.XrayIsBlocking || finding.XrayIssueID != "XRAY-1" {
			t.Fatalf("refresh %d did not attach the violation: %+v", attempt, finding)
		}
	}
	if fmt.Sprint(fake.pages) != "[1 2 1 2]" {
		t.Fatalf("requested pages %v", fake.pages)
	}

	fake.violations = nil
	result, err := RefreshXrayPolicyViolations(context.Background(), e.db, e.load())
	if err != nil || result.ViolationCount != 0 {
		t.Fatalf("resolved violations: %+v, %v", result, err)
	}
	if finding := e.findings()["CVE-2026-0001 openssl 3.0.11-1"]; finding.XrayIsBlocking || finding.XrayWatchName != "" || finding.XrayIssueID != "XRAY-1" {
		t.Fatalf("stale violation: %+v", finding)
	}

	// Without a readable summary an empty answer proves nothing.
	fake.missing = true
	if _, err := RefreshXrayPolicyViolations(context.Background(), e.db, e.load()); err == nil {
		t.Fatal("unverifiable refresh reported success")
	}
}
