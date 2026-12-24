package scanner

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"justscan-backend/compliance"
	effectivesuppressions "justscan-backend/functions/suppressions"
	"justscan-backend/notifications"
	"justscan-backend/pipelines"
	"justscan-backend/pkg/models"

	"github.com/google/uuid"
	log "github.com/sirupsen/logrus"
	"github.com/uptrace/bun"
)

const xrayDataSource = "JFrog Xray"

const xrayRequestTimeout = 90 * time.Second
const registryRequestTimeout = 5 * time.Minute

var xraySummaryPollInterval = 10 * time.Second

// xrayIndexRequestDelay is how long Full mode waits for Xray to discover an
// artifact on its own before requesting on-demand indexing.
var xrayIndexRequestDelay = 30 * time.Second

const xrayMissingArtifactWindow = 2 * time.Minute

var xrayBlockedSummaryWaitWindow = 45 * time.Second

// xrayExistingResultGrace is how long Full mode waits for Xray to start a new
// scan of an artifact it had already scanned. scanArtifact is an index request:
// for an indexed artifact Xray answers "in progress" but keeps the earlier
// result, which it re-checks against new vulnerability data on its own. After
// this grace period that result is imported as current.
var xrayExistingResultGrace = 90 * time.Second

const registryWarmupRetryInterval = 10 * time.Second
const registryPreparationRetryInterval = 3 * time.Second

const xrayRequestLogBodyLimit = 64 * 1024

var xrayRequestLogSlots = make(chan struct{}, 32)

type xrayClient struct {
	progress         func(string)
	observeStatus    func(xrayArtifactPathCandidate, xrayArtifactScanStatus) error
	freshRequestedAt *time.Time
	// missingArtifactWindow overrides how long Xray may report every candidate
	// as unknown. It is extended once Artifactory confirms the manifest is
	// stored, because Xray then only lags behind on indexing.
	missingArtifactWindow time.Duration
	// baselineCompleted marks that Xray had already finished a scan of the
	// artifact before the Full-mode scan request (see xrayExistingResultGrace).
	baselineCompleted bool
	// baselineFailed marks that Xray reported a failed scan before the request.
	baselineFailed bool
	// indexComponentID, when set (Full mode), is sent to scanArtifact once if
	// Xray still does not know the artifact after xrayIndexRequestDelay.
	indexComponentID string

	baseURL              string
	registryURL          string
	artifactoryID        string
	configuredRepository string
	authType             string
	username             string
	secret               string
	httpClient           *http.Client
	registryHTTPClient   *http.Client
	db                   *bun.DB
	registryID           *uuid.UUID
	// violationExports caches exportDetails violation payloads per component
	// and path so violation import and the ignore-rule fallback share one call.
	violationExports map[string][]byte
}

type RegistryXrayTestClient struct {
	client *xrayClient
}

type ArtifactoryRepository struct {
	Key         string `json:"key"`
	PackageType string `json:"package_type,omitempty"`
	Class       string `json:"class,omitempty"`
	Description string `json:"description,omitempty"`
}

type xrayHTTPError struct {
	StatusCode int
	Body       string
}

func (e *xrayHTTPError) Error() string {
	if e.Body == "" {
		return fmt.Sprintf("xray API returned HTTP %d", e.StatusCode)
	}
	return fmt.Sprintf("xray API returned HTTP %d: %s", e.StatusCode, e.Body)
}

type xraySummaryResponse struct {
	Artifacts []xraySummaryArtifact `json:"artifacts"`
	Errors    []xraySummaryError    `json:"errors"`
}

type xraySummaryError struct {
	Identifier string `json:"identifier"`
	Error      string `json:"error"`
}

type xraySummaryArtifactGeneral struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

type xraySummaryArtifact struct {
	General xraySummaryArtifactGeneral `json:"general"`
	Issues  []xraySummaryIssue         `json:"issues"`
}

type xraySummaryIssue struct {
	IssueID     string                 `json:"issue_id"`
	Summary     string                 `json:"summary"`
	Description string                 `json:"description"`
	Severity    string                 `json:"severity"`
	CVSS3Max    any                    `json:"cvss3_max_score"`
	CVSS2Max    any                    `json:"cvss2_max_score"`
	Components  []xraySummaryComponent `json:"components"`
	CVEs        []xraySummaryCVE       `json:"cves"`
	References  []any                  `json:"references"`
}

type xraySummaryComponent struct {
	Name          string   `json:"name"`
	Version       string   `json:"version"`
	ComponentID   string   `json:"component_id"`
	PackageType   string   `json:"pkg_type"`
	FixedVersions []string `json:"fixed_versions"`
}

type xraySummaryCVE struct {
	CVE          string `json:"cve"`
	CVSSV3       any    `json:"cvss_v3"`
	CVSSV2       any    `json:"cvss_v2"`
	CVSSV3Score  any    `json:"cvss_v3_score"`
	CVSSV3Vector string `json:"cvss_v3_vector"`
	CVSSV2Score  any    `json:"cvss_v2_score"`
	CVSSV2Vector string `json:"cvss_v2_vector"`
	CVSSScore    any    `json:"cvss_score"`
	CVSSVector   string `json:"cvss_vector"`
}

type xrayComponentExportRequest struct {
	PackageType       string `json:"package_type"`
	ComponentName     string `json:"component_name"`
	Path              string `json:"path,omitempty"`
	OutputFormat      string `json:"output_format,omitempty"`
	CycloneDX         bool   `json:"cyclonedx,omitempty"`
	CycloneDXFormat   string `json:"cyclonedx_format,omitempty"`
	License           bool   `json:"license,omitempty"`
	LicenseResolution bool   `json:"license_resolution,omitempty"`
	Vulnerabilities   bool   `json:"vulnerabilities,omitempty"`
	Violations        bool   `json:"violations,omitempty"`
	IncludeIgnored    bool   `json:"include_ignored_violations,omitempty"`
	OperationalRisk   bool   `json:"operational_risk,omitempty"`
}

type registryHTTPError struct {
	StatusCode int
	Body       string
}

type registryErrorResponse struct {
	Errors []registryErrorEntry `json:"errors"`
}

type registryErrorEntry struct {
	Code    string         `json:"code"`
	Message string         `json:"message"`
	Detail  map[string]any `json:"detail"`
}

type xrayViolationsRequest struct {
	Filters    *xrayViolationsFilters    `json:"filters,omitempty"`
	Pagination *xrayViolationsPagination `json:"pagination,omitempty"`
}

type xrayViolationsFilters struct {
	IncludeDetails bool                         `json:"include_details,omitempty"`
	Resources      xrayViolationResourceFilters `json:"resources,omitempty"`
}

type xrayViolationResourceFilters struct {
	Artifacts []xrayArtifactResourceFilter `json:"artifacts,omitempty"`
}

type xrayArtifactResourceFilter struct {
	Repository string `json:"repo"`
	Path       string `json:"path"`
}

type xrayViolationsPagination struct {
	Limit     int    `json:"limit,omitempty"`
	Offset    int    `json:"offset,omitempty"`
	OrderBy   string `json:"order_by,omitempty"`
	Direction string `json:"direction,omitempty"`
}

type xrayViolationsResponse struct {
	Total      int                   `json:"total_violations,omitempty"`
	Violations []xrayViolationRecord `json:"violations,omitempty"`
}

type xrayIgnoreRule struct {
	RuleID        string
	PolicyName    string
	WatchName     string
	Justification string
	ExpiresAt     *time.Time
	Raw           models.JSONObject
	// Components and WatchNames come from the rule's ignore_filters (or the
	// ignored violation row); empty means the rule is not limited by them.
	Components []string
	WatchNames []string
}

type xrayExportIgnoreRule struct {
	VulnID string
	Rule   xrayIgnoreRule
}

type xrayViolationRecord struct {
	ID                     string                `json:"violation_id,omitempty"`
	IssueID                string                `json:"issue_id,omitempty"`
	WatchID                string                `json:"watcher_id,omitempty"`
	Watch                  string                `json:"watch_name,omitempty"`
	Summary                string                `json:"summary,omitempty"`
	Description            string                `json:"description,omitempty"`
	Severity               string                `json:"severity,omitempty"`
	ImpactArtifacts        []string              `json:"impact_artifacts,omitempty"`
	ComponentPhysicalPaths []string              `json:"component_physical_paths,omitempty"`
	InfectedComponents     []string              `json:"infected_components,omitempty"`
	Source                 string                `json:"source,omitempty"`
	SourceVersion          string                `json:"source_version,omitempty"`
	SourceID               string                `json:"source_id,omitempty"`
	IsBlocking             bool                  `json:"is_blocking,omitempty"`
	Raw                    models.JSONObject     `json:"raw,omitempty"`
	Policies               []xrayViolationPolicy `json:"matched_policies,omitempty"`
}

type xrayViolationPolicy struct {
	PolicyName        string `json:"policy,omitempty"`
	Rule              string `json:"rule,omitempty"`
	FailBuild         bool   `json:"is_build_failed,omitempty"`
	FailPullRequest   bool   `json:"fail_pull_request,omitempty"`
	SkipNotApplicable bool   `json:"is_skip_not_applicable,omitempty"`
	IsBlocking        bool   `json:"is_blocking,omitempty"`
}

type xrayViolationLookupTarget struct {
	Repository string
	Path       string
}

type xrayArtifactPathCandidate struct {
	Repository   string
	Path         string
	RepoPath     string
	ArtifactPath string
}

type xrayArtifactStatusResponse struct {
	Overall struct {
		Status    string `json:"status"`
		Time      string `json:"time"`
		UpdatedAt string `json:"updated_at"`
		Error     string `json:"error"`
	} `json:"overall"`
}

type xrayArtifactScanStatus struct {
	Status string
	Time   *time.Time
	Error  string
	// ExistingResult is set when Xray did not start a new scan after the
	// request and its earlier completed result was accepted as current.
	ExistingResult bool
}

func (e *registryHTTPError) Error() string {
	if e.Body == "" {
		return fmt.Sprintf("registry API returned HTTP %d", e.StatusCode)
	}
	return fmt.Sprintf("registry API returned HTTP %d: %s", e.StatusCode, e.Body)
}

type registryManifest struct {
	MediaType string                       `json:"mediaType"`
	Config    registryManifestDescriptor   `json:"config"`
	Layers    []registryManifestDescriptor `json:"layers"`
	Manifests []registryManifestDescriptor `json:"manifests"`
}

type registryManifestDescriptor struct {
	MediaType string                    `json:"mediaType"`
	Digest    string                    `json:"digest"`
	Platform  *registryManifestPlatform `json:"platform"`
}

type registryManifestPlatform struct {
	OS           string `json:"os"`
	Architecture string `json:"architecture"`
	Variant      string `json:"variant"`
}

func processXrayScan(ctx context.Context, db *bun.DB, scan *models.Scan) error {
	if scan.RegistryID == nil {
		return fmt.Errorf("xray scans require a registry selection")
	}

	registry := &models.Registry{}
	if err := db.NewSelect().Model(registry).Where("id = ?", *scan.RegistryID).Scan(ctx); err != nil {
		return fmt.Errorf("failed to load registry for xray scan: %w", err)
	}
	mode := models.NormalizeXrayMode(registry.XrayMode)
	scan.XrayMode = mode
	if _, err := db.NewUpdate().Model((*models.Scan)(nil)).
		Set("xray_mode = ?", mode).
		Where("id = ?", scan.ID).
		Exec(ctx); err != nil {
		return fmt.Errorf("failed to persist xray scan mode: %w", err)
	}

	client, err := newXrayClient(registry, db, scan.RegistryID)
	if err != nil {
		return err
	}
	ctx = xrayScanContext(ctx, scan.ID, scan.RegistryID)
	client.progress = func(message string) { recordScanStepOutput(ctx, db, scan.ID, message) }
	if err := setScanStep(ctx, db, scan, models.ScanStepPreparingImage); err != nil {
		return err
	}
	parentCtx := ctx
	ctx, cancelWarmup := context.WithTimeout(ctx, registryWarmupWaitWindow())
	defer cancelWarmup()

	repoKey, artifactName, imageTag, err := xrayImageParts(scan.ImageName, scan.ImageTag, registry)
	if err != nil {
		return err
	}

	exportComponentName := xrayExportComponentName(artifactName, imageTag, scan.ImageDigest)

	imageRepoPath := repoKey + "/" + artifactName
	manifestFilename := client.resolveManifestFilename(ctx, imageRepoPath, imageTag)
	artifactCandidates := buildXrayArtifactPathCandidates(client.artifactoryID, repoKey, artifactName, imageTag, manifestFilename, "")
	selectedCandidate := preferredXrayArtifactCandidate(artifactCandidates)
	artifactRepoPath := selectedCandidate.Path
	repoPath := selectedCandidate.RepoPath
	artifactPath := selectedCandidate.ArtifactPath
	var resolvedDigest string
	resolveErr := client.retryRegistryPreparation(ctx, "image manifest and digest resolution", registryPreparationRetryInterval, func() error {
		var attemptErr error
		resolvedDigest, attemptErr = client.resolveImageDigest(ctx, imageRepoPath, imageTag, scan.Platform)
		return attemptErr
	})
	if resolveErr != nil {
		if _, blocked := normalizeXrayDownloadBlockedError(resolveErr); !blocked {
			var httpErr *registryHTTPError
			if errors.As(resolveErr, &httpErr) && httpErr.StatusCode == http.StatusNotFound {
				return fmt.Errorf("resolve the requested image digest: Artifactory did not find the image. Check the name and tag; virtual repositories also answer 404 when an Xray policy blocks the download, so scan through the underlying local or remote repository to see the policy: %w", resolveErr)
			}
			return fmt.Errorf("resolve the requested image digest: %w", resolveErr)
		}
		recordScanStepOutput(ctx, db, scan.ID, "Artifactory blocked manifest access; checking available policy findings.")
	} else if resolvedDigest != "" {
		scan.ImageDigest = resolvedDigest
		exportComponentName = xrayExportComponentName(artifactName, imageTag, scan.ImageDigest)
		artifactCandidates = buildXrayArtifactPathCandidates(client.artifactoryID, repoKey, artifactName, imageTag, manifestFilename, resolvedDigest)
		selectedCandidate = preferredXrayArtifactCandidate(artifactCandidates)
		artifactRepoPath = selectedCandidate.Path
		repoPath = selectedCandidate.RepoPath
		artifactPath = selectedCandidate.ArtifactPath
		if _, err := db.NewUpdate().Model(scan).
			Column("image_digest").
			Where("id = ?", scan.ID).
			Exec(ctx); err != nil {
			return fmt.Errorf("failed to persist xray image digest: %w", err)
		}
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Resolved image digest %s for suppression and reporting.", resolvedDigest))
	}

	imageReference := scan.ImageDigest
	if imageReference == "" {
		imageReference = imageTag
	}
	if imageConfig, configErr := client.imageConfigMetadata(ctx, imageRepoPath, imageReference, scan.Platform); configErr != nil {
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Unable to load image config metadata from Artifactory: %v", configErr))
	} else if len(imageConfig) > 0 {
		if err := validateXrayImagePlatform(imageConfig, scan.Platform); err != nil {
			return err
		}
		scan.ImageConfig = imageConfig
		architecture, osFamily, osName := xrayImageMetadataFields(imageConfig)
		if architecture != "" {
			scan.Architecture = architecture
		}
		if osFamily != "" {
			scan.OSFamily = osFamily
		}
		if osName != "" {
			scan.OSName = osName
		}
		if _, err := db.NewUpdate().Model(scan).
			Column("image_config", "architecture", "os_family", "os_name").
			Where("id = ?", scan.ID).
			Exec(ctx); err != nil {
			return fmt.Errorf("failed to persist xray image metadata: %w", err)
		}
		recordScanStepOutput(ctx, db, scan.ID, "Loaded image config metadata from Artifactory for richer scan details.")
	}

	componentID := "docker://" + exportComponentName
	if err := updateXrayMetadata(ctx, db, scan.ID, componentID, "warming_artifactory_cache", models.ScanStepWarmingCache); err != nil {
		return err
	}
	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Resolved Artifactory artifact path %s.", artifactPath))
	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Using Xray component identifier %s.", componentID))
	scan.ExternalScanID = componentID
	scan.ExternalStatus = "warming_artifactory_cache"
	scan.CurrentStep = models.ScanStepWarmingCache

	// Pin preparation and analysis to the digest resolved above, even if the tag moves.
	warmErr := client.warmImageInArtifactory(ctx, imageRepoPath, imageReference, scan.Platform)
	cancelWarmup()
	ctx = parentCtx
	if err := warmErr; err != nil {
		if normalizedMessage, ok := normalizeXrayDownloadBlockedError(err); ok {
			xrayPermit(ctx).release()
			if err := setScanStep(ctx, db, scan, models.ScanStepWaitingForXray); err != nil {
				return err
			}
			recordScanStepOutput(ctx, db, scan.ID, "Artifactory blocked the download; checking available Xray policy evidence.")
			targets := blockedViolationLookupTargets(err, repoKey, artifactRepoPath)

			// In Full mode, request a best-effort artifact scan, then poll the summary
			// to get the authoritative component name and path before exportDetails.
			client.bestEffortTriggerBlockedArtifactScan(ctx, mode, componentID)
			if mode == models.XrayModeFull {
				recordScanStepOutput(ctx, db, scan.ID, "Requested a best-effort Xray scan for the blocked artifact so any available findings can still be imported.")
			}

			var blockedSummary *xraySummaryResponse
			if summary, blockedArtifactPath, summaryErr := client.bestEffortBlockedArtifactSummary(ctx, targets); summaryErr != nil {
				log.Warnf("Failed to fetch Xray artifact summary for blocked scan %s: %v", scan.ID, summaryErr)
			} else if summary != nil {
				blockedSummary = summary
				recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Fetched a blocked-artifact summary from %s.", blockedArtifactPath))
				// Update export identifiers to the canonical values Xray returned in
				// the summary response so all subsequent exportDetails calls are correct.
				if resolvedName, resolvedPath := xraySummaryExportDetails(summary, client.artifactoryID); resolvedName != "" {
					exportComponentName = resolvedName
					if resolvedPath != "" {
						repoPath = resolvedPath
						artifactPath = resolvedPath
					}
				}
			}

			violations, violationsErr := client.getViolations(ctx, targets)
			if violationsErr != nil || violations == nil || len(violations.Violations) == 0 {
				exportPaths := append([]string{artifactPath}, blockedArtifactSummaryPaths(client.artifactoryID, targets)...)
				if exportViolations, exportErr := client.exportViolations(ctx, exportComponentName, exportPaths...); exportErr == nil && exportViolations != nil && len(exportViolations.Violations) > 0 {
					violations = exportViolations
					violationsErr = nil
					recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Recovered %d policy violations from Xray export details.", len(exportViolations.Violations)))
				}
			}
			if violationsErr != nil {
				log.Warnf("Failed to fetch Xray violations for blocked scan %s: %v", scan.ID, violationsErr)
			} else if enrichment := formatBlockedViolationsSummary(violations); enrichment != "" {
				normalizedMessage += "\n" + enrichment
			}
			recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Artifactory reported a blocking policy while warming %s.", artifactPath))
			if err := updateXrayMetadata(ctx, db, scan.ID, componentID, models.ScanExternalStatusBlockedByXrayPolicy, models.ScanStepImportingResults); err != nil {
				return err
			}
			scan.ExternalStatus = models.ScanExternalStatusBlockedByXrayPolicy
			scan.CurrentStep = models.ScanStepImportingResults
			if err := xrayPermit(ctx).acquireImport(ctx); err != nil {
				return err
			}
			defer xrayPermit(ctx).release()

			if blockedSummary != nil {
				if err := persistXraySummaryFindings(ctx, db, scan, blockedSummary); err != nil {
					log.Warnf("Failed to persist Xray findings for blocked scan %s: %v", scan.ID, err)
					recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Failed to persist blocked Xray findings: %v", err))
				} else {
					log.Infof("Imported Xray vulnerabilities for blocked scan %s", scan.ID)
					recordScanStepOutput(ctx, db, scan.ID, "Imported available findings from the blocked Xray artifact summary.")
				}
			}

			if scan.CriticalCount+scan.HighCount+scan.MediumCount+scan.LowCount+scan.UnknownCount == 0 {
				if recoveredCount, exportErr := persistXrayCycloneDXFallback(ctx, db, scan, client, exportComponentName, artifactPath, repoPath); exportErr != nil {
					log.Warnf("Failed to persist Xray CycloneDX fallback findings for blocked scan %s: %v", scan.ID, exportErr)
				} else if recoveredCount > 0 {
					recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Recovered %d vulnerabilities from the Xray CycloneDX export.", recoveredCount))
				}
			}

			if violations != nil && len(violations.Violations) > 0 {
				if scan.CriticalCount+scan.HighCount+scan.MediumCount+scan.LowCount+scan.UnknownCount == 0 {
					if err := persistXrayViolationFindings(ctx, db, scan, violations); err != nil {
						log.Warnf("Failed to persist Xray violation fallback findings for blocked scan %s: %v", scan.ID, err)
					} else {
						recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Recovered %d fallback findings from Xray policy violations.", scan.CriticalCount+scan.HighCount+scan.MediumCount+scan.LowCount+scan.UnknownCount))
					}
				}
				// Findings can come from the summary, the CycloneDX export, or the
				// violations themselves; all of them need watch and policy context.
				if err := persistXrayViolationContext(ctx, db, scan, violations); err != nil {
					log.Warnf("Failed to persist Xray violation context for blocked scan %s (non-fatal): %v", scan.ID, err)
					recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Failed to persist blocked Xray violation context: %v", err))
				} else {
					recordScanStepOutput(ctx, db, scan.ID, "Stored blocked Xray violation context for policy reporting.")
				}
			}

			if scan.CriticalCount+scan.HighCount+scan.MediumCount+scan.LowCount+scan.UnknownCount > 0 {
				// CycloneDX fallback already persisted SBOM data when it succeeded.
			} else if err := persistXraySBOMComponents(ctx, db, scan, client, exportComponentName, artifactPath, repoPath); err != nil {
				log.Warnf("Failed to persist Xray SBOM components for blocked scan %s: %v", scan.ID, err)
				recordScanStepOutput(ctx, db, scan.ID, describeNonFatalXraySBOMImportError(err))
			} else {
				recordScanStepOutput(ctx, db, scan.ID, "Imported available Xray SBOM component details for the blocked artifact.")
			}

			if err := persistXrayIgnoreRuleSnapshots(ctx, db, scan, client, exportComponentName, repoPath, artifactPath); err != nil {
				log.Warnf("Failed to persist Xray ignore-rule snapshots for blocked scan %s: %v", scan.ID, err)
				recordScanStepOutput(ctx, db, scan.ID, describeNonFatalXrayIgnoreRuleSyncError(err))
			}
			if suppressedCount, err := effectivesuppressions.RecalculateSuppressedCount(ctx, db, scan); err != nil {
				log.Warnf("Failed to recalculate suppressed count for blocked scan %s: %v", scan.ID, err)
				recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Suppression count recalculation failed for the blocked scan: %v", err))
			} else {
				scan.SuppressedCount = suppressedCount
				recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Suppression count recalculated for blocked scan: %d findings suppressed.", suppressedCount))
			}

			return errors.New(normalizedMessage)
		}
		return fmt.Errorf("failed to warm image into artifactory cache: %w", err)
	}
	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Artifactory cache warm-up completed for %s.", artifactPath))

	// Only digest paths may establish freshness. A mutable tag or an index
	// for another platform must never substitute for the selected image.
	artifactCandidates = xrayDigestCandidates(artifactCandidates, scan.ImageDigest)
	// Artifactory does not always store a digest-pulled manifest under the
	// sha256__ folder (for example when the tag was cached earlier, through a
	// virtual repository, or as a multi-arch child). Ask where the manifest with
	// this digest actually lives; identical checksums mean identical images.
	if stored, lookupErr := client.storedManifestCandidates(ctx, scan.ImageDigest, artifactName); lookupErr != nil {
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Unable to locate the cached manifest through Artifactory checksum search: %v", lookupErr))
	} else if len(stored) > 0 {
		// Poll the paths where Artifactory physically stores the manifest first;
		// Xray scans those (e.g. the remote repository's -cache), not the
		// remote repository key the image was requested through.
		artifactCandidates = dedupeXrayArtifactPathCandidates(append(stored, artifactCandidates...))
		client.missingArtifactWindow = xraySummaryWaitWindow()
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Artifactory stores the image manifest at %s; waiting up to %s for Xray to index it.", joinXrayArtifactPaths(stored), client.missingArtifactWindow))
	}
	// Provider polling does not occupy download/import capacity.
	xrayPermit(ctx).release()
	if err := setScanStep(ctx, db, scan, models.ScanStepIndexingArtifact); err != nil {
		return err
	}
	if err := updateXrayMetadata(ctx, db, scan.ID, componentID, "waiting_for_initial_xray", models.ScanStepIndexingArtifact); err != nil {
		return err
	}
	scan.ExternalStatus = "waiting_for_initial_xray"
	client.observeStatus = func(candidate xrayArtifactPathCandidate, status xrayArtifactScanStatus) error {
		if scan.ExternalStatus == status.Status {
			return nil
		}
		if err := updateXrayMetadata(ctx, db, scan.ID, componentID, status.Status, scan.CurrentStep); err != nil {
			return err
		}
		scan.ExternalStatus = status.Status
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray reports %s for %s.", status.Status, candidate.ArtifactPath))
		return nil
	}
	if mode == models.XrayModeFull {
		// Full credentials may index on demand when Xray has not picked the
		// artifact up on its own (busy queue or repository not indexed).
		client.indexComponentID = "docker://" + buildImageRef(artifactName, imageTag)
	}
	// Full mode needs an addressable artifact and baseline, not a completed
	// initial analysis. Limited mode waits for the existing provider result.
	baselineStatus, baselineCandidate, err := client.waitForArtifactStatusUntil(ctx, artifactCandidates, nil, false, mode != models.XrayModeFull)
	if err != nil {
		return err
	}
	// A NOT_SCANNED baseline only proves Xray knows the path, not that it will
	// scan it (a remote repository key reports NOT_SCANNED while its cache is
	// the path that gets scanned), so keep watching every candidate then.
	if baselineStatus.Status != "NOT_SCANNED" {
		artifactCandidates = []xrayArtifactPathCandidate{baselineCandidate}
	}
	artifactRepoPath = baselineCandidate.Path
	repoPath = baselineCandidate.RepoPath
	artifactPath = baselineCandidate.ArtifactPath
	scan.XrayProviderScannedAt = baselineStatus.Time
	providerTerminalStatus := baselineStatus.Status
	if err := persistXrayProviderScannedAt(ctx, db, scan.ID, baselineStatus.Time); err != nil {
		return err
	}

	if mode == models.XrayModeFull {
		// scanArtifact documents the Docker name:tag identifier. Guard it
		// against tag movement while keeping status and import bound to the digest.
		freshComponentID := "docker://" + buildImageRef(artifactName, imageTag)
		if err := client.verifyImageDigest(ctx, imageRepoPath, imageTag, scan.Platform, scan.ImageDigest); err != nil {
			return err
		}
		if err := updateXrayMetadata(ctx, db, scan.ID, freshComponentID, "queued", models.ScanStepQueuedInXray); err != nil {
			return err
		}
		scan.ExternalScanID = freshComponentID
		scan.ExternalStatus = "queued"
		scan.CurrentStep = models.ScanStepQueuedInXray
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Requesting an Xray scan for component %s; JustScan will verify that the provider result advances.", freshComponentID))
		requestedAt := time.Now().UTC()
		client.freshRequestedAt = &requestedAt
		if err := client.triggerFreshArtifactScan(ctx, freshComponentID); err != nil {
			return err
		}
		recordScanStepOutput(ctx, db, scan.ID, "Xray accepted the scan request; waiting for the provider status to advance as freshness evidence.")
		componentID = freshComponentID
	} else {
		recordScanStepOutput(ctx, db, scan.ID, "Limited Xray mode does not request a rescan. JustScan will import the provider-managed result once it is available.")
	}

	if err := updateXrayMetadata(ctx, db, scan.ID, componentID, "waiting_for_xray", models.ScanStepWaitingForXray); err != nil {
		return err
	}
	scan.ExternalStatus = "waiting_for_xray"
	scan.CurrentStep = models.ScanStepWaitingForXray
	if mode == models.XrayModeFull {
		client.baselineCompleted = baselineStatus.Status == "DONE" || baselineStatus.Status == "PARTIAL"
		client.baselineFailed = isFailedXrayStatus(baselineStatus.Status)
		freshStatus, freshCandidate, err := client.waitForArtifactStatus(ctx, artifactCandidates, baselineStatus.Time, true)
		if err != nil {
			return err
		}
		artifactRepoPath = freshCandidate.Path
		repoPath = freshCandidate.RepoPath
		artifactPath = freshCandidate.ArtifactPath
		scan.XrayProviderScannedAt = freshStatus.Time
		providerTerminalStatus = freshStatus.Status
		if err := persistXrayProviderScannedAt(ctx, db, scan.ID, freshStatus.Time); err != nil {
			return err
		}
		if err := client.verifyImageDigest(ctx, imageRepoPath, imageTag, scan.Platform, scan.ImageDigest); err != nil {
			return err
		}
		if freshStatus.ExistingResult {
			lastScanned := "earlier"
			if freshStatus.Time != nil {
				lastScanned = freshStatus.Time.UTC().Format("2 Jan 2006 15:04 UTC")
			}
			recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray did not start a new scan of this already scanned image; importing its current result (contents last scanned %s). Xray re-checks scanned images against new vulnerability data on its own.", lastScanned))
		} else if freshStatus.Status == "PARTIAL" {
			recordScanStepOutput(ctx, db, scan.ID, "Xray completed the requested scan partially; importing all available results.")
		} else {
			recordScanStepOutput(ctx, db, scan.ID, "Xray confirmed completion of the requested scan.")
		}
	} else {
		if baselineStatus.Status == "PARTIAL" {
			recordScanStepOutput(ctx, db, scan.ID, "Xray reported a partially completed provider-managed result; importing all available results.")
		} else {
			recordScanStepOutput(ctx, db, scan.ID, "Xray reported a completed provider-managed result; its freshness cannot be verified in Limited mode.")
		}
	}
	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Polling Xray for the artifact summary at %s.", artifactPath))

	summary, resolvedArtifact, err := client.pollArtifactSummary(ctx, artifactCandidates)
	if err != nil {
		return err
	}
	artifactRepoPath = resolvedArtifact.Path
	repoPath = resolvedArtifact.RepoPath
	artifactPath = resolvedArtifact.ArtifactPath
	if resolvedName, resolvedPath := xraySummaryExportDetails(summary, client.artifactoryID); resolvedName != "" {
		exportComponentName = resolvedName
		if resolvedPath != "" {
			repoPath = resolvedPath
			artifactPath = resolvedPath
		}
		recordScanStepOutput(ctx, db, scan.ID, "Using the canonical Xray component identifier returned by the artifact summary for SBOM export.")
	}

	if err := updateXrayMetadata(ctx, db, scan.ID, componentID, "importing", models.ScanStepImportingResults); err != nil {
		return err
	}
	scan.ExternalStatus = "importing"
	scan.CurrentStep = models.ScanStepImportingResults
	recordScanStepOutput(ctx, db, scan.ID, "Waiting for Xray result import capacity.")
	if err := xrayPermit(ctx).acquireImport(ctx); err != nil {
		return err
	}
	defer xrayPermit(ctx).release()

	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray returned %d artifact summaries. Importing findings now.", len(summary.Artifacts)))

	if err := persistXraySummaryFindings(ctx, db, scan, summary); err != nil {
		return err
	}
	violationContext, exportErr := client.exportViolations(ctx, exportComponentName, artifactPath, repoPath)
	if exportErr != nil || violationContext == nil || len(violationContext.Violations) == 0 {
		// The export can answer with an empty object; the violations API is the
		// documented source and settles whether a watch matched.
		if current, err := client.getViolations(ctx, xrayPolicyRefreshTargets(resolvedArtifact, nil)); err == nil {
			violationContext, exportErr = current, nil
		} else if exportErr == nil {
			log.Warnf("Failed to confirm the empty Xray violation export for scan %s (non-fatal): %v", scan.ID, err)
		}
	}
	if exportErr != nil {
		log.Warnf("Failed to fetch Xray exportDetails violation context for scan %s (non-fatal): %v", scan.ID, exportErr)
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray violation context export failed but vulnerability import can continue: %v", exportErr))
	} else if err := persistXrayViolationContext(ctx, db, scan, violationContext); err != nil {
		log.Warnf("Failed to persist Xray violation context for scan %s (non-fatal): %v", scan.ID, err)
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray violation context persistence failed but vulnerability import can continue: %v", err))
	} else if violationContext == nil || len(violationContext.Violations) == 0 {
		recordScanStepOutput(ctx, db, scan.ID, "Xray reported no watch or policy violations for this image.")
	} else {
		recordScanStepOutput(ctx, db, scan.ID, "Stored Xray violation context for policy reporting.")
	}
	if err := persistXraySBOMComponents(ctx, db, scan, client, exportComponentName, artifactPath, repoPath); err != nil {
		log.Warnf("Failed to persist Xray SBOM components for scan %s (non-fatal): %v", scan.ID, err)
		recordScanStepOutput(ctx, db, scan.ID, describeNonFatalXraySBOMImportError(err))
		if fallbackErr := persistTrivyFallbackSBOM(ctx, db, scan, err); fallbackErr != nil {
			recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Local Trivy SBOM fallback was unavailable: %v", fallbackErr))
		}
	} else {
		recordScanStepOutput(ctx, db, scan.ID, "Imported Xray SBOM component details.")
		if err := LinkVulnerabilitiesToSBOM(ctx, db, scan.ID); err != nil {
			log.Warnf("Failed to link Xray findings to SBOM components for scan %s: %v", scan.ID, err)
		}
	}
	if err := persistXrayIgnoreRuleSnapshots(ctx, db, scan, client, exportComponentName, repoPath, artifactPath); err != nil {
		log.Warnf("Failed to persist Xray ignore-rule snapshots for scan %s (non-fatal): %v", scan.ID, err)
		recordScanStepOutput(ctx, db, scan.ID, describeNonFatalXrayIgnoreRuleSyncError(err))
	}
	if suppressedCount, err := effectivesuppressions.RecalculateSuppressedCount(ctx, db, scan); err != nil {
		log.Warnf("Failed to recalculate suppressed count for scan %s: %v", scan.ID, err)
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Suppression count recalculation failed but the report can still be saved: %v", err))
	} else {
		scan.SuppressedCount = suppressedCount
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Suppression count recalculated: %d findings suppressed.", suppressedCount))
	}

	completedAt := time.Now()
	scan.Status = models.ScanStatusCompleted
	scan.CompletedAt = &completedAt
	scan.LastProgressAt = &completedAt
	scan.ExternalStatus = completedXrayExternalStatus(providerTerminalStatus)
	scan.CurrentStep = models.ScanStepCompleted

	result, err := db.NewUpdate().Model(scan).
		Column("status", "current_step", "last_progress_at", "completed_at", "critical_count", "high_count", "medium_count", "low_count", "unknown_count", "suppressed_count", "external_scan_id", "external_status", "image_config", "architecture", "os_family", "os_name").
		Where("id = ? AND status = ?", scan.ID, models.ScanStatusRunning).
		Exec(ctx)
	if err != nil {
		return fmt.Errorf("failed to mark xray scan as completed: %w", err)
	}
	rows, rowsErr := result.RowsAffected()
	if rowsErr != nil {
		return fmt.Errorf("failed to confirm xray scan completion: %w", rowsErr)
	}
	if rows == 0 {
		return nil
	}
	if err := appendTerminalScanStepLog(ctx, db, scan.ID, models.ScanStepCompleted); err != nil {
		return err
	}
	if err := RecordIntelligenceSnapshot(ctx, db, scan); err != nil {
		log.Warnf("Xray: intelligence snapshot failed for scan %s (non-fatal): %v", scan.ID, err)
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Scan-time intelligence snapshot failed, but the Xray result remains available: %v", err))
	} else {
		recordScanStepOutput(ctx, db, scan.ID, "Stored scan-time vulnerability intelligence and refreshed current posture.")
	}
	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray scan completed with %d total findings.", scan.CriticalCount+scan.HighCount+scan.MediumCount+scan.LowCount+scan.UnknownCount))
	recordScanStepOutput(ctx, db, scan.ID, "Queued compliance evaluation, auto-tagging, and completion notifications.")

	go compliance.RunForScan(db, scan.ID)
	go applyAutoTags(db, scan)
	notifications.Dispatch(db, models.NotificationEventScanComplete, notifications.Payload{
		ScanID:    scan.ID.String(),
		ImageName: scan.ImageName,
		ImageTag:  scan.ImageTag,
		Status:    models.ScanStatusCompleted,
		Details: fmt.Sprintf("Critical: %d  High: %d  Medium: %d  Low: %d",
			scan.CriticalCount, scan.HighCount, scan.MediumCount, scan.LowCount),
	})
	if err := pipelines.QueueCallbackForScan(context.Background(), db, scan.ID.String()); err != nil && err != sql.ErrNoRows {
		log.Warnf("Xray: failed to queue pipeline callback for completed scan %s: %v", scan.ID, err)
	}

	return nil
}

// persistTrivyFallbackSBOM keeps the scan useful when Xray's optional export
// capability is disabled. It is intentionally labeled separately from the
// Xray findings so users can see where package evidence came from.
func persistTrivyFallbackSBOM(ctx context.Context, db *bun.DB, scan *models.Scan, xrayErr error) error {
	if scan == nil {
		return fmt.Errorf("scan is required")
	}
	if !TrivyEnabled() {
		return fmt.Errorf("local Trivy scanner is disabled")
	}
	if scan.ImageDigest == "" {
		return fmt.Errorf("no verified image digest is available for SBOM fallback")
	}
	_, envVars, err := ResolveRegistryForScan(ctx, db, scan.ImageName, scan.RegistryID)
	if err != nil {
		return err
	}
	recordScanStepOutput(ctx, db, scan.ID, "Generating a local Trivy SBOM for the verified image digest.")
	cacheDir := filepath.Join(trivyCacheRoot(), sbomFallbackCache)
	cacheLock := trivyCacheMaintenanceLock(cacheDir)
	cacheLock.Lock()
	defer cacheLock.Unlock()
	if _, err := EnsureDatabasesFresh(ctx, cacheDir); err != nil {
		return err
	}
	sbom, err := RunSBOMScan(ctx, scan.ImageName, scan.ImageDigest, envVars, scan.Platform, cacheDir)
	if err != nil {
		return err
	}
	diagnostic := fmt.Sprintf("Xray SBOM export failed and JustScan generated this SBOM locally: %v", xrayErr)
	if err := PersistSBOMDocument(ctx, db, scan.ID, sbom, SBOMSourceTrivyFallback, diagnostic); err != nil {
		return err
	}
	if err := LinkVulnerabilitiesToSBOM(ctx, db, scan.ID); err != nil {
		return err
	}
	recordScanStepOutput(ctx, db, scan.ID, "Generated a Trivy fallback SBOM after the Xray component export failed.")
	return nil
}

type XrayPolicyRefreshResult struct {
	ViolationCount int `json:"violation_count"`
}

func RefreshXrayPolicyViolations(ctx context.Context, db *bun.DB, scan *models.Scan) (*XrayPolicyRefreshResult, error) {
	if scan == nil {
		return nil, fmt.Errorf("scan is required")
	}
	if scan.ScanProvider != models.ScanProviderArtifactoryXray {
		return nil, fmt.Errorf("policy violation refresh is only available for Artifactory Xray scans")
	}
	if scan.RegistryID == nil {
		return nil, fmt.Errorf("xray scans require a registry selection")
	}

	registry := &models.Registry{}
	if err := db.NewSelect().Model(registry).Where("id = ?", *scan.RegistryID).Scan(ctx); err != nil {
		return nil, fmt.Errorf("failed to load registry for xray scan: %w", err)
	}

	client, err := newXrayClient(registry, db, scan.RegistryID)
	if err != nil {
		return nil, err
	}
	ctx = xrayScanContext(ctx, scan.ID, scan.RegistryID)

	repoKey, artifactName, imageTag, err := xrayImageParts(scan.ImageName, scan.ImageTag, registry)
	if err != nil {
		return nil, err
	}

	imageRepoPath := repoKey + "/" + artifactName
	manifestFilename := client.resolveManifestFilename(ctx, imageRepoPath, imageTag)
	artifactCandidates := buildXrayArtifactPathCandidates(client.artifactoryID, repoKey, artifactName, imageTag, manifestFilename, scan.ImageDigest)
	exportComponentName := xrayExportComponentName(artifactName, imageTag, scan.ImageDigest)
	exportComponentNames := xrayExportComponentCandidates(exportComponentName, scan.ExternalScanID)
	summary, resolvedArtifact, summaryErr := client.pollArtifactSummaryWithin(ctx, artifactCandidates, xrayBlockedSummaryWaitWindow)
	if summaryErr != nil {
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray policy refresh could not read the latest artifact summary: %v", summaryErr))
	} else if summary != nil {
		resolvedName, resolvedPath := xraySummaryExportDetails(summary, client.artifactoryID)
		if resolvedName != "" {
			exportComponentNames = xrayExportComponentCandidates(append(exportComponentNames, resolvedName)...)
		}
		if resolvedPath != "" {
			resolvedArtifact.RepoPath = resolvedPath
			resolvedArtifact.ArtifactPath = resolvedPath
			if prefix := strings.Trim(strings.TrimSpace(client.artifactoryID), "/"); prefix != "" {
				resolvedArtifact.ArtifactPath = prefix + "/" + resolvedPath
			}
			if parts := strings.SplitN(resolvedPath, "/", 2); len(parts) == 2 {
				resolvedArtifact.Repository = parts[0]
				resolvedArtifact.Path = parts[1]
			}
		}
	}

	if resolvedArtifact.Repository == "" {
		resolvedArtifact = preferredXrayArtifactCandidate(artifactCandidates)
	}
	if resolvedArtifact.Repository == "" || resolvedArtifact.Path == "" {
		return nil, fmt.Errorf("failed to resolve xray artifact path for policy refresh")
	}

	targets := xrayPolicyRefreshTargets(resolvedArtifact, artifactCandidates)
	violations, violationsErr := client.getViolations(ctx, targets)
	if violationsErr != nil || violations == nil || len(violations.Violations) == 0 {
		lookupErr := violationsErr
		exportPaths := xrayPolicyRefreshExportPaths(resolvedArtifact, artifactCandidates)
		var exportErr error
		for _, componentName := range exportComponentNames {
			exportViolations, err := client.exportViolations(ctx, componentName, exportPaths...)
			if err != nil {
				exportErr = err
				continue
			}
			if exportViolations == nil || len(exportViolations.Violations) == 0 {
				continue
			}
			violations = exportViolations
			violationsErr = nil
			exportComponentName = componentName
			break
		}
		// Xray knows the artifact and both lookups answered without a match: the
		// violations are resolved, so stale policy data must not stay visible.
		resolved := lookupErr == nil && exportErr == nil && summaryErr == nil && summary != nil && len(summary.Artifacts) > 0
		if resolved && (violations == nil || len(violations.Violations) == 0) {
			violations = &xrayViolationsResponse{}
		} else if violations == nil || len(violations.Violations) == 0 {
			message := "Xray returned no policy violations for the resolved artifact; existing policy data was left unchanged"
			if lookupErr != nil && exportErr != nil {
				message = fmt.Sprintf("%s (violations lookup: %v; export lookup: %v)", message, lookupErr, exportErr)
			} else if lookupErr != nil {
				message = fmt.Sprintf("%s (violations lookup: %v)", message, lookupErr)
			} else if exportErr != nil {
				message = fmt.Sprintf("%s (export lookup: %v)", message, exportErr)
			}
			recordScanStepOutput(ctx, db, scan.ID, message+".")
			return nil, fmt.Errorf("%s", message)
		}
	}
	if violationsErr != nil {
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray policy refresh failed while reading policy violations: %v", violationsErr))
		return nil, violationsErr
	}

	if summaryErr == nil {
		if err := restoreXrayIssueIDs(ctx, db, scan.ID, summary); err != nil {
			return nil, err
		}
	}
	if err := clearXrayViolationContext(ctx, db, scan.ID); err != nil {
		return nil, err
	}
	if err := persistXrayViolationContext(ctx, db, scan, violations); err != nil {
		return nil, err
	}
	if err := persistXrayIgnoreRuleSnapshots(ctx, db, scan, client, exportComponentName, resolvedArtifact.RepoPath, resolvedArtifact.ArtifactPath); err != nil {
		log.Warnf("Failed to refresh Xray ignore-rule snapshots for scan %s: %v", scan.ID, err)
		recordScanStepOutput(ctx, db, scan.ID, describeNonFatalXrayIgnoreRuleSyncError(err))
	}
	if suppressedCount, err := effectivesuppressions.RecalculateSuppressedCount(ctx, db, scan); err != nil {
		log.Warnf("Failed to recalculate suppressed count after Xray policy refresh for scan %s: %v", scan.ID, err)
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Suppression count recalculation failed after Xray policy refresh: %v", err))
	} else {
		scan.SuppressedCount = suppressedCount
		if _, err := db.NewUpdate().Model(scan).Column("suppressed_count").Where("id = ?", scan.ID).Exec(ctx); err != nil {
			return nil, fmt.Errorf("failed to persist suppressed count after xray policy refresh: %w", err)
		}
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Suppression count recalculated after Xray policy refresh: %d findings suppressed.", suppressedCount))
	}

	count := 0
	if violations != nil {
		count = len(violations.Violations)
		if violations.Total > count {
			count = violations.Total
		}
	}
	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray policy refresh completed with %d current policy violation(s).", count))
	return &XrayPolicyRefreshResult{ViolationCount: count}, nil
}

func xrayExportComponentCandidates(values ...string) []string {
	results := make([]string, 0, len(values))
	seen := make(map[string]bool)
	for _, value := range values {
		value = strings.TrimSpace(value)
		value = strings.TrimPrefix(value, "docker://")
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		results = append(results, value)
	}
	return results
}

func xrayPolicyRefreshTargets(resolved xrayArtifactPathCandidate, candidates []xrayArtifactPathCandidate) []xrayViolationLookupTarget {
	results := make([]xrayViolationLookupTarget, 0, len(candidates)+1)
	seen := make(map[string]bool)
	add := func(candidate xrayArtifactPathCandidate) {
		repository := strings.TrimSpace(candidate.Repository)
		path := strings.TrimSpace(candidate.Path)
		key := repository + "\x00" + path
		if repository == "" || path == "" || seen[key] {
			return
		}
		seen[key] = true
		results = append(results, xrayViolationLookupTarget{Repository: repository, Path: path})
	}
	add(resolved)
	for _, candidate := range candidates {
		add(candidate)
	}
	return results
}

func xrayPolicyRefreshExportPaths(resolved xrayArtifactPathCandidate, candidates []xrayArtifactPathCandidate) []string {
	paths := []string{resolved.ArtifactPath, resolved.RepoPath}
	for _, candidate := range candidates {
		paths = append(paths, candidate.ArtifactPath, candidate.RepoPath)
	}
	return dedupeStrings(paths)
}

func EnsureScanImageDigest(ctx context.Context, db *bun.DB, scan *models.Scan) (string, error) {
	if scan == nil {
		return "", fmt.Errorf("scan is required")
	}

	if digest := strings.TrimSpace(scan.ImageDigest); digest != "" {
		return digest, nil
	}

	if scan.ScanProvider != models.ScanProviderArtifactoryXray {
		return "", nil
	}

	if scan.RegistryID == nil {
		return "", fmt.Errorf("xray scan %s is missing a registry selection", scan.ID)
	}

	registry := &models.Registry{}
	if err := db.NewSelect().Model(registry).Where("id = ?", *scan.RegistryID).Scan(ctx); err != nil {
		return "", fmt.Errorf("failed to load registry for xray digest resolution: %w", err)
	}

	client, err := newXrayClient(registry, nil, nil)
	if err != nil {
		return "", err
	}

	repoKey, artifactName, imageTag, err := xrayImageParts(scan.ImageName, scan.ImageTag, registry)
	if err != nil {
		return "", err
	}

	resolvedDigest, err := client.resolveImageDigest(ctx, repoKey+"/"+artifactName, imageTag, scan.Platform)
	if err != nil {
		return "", err
	}
	if resolvedDigest == "" {
		return "", nil
	}

	scan.ImageDigest = resolvedDigest
	if _, err := db.NewUpdate().Model(scan).
		Column("image_digest").
		Where("id = ?", scan.ID).
		Exec(ctx); err != nil {
		return "", fmt.Errorf("failed to persist image digest for scan %s: %w", scan.ID, err)
	}

	return resolvedDigest, nil
}

func (c *xrayClient) resolveImageDigest(ctx context.Context, imageRepoPath, reference, platform string) (string, error) {
	if strings.TrimSpace(reference) == "" {
		return "", fmt.Errorf("missing manifest reference for %s", imageRepoPath)
	}
	_, digest, err := c.resolveImageManifest(ctx, imageRepoPath, reference, platform)
	if err != nil {
		return "", err
	}
	return digest, nil
}

func newXrayClient(registry *models.Registry, db *bun.DB, registryID *uuid.UUID) (*xrayClient, error) {
	secret, err := decryptRegistrySecret(registry)
	if err != nil {
		return nil, err
	}

	baseURL := strings.TrimSpace(registry.XrayURL)
	if baseURL == "" {
		baseURL = strings.TrimSpace(registry.URL)
	}
	baseURL = strings.TrimRight(baseURL, "/")
	if baseURL == "" {
		return nil, fmt.Errorf("registry %s is missing an Xray base URL", registry.Name)
	}

	artifactoryID := strings.TrimSpace(registry.XrayArtifactoryID)
	if artifactoryID == "" {
		artifactoryID = "default"
	}

	return &xrayClient{
		baseURL:              baseURL,
		registryURL:          strings.TrimRight(strings.TrimSpace(registry.URL), "/"),
		artifactoryID:        artifactoryID,
		configuredRepository: strings.Trim(strings.TrimSpace(registry.XrayRepository), "/"),
		authType:             registry.AuthType,
		username:             registry.Username,
		secret:               secret,
		httpClient:           &http.Client{Timeout: xrayRequestTimeout},
		registryHTTPClient:   &http.Client{Timeout: registryRequestTimeout},
		db:                   db,
		registryID:           registryID,
	}, nil
}

func NewRegistryXrayTestClient(registry *models.Registry) (*RegistryXrayTestClient, error) {
	client, err := newXrayClient(registry, nil, nil)
	if err != nil {
		return nil, err
	}
	return &RegistryXrayTestClient{client: client}, nil
}

func (c *RegistryXrayTestClient) ValidateConfiguration(ctx context.Context) (string, error) {
	if err := c.client.ping(ctx); err != nil {
		return "", err
	}
	repositories, err := c.client.listDockerRepositories(ctx)
	if err != nil {
		return "", fmt.Errorf("Xray is reachable but Artifactory Docker repositories could not be listed: %w", err)
	}
	if len(repositories) == 0 {
		return "", fmt.Errorf("Xray is reachable but the credentials cannot see any Docker repositories in Artifactory")
	}
	if configured := c.client.configuredRepository; configured != "" {
		found := false
		for _, repository := range repositories {
			if strings.TrimSpace(repository.Key) == configured {
				found = true
				break
			}
		}
		if !found {
			return "", fmt.Errorf("Xray is reachable but configured Docker repository %q is not visible to these credentials", configured)
		}
		return fmt.Sprintf("Xray and Artifactory are reachable; Docker repository %s is visible", configured), nil
	}
	return fmt.Sprintf("Xray and Artifactory are reachable; %d Docker repositories are visible", len(repositories)), nil
}

func (c *RegistryXrayTestClient) ListDockerRepositories(ctx context.Context) ([]ArtifactoryRepository, error) {
	return c.client.listDockerRepositories(ctx)
}

func (c *xrayClient) ping(ctx context.Context) error {
	_, err := c.doJSON(ctx, http.MethodGet, "/xray/api/v1/system/ping", nil, nil, http.StatusOK)
	return err
}

func (c *xrayClient) listDockerRepositories(ctx context.Context) ([]ArtifactoryRepository, error) {
	type artifactoryRepositoryResponse struct {
		Key         string `json:"key"`
		PackageType string `json:"packageType"`
		Class       string `json:"rclass"`
		Description string `json:"description"`
	}

	var payload []artifactoryRepositoryResponse
	body, err := c.doRawJSON(ctx, http.MethodGet, "/artifactory/api/repositories?packageType=docker", nil, "application/json", http.StatusOK)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("failed to parse artifactory repositories: %w", err)
	}

	repositories := make([]ArtifactoryRepository, 0, len(payload))
	for _, entry := range payload {
		if !strings.EqualFold(strings.TrimSpace(entry.PackageType), "docker") {
			continue
		}
		key := strings.Trim(strings.TrimSpace(entry.Key), "/")
		if key == "" {
			continue
		}
		repositories = append(repositories, ArtifactoryRepository{
			Key:         key,
			PackageType: strings.TrimSpace(entry.PackageType),
			Class:       strings.TrimSpace(entry.Class),
			Description: strings.TrimSpace(entry.Description),
		})
	}

	return repositories, nil
}

func (c *xrayClient) scanArtifact(ctx context.Context, componentID string) error {
	_, err := c.doJSON(ctx, http.MethodPost, "/xray/api/v1/scanArtifact", map[string]string{
		"componentID": componentID,
	}, nil, http.StatusOK)
	return err
}

func (c *xrayClient) verifyImageDigest(ctx context.Context, repo, tag, platform, expected string) error {
	actual, err := c.resolveImageDigest(ctx, repo, tag, platform)
	if err != nil {
		return fmt.Errorf("verify Xray rescan image identity: %w", err)
	}
	if expected == "" || actual != expected {
		return fmt.Errorf("image tag changed during the Xray scan (expected %s, found %s); submit a new scan", expected, actual)
	}
	return nil
}

func (c *xrayClient) triggerFreshArtifactScan(ctx context.Context, componentID string) error {
	var lastErr error
	for attempt := 1; attempt <= 3; attempt++ {
		err := c.scanArtifact(ctx, componentID)
		if err == nil {
			return nil
		}
		var httpErr *xrayHTTPError
		if errors.As(err, &httpErr) && (httpErr.StatusCode == http.StatusUnauthorized || httpErr.StatusCode == http.StatusForbidden) {
			return fmt.Errorf("Xray Full mode requires credentials with Manage Xray Metadata to request a scan; scanArtifact was denied for %s: %w", componentID, err)
		}
		if errors.As(err, &httpErr) && httpErr.StatusCode == http.StatusConflict {
			return nil
		}
		if !isRetriableXrayScanArtifactError(err) {
			return fmt.Errorf("failed to request an Xray scan for %s: %w", componentID, err)
		}
		lastErr = err
		if attempt == 3 {
			break
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Duration(attempt) * 2 * time.Second):
		}
	}
	return fmt.Errorf("Xray did not accept the scan request for %s after retries: %w", componentID, lastErr)
}

func (c *xrayClient) artifactStatus(ctx context.Context, candidate xrayArtifactPathCandidate) (xrayArtifactScanStatus, error) {
	var response xrayArtifactStatusResponse
	_, err := c.doJSON(ctx, http.MethodPost, "/xray/api/v1/artifact/status", map[string]string{
		"repo": candidate.Repository,
		"path": candidate.Path,
	}, &response, http.StatusOK)
	if err != nil {
		return xrayArtifactScanStatus{}, err
	}
	status := xrayArtifactScanStatus{
		Status: strings.ToUpper(strings.TrimSpace(response.Overall.Status)),
		Error:  strings.TrimSpace(response.Overall.Error),
	}
	// For NOT_SCANNED, Xray fills `time` with the time of the request, which
	// says nothing about a scan; only keep timestamps for real scan states.
	if status.Status != "NOT_SCANNED" {
		if rawTime := firstNonEmpty(response.Overall.Time, response.Overall.UpdatedAt); rawTime != "" {
			if parsed, err := time.Parse(time.RFC3339, rawTime); err == nil {
				status.Time = &parsed
			}
		}
	}
	return status, nil
}

func (c *xrayClient) artifactSummary(ctx context.Context, artifactPath string) (*xraySummaryResponse, error) {
	var response xraySummaryResponse
	_, err := c.doJSON(ctx, http.MethodPost, "/xray/api/v2/summary/artifact", map[string][]string{
		"paths": {artifactPath},
	}, &response, http.StatusOK)
	if err != nil {
		return nil, err
	}
	return &response, nil
}

func (c *xrayClient) exportComponentCycloneDX(ctx context.Context, componentName string, candidatePaths ...string) (*TrivySBOMOutput, string, error) {
	trimmedPaths := xrayExportPathCandidates(c.artifactoryID, candidatePaths...)
	if len(trimmedPaths) == 0 {
		trimmedPaths = append(trimmedPaths, "")
	}

	var lastErr error
	for _, candidatePath := range trimmedPaths {
		body := xrayComponentExportRequest{
			PackageType:     "docker",
			ComponentName:   componentName,
			Path:            candidatePath,
			CycloneDX:       true,
			CycloneDXFormat: "json",
		}

		payload, err := c.doRawJSON(ctx, http.MethodPost, "/xray/api/v2/component/exportDetails", body, "application/zip", http.StatusOK)
		if err != nil {
			lastErr = err
			continue
		}

		sbom, err := parseXrayCycloneDXExport(payload)
		if err != nil {
			lastErr = err
			continue
		}
		// Use the same package names as the findings, so both can be linked.
		for i := range sbom.Components {
			packageType, _, _ := strings.Cut(strings.TrimPrefix(sbom.Components[i].PURL, "pkg:"), "/")
			sbom.Components[i].Name = trimXrayDistribution(packageType, sbom.Components[i].Name)
		}
		return sbom, candidatePath, nil
	}

	if lastErr == nil {
		lastErr = fmt.Errorf("xray component export did not return a CycloneDX SBOM")
	}
	return nil, "", lastErr
}

func (c *xrayClient) exportIgnoredViolationRules(ctx context.Context, componentName string, candidatePaths ...string) ([]xrayExportIgnoreRule, error) {
	trimmedPaths := xrayExportPathCandidates(c.artifactoryID, candidatePaths...)
	if len(trimmedPaths) == 0 {
		trimmedPaths = append(trimmedPaths, "")
	}

	var lastErr error
	for _, candidatePath := range trimmedPaths {
		payload, err := c.exportViolationDetails(ctx, componentName, candidatePath)
		if err != nil {
			lastErr = err
			continue
		}

		rules, err := parseXrayIgnoredViolationRulesFromExport(payload)
		if err != nil {
			lastErr = err
			continue
		}
		// A successful HTTP response with zero rules is valid (no ignored violations).
		// Return immediately so we don't fall through to try other paths and surface
		// a spurious error from a later candidate.
		return rules, nil
	}

	if lastErr != nil {
		return nil, lastErr
	}
	return nil, nil
}

func (c *xrayClient) exportViolations(ctx context.Context, componentName string, candidatePaths ...string) (*xrayViolationsResponse, error) {
	trimmedPaths := xrayExportPathCandidates(c.artifactoryID, candidatePaths...)
	if len(trimmedPaths) == 0 {
		trimmedPaths = append(trimmedPaths, "")
	}

	var lastErr error
	var answered *xrayViolationsResponse
	for _, candidatePath := range trimmedPaths {
		payload, err := c.exportViolationDetails(ctx, componentName, candidatePath)
		if err != nil {
			lastErr = err
			continue
		}

		violations, err := parseXrayViolationsExport(payload)
		if err != nil {
			lastErr = err
			continue
		}
		if violations != nil && len(violations.Violations) > 0 {
			return violations, nil
		}
		answered = &xrayViolationsResponse{}
	}

	// Xray only resolves one spelling of the path and answers 404 for the
	// others, so one readable empty report outweighs errors from the rest.
	if answered != nil {
		return answered, nil
	}

	if lastErr != nil {
		return nil, lastErr
	}
	return nil, nil
}

// exportViolationDetails requests the json_full violation export (including
// ignored violations) for one component path. Successful payloads are cached
// on the client, which lives for a single scan.
func (c *xrayClient) exportViolationDetails(ctx context.Context, componentName, candidatePath string) ([]byte, error) {
	key := componentName + "\x00" + candidatePath
	if payload, ok := c.violationExports[key]; ok {
		return payload, nil
	}
	body := xrayComponentExportRequest{
		PackageType:    "docker",
		ComponentName:  componentName,
		Path:           candidatePath,
		OutputFormat:   "json_full",
		Violations:     true,
		IncludeIgnored: true,
	}
	payload, err := c.doRawJSON(ctx, http.MethodPost, "/xray/api/v2/component/exportDetails", body, "application/json, application/zip", http.StatusOK)
	if err != nil {
		return nil, err
	}
	if c.violationExports == nil {
		c.violationExports = make(map[string][]byte)
	}
	c.violationExports[key] = payload
	return payload, nil
}

func xrayExportPathCandidates(artifactoryID string, candidatePaths ...string) []string {
	results := make([]string, 0, len(candidatePaths)*2)
	seen := make(map[string]bool)
	trimmedArtifactoryID := strings.Trim(strings.TrimSpace(artifactoryID), "/")

	add := func(path string) {
		path = strings.Trim(strings.TrimSpace(path), "/")
		if path == "" || seen[path] {
			return
		}
		seen[path] = true
		results = append(results, path)
	}

	for _, candidate := range candidatePaths {
		path := strings.Trim(strings.TrimSpace(candidate), "/")
		if path == "" {
			continue
		}

		add(path)
		if trimmedArtifactoryID != "" {
			prefix := trimmedArtifactoryID + "/"
			if strings.HasPrefix(path, prefix) {
				add(strings.TrimPrefix(path, prefix))
			} else {
				add(prefix + path)
			}
		}
	}

	return results
}

func (c *xrayClient) warmImageInArtifactory(ctx context.Context, imageRepoPath, tag, platform string) error {
	waitWindow := registryWarmupWaitWindow()
	ctx, cancel := context.WithTimeout(ctx, waitWindow)
	defer cancel()
	seenManifests := make(map[string]bool)
	seenBlobs := make(map[string]bool)
	for attempt := 1; ; attempt++ {
		err := c.warmManifestReference(ctx, imageRepoPath, tag, platform, seenManifests, seenBlobs)
		if ctx.Err() != nil {
			return fmt.Errorf("Artifactory cache warm-up deadline/cancellation after %d attempt(s), %d blobs completed: %w", attempt, len(seenBlobs), ctx.Err())
		}
		if err == nil {
			return nil
		}
		if !isRetriableRegistryWarmupError(err) {
			return err
		}
		c.reportProgress(fmt.Sprintf("Artifactory warm-up retry %d in %s; preserving %d completed blobs: %v", attempt, registryWarmupRetryInterval, len(seenBlobs), err))
		select {
		case <-ctx.Done():
			return fmt.Errorf("Artifactory cache warm-up stopped: %w", ctx.Err())
		case <-time.After(registryWarmupRetryInterval):
		}
	}
}

func (c *xrayClient) reportProgress(message string) {
	if c.progress != nil {
		c.progress(message)
	}
}

// retryRegistryPreparation keeps transient registry transport and gateway
// failures in the preparing_image stage. Manifest reads are idempotent, so the
// complete resolution can safely restart when Artifactory closes a connection
// while fetching an uncached manifest from its upstream registry.
func (c *xrayClient) retryRegistryPreparation(ctx context.Context, operation string, retryInterval time.Duration, operationFn func() error) error {
	for attempt := 1; ; attempt++ {
		err := operationFn()
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return fmt.Errorf("%s stopped after %d attempt(s): %w", operation, attempt, ctx.Err())
		}
		if !isRetriableRegistryRequestError(err) {
			return err
		}

		c.reportProgress(fmt.Sprintf("Preparing image retry %d in %s after a transient Artifactory registry error: %v", attempt, retryInterval, err))
		timer := time.NewTimer(retryInterval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return fmt.Errorf("%s stopped after %d attempt(s): %w", operation, attempt, ctx.Err())
		case <-timer.C:
		}
	}
}

func (c *xrayClient) warmManifestReference(ctx context.Context, imageRepoPath, reference, platform string, seenManifests, seenBlobs map[string]bool) error {
	if reference == "" {
		return fmt.Errorf("missing manifest reference for %s", imageRepoPath)
	}
	if seenManifests[reference] {
		return nil
	}

	manifest, mediaType, _, err := c.fetchRegistryManifest(ctx, imageRepoPath, reference)
	if err != nil {
		return err
	}

	if isRegistryManifestIndex(mediaType, manifest) {
		targets := selectManifestDescriptors(manifest.Manifests, platform)
		if len(targets) == 0 {
			return fmt.Errorf("registry manifest list for %s did not contain requested platform %q", reference, platform)
		}
		for _, target := range targets {
			if target.Digest == "" {
				continue
			}
			if err := c.warmManifestReference(ctx, imageRepoPath, target.Digest, "", seenManifests, seenBlobs); err != nil {
				return err
			}
		}
		seenManifests[reference] = true
		return nil
	}

	if err := c.warmBlob(ctx, imageRepoPath, manifest.Config.Digest, seenBlobs); err != nil {
		return err
	}
	for index, layer := range manifest.Layers {
		c.reportProgress(fmt.Sprintf("Warming layer %d/%d (%s); %d blobs already complete.", index+1, len(manifest.Layers), layer.Digest, len(seenBlobs)))
		if err := c.warmBlob(ctx, imageRepoPath, layer.Digest, seenBlobs); err != nil {
			return err
		}
	}

	seenManifests[reference] = true
	return nil
}

func (c *xrayClient) fetchRegistryManifest(ctx context.Context, imageRepoPath, reference string) (*registryManifest, string, string, error) {
	response, err := c.doRegistryRequest(ctx, http.MethodGet, registryManifestPath(imageRepoPath, reference), []string{
		"application/vnd.oci.image.index.v1+json",
		"application/vnd.docker.distribution.manifest.list.v2+json",
		"application/vnd.oci.image.manifest.v1+json",
		"application/vnd.docker.distribution.manifest.v2+json",
	})
	if err != nil {
		return nil, "", "", err
	}
	defer response.Body.Close()

	body, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, "", "", fmt.Errorf("failed to read registry manifest response: %w", err)
	}

	var manifest registryManifest
	if err := json.Unmarshal(body, &manifest); err != nil {
		return nil, "", "", fmt.Errorf("failed to decode registry manifest: %w", err)
	}

	contentType := normalizeRegistryContentType(response.Header.Get("Content-Type"))
	if manifest.MediaType == "" {
		manifest.MediaType = contentType
	}

	return &manifest, manifest.MediaType, strings.TrimSpace(response.Header.Get("Docker-Content-Digest")), nil
}

// resolveManifestFilename returns "list.manifest.json" when the given
// reference resolves to a manifest list (multi-arch image) and
// "manifest.json" for single-platform images. Errors fall back to
// "manifest.json" so callers are not blocked on a non-fatal probe.
func (c *xrayClient) resolveManifestFilename(ctx context.Context, imageRepoPath, reference string) string {
	manifest, mediaType, _, err := c.fetchRegistryManifest(ctx, imageRepoPath, reference)
	if err != nil {
		return "manifest.json"
	}
	if isRegistryManifestIndex(mediaType, manifest) {
		return "list.manifest.json"
	}
	return "manifest.json"
}

func (c *xrayClient) resolveImageManifest(ctx context.Context, imageRepoPath, reference, platform string) (*registryManifest, string, error) {
	manifest, mediaType, contentDigest, err := c.fetchRegistryManifest(ctx, imageRepoPath, reference)
	if err != nil {
		return nil, "", err
	}

	if isRegistryManifestIndex(mediaType, manifest) {
		targets := selectManifestDescriptors(manifest.Manifests, platform)
		if len(targets) == 0 {
			return nil, "", fmt.Errorf("registry manifest list for %s did not contain requested platform %q", reference, platform)
		}
		for _, target := range targets {
			if digest := strings.TrimSpace(target.Digest); digest != "" {
				return c.resolveImageManifest(ctx, imageRepoPath, digest, "")
			}
		}
		return nil, "", fmt.Errorf("registry manifest list for %s did not expose a child digest", reference)
	}

	if digest := strings.TrimSpace(contentDigest); digest != "" {
		return manifest, digest, nil
	}
	if strings.HasPrefix(reference, "sha256:") {
		return manifest, reference, nil
	}

	return nil, "", fmt.Errorf("registry manifest for %s did not expose a Docker-Content-Digest header", reference)
}

func (c *xrayClient) fetchRegistryBlob(ctx context.Context, imageRepoPath, digest string) ([]byte, error) {
	response, err := c.doRegistryRequest(ctx, http.MethodGet, registryBlobPath(imageRepoPath, digest), nil)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()

	body, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, fmt.Errorf("failed to read registry blob %s: %w", digest, err)
	}
	return body, nil
}

func (c *xrayClient) imageConfigMetadata(ctx context.Context, imageRepoPath, reference, platform string) (models.JSONObject, error) {
	manifest, _, err := c.resolveImageManifest(ctx, imageRepoPath, reference, platform)
	if err != nil {
		return nil, err
	}
	if manifest == nil || strings.TrimSpace(manifest.Config.Digest) == "" {
		return nil, fmt.Errorf("registry manifest did not expose an image config digest")
	}

	body, err := c.fetchRegistryBlob(ctx, imageRepoPath, strings.TrimSpace(manifest.Config.Digest))
	if err != nil {
		return nil, err
	}

	var payload models.JSONObject
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("failed to decode image config metadata: %w", err)
	}
	return payload, nil
}

func (c *xrayClient) warmBlob(ctx context.Context, imageRepoPath, digest string, seenBlobs map[string]bool) error {
	if digest == "" || seenBlobs[digest] {
		return nil
	}

	response, err := c.doRegistryRequest(ctx, http.MethodGet, registryBlobPath(imageRepoPath, digest), nil)
	if err != nil {
		return err
	}
	defer response.Body.Close()

	reader := &xrayBlobProgressReader{reader: response.Body, digest: digest, total: response.ContentLength, report: c.reportProgress, lastReport: time.Now()}
	if size, err := io.Copy(io.Discard, reader); err != nil {
		return fmt.Errorf("failed to read registry blob %s: %w", digest, err)
	} else {
		c.reportProgress(fmt.Sprintf("Cached blob %s (%d bytes).", digest, size))
	}
	seenBlobs[digest] = true
	return nil
}

type xrayBlobProgressReader struct {
	reader            io.Reader
	digest            string
	total, downloaded int64
	lastReport        time.Time
	report            func(string)
}

func (r *xrayBlobProgressReader) Read(buffer []byte) (int, error) {
	n, err := r.reader.Read(buffer)
	r.downloaded += int64(n)
	if n > 0 && time.Since(r.lastReport) >= 5*time.Second {
		message := fmt.Sprintf("Downloading blob %s: %d bytes received", r.digest, r.downloaded)
		if r.total > 0 {
			message += fmt.Sprintf(" of %d", r.total)
		}
		r.report(message + ".")
		r.lastReport = time.Now()
	}
	return n, err
}

func (c *xrayClient) pollArtifactSummary(ctx context.Context, candidates []xrayArtifactPathCandidate) (*xraySummaryResponse, xrayArtifactPathCandidate, error) {
	return c.pollArtifactSummaryWithin(ctx, candidates, xraySummaryWaitWindow())
}

// waitForArtifactStatus waits for an indexed artifact. When requireFresh is true,
// it additionally requires Xray to expose a completion newer than the baseline
// (or to pass through a pending state), preventing Full mode from importing a
// known stale result after a scanArtifact request.
func (c *xrayClient) waitForArtifactStatus(ctx context.Context, candidates []xrayArtifactPathCandidate, baseline *time.Time, requireFresh bool) (xrayArtifactScanStatus, xrayArtifactPathCandidate, error) {
	return c.waitForArtifactStatusUntil(ctx, candidates, baseline, requireFresh, true)
}

func (c *xrayClient) waitForArtifactStatusUntil(ctx context.Context, candidates []xrayArtifactPathCandidate, baseline *time.Time, requireFresh, requireDone bool) (xrayArtifactScanStatus, xrayArtifactPathCandidate, error) {
	ctx, cancel := context.WithTimeout(ctx, xraySummaryWaitWindow())
	defer cancel()

	candidates = dedupeXrayArtifactPathCandidates(candidates)
	if len(candidates) == 0 {
		return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("missing Xray artifact status path")
	}

	deadline := time.Now().Add(xraySummaryWaitWindow())
	missingWindow := c.missingArtifactWindow
	if missingWindow <= 0 {
		missingWindow = xrayMissingArtifactWindow
	}
	var missingSince time.Time
	indexRequested := false
	seenPending := make(map[string]bool)
	lastStatus := make(map[string]string)
	for attempt := 0; ; attempt++ {
		allMissing := true
		var notScanned *xrayArtifactPathCandidate
		var notScannedStatus xrayArtifactScanStatus
		for _, candidate := range candidates {
			status, err := c.artifactStatus(ctx, candidate)
			if err != nil {
				if isRetriableXrayRequestError(err) {
					allMissing = false
					continue
				}
				var httpErr *xrayHTTPError
				if errors.As(err, &httpErr) && (httpErr.StatusCode == http.StatusNotFound || httpErr.StatusCode == http.StatusBadRequest) {
					continue
				}
				return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("failed to read Xray artifact status for %s: %w", candidate.ArtifactPath, err)
			}
			allMissing = false
			if status.Status == "" {
				return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("Xray returned HTTP 200 without overall.status for %s", candidate.ArtifactPath)
			}
			lastStatus[candidate.ArtifactPath] = status.Status
			if c.observeStatus != nil {
				if err := c.observeStatus(candidate, status); err != nil {
					return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, err
				}
			}
			switch status.Status {
			case "NOT_SCANNED":
				// Another candidate may be the path Xray actually scans, so a
				// NOT_SCANNED answer only wins when no candidate has more.
				seenPending[candidate.ArtifactPath] = true
				if notScanned == nil {
					current := candidate
					notScanned = &current
					notScannedStatus = status
				}
			case "PENDING", "IN_PROGRESS", "SCANNING", "INDEXING":
				seenPending[candidate.ArtifactPath] = true
				if !requireDone {
					return status, candidate, nil
				}
			case "DONE", "PARTIAL":
				if !requireFresh || seenPending[candidate.ArtifactPath] || xrayCompletionIsFresh(status.Time, baseline, c.freshRequestedAt) {
					return status, candidate, nil
				}
				if c.baselineCompleted && c.freshRequestedAt != nil && time.Since(*c.freshRequestedAt) >= xrayExistingResultGrace {
					status.ExistingResult = true
					return status, candidate, nil
				}
			case "FAILED", "ERROR", "SCAN_FAILED":
				// Full mode can request another scan, so an earlier failure is only
				// a baseline. It counts again once Xray reports a newer attempt or
				// ignores the request.
				if !requireDone {
					return status, candidate, nil
				}
				if requireFresh && c.baselineFailed && !seenPending[candidate.ArtifactPath] &&
					!xrayCompletionIsFresh(status.Time, baseline, c.freshRequestedAt) &&
					c.freshRequestedAt != nil && time.Since(*c.freshRequestedAt) < xrayExistingResultGrace {
					continue
				}
				if status.Error != "" {
					return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("Xray reported %s for %s: %s", status.Status, candidate.ArtifactPath, status.Error)
				}
				return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("Xray reported %s for %s", status.Status, candidate.ArtifactPath)
			case "NOT_SUPPORTED":
				return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("Xray does not support scanning artifact %s", candidate.ArtifactPath)
			default:
				return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("Xray returned unsupported artifact status %q for %s", status.Status, candidate.ArtifactPath)
			}
		}

		if !requireDone && notScanned != nil {
			return notScannedStatus, *notScanned, nil
		}

		if allMissing {
			if missingSince.IsZero() {
				missingSince = time.Now()
			}
			if !indexRequested && c.indexComponentID != "" && time.Since(missingSince) >= xrayIndexRequestDelay {
				indexRequested = true
				if err := c.scanArtifact(ctx, c.indexComponentID); err != nil {
					c.reportProgress(fmt.Sprintf("Xray has not indexed the artifact yet; the on-demand index request for %s failed: %v", c.indexComponentID, err))
				} else {
					c.reportProgress(fmt.Sprintf("Xray has not indexed the artifact yet; requested on-demand indexing for %s.", c.indexComponentID))
					if providerWindow := xraySummaryWaitWindow(); providerWindow > missingWindow {
						missingWindow = providerWindow
					}
				}
			}
			if time.Since(missingSince) >= missingWindow {
				return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("Xray did not expose an artifact status within %s for %s; ensure the Artifactory repository is indexed by Xray and the image is available in its cache", missingWindow, joinXrayArtifactPaths(candidates))
			}
		} else {
			missingSince = time.Time{}
		}
		if time.Now().After(deadline) {
			if requireFresh {
				return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("timed out after %s waiting for Xray to finish the requested scan; last status: %s", xraySummaryWaitWindow(), describeXrayCandidateStatuses(candidates, lastStatus))
			}
			return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("timed out after %s waiting for Xray artifact status for %s", xraySummaryWaitWindow(), joinXrayArtifactPaths(candidates))
		}
		select {
		case <-ctx.Done():
			if requireFresh {
				return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("Xray did not finish the requested scan in time (last status: %s): %w", describeXrayCandidateStatuses(candidates, lastStatus), ctx.Err())
			}
			return xrayArtifactScanStatus{}, xrayArtifactPathCandidate{}, fmt.Errorf("waiting for Xray artifact status: %w", ctx.Err())
		case <-time.After(xrayPollDelay(attempt)):
		}
	}
}

// xrayPollDelay spaces provider polls out the longer a wait lasts: every 10s
// for the first minute, then 20s and 30s, and at most 60s. Large batches
// otherwise keep dozens of scans polling Xray every 10s for up to the
// provider timeout.
func xrayPollDelay(attempt int) time.Duration {
	switch {
	case attempt < 6:
		return xraySummaryPollInterval
	case attempt < 12:
		return 2 * xraySummaryPollInterval
	case attempt < 18:
		return 3 * xraySummaryPollInterval
	default:
		return 6 * xraySummaryPollInterval
	}
}

// describeXrayCandidateStatuses lists each polled path with the last status
// Xray reported, e.g. "repo/a (NOT_SCANNED), repo-cache/a (IN_PROGRESS)".
func describeXrayCandidateStatuses(candidates []xrayArtifactPathCandidate, lastStatus map[string]string) string {
	parts := make([]string, 0, len(candidates))
	for _, candidate := range candidates {
		status := lastStatus[candidate.ArtifactPath]
		if status == "" {
			status = "not found"
		}
		parts = append(parts, fmt.Sprintf("%s (%s)", candidate.ArtifactPath, status))
	}
	return strings.Join(parts, ", ")
}

func isFailedXrayStatus(status string) bool {
	return status == "FAILED" || status == "ERROR" || status == "SCAN_FAILED"
}

func xrayCompletionIsFresh(completed, baseline, requestedAt *time.Time) bool {
	if completed == nil {
		return false
	}
	if baseline != nil {
		return completed.After(*baseline)
	}
	return requestedAt != nil && !completed.Before(*requestedAt)
}

func completedXrayExternalStatus(providerStatus string) string {
	if strings.EqualFold(strings.TrimSpace(providerStatus), "PARTIAL") {
		return "completed_partial"
	}
	return "completed"
}

func (c *xrayClient) pollArtifactSummaryWithin(ctx context.Context, candidates []xrayArtifactPathCandidate, waitWindow time.Duration) (*xraySummaryResponse, xrayArtifactPathCandidate, error) {
	ctx, cancel := context.WithTimeout(ctx, waitWindow)
	defer cancel()
	candidates = dedupeXrayArtifactPathCandidates(candidates)
	if len(candidates) == 0 {
		return nil, xrayArtifactPathCandidate{}, fmt.Errorf("missing xray artifact summary path")
	}

	deadline := time.Now().Add(waitWindow)
	missingWindow := c.missingArtifactWindow
	if missingWindow <= 0 {
		missingWindow = xrayMissingArtifactWindow
	}
	var missingArtifactSince time.Time
	var missingDetails []string
	for attempt := 0; ; attempt++ {
		allCandidatesMissing := true
		var availableSummary *xraySummaryResponse
		var availableCandidate xrayArtifactPathCandidate
		missingDetails = missingDetails[:0]
		for _, candidate := range candidates {
			summary, err := c.artifactSummary(ctx, candidate.ArtifactPath)
			if err == nil {
				if hasMissingXraySummaryError(summary) {
					missingDetails = append(missingDetails, fmt.Sprintf("%s: %s", candidate.ArtifactPath, formatXraySummaryErrors(summary.Errors)))
					continue
				}
				allCandidatesMissing = false
				if len(summary.Artifacts) > 0 {
					if xraySummaryIssueCount(summary) > 0 {
						return summary, candidate, nil
					}
					if availableSummary == nil {
						availableSummary = summary
						availableCandidate = candidate
					}
				}
				continue
			}

			if isRetriableXrayRequestError(err) {
				allCandidatesMissing = false
				continue
			}

			var httpErr *xrayHTTPError
			if !errors.As(err, &httpErr) || (httpErr.StatusCode != http.StatusNotFound && httpErr.StatusCode != http.StatusBadRequest) {
				return nil, xrayArtifactPathCandidate{}, err
			}

			detail := strings.TrimSpace(httpErr.Body)
			if detail == "" {
				detail = fmt.Sprintf("HTTP %d", httpErr.StatusCode)
			}
			missingDetails = append(missingDetails, fmt.Sprintf("%s: %s", candidate.ArtifactPath, detail))
		}

		if allCandidatesMissing {
			if missingArtifactSince.IsZero() {
				missingArtifactSince = time.Now()
			}
			if time.Since(missingArtifactSince) >= missingWindow {
				return nil, xrayArtifactPathCandidate{}, fmt.Errorf("xray did not expose artifact summary for any candidate path within %s; the image may not exist in Artifactory/Xray yet (%s)", missingWindow, strings.Join(missingDetails, "; "))
			}
		} else {
			missingArtifactSince = time.Time{}
			if availableSummary != nil {
				return availableSummary, availableCandidate, nil
			}
		}

		if time.Now().After(deadline) {
			return nil, xrayArtifactPathCandidate{}, fmt.Errorf("timed out after %s waiting for xray results for %s", waitWindow, joinXrayArtifactPaths(candidates))
		}

		select {
		case <-ctx.Done():
			return nil, xrayArtifactPathCandidate{}, fmt.Errorf("waiting for Xray artifact summary: %w", ctx.Err())
		case <-time.After(xrayPollDelay(attempt)):
		}
	}
}

func xraySummaryIssueCount(summary *xraySummaryResponse) int {
	if summary == nil {
		return 0
	}

	total := 0
	for _, artifact := range summary.Artifacts {
		total += len(artifact.Issues)
	}
	return total
}

func (c *xrayClient) bestEffortBlockedArtifactSummary(ctx context.Context, targets []xrayViolationLookupTarget) (*xraySummaryResponse, string, error) {
	artifactPaths := blockedArtifactSummaryPaths(c.artifactoryID, targets)
	if len(artifactPaths) == 0 {
		return nil, "", nil
	}

	deadline := time.Now().Add(xrayBlockedSummaryWaitWindow)
	for {
		for _, artifactPath := range artifactPaths {
			summary, err := c.artifactSummary(ctx, artifactPath)
			if err == nil {
				if hasMissingXraySummaryError(summary) || len(summary.Artifacts) == 0 {
					continue
				}
				return summary, artifactPath, nil
			}

			if isRetriableXrayRequestError(err) {
				continue
			}

			var httpErr *xrayHTTPError
			if errors.As(err, &httpErr) && (httpErr.StatusCode == http.StatusNotFound || httpErr.StatusCode == http.StatusBadRequest) {
				continue
			}

			return nil, "", err
		}

		if time.Now().After(deadline) {
			return nil, "", nil
		}

		select {
		case <-ctx.Done():
			return nil, "", ctx.Err()
		case <-time.After(xraySummaryPollInterval):
		}
	}
}

func (c *xrayClient) bestEffortTriggerBlockedArtifactScan(ctx context.Context, mode, componentID string) {
	if mode != models.XrayModeFull || componentID == "" {
		return
	}
	if err := c.scanArtifact(ctx, componentID); err != nil && !isRetriableXrayScanArtifactError(err) {
		log.Warnf("Failed to trigger Xray scanArtifact for blocked component %s: %v", componentID, err)
	}
}

func (c *xrayClient) doJSON(ctx context.Context, method, path string, body any, out any, allowedStatus ...int) ([]byte, error) {
	payload, err := c.doRawJSON(ctx, method, path, body, "application/json", allowedStatus...)
	if err != nil {
		return nil, err
	}
	if out != nil && len(payload) > 0 {
		if err := json.Unmarshal(payload, out); err != nil {
			return nil, fmt.Errorf("failed to decode xray response: %w", err)
		}
	}
	return payload, nil
}

func (c *xrayClient) doRawJSON(ctx context.Context, method, path string, body any, accept string, allowedStatus ...int) ([]byte, error) {
	var requestBody io.Reader
	var requestPayload []byte
	if body != nil {
		payload, err := json.Marshal(body)
		if err != nil {
			return nil, fmt.Errorf("failed to marshal xray request: %w", err)
		}
		requestPayload = payload
		requestBody = bytes.NewReader(requestPayload)
	}

	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, requestBody)
	if err != nil {
		return nil, fmt.Errorf("failed to build xray request: %w", err)
	}
	if strings.TrimSpace(accept) == "" {
		accept = "application/json"
	}
	req.Header.Set("Accept", accept)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	applyXrayAuth(req, c.authType, c.username, c.secret)

	start := time.Now()
	resp, err := c.httpClient.Do(req)
	elapsed := time.Since(start)
	requestHeaders := sanitizeXrayHeaders(req.Header)
	requestBodyLog := truncateForXrayLog(string(requestPayload))
	if err != nil {
		c.logXRayRequest(
			ctx,
			method,
			path,
			req.URL.String(),
			0,
			elapsed,
			err,
			requestHeaders,
			requestBodyLog,
			nil,
			"",
		)
		return nil, fmt.Errorf("xray request failed: %w", err)
	}
	defer resp.Body.Close()

	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("failed to read xray response: %w", err)
	}
	responseHeaders := sanitizeXrayHeaders(resp.Header)
	responseBodyLog := xrayResponseBodyForLog(responseBody, resp.Header.Get("Content-Type"))

	for _, allowed := range allowedStatus {
		if resp.StatusCode == allowed {
			c.logXRayRequest(
				ctx,
				method,
				path,
				req.URL.String(),
				resp.StatusCode,
				elapsed,
				nil,
				requestHeaders,
				requestBodyLog,
				responseHeaders,
				responseBodyLog,
			)
			return responseBody, nil
		}
	}

	httpErr := &xrayHTTPError{StatusCode: resp.StatusCode, Body: strings.TrimSpace(string(responseBody))}
	c.logXRayRequest(
		ctx,
		method,
		path,
		req.URL.String(),
		resp.StatusCode,
		elapsed,
		httpErr,
		requestHeaders,
		requestBodyLog,
		responseHeaders,
		responseBodyLog,
	)
	return nil, httpErr
}

// logXRayRequest persists a single xRay HTTP call to xray_request_logs. It is
// always fire-and-forget so it never blocks or fails the caller.
func (c *xrayClient) logXRayRequest(
	ctx context.Context,
	method,
	endpoint,
	requestURL string,
	statusCode int,
	duration time.Duration,
	callErr error,
	requestHeaders models.JSONObject,
	requestBody string,
	responseHeaders models.JSONObject,
	responseBody string,
) {
	if c.db == nil {
		return
	}

	durationMs := int(duration.Milliseconds())

	scanID := xrayScanIDFromContext(ctx)
	registryID := xrayRegistryIDFromContext(ctx)
	if registryID == nil {
		registryID = c.registryID
	}

	var errMsg *string
	if callErr != nil {
		s := callErr.Error()
		errMsg = &s
		if statusCode == 0 {
			statusCode = -1 // network error sentinel
		}
	}

	entry := &models.XRayRequestLog{
		ScanID:          scanID,
		RegistryID:      registryID,
		Method:          method,
		Endpoint:        endpoint,
		RequestURL:      requestURL,
		StatusCode:      statusCode,
		DurationMs:      durationMs,
		Error:           errMsg,
		RequestHeaders:  requestHeaders,
		RequestBody:     requestBody,
		ResponseHeaders: responseHeaders,
		ResponseBody:    responseBody,
	}

	db := c.db
	select {
	case xrayRequestLogSlots <- struct{}{}:
	default:
		log.Debug("xray_log: dropping request log because the bounded writer queue is full")
		return
	}
	go func() {
		defer func() { <-xrayRequestLogSlots }()
		logCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := db.NewInsert().Model(entry).Exec(logCtx); err != nil {
			log.Debugf("xray_log: failed to record xray request: %v", err)
		}
	}()
}

func sanitizeXrayHeaders(headers http.Header) models.JSONObject {
	if len(headers) == 0 {
		return models.JSONObject{}
	}

	result := make(models.JSONObject, len(headers))
	for key, values := range headers {
		if len(values) == 0 {
			continue
		}
		lowerKey := strings.ToLower(strings.TrimSpace(key))
		if lowerKey == "authorization" || lowerKey == "x-jfrog-art-api" || lowerKey == "cookie" {
			result[key] = "[REDACTED]"
			continue
		}
		result[key] = strings.Join(values, ", ")
	}

	return result
}

func truncateForXrayLog(raw string) string {
	raw = strings.ToValidUTF8(raw, "�")
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if xrayRequestLogBodyLimit <= 0 {
		return raw
	}
	if len(raw) <= xrayRequestLogBodyLimit {
		return raw
	}
	return strings.ToValidUTF8(raw[:xrayRequestLogBodyLimit], "�") + "\n...[truncated]"
}

func xrayResponseBodyForLog(body []byte, contentType string) string {
	normalizedType := strings.ToLower(strings.TrimSpace(strings.SplitN(contentType, ";", 2)[0]))
	if normalizedType == "application/zip" || normalizedType == "application/octet-stream" || !utf8.Valid(body) {
		digest := sha256.Sum256(body)
		return fmt.Sprintf("[binary response omitted: content-type=%s, bytes=%d, sha256=%x]", firstNonEmpty(normalizedType, "unknown"), len(body), digest)
	}
	return truncateForXrayLog(string(body))
}

func (c *xrayClient) doRegistryRequest(ctx context.Context, method, path string, accept []string) (*http.Response, error) {
	if c.registryURL == "" {
		return nil, fmt.Errorf("registry URL is not configured")
	}

	req, err := http.NewRequestWithContext(ctx, method, c.registryURL+path, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to build registry request: %w", err)
	}
	if len(accept) > 0 {
		req.Header.Set("Accept", strings.Join(accept, ", "))
	}
	applyXrayAuth(req, c.authType, c.username, c.secret)

	client := c.registryHTTPClient
	if client == nil {
		client = c.httpClient
	}
	if client == nil {
		client = &http.Client{Timeout: registryRequestTimeout}
	}

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("registry request failed: %w", err)
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return resp, nil
	}

	body, readErr := io.ReadAll(io.LimitReader(resp.Body, 4096))
	resp.Body.Close()
	if readErr != nil {
		return nil, fmt.Errorf("failed to read registry error response: %w", readErr)
	}

	return nil, &registryHTTPError{StatusCode: resp.StatusCode, Body: strings.TrimSpace(string(body))}
}

func (c *xrayClient) getViolations(ctx context.Context, targets []xrayViolationLookupTarget) (*xrayViolationsResponse, error) {
	artifactFilters := make([]xrayArtifactResourceFilter, 0, len(targets))
	for _, target := range targets {
		if strings.TrimSpace(target.Repository) == "" || strings.TrimSpace(target.Path) == "" {
			continue
		}
		artifactFilters = append(artifactFilters, xrayArtifactResourceFilter{
			Repository: qualifyXrayViolationRepository(c.artifactoryID, target.Repository),
			Path:       strings.TrimSpace(target.Path),
		})
	}
	if len(artifactFilters) == 0 {
		return nil, fmt.Errorf("missing xray violations lookup target")
	}

	const pageSize = 100
	const maxPages = 500
	result := &xrayViolationsResponse{}
	seen := make(map[string]bool)
	total, received := 0, 0
	// Xray's pagination offset is a 1-based page number, not a row offset.
	for page := 1; page <= maxPages; page++ {
		request := xrayViolationsRequest{
			Filters: &xrayViolationsFilters{
				IncludeDetails: true,
				Resources:      xrayViolationResourceFilters{Artifacts: artifactFilters},
			},
			Pagination: &xrayViolationsPagination{Limit: pageSize, Offset: page, OrderBy: "created", Direction: "desc"},
		}

		var response struct {
			Total      int                 `json:"total_violations"`
			Violations []models.JSONObject `json:"violations"`
		}
		if _, err := c.doJSON(ctx, http.MethodPost, "/xray/api/v1/violations", request, &response, http.StatusOK); err != nil {
			return nil, err
		}
		total = max(total, response.Total)
		received += len(response.Violations)
		newRows := false
		for _, object := range response.Violations {
			record := xrayViolationRecordFromObject(object)
			key := xrayViolationRecordKey(record)
			if seen[key] {
				continue
			}
			seen[key] = true
			newRows = true
			if !xrayViolationObjectIgnored(object) {
				result.Violations = append(result.Violations, record)
			}
		}
		if len(response.Violations) < pageSize || !newRows || (total > 0 && received >= total) {
			break
		}
	}
	result.Total = len(result.Violations)
	return result, nil
}

func qualifyXrayViolationRepository(artifactoryID, repository string) string {
	repository = strings.Trim(strings.TrimSpace(repository), "/")
	artifactoryID = strings.Trim(strings.TrimSpace(artifactoryID), "/")
	if repository == "" || artifactoryID == "" || strings.HasPrefix(repository, artifactoryID+"/") {
		return repository
	}
	return artifactoryID + "/" + repository
}

func (c *xrayClient) getIgnoreRules(ctx context.Context, vulnerabilityID string, artifactPaths []string, artifactName, artifactVersion string) ([]xrayIgnoreRule, error) {
	filterKey, filterValue, ok := xrayIgnoreRuleVulnerabilityFilter(vulnerabilityID)
	if !ok {
		return nil, nil
	}

	candidatePaths := make([]string, 0, len(artifactPaths))
	seenPaths := make(map[string]bool)
	for _, artifactPath := range artifactPaths {
		trimmed := strings.TrimSpace(artifactPath)
		if trimmed == "" || seenPaths[trimmed] {
			continue
		}
		seenPaths[trimmed] = true
		candidatePaths = append(candidatePaths, trimmed)
	}
	if len(candidatePaths) == 0 {
		candidatePaths = append(candidatePaths, "")
	}

	const pageSize = 100
	for _, artifactPath := range candidatePaths {
		var results []xrayIgnoreRule
		seen := make(map[string]bool)
		for pageNumber := 1; ; pageNumber++ {
			params := url.Values{}
			params.Set(filterKey, filterValue)
			if artifactPath != "" {
				params.Set("artifact_path", artifactPath)
			}
			if trimmedName := strings.TrimSpace(artifactName); trimmedName != "" {
				params.Set("artifact_name", trimmedName)
			}
			if trimmedVersion := strings.TrimPrefix(strings.TrimSpace(artifactVersion), ":"); trimmedVersion != "" {
				params.Set("artifact_version", trimmedVersion)
			}
			params.Set("page_num", strconv.Itoa(pageNumber))
			params.Set("num_of_rows", strconv.Itoa(pageSize))
			params.Set("order_by", "created")
			params.Set("direction", "desc")

			endpoint := "/xray/api/v1/ignore_rules?" + params.Encode()
			var raw any
			if _, err := c.doJSON(ctx, http.MethodGet, endpoint, nil, &raw, http.StatusOK); err != nil {
				return nil, err
			}

			page := extractXrayIgnoreRules(raw)
			before := len(results)
			for _, rule := range page {
				encoded, _ := json.Marshal(rule.Raw)
				key := firstNonEmpty(rule.RuleID, string(encoded))
				if key == "" || seen[key] {
					continue
				}
				seen[key] = true
				results = append(results, rule)
			}
			if len(page) < pageSize || len(results) == before {
				break
			}
		}
		if len(results) > 0 {
			return results, nil
		}
	}

	return nil, nil
}

func xrayIgnoreRuleVulnerabilityFilter(vulnerabilityID string) (string, string, bool) {
	trimmed := strings.TrimSpace(vulnerabilityID)
	if trimmed == "" {
		return "", "", false
	}

	upper := strings.ToUpper(trimmed)
	if strings.HasPrefix(upper, "CVE-") {
		return "cve", trimmed, true
	}
	if strings.HasPrefix(upper, "XRAY-") {
		return "vulnerability", trimmed, true
	}

	return "", "", false
}

func persistXrayIgnoreRuleSnapshots(ctx context.Context, db *bun.DB, scan *models.Scan, client *xrayClient, exportComponentName string, artifactPaths ...string) error {
	if scan == nil || client == nil {
		return nil
	}

	var findingIDs []struct {
		VulnID      string `bun:"vuln_id"`
		XrayIssueID string `bun:"xray_issue_id"`
	}
	if err := db.NewSelect().Model((*models.Vulnerability)(nil)).
		ColumnExpr("DISTINCT vuln_id, xray_issue_id").
		Where("scan_id = ?", scan.ID).
		Scan(ctx, &findingIDs); err != nil {
		return fmt.Errorf("failed to load vulnerabilities for xray suppression snapshot: %w", err)
	}
	type findingVulnIDs struct {
		VulnID   string
		IssueIDs []string
	}
	rows := make([]findingVulnIDs, 0, len(findingIDs))
	rowIndex := make(map[string]int, len(findingIDs))
	for _, finding := range findingIDs {
		vulnID := strings.TrimSpace(finding.VulnID)
		if vulnID == "" {
			continue
		}
		index, ok := rowIndex[vulnID]
		if !ok {
			index = len(rows)
			rowIndex[vulnID] = index
			rows = append(rows, findingVulnIDs{VulnID: vulnID})
		}
		if issueID := strings.TrimSpace(finding.XrayIssueID); issueID != "" && !strings.EqualFold(issueID, vulnID) {
			rows[index].IssueIDs = append(rows[index].IssueIDs, issueID)
		}
	}

	artifactName := lastPathSegment(scan.ImageName)
	artifactVersion := strings.TrimPrefix(scan.ImageTag, ":")
	if strings.TrimSpace(exportComponentName) == "" {
		exportComponentName = xrayExportComponentName(scan.ImageName, scan.ImageTag, scan.ImageDigest)
	}
	results := make([]models.XraySuppression, 0, len(rows))
	seenSuppressions := make(map[string]bool)
	successfulLookups := 0
	lookupErrors := 0
	var firstLookupErr error
	var exportFallback map[string][]xrayIgnoreRule
	useExportFallback := false
	now := time.Now()

	// List the ignore rules once and evaluate their scope locally. This covers
	// global and repository-wide rules that per-artifact filters miss, and
	// replaces one lookup per vulnerability. Unknown rule formats or listing
	// errors fall back to the per-vulnerability lookup below.
	var listedRules map[string][]xrayIgnoreRule
	if listed, listErr := client.listIgnoreRules(ctx); listErr != nil {
		log.Debugf("Xray ignore-rule listing for scan %s unavailable, using per-vulnerability lookups: %v", scan.ID, listErr)
	} else {
		vulnIDs := make(map[string][]string, len(rows))
		for _, row := range rows {
			vulnIDs[row.VulnID] = row.IssueIDs
		}
		image := xrayIgnoreRuleImage{Name: scan.ImageName, Tag: artifactVersion, Digest: scan.ImageDigest, ArtifactPaths: artifactPaths}
		if matched, ok := matchXrayIgnoreRules(listed, vulnIDs, image, now); ok {
			listedRules = matched
			recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Evaluated %d Xray ignore rules against this image in one lookup.", len(listed)))
		}
	}

	for _, row := range rows {
		vulnID := row.VulnID

		rules := []xrayIgnoreRule(nil)
		if listedRules != nil {
			rules = listedRules[vulnID]
			successfulLookups += 1
		} else if useExportFallback {
			if fallbackRules, ok := exportFallback[vulnID]; ok {
				rules = fallbackRules
				successfulLookups += 1
			} else {
				continue
			}
		} else {
			lookupRules, err := client.getIgnoreRules(ctx, vulnID, artifactPaths, artifactName, artifactVersion)
			if err != nil {
				if shouldTreatIgnoreRuleLookupAsUnavailable(err) {
					if exportFallback == nil {
						exportRules, exportErr := client.exportIgnoredViolationRules(ctx, exportComponentName, artifactPaths...)
						if exportErr != nil {
							recordScanStepOutput(ctx, db, scan.ID, describeNonFatalXrayIgnoreRuleSyncError(err))
							recordScanStepOutput(ctx, db, scan.ID, describeNonFatalXrayExportIgnoreRuleFallbackError(exportErr))
							return nil
						}
						exportFallback = map[string][]xrayIgnoreRule{}
						for _, exportRule := range exportRules {
							if strings.TrimSpace(exportRule.VulnID) == "" {
								continue
							}
							exportFallback[exportRule.VulnID] = append(exportFallback[exportRule.VulnID], exportRule.Rule)
						}
						if len(exportFallback) > 0 {
							recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray ignore-rule API is unavailable; resolved %d suppressions from Export Component Details.", len(exportFallback)))
						}
					}
					useExportFallback = true
					if fallbackRules, ok := exportFallback[vulnID]; ok {
						rules = fallbackRules
						successfulLookups += 1
					} else {
						continue
					}
				} else {
					lookupErrors += 1
					if firstLookupErr == nil {
						firstLookupErr = err
					}
					if successfulLookups == 0 && lookupErrors >= 5 {
						return fmt.Errorf("aborted xray ignore-rule sync after %d lookup failures: %w", lookupErrors, firstLookupErr)
					}
					continue
				}
			} else {
				rules = lookupRules
				successfulLookups += 1
			}
		}

		if len(rules) == 0 {
			continue
		}

		for _, rule := range rules {
			ruleID := strings.TrimSpace(rule.RuleID)
			if ruleID == "" {
				ruleID = fallbackXrayIgnoreRuleID(vulnID, rule.PolicyName, rule.WatchName)
			}
			scope := parseXrayIgnoreRuleScope(rule.Raw)
			components := rule.Components
			if len(components) == 0 {
				components = scope.Components
			}
			if components == nil {
				components = []string{}
			}
			policyName := strings.TrimSpace(rule.PolicyName)
			if policyName == "" {
				policyName = strings.Join(scope.Policies, ", ")
			}
			// One snapshot per watch keeps watch-level ignore evidence usable
			// for blocked-policy explanations.
			watchNames := rule.WatchNames
			if len(watchNames) == 0 {
				watchNames = scope.Watches
			}
			if watch := strings.TrimSpace(rule.WatchName); watch != "" || len(watchNames) == 0 {
				watchNames = []string{watch}
			}
			for _, watchName := range watchNames {
				suppressionKey := vulnID + "\x00" + ruleID + "\x00" + watchName
				if seenSuppressions[suppressionKey] {
					continue
				}
				seenSuppressions[suppressionKey] = true

				results = append(results, models.XraySuppression{
					ScanID:        scan.ID,
					ImageDigest:   scan.ImageDigest,
					VulnID:        vulnID,
					RuleID:        ruleID,
					PolicyName:    policyName,
					WatchName:     strings.TrimSpace(watchName),
					Justification: strings.TrimSpace(rule.Justification),
					ArtifactPath:  firstNonEmpty(artifactPaths...),
					Components:    components,
					ExpiresAt:     rule.ExpiresAt,
					Raw:           rule.Raw,
					CreatedAt:     now,
					UpdatedAt:     now,
				})
			}
		}
	}

	if successfulLookups == 0 && lookupErrors > 0 {
		return fmt.Errorf("failed to fetch xray ignore rules after %d lookup errors: %w", lookupErrors, firstLookupErr)
	}

	if _, err := db.NewDelete().Model((*models.XraySuppression)(nil)).Where("scan_id = ?", scan.ID).Exec(ctx); err != nil {
		return fmt.Errorf("failed to clear xray suppression snapshots: %w", err)
	}

	if len(results) == 0 {
		return nil
	}

	if _, err := db.NewInsert().Model(&results).Exec(ctx); err != nil {
		return fmt.Errorf("failed to persist xray suppression snapshots: %w", err)
	}

	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Resolved %d Xray ignore-rule suppressions.", len(results)))
	return nil
}

func shouldTreatIgnoreRuleLookupAsUnavailable(err error) bool {
	var httpErr *xrayHTTPError
	if !errors.As(err, &httpErr) {
		return false
	}

	switch httpErr.StatusCode {
	case http.StatusBadRequest, http.StatusUnauthorized, http.StatusForbidden, http.StatusNotFound, http.StatusMethodNotAllowed:
		return true
	default:
		return false
	}
}

func describeNonFatalXrayIgnoreRuleSyncError(err error) string {
	var httpErr *xrayHTTPError
	if errors.As(err, &httpErr) {
		switch httpErr.StatusCode {
		case http.StatusBadRequest:
			return "Xray returned vulnerability results, but its optional ignore-rule lookup rejected the query parameters. Ignore-rule suppressions were skipped for this scan."
		case http.StatusUnauthorized, http.StatusForbidden:
			return "Xray returned vulnerability results, but the configured credentials do not have permission to read ignore rules. Ignore-rule suppressions were skipped for this scan."
		case http.StatusNotFound, http.StatusMethodNotAllowed:
			return "Xray returned vulnerability results, but this instance does not expose the ignore-rule lookup API. Ignore-rule suppressions were skipped for this scan."
		}
	}

	return fmt.Sprintf("Xray returned vulnerability results, but the optional ignore-rule lookup did not complete: %v", err)
}

func describeNonFatalXrayExportIgnoreRuleFallbackError(err error) string {
	var httpErr *xrayHTTPError
	if errors.As(err, &httpErr) {
		body := strings.ToLower(strings.TrimSpace(httpErr.Body))
		switch httpErr.StatusCode {
		case http.StatusBadRequest:
			if strings.Contains(body, "one parameter or more are missing") || strings.Contains(body, "non of the export options were selected") {
				return "Xray export fallback ran, but the endpoint rejected the report parameters. Ignore-rule suppressions were skipped for this scan."
			}
		case http.StatusUnauthorized, http.StatusForbidden:
			return "Xray export fallback ran, but the configured credentials do not have permission to export violation details. Ignore-rule suppressions were skipped for this scan."
		case http.StatusNotFound:
			return "Xray export fallback ran, but no export details were found for this artifact path. Ignore-rule suppressions were skipped for this scan."
		case http.StatusMethodNotAllowed:
			return "Xray export fallback ran, but this instance does not expose export details for violation reports. Ignore-rule suppressions were skipped for this scan."
		}
	}

	return fmt.Sprintf("Xray export fallback could not derive ignore-rule suppressions: %v", err)
}

func parseXrayIgnoredViolationRulesFromExport(payload []byte) ([]xrayExportIgnoreRule, error) {
	reader, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err == nil {
		results := make([]xrayExportIgnoreRule, 0)
		seen := make(map[string]bool)
		for _, file := range reader.File {
			if !strings.HasSuffix(strings.ToLower(file.Name), ".json") {
				continue
			}
			handle, err := file.Open()
			if err != nil {
				return nil, fmt.Errorf("failed to open %s in Xray export ZIP: %w", file.Name, err)
			}
			body, readErr := io.ReadAll(handle)
			handle.Close()
			if readErr != nil {
				return nil, fmt.Errorf("failed to read %s in Xray export ZIP: %w", file.Name, readErr)
			}

			var raw any
			if err := json.Unmarshal(body, &raw); err != nil {
				continue
			}
			parsed := appendXrayIgnoredViolationRulesFromPayload(results, seen, raw)
			results = parsed
		}

		return results, nil
	}

	// Some Xray versions can return plain JSON directly for report exports.
	var raw any
	if err := json.Unmarshal(payload, &raw); err != nil {
		return nil, fmt.Errorf("failed to parse Xray export response as ZIP or JSON: %w", err)
	}
	results := make([]xrayExportIgnoreRule, 0)
	seen := make(map[string]bool)
	return appendXrayIgnoredViolationRulesFromPayload(results, seen, raw), nil
}

func appendXrayIgnoredViolationRulesFromPayload(results []xrayExportIgnoreRule, seen map[string]bool, payload any) []xrayExportIgnoreRule {
	candidates := collectXrayExportViolationCandidates(payload)
	for _, candidate := range candidates {
		vulnID := strings.TrimSpace(firstNonEmpty(
			findStringValue(candidate, "issue_id"),
			findStringValue(candidate, "vuln_id"),
			findStringValue(candidate, "vulnerability_id"),
			findStringValue(candidate, "cve"),
			findStringValue(candidate, "id"),
		))
		if vulnID == "" {
			continue
		}

		ignoredValue, ignoredPresent := findBoolValue(candidate, "ignored")
		if !ignoredPresent {
			ignoredValue, ignoredPresent = findBoolValue(candidate, "is_ignored")
		}
		if !ignoredPresent {
			ignoredText := strings.ToLower(strings.TrimSpace(firstNonEmpty(
				findStringValue(candidate, "status"),
				findStringValue(candidate, "violation_status"),
				findStringValue(candidate, "ignore_status"),
			)))
			if ignoredText == "ignored" || ignoredText == "ignore" || ignoredText == "suppressed" {
				ignoredValue = true
				ignoredPresent = true
			}
		}
		if !ignoredPresent || !ignoredValue {
			continue
		}

		rule := xrayIgnoreRule{
			RuleID: strings.TrimSpace(firstNonEmpty(
				findStringValue(candidate, "ignore_rule_id"),
				findStringValue(candidate, "rule_id"),
				findStringValue(candidate, "external_id"),
			)),
			PolicyName: strings.TrimSpace(firstNonEmpty(
				findStringValue(candidate, "policy"),
				findStringValue(candidate, "policy_name"),
			)),
			WatchName: strings.TrimSpace(firstNonEmpty(
				findStringValue(candidate, "watch"),
				findStringValue(candidate, "watch_name"),
			)),
			Justification: strings.TrimSpace(firstNonEmpty(
				findStringValue(candidate, "justification"),
				findStringValue(candidate, "ignore_reason"),
				findStringValue(candidate, "comment"),
			)),
			Raw: candidate,
		}

		rule.ExpiresAt = findTimeValue(candidate,
			"expires_at",
			"expired_at",
			"expires",
		)
		for _, key := range []string{"infected_components", "impacted_components", "component_id", "component"} {
			if value, ok := candidate[key]; ok {
				rule.Components = append(rule.Components, xrayIgnoreComponentRefs(value)...)
			}
		}
		rule.Components = dedupeStrings(rule.Components)

		if rule.RuleID == "" {
			rule.RuleID = fallbackXrayIgnoreRuleID(vulnID, rule.PolicyName, rule.WatchName)
		}

		key := vulnID + "|" + rule.RuleID
		if seen[key] {
			continue
		}
		seen[key] = true
		results = append(results, xrayExportIgnoreRule{VulnID: vulnID, Rule: rule})
	}

	return results
}

func collectXrayExportViolationCandidates(payload any) []models.JSONObject {
	objects := collectXrayIgnoreRuleObjects(payload)
	results := make([]models.JSONObject, 0, len(objects))
	for _, object := range objects {
		hasIssue := hasMapKey(object, "issue_id") || hasMapKey(object, "vuln_id") || hasMapKey(object, "vulnerability_id") || hasMapKey(object, "cve")
		hasIgnoreSignal := hasMapKey(object, "is_ignored") || hasMapKey(object, "ignored") || hasMapKey(object, "ignore_rule_id") || hasMapKey(object, "justification") || hasMapKey(object, "policy") || hasMapKey(object, "policy_name") || hasMapKey(object, "watch") || hasMapKey(object, "watch_name")
		hasViolationContext := hasMapKey(object, "matched_policies") || hasMapKey(object, "watcher_name") || hasMapKey(object, "watch_name") || hasMapKey(object, "user_issue_id")
		if hasIssue && (hasIgnoreSignal || hasViolationContext) {
			results = append(results, object)
		}
	}
	return results
}

func hasMapKey(values models.JSONObject, key string) bool {
	if values == nil {
		return false
	}
	_, ok := values[key]
	if ok {
		return true
	}
	_, ok = values[strings.ToUpper(key)]
	if ok {
		return true
	}
	_, ok = values[strings.ToLower(key)]
	if ok {
		return true
	}
	return false
}

func findBoolValue(values models.JSONObject, key string) (bool, bool) {
	if values == nil {
		return false, false
	}
	raw, ok := values[key]
	if !ok {
		raw, ok = values[strings.ToUpper(key)]
	}
	if !ok {
		raw, ok = values[strings.ToLower(key)]
	}
	if !ok {
		return false, false
	}

	switch typed := raw.(type) {
	case bool:
		return typed, true
	case string:
		trimmed := strings.ToLower(strings.TrimSpace(typed))
		switch trimmed {
		case "true", "1", "yes", "y", "ignored", "suppressed":
			return true, true
		case "false", "0", "no", "n", "active", "open":
			return false, true
		}
	case float64:
		return typed != 0, true
	}

	return false, false
}

func parseXrayViolationsExport(payload []byte) (*xrayViolationsResponse, error) {
	reader, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err == nil {
		for _, file := range reader.File {
			if !strings.HasSuffix(strings.ToLower(file.Name), ".json") {
				continue
			}
			handle, err := file.Open()
			if err != nil {
				return nil, fmt.Errorf("failed to open %s in Xray export ZIP: %w", file.Name, err)
			}
			body, readErr := io.ReadAll(handle)
			handle.Close()
			if readErr != nil {
				return nil, fmt.Errorf("failed to read %s in Xray export ZIP: %w", file.Name, readErr)
			}

			var raw any
			if err := json.Unmarshal(body, &raw); err != nil {
				continue
			}
			if parsed := parseXrayViolationsPayload(raw); parsed != nil {
				return parsed, nil
			}
		}
		return &xrayViolationsResponse{}, nil
	}

	var raw any
	if err := json.Unmarshal(payload, &raw); err != nil {
		return nil, fmt.Errorf("failed to parse Xray violations export response as ZIP or JSON: %w", err)
	}
	parsed := parseXrayViolationsPayload(raw)
	if parsed == nil {
		return &xrayViolationsResponse{}, nil
	}
	return parsed, nil
}

func parseXrayViolationsPayload(payload any) *xrayViolationsResponse {
	objects := collectXrayExportViolationCandidates(payload)
	if len(objects) == 0 {
		return nil
	}

	response := &xrayViolationsResponse{Violations: make([]xrayViolationRecord, 0, len(objects))}
	seen := make(map[string]bool)
	for _, object := range objects {
		issueID := strings.TrimSpace(firstNonEmpty(
			findStringValue(object, "issue_id"),
			findStringValue(object, "vuln_id"),
			findStringValue(object, "vulnerability_id"),
			findStringValue(object, "cve"),
		))
		if issueID == "" {
			continue
		}
		// Ignored violations no longer count against the image; their ignore
		// rules are imported separately as suppressions.
		if xrayViolationObjectIgnored(object) {
			continue
		}

		record := xrayViolationRecordFromObject(object)
		key := xrayViolationRecordKey(record)
		if seen[key] {
			continue
		}
		seen[key] = true
		response.Violations = append(response.Violations, record)
	}

	response.Total = len(response.Violations)
	return response
}

// xrayViolationRecordFromObject reads one violation row. The violations API and
// the component export describe the same violation with slightly different field
// names, and only the matched policies state whether the violation blocks.
func xrayViolationRecordFromObject(object models.JSONObject) xrayViolationRecord {
	record := xrayViolationRecord{
		ID: firstNonEmpty(
			findStringValue(object, "violation_id"),
			findStringValue(object, "user_issue_id"),
			stringFromAny(object["id"]),
		),
		IssueID: firstNonEmpty(
			findStringValue(object, "issue_id"),
			findStringValue(object, "vuln_id"),
			findStringValue(object, "vulnerability_id"),
			findStringValue(object, "cve"),
		),
		WatchID:       firstNonEmpty(findStringValue(object, "watcher_id"), findStringValue(object, "watch_id")),
		Watch:         firstNonEmpty(findStringValue(object, "watch_name"), findStringValue(object, "watcher_name")),
		Summary:       findStringValue(object, "summary"),
		Description:   findStringValue(object, "description"),
		Severity:      findStringValue(object, "severity"),
		Source:        findStringValue(object, "source"),
		SourceVersion: findStringValue(object, "source_version"),
		SourceID:      findStringValue(object, "source_id"),
		Raw:           object,
		Policies:      extractXrayViolationPolicies(object),
	}
	record.ImpactArtifacts = dedupeStrings(append(extractStringSlice(object, "impacted_artifacts"), extractStringSlice(object, "paths")...))
	record.ComponentPhysicalPaths = extractStringSlice(object, "component_physical_paths")
	record.InfectedComponents = xrayViolationComponentRefs(object)
	record.IsBlocking = anyXrayViolationPolicyBlocking(record.Policies)
	return record
}

// xrayViolationRecordKey identifies a violation row. Rows without a violation ID
// repeat the same issue and watch once per infected component or artifact.
func xrayViolationRecordKey(record xrayViolationRecord) string {
	return strings.Join([]string{
		record.IssueID,
		record.Watch,
		record.ID,
		strings.Join(record.InfectedComponents, "\x01"),
		strings.Join(record.ImpactArtifacts, "\x01"),
	}, "\x00")
}

// xrayViolationObjectIgnored reports whether an exported violation row is
// covered by an Xray ignore rule.
func xrayViolationObjectIgnored(object models.JSONObject) bool {
	for _, key := range []string{"is_ignored", "ignored"} {
		if value, ok := findBoolValue(object, key); ok {
			return value
		}
	}
	status := strings.ToLower(strings.TrimSpace(firstNonEmpty(
		findStringValue(object, "status"),
		findStringValue(object, "violation_status"),
		findStringValue(object, "ignore_status"),
	)))
	if status == "ignored" || status == "ignore" || status == "suppressed" {
		return true
	}
	// Each matched policy can be ignored on its own; the violation stays active
	// as long as one policy still applies.
	policies := collectNestedObjectsByKey(object, "matched_policies")
	for _, policy := range policies {
		if !findBoolValueLoose(policy, "is_ignored") {
			return false
		}
	}
	return len(policies) > 0
}

// xrayViolationComponentRefs returns the component identifiers a violation
// applies to, read from the top-level fields Xray uses across API versions.
func xrayViolationComponentRefs(object models.JSONObject) []string {
	refs := make([]string, 0, 2)
	var add func(value any)
	add = func(value any) {
		switch typed := value.(type) {
		case string:
			if trimmed := strings.TrimSpace(typed); trimmed != "" {
				refs = append(refs, trimmed)
			}
		case []any:
			for _, entry := range typed {
				add(entry)
			}
		case []string:
			for _, entry := range typed {
				add(entry)
			}
		case map[string]any:
			add(models.JSONObject(typed))
		case models.JSONObject:
			if id := firstNonEmpty(stringFromAny(typed["component_id"]), stringFromAny(typed["id"])); id != "" {
				add(id)
				return
			}
			name := stringFromAny(typed["name"])
			if version := stringFromAny(typed["version"]); name != "" && version != "" {
				add(name + ":" + version)
			} else {
				add(name)
			}
		}
	}
	for _, key := range []string{"infected_components", "impacted_components", "infected_component", "vulnerable_component", "component_id", "component"} {
		if value, ok := object[key]; ok {
			add(value)
		}
	}
	return dedupeStrings(refs)
}

func stringFromAny(value any) string {
	if text, ok := value.(string); ok {
		return strings.TrimSpace(text)
	}
	return ""
}

func anyXrayViolationPolicyBlocking(policies []xrayViolationPolicy) bool {
	for _, policy := range policies {
		if policy.IsBlocking {
			return true
		}
	}
	return false
}

func extractXrayViolationPolicies(value any) []xrayViolationPolicy {
	objects := collectNestedObjectsByKey(value, "matched_policies")
	policies := make([]xrayViolationPolicy, 0, len(objects))
	for _, object := range objects {
		if findBoolValueLoose(object, "is_ignored") {
			continue
		}
		policy := xrayViolationPolicy{
			PolicyName:        strings.TrimSpace(findStringValue(object, "policy")),
			Rule:              strings.TrimSpace(findStringValue(object, "rule")),
			FailBuild:         findBoolValueLoose(object, "is_build_failed"),
			FailPullRequest:   findBoolValueLoose(object, "fail_pull_request"),
			SkipNotApplicable: findBoolValueLoose(object, "is_skip_not_applicable"),
			IsBlocking:        findBoolValueLoose(object, "is_blocking"),
		}
		if policy.PolicyName == "" && policy.Rule == "" {
			continue
		}
		policies = append(policies, policy)
	}
	return policies
}

func extractStringSlice(value any, key string) []string {
	objects := collectNestedValuesByKey(value, key)
	results := make([]string, 0)
	seen := make(map[string]bool)
	for _, object := range objects {
		slice, ok := object.([]any)
		if !ok {
			continue
		}
		for _, item := range slice {
			text := strings.TrimSpace(fmt.Sprint(item))
			if text == "" || text == "<nil>" || seen[text] {
				continue
			}
			seen[text] = true
			results = append(results, text)
		}
	}
	return results
}

func collectNestedObjectsByKey(value any, key string) []models.JSONObject {
	results := make([]models.JSONObject, 0)
	for _, raw := range collectNestedValuesByKey(value, key) {
		slice, ok := raw.([]any)
		if !ok {
			continue
		}
		for _, item := range slice {
			switch typed := item.(type) {
			case map[string]any:
				results = append(results, toJSONObject(typed))
			case models.JSONObject:
				results = append(results, typed)
			}
		}
	}
	return results
}

func collectNestedValuesByKey(value any, key string) []any {
	results := make([]any, 0)
	var walk func(any)
	walk = func(current any) {
		switch typed := current.(type) {
		case models.JSONObject:
			for k, item := range typed {
				if strings.EqualFold(strings.TrimSpace(k), key) {
					results = append(results, item)
				}
				walk(item)
			}
		case map[string]any:
			for k, item := range typed {
				if strings.EqualFold(strings.TrimSpace(k), key) {
					results = append(results, item)
				}
				walk(item)
			}
		case []any:
			for _, item := range typed {
				walk(item)
			}
		}
	}
	walk(value)
	return results
}

func findBoolValueLoose(values models.JSONObject, key string) bool {
	value, ok := findBoolValue(values, key)
	return ok && value
}

func extractXrayIgnoreRules(payload any) []xrayIgnoreRule {
	objects := collectXrayIgnoreRuleObjects(payload)
	results := make([]xrayIgnoreRule, 0, len(objects))
	for _, object := range objects {
		ruleID := firstNonEmpty(
			findStringValue(object, "external_id"),
			findStringValue(object, "rule_id"),
			findStringValue(object, "id"),
		)
		policyName := firstNonEmpty(
			findStringValue(object, "policy_name"),
			findStringValue(object, "policy"),
		)
		watchName := firstNonEmpty(
			findStringValue(object, "watch_name"),
			findStringValue(object, "watch"),
		)
		justification := firstNonEmpty(
			findStringValue(object, "notes"),
			findStringValue(object, "note"),
			findStringValue(object, "reason"),
			findStringValue(object, "description"),
			findStringValue(object, "summary"),
		)
		if ruleID == "" && policyName == "" && watchName == "" && justification == "" {
			continue
		}
		results = append(results, xrayIgnoreRule{
			RuleID:        ruleID,
			PolicyName:    policyName,
			WatchName:     watchName,
			Justification: justification,
			ExpiresAt:     findTimeValue(object, "expires_at", "expiresAt", "expiration_date", "expiry_date"),
			Raw:           object,
		})
	}
	return results
}

func collectXrayIgnoreRuleObjects(payload any) []models.JSONObject {
	switch typed := payload.(type) {
	case []any:
		results := make([]models.JSONObject, 0, len(typed))
		for _, item := range typed {
			results = append(results, collectXrayIgnoreRuleObjects(item)...)
		}
		return results
	case map[string]any:
		object := toJSONObject(typed)
		for _, key := range []string{"ignore_rules", "data", "results", "items", "rules", "violations"} {
			if nested, ok := typed[key]; ok {
				results := collectXrayIgnoreRuleObjects(nested)
				if len(results) > 0 {
					return results
				}
			}
		}
		return []models.JSONObject{object}
	default:
		return nil
	}
}

func toJSONObject(value map[string]any) models.JSONObject {
	result := make(models.JSONObject, len(value))
	for key, item := range value {
		result[key] = item
	}
	return result
}

// findStringValue returns the first non-empty value stored under targetKey.
// The object's own fields win over nested ones, and nested objects are visited
// in key order, so the result does not depend on Go's map iteration order.
func findStringValue(value any, targetKey string) string {
	switch typed := value.(type) {
	case models.JSONObject:
		keys := make([]string, 0, len(typed))
		for key := range typed {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			if !strings.EqualFold(strings.TrimSpace(key), targetKey) {
				continue
			}
			switch typed[key].(type) {
			case nil, map[string]any, models.JSONObject, []any:
				continue
			}
			if text := strings.TrimSpace(fmt.Sprint(typed[key])); text != "" {
				return text
			}
		}
		for _, key := range keys {
			if nested := findStringValue(typed[key], targetKey); nested != "" {
				return nested
			}
		}
	case map[string]any:
		return findStringValue(models.JSONObject(typed), targetKey)
	case []any:
		for _, item := range typed {
			if nested := findStringValue(item, targetKey); nested != "" {
				return nested
			}
		}
	}
	return ""
}

func findTimeValue(value any, keys ...string) *time.Time {
	for _, key := range keys {
		if raw := findStringValue(value, key); raw != "" {
			for _, layout := range []string{time.RFC3339, time.RFC3339Nano, "2006-01-02T15:04:05.000Z07:00", "2006-01-02 15:04:05"} {
				parsed, err := time.Parse(layout, raw)
				if err == nil {
					return &parsed
				}
			}
		}
	}
	return nil
}

func fallbackXrayIgnoreRuleID(vulnID, policyName, watchName string) string {
	parts := []string{strings.TrimSpace(vulnID), strings.TrimSpace(policyName), strings.TrimSpace(watchName)}
	filtered := make([]string, 0, len(parts))
	for _, part := range parts {
		if part != "" {
			filtered = append(filtered, part)
		}
	}
	if len(filtered) == 0 {
		return "xray-ignore"
	}
	return strings.Join(filtered, ":")
}

func lastPathSegment(value string) string {
	trimmed := strings.Trim(strings.TrimSpace(value), "/")
	if trimmed == "" {
		return ""
	}
	if idx := strings.LastIndex(trimmed, "/"); idx >= 0 {
		return trimmed[idx+1:]
	}
	return trimmed
}

func (c *xrayClient) contextualAnalysis(ctx context.Context, vulnerabilityID, componentID, sourceComponentID, artifactPath string) (models.JSONObject, error) {
	params := url.Values{}
	params.Set("vulnerability_id", vulnerabilityID)
	params.Set("component_id", componentID)
	if strings.TrimSpace(sourceComponentID) != "" {
		params.Set("source_comp_id", sourceComponentID)
	}
	if strings.TrimSpace(artifactPath) != "" {
		params.Set("path", artifactPath)
	}

	endpoint := "/xray/api/v2/cve_applicability?" + params.Encode()
	var response models.JSONObject
	if _, err := c.doJSON(ctx, http.MethodGet, endpoint, nil, &response, http.StatusOK); err != nil {
		return nil, err
	}
	return response, nil
}

func blockedViolationLookupTargets(err error, fallbackRepository, fallbackArtifactPath string) []xrayViolationLookupTarget {
	targets := make([]xrayViolationLookupTarget, 0, 4)
	seen := make(map[string]bool)
	addTarget := func(repository, path string) {
		repository = strings.TrimSpace(repository)
		path = strings.TrimSpace(path)
		if repository == "" || path == "" {
			return
		}
		key := repository + "\x00" + path
		if seen[key] {
			return
		}
		seen[key] = true
		targets = append(targets, xrayViolationLookupTarget{Repository: repository, Path: path})
	}

	var httpErr *registryHTTPError
	if !errors.As(err, &httpErr) || httpErr.StatusCode != http.StatusForbidden {
		addTarget(fallbackRepository, fallbackArtifactPath)
		return targets
	}

	body := strings.TrimSpace(httpErr.Body)
	if body == "" {
		addTarget(fallbackRepository, fallbackArtifactPath)
		return targets
	}

	var response registryErrorResponse
	if json.Unmarshal([]byte(body), &response) != nil {
		addTarget(fallbackRepository, fallbackArtifactPath)
		return targets
	}

	for _, entry := range response.Errors {
		if !isXrayDownloadBlockedEntry(entry) {
			continue
		}

		repository := firstNonEmpty(
			stringDetail(entry.Detail, "repository"),
			stringDetail(entry.Detail, "repo"),
			stringDetail(entry.Detail, "remote_repository"),
			stringDetail(entry.Detail, "remote_repo"),
			blockedRepository(entry.Message),
			fallbackRepository,
		)

		addTarget(repository, blockedArtifactPath(entry.Message))
		addTarget(repository, stringDetail(entry.Detail, "artifact_path"))
		addTarget(repository, stringDetail(entry.Detail, "path"))
		addTarget(repository, stringDetail(entry.Detail, "artifact"))
		addTarget(repository, stringDetail(entry.Detail, "manifest_path"))
	}

	addTarget(fallbackRepository, fallbackArtifactPath)

	return targets
}

func blockedArtifactSummaryPaths(artifactoryID string, targets []xrayViolationLookupTarget) []string {
	paths := make([]string, 0, len(targets))
	seen := make(map[string]bool)
	for _, target := range targets {
		repository := strings.TrimSpace(target.Repository)
		path := strings.TrimSpace(target.Path)
		if repository == "" || path == "" {
			continue
		}
		artifactPath := strings.TrimSpace(artifactoryID)
		if artifactPath != "" {
			artifactPath += "/"
		}
		artifactPath += repository + "/" + path
		if seen[artifactPath] {
			continue
		}
		seen[artifactPath] = true
		paths = append(paths, artifactPath)
	}
	return paths
}

func newXrayArtifactPathCandidate(artifactoryID, repo, path, filename string) (xrayArtifactPathCandidate, bool) {
	path = strings.Trim(strings.TrimSpace(path), "/")
	filename = strings.TrimSpace(filename)
	repo = strings.Trim(strings.TrimSpace(repo), "/")
	if repo == "" || path == "" || filename == "" {
		return xrayArtifactPathCandidate{}, false
	}
	candidate := xrayArtifactPathCandidate{
		Repository: repo,
		Path:       path + "/" + filename,
	}
	candidate.RepoPath = repo + "/" + candidate.Path
	candidate.ArtifactPath = strings.Trim(strings.TrimSpace(artifactoryID), "/")
	if candidate.ArtifactPath != "" {
		candidate.ArtifactPath += "/"
	}
	candidate.ArtifactPath += candidate.RepoPath
	return candidate, true
}

func buildXrayArtifactPathCandidates(artifactoryID, repository, artifactName, reference, manifestFilename, resolvedDigest string) []xrayArtifactPathCandidate {
	results := make([]xrayArtifactPathCandidate, 0, 4)
	addCandidate := func(repo, path, filename string) {
		if candidate, ok := newXrayArtifactPathCandidate(artifactoryID, repo, path, filename); ok {
			results = append(results, candidate)
		}
	}

	repositories := xrayRepositoryCandidates(repository)
	artifactPath := strings.Trim(artifactName, "/") + "/" + strings.TrimPrefix(strings.TrimSpace(reference), ":")
	digestReference := xrayDigestArtifactReference(resolvedDigest)
	for _, repo := range repositories {
		addCandidate(repo, artifactPath, manifestFilename)
		if digestReference != "" {
			addCandidate(repo, strings.Trim(artifactName, "/")+"/"+digestReference, "manifest.json")
		}
	}

	return dedupeXrayArtifactPathCandidates(results)
}

type artifactoryChecksumSearchResponse struct {
	Results []struct {
		URI string `json:"uri"`
	} `json:"results"`
}

// storedManifestCandidates returns the Artifactory locations of the Docker
// manifest whose sha256 checksum equals the image digest. Hits are limited to
// folders of the requested image name; the repository may differ because the
// image is often addressed through a virtual repository.
func (c *xrayClient) storedManifestCandidates(ctx context.Context, digest, artifactName string) ([]xrayArtifactPathCandidate, error) {
	algorithm, checksum, ok := strings.Cut(strings.TrimSpace(digest), ":")
	if !ok || !strings.EqualFold(algorithm, "sha256") || strings.TrimSpace(checksum) == "" {
		return nil, nil
	}
	var response artifactoryChecksumSearchResponse
	if _, err := c.doJSON(ctx, http.MethodGet, "/artifactory/api/search/checksum?sha256="+url.QueryEscape(strings.TrimSpace(checksum)), nil, &response, http.StatusOK); err != nil {
		return nil, err
	}
	return xrayStoredManifestCandidates(c.artifactoryID, artifactName, response), nil
}

func xrayStoredManifestCandidates(artifactoryID, artifactName string, response artifactoryChecksumSearchResponse) []xrayArtifactPathCandidate {
	imagePath := strings.Trim(strings.TrimSpace(artifactName), "/")
	results := make([]xrayArtifactPathCandidate, 0, len(response.Results))
	for _, result := range response.Results {
		uri := strings.TrimSpace(result.URI)
		index := strings.Index(uri, "/api/storage/")
		if index < 0 {
			continue
		}
		storagePath, err := url.PathUnescape(uri[index+len("/api/storage/"):])
		if err != nil {
			continue
		}
		repo, filePath, ok := strings.Cut(strings.Trim(storagePath, "/"), "/")
		if !ok || !strings.HasSuffix("/"+filePath, "/manifest.json") {
			continue
		}
		folder := strings.TrimSuffix(filePath, "/manifest.json")
		if imagePath == "" || (!strings.HasPrefix(folder, imagePath+"/") && !strings.HasPrefix(folder, "library/"+imagePath+"/")) {
			continue
		}
		if candidate, ok := newXrayArtifactPathCandidate(artifactoryID, repo, folder, "manifest.json"); ok {
			results = append(results, candidate)
		}
	}
	return dedupeXrayArtifactPathCandidates(results)
}

func xrayDigestCandidates(candidates []xrayArtifactPathCandidate, digest string) []xrayArtifactPathCandidate {
	result := make([]xrayArtifactPathCandidate, 0, len(candidates))
	reference := xrayDigestArtifactReference(digest)
	if reference == "" {
		return result
	}
	for _, candidate := range candidates {
		if strings.HasSuffix(candidate.Path, "/"+reference+"/manifest.json") {
			result = append(result, candidate)
		}
	}
	return result
}

func xrayRepositoryCandidates(repository string) []string {
	repository = strings.Trim(strings.TrimSpace(repository), "/")
	if repository == "" {
		return nil
	}

	results := []string{repository}
	if !strings.HasSuffix(repository, "-cache") {
		results = append(results, repository+"-cache")
	}
	return results
}

func xrayDigestArtifactReference(digest string) string {
	trimmed := strings.TrimSpace(digest)
	if trimmed == "" {
		return ""
	}
	parts := strings.SplitN(trimmed, ":", 2)
	if len(parts) != 2 || strings.TrimSpace(parts[0]) == "" || strings.TrimSpace(parts[1]) == "" {
		return ""
	}
	return strings.TrimSpace(parts[0]) + "__" + strings.TrimSpace(parts[1])
}

func xrayExportComponentName(imageName, imageTag, imageDigest string) string {
	if digestRef := xrayDigestArtifactReference(imageDigest); digestRef != "" {
		return buildImageRef(imageName, digestRef)
	}
	return buildImageRef(imageName, imageTag)
}

// xraySummaryExportDetails extracts the canonical component name and export path
// from the first artifact in a summary/artifact response. The returned exportPath
// does NOT include the artifactoryID prefix and ends with "/manifest.json" so it
// matches what the Xray exportDetails endpoint expects.
func xraySummaryExportDetails(summary *xraySummaryResponse, artifactoryID string) (componentName, exportPath string) {
	if summary == nil || len(summary.Artifacts) == 0 {
		return "", ""
	}
	artifact := summary.Artifacts[0]
	componentName = strings.TrimSpace(artifact.General.Name)
	rawPath := strings.TrimRight(strings.TrimSpace(artifact.General.Path), "/")
	if rawPath == "" {
		return componentName, ""
	}
	prefix := strings.TrimRight(strings.TrimSpace(artifactoryID), "/")
	if prefix != "" {
		rawPath = strings.TrimPrefix(rawPath, prefix+"/")
	}
	exportPath = rawPath + "/manifest.json"
	return
}

func dedupeXrayArtifactPathCandidates(candidates []xrayArtifactPathCandidate) []xrayArtifactPathCandidate {
	results := make([]xrayArtifactPathCandidate, 0, len(candidates))
	seen := make(map[string]bool)
	for _, candidate := range candidates {
		artifactPath := strings.TrimSpace(candidate.ArtifactPath)
		if artifactPath == "" || seen[artifactPath] {
			continue
		}
		seen[artifactPath] = true
		results = append(results, candidate)
	}
	return results
}

func preferredXrayArtifactCandidate(candidates []xrayArtifactPathCandidate) xrayArtifactPathCandidate {
	if len(candidates) == 0 {
		return xrayArtifactPathCandidate{}
	}

	best := candidates[0]
	bestScore := scoreXrayArtifactCandidate(best)
	for _, candidate := range candidates[1:] {
		score := scoreXrayArtifactCandidate(candidate)
		if score > bestScore {
			best = candidate
			bestScore = score
		}
	}

	return best
}

func scoreXrayArtifactCandidate(candidate xrayArtifactPathCandidate) int {
	path := strings.ToLower(strings.TrimSpace(candidate.Path))
	repo := strings.ToLower(strings.TrimSpace(candidate.Repository))
	score := 0

	if strings.Contains(path, "sha256__") {
		score += 6
	}
	if strings.HasSuffix(repo, "-cache") {
		score += 4
	}
	if strings.HasSuffix(path, "/manifest.json") {
		score += 3
	}
	if strings.Contains(path, "list.manifest.json") {
		score -= 2
	}

	return score
}

func joinXrayArtifactPaths(candidates []xrayArtifactPathCandidate) string {
	paths := make([]string, 0, len(candidates))
	for _, candidate := range dedupeXrayArtifactPathCandidates(candidates) {
		if artifactPath := strings.TrimSpace(candidate.ArtifactPath); artifactPath != "" {
			paths = append(paths, artifactPath)
		}
	}
	return strings.Join(paths, ", ")
}

func normalizeXrayDownloadBlockedError(err error) (string, bool) {
	var httpErr *registryHTTPError
	if !errors.As(err, &httpErr) || httpErr.StatusCode != http.StatusForbidden {
		return "", false
	}

	body := strings.TrimSpace(httpErr.Body)
	if body == "" {
		return "", false
	}

	var response registryErrorResponse
	if json.Unmarshal([]byte(body), &response) == nil {
		for _, entry := range response.Errors {
			if !isXrayDownloadBlockedEntry(entry) {
				continue
			}
			return formatXrayDownloadBlockedMessage(entry), true
		}
	}

	if strings.Contains(strings.ToLower(body), "download blocking policy configured in xray") {
		return "Xray blocked Artifactory from downloading this image because a download blocking policy rejected it.", true
	}

	return "", false
}

func isXrayDownloadBlockedEntry(entry registryErrorEntry) bool {
	// Registries also answer DENIED when the credentials lack pull permission,
	// so the code alone does not prove that an Xray policy blocked the download.
	message := strings.ToLower(entry.Message + " " + fmt.Sprint(entry.Detail))
	for _, marker := range []string{"download blocking policy", "download request rejected", "blocked by xray", "xray policy"} {
		if strings.Contains(message, marker) {
			return true
		}
	}
	return false
}

func formatXrayDownloadBlockedMessage(entry registryErrorEntry) string {
	lines := []string{
		"Xray blocked Artifactory from downloading this image because a download blocking policy rejected it.",
	}

	if manifest := strings.TrimSpace(stringDetail(entry.Detail, "manifest")); manifest != "" {
		lines = append(lines, "Manifest: "+manifest)
	}

	if artifactPath := blockedArtifactPath(entry.Message); artifactPath != "" {
		lines = append(lines, "Artifact: "+artifactPath)
	}

	for _, key := range []string{"policy", "policy_name", "watch", "watch_name", "repository", "repo", "remote_repository", "remote_repo"} {
		if value := strings.TrimSpace(stringDetail(entry.Detail, key)); value != "" {
			lines = append(lines, formatDetailLabel(key)+": "+value)
		}
	}

	if jfrogMessage := strings.TrimSpace(entry.Message); jfrogMessage != "" {
		lines = append(lines, "JFrog: "+jfrogMessage)
	}

	return strings.Join(lines, "\n")
}

func formatBlockedViolationsSummary(response *xrayViolationsResponse) string {
	if response == nil || len(response.Violations) == 0 {
		return ""
	}

	issues := make([]string, 0)
	seenIssues := make(map[string]bool)
	watches := make([]string, 0)
	seenWatches := make(map[string]bool)
	policies := make([]string, 0)
	seenPolicies := make(map[string]bool)
	blockingPolicies := make([]string, 0)
	seenBlockingPolicies := make(map[string]bool)

	for _, violation := range response.Violations {
		issueLabel := strings.TrimSpace(violation.IssueID)
		if severity := strings.TrimSpace(violation.Severity); severity != "" {
			if issueLabel != "" {
				issueLabel += " (" + severity + ")"
			} else {
				issueLabel = severity
			}
		}
		if issueLabel != "" && !seenIssues[issueLabel] {
			seenIssues[issueLabel] = true
			issues = append(issues, issueLabel)
		}
		if watch := strings.TrimSpace(violation.Watch); watch != "" && !seenWatches[watch] {
			seenWatches[watch] = true
			watches = append(watches, watch)
		}
		for _, policy := range violation.Policies {
			policyLabel := strings.TrimSpace(policy.PolicyName)
			if rule := strings.TrimSpace(policy.Rule); rule != "" {
				if policyLabel != "" {
					policyLabel += " [rule: " + rule + "]"
				} else {
					policyLabel = "rule: " + rule
				}
			}
			if policyLabel != "" && !seenPolicies[policyLabel] {
				seenPolicies[policyLabel] = true
				policies = append(policies, policyLabel)
			}

			blockingLabel := strings.TrimSpace(policy.PolicyName)
			if policy.IsBlocking {
				if blockingLabel == "" {
					blockingLabel = policyLabel
				}
				if blockingLabel != "" && !seenBlockingPolicies[blockingLabel] {
					seenBlockingPolicies[blockingLabel] = true
					blockingPolicies = append(blockingPolicies, blockingLabel)
				}
			}
		}
	}

	lines := make([]string, 0, 3)
	if len(issues) > 0 {
		lines = append(lines, "Matched issues: "+joinWithOverflow(issues, 8))
	}
	if len(watches) > 0 {
		lines = append(lines, "Matched watches: "+strings.Join(watches, ", "))
	}
	if len(blockingPolicies) > 0 {
		lines = append(lines, "Blocking policies: "+strings.Join(blockingPolicies, ", "))
	} else if len(policies) > 0 {
		lines = append(lines, "Matched policies: "+strings.Join(policies, ", "))
	}
	if response.Total > 0 {
		lines = append(lines, fmt.Sprintf("Xray violations found for this artifact: %d", response.Total))
	}

	return strings.Join(lines, "\n")
}

func joinWithOverflow(values []string, limit int) string {
	if len(values) == 0 {
		return ""
	}
	if limit <= 0 || len(values) <= limit {
		return strings.Join(values, ", ")
	}
	return strings.Join(values[:limit], ", ") + fmt.Sprintf(" (+%d more)", len(values)-limit)
}

func stringDetail(detail map[string]any, key string) string {
	if detail == nil {
		return ""
	}
	value, ok := detail[key]
	if !ok || value == nil {
		return ""
	}
	return fmt.Sprint(value)
}

func blockedArtifactPath(message string) string {
	message = strings.TrimSpace(message)
	if message == "" {
		return ""
	}

	const prefix = "Artifact download request rejected:"
	idx := strings.Index(message, prefix)
	if idx == -1 {
		return ""
	}
	artifact := strings.TrimSpace(message[idx+len(prefix):])
	artifact = strings.TrimSuffix(artifact, ".")
	if cut := strings.Index(strings.ToLower(artifact), " was not downloaded"); cut >= 0 {
		artifact = strings.TrimSpace(artifact[:cut])
	}
	return artifact
}

func blockedRepository(message string) string {
	message = strings.TrimSpace(message)
	if message == "" {
		return ""
	}

	const marker = "configured in Xray for "
	idx := strings.LastIndex(message, marker)
	if idx == -1 {
		return ""
	}

	repository := strings.TrimSpace(message[idx+len(marker):])
	repository = strings.TrimSuffix(repository, ".")
	return repository
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func formatDetailLabel(key string) string {
	label := strings.ReplaceAll(strings.TrimSpace(key), "_", " ")
	if label == "" {
		return "Detail"
	}
	return strings.ToUpper(label[:1]) + label[1:]
}

func applyXrayAuth(req *http.Request, authType, username, secret string) {
	switch authType {
	case models.RegistryAuthBasic:
		req.SetBasicAuth(username, secret)
	case models.RegistryAuthToken:
		req.Header.Set("Authorization", "Bearer "+secret)
	}
}

func xrayImageParts(imageName, imageTag string, registry *models.Registry) (string, string, string, error) {
	imagePath := strings.TrimSpace(imageName)
	registryHost := normalizeRegistryHost(registry.URL)
	if registryHost != "" && strings.HasPrefix(imagePath, registryHost+"/") {
		imagePath = strings.TrimPrefix(imagePath, registryHost+"/")
	}
	imagePath = strings.TrimPrefix(imagePath, "/")

	parts := strings.Split(imagePath, "/")
	if len(parts) < 2 {
		return "", "", "", fmt.Errorf("image %q must include an Artifactory repository key when using Xray", imageName)
	}

	repo := parts[0]
	artifactName := strings.Join(parts[1:], "/")
	tag := strings.TrimPrefix(strings.TrimSpace(imageTag), ":")
	if tag == "" {
		return "", "", "", fmt.Errorf("image tag is required for xray scans")
	}

	return repo, artifactName, tag, nil
}

func updateXrayMetadata(ctx context.Context, db *bun.DB, scanID uuid.UUID, externalScanID, externalStatus, currentStep string) error {
	_, err := db.NewUpdate().Model((*models.Scan)(nil)).
		Set("external_scan_id = ?", externalScanID).
		Set("external_status = ?", externalStatus).
		Where("id = ?", scanID).
		Exec(ctx)
	if err != nil {
		return fmt.Errorf("failed to update xray metadata for scan %s: %w", scanID, err)
	}
	if err := setScanStepByID(ctx, db, scanID, currentStep); err != nil {
		return err
	}
	if message := xrayStepOutputMessage(externalStatus); message != "" {
		recordScanStepOutput(ctx, db, scanID, message)
	}
	return nil
}

func persistXrayProviderScannedAt(ctx context.Context, db *bun.DB, scanID uuid.UUID, scannedAt *time.Time) error {
	if _, err := db.NewUpdate().Model((*models.Scan)(nil)).
		Set("xray_provider_scanned_at = ?", scannedAt).
		Where("id = ?", scanID).
		Exec(ctx); err != nil {
		return fmt.Errorf("failed to persist Xray provider scan time for scan %s: %w", scanID, err)
	}
	return nil
}

func xrayStepOutputMessage(externalStatus string) string {
	switch externalStatus {
	case "warming_artifactory_cache":
		return "Warming the image through Artifactory so Xray can analyze it."
	case "indexing":
		return "Xray is indexing the artifact manifest and layers."
	case "queued":
		return "Artifact submitted to Xray and waiting in the provider queue."
	case "waiting_for_xray":
		return "Waiting for Xray to publish the final artifact summary."
	case "importing":
		return "Importing Xray findings into the JustScan report."
	case models.ScanExternalStatusBlockedByXrayPolicy:
		return "Xray blocked this artifact before the standard summary completed."
	default:
		return ""
	}
}

func persistXraySummaryFindings(ctx context.Context, db *bun.DB, scan *models.Scan, summary *xraySummaryResponse) error {
	vulns := ParseXrayVulnerabilities(summary, scan.ID)
	if len(vulns) > 0 {
		if _, err := db.NewInsert().Model(&vulns).Exec(ctx); err != nil {
			return fmt.Errorf("failed to store xray vulnerabilities: %w", err)
		}
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Stored %d Xray vulnerabilities.", len(vulns)))
	} else {
		recordScanStepOutput(ctx, db, scan.ID, "Xray returned no vulnerabilities for this artifact.")
	}

	kbEntries := ExtractXrayKBEntries(summary)
	if err := upsertXrayKBEntries(ctx, db, scan, kbEntries, "Xray"); err != nil {
		return err
	}

	severityCounts := CountSeverities(vulns)
	scan.CriticalCount = severityCounts[models.SeverityCritical]
	scan.HighCount = severityCounts[models.SeverityHigh]
	scan.MediumCount = severityCounts[models.SeverityMedium]
	scan.LowCount = severityCounts[models.SeverityLow]
	scan.UnknownCount = severityCounts[models.SeverityUnknown]

	if _, err := db.NewUpdate().Model(scan).
		Column("critical_count", "high_count", "medium_count", "low_count", "unknown_count").
		Where("id = ?", scan.ID).
		Exec(ctx); err != nil {
		return fmt.Errorf("failed to persist xray severity counts: %w", err)
	}
	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Severity counts updated: %d critical, %d high, %d medium, %d low, %d unknown.", scan.CriticalCount, scan.HighCount, scan.MediumCount, scan.LowCount, scan.UnknownCount))

	return nil
}

func persistXrayViolationFindings(ctx context.Context, db *bun.DB, scan *models.Scan, response *xrayViolationsResponse) error {
	vulns := ParseXrayViolationVulnerabilities(response, scan.ID, scan.ImageName, scan.ImageTag)
	if len(vulns) > 0 {
		if _, err := db.NewInsert().Model(&vulns).Exec(ctx); err != nil {
			return fmt.Errorf("failed to store xray fallback vulnerabilities: %w", err)
		}
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Stored %d fallback Xray vulnerabilities from policy violations.", len(vulns)))
	} else {
		recordScanStepOutput(ctx, db, scan.ID, "Xray policy violations did not expose fallback vulnerability details.")
	}

	kbEntries := ExtractXrayViolationKBEntries(response)
	if err := upsertXrayKBEntries(ctx, db, scan, kbEntries, "Xray violation fallback"); err != nil {
		return err
	}

	severityCounts := CountSeverities(vulns)
	scan.CriticalCount = severityCounts[models.SeverityCritical]
	scan.HighCount = severityCounts[models.SeverityHigh]
	scan.MediumCount = severityCounts[models.SeverityMedium]
	scan.LowCount = severityCounts[models.SeverityLow]
	scan.UnknownCount = severityCounts[models.SeverityUnknown]

	if _, err := db.NewUpdate().Model(scan).
		Column("critical_count", "high_count", "medium_count", "low_count", "unknown_count").
		Where("id = ?", scan.ID).
		Exec(ctx); err != nil {
		return fmt.Errorf("failed to persist xray fallback severity counts: %w", err)
	}

	return nil
}

func persistXrayViolationContext(ctx context.Context, db *bun.DB, scan *models.Scan, response *xrayViolationsResponse) error {
	if scan == nil || response == nil || len(response.Violations) == 0 {
		return nil
	}

	type contextRecord struct {
		IssueID                string
		ViolationID            string
		WatchName              string
		WatchNames             []string
		WatchPolicyMatches     []models.JSONObject
		MatchedPolicies        []models.JSONObject
		ViolationPaths         []string
		ComponentPhysicalPaths []string
		Source                 string
		SourceVersion          string
		SourceID               string
		IsBlocking             bool
		Raw                    models.JSONObject
	}

	var findings []models.Vulnerability
	if err := db.NewSelect().Model(&findings).
		Column("id", "vuln_id", "xray_issue_id", "pkg_name", "installed_version", "external_component_id").
		Where("scan_id = ?", scan.ID).
		Scan(ctx); err != nil {
		return fmt.Errorf("failed to load findings for xray violation context: %w", err)
	}

	byFinding := make(map[uuid.UUID]*contextRecord)
	order := make([]uuid.UUID, 0)
	for _, violation := range response.Violations {
		for _, findingID := range xrayViolationFindingIDs(violation, findings) {
			record, exists := byFinding[findingID]
			if !exists {
				record = &contextRecord{}
				byFinding[findingID] = record
				order = append(order, findingID)
			}

			if record.ViolationID == "" {
				record.ViolationID = strings.TrimSpace(violation.ID)
			}
			if record.IssueID == "" {
				record.IssueID = strings.TrimSpace(violation.IssueID)
			}
			if record.WatchName == "" {
				record.WatchName = strings.TrimSpace(violation.Watch)
			}
			record.WatchNames = append(record.WatchNames, strings.TrimSpace(violation.Watch))
			if record.Source == "" {
				record.Source = strings.TrimSpace(violation.Source)
			}
			if record.SourceVersion == "" {
				record.SourceVersion = strings.TrimSpace(violation.SourceVersion)
			}
			if record.SourceID == "" {
				record.SourceID = strings.TrimSpace(violation.SourceID)
			}
			if len(record.Raw) == 0 && len(violation.Raw) > 0 {
				record.Raw = violation.Raw
			}
			record.IsBlocking = record.IsBlocking || violation.IsBlocking

			record.MatchedPolicies = append(record.MatchedPolicies, xrayViolationPoliciesToJSON(violation.Policies)...)
			record.WatchPolicyMatches = append(record.WatchPolicyMatches, xrayWatchPolicyMatchesToJSON(violation)...)
			record.ViolationPaths = append(record.ViolationPaths, violation.ImpactArtifacts...)
			record.ComponentPhysicalPaths = append(record.ComponentPhysicalPaths, violation.ComponentPhysicalPaths...)
		}
	}

	for _, findingID := range order {
		record := byFinding[findingID]
		watchNames := dedupeStrings(record.WatchNames)
		watchName := strings.TrimSpace(record.WatchName)
		if watchName == "" && len(watchNames) > 0 {
			watchName = watchNames[0]
		}
		if _, err := db.NewUpdate().Model((*models.Vulnerability)(nil)).
			Set("xray_issue_id = COALESCE(NULLIF(xray_issue_id, ''), ?)", strings.TrimSpace(record.IssueID)).
			Set("xray_violation_id = ?", strings.TrimSpace(record.ViolationID)).
			Set("xray_watch_name = ?", watchName).
			Set("xray_watch_names = ?", watchNames).
			Set("xray_watch_policy_matches = ?", dedupeJSONObjects(record.WatchPolicyMatches)).
			Set("xray_matched_policies = ?", dedupeJSONObjects(record.MatchedPolicies)).
			Set("xray_violation_paths = ?", dedupeStrings(record.ViolationPaths)).
			Set("xray_component_physical_paths = ?", dedupeStrings(record.ComponentPhysicalPaths)).
			Set("xray_source = ?", strings.TrimSpace(record.Source)).
			Set("xray_source_version = ?", strings.TrimSpace(record.SourceVersion)).
			Set("xray_source_id = ?", strings.TrimSpace(record.SourceID)).
			Set("xray_is_blocking = ?", record.IsBlocking).
			Set("xray_violation_raw = ?", record.Raw).
			Where("scan_id = ?", scan.ID).
			Where("id = ?", findingID).
			Exec(ctx); err != nil {
			return fmt.Errorf("failed to persist xray violation context for finding %s: %w", findingID, err)
		}
	}

	return nil
}

// xrayViolationFindingIDs returns the findings a violation applies to. A
// violation that names its infected components only applies to findings for
// those components; without component details (or when none of them can be
// matched) it applies to every finding with the same vulnerability ID.
func xrayViolationFindingIDs(violation xrayViolationRecord, findings []models.Vulnerability) []uuid.UUID {
	vulnIDs := xrayViolationCandidateVulnIDs(violation)
	if len(vulnIDs) == 0 {
		return nil
	}
	byID := make([]uuid.UUID, 0, 2)
	byComponent := make([]uuid.UUID, 0, 2)
	for i := range findings {
		finding := &findings[i]
		if !xrayFindingHasVulnID(finding, vulnIDs) {
			continue
		}
		byID = append(byID, finding.ID)
		for _, ref := range violation.InfectedComponents {
			if xrayComponentRefMatchesFinding(ref, finding) {
				byComponent = append(byComponent, finding.ID)
				break
			}
		}
	}
	if len(violation.InfectedComponents) > 0 && len(byComponent) > 0 {
		return byComponent
	}
	return byID
}

func xrayFindingHasVulnID(finding *models.Vulnerability, vulnIDs []string) bool {
	for _, vulnID := range vulnIDs {
		if strings.EqualFold(vulnID, strings.TrimSpace(finding.VulnID)) {
			return true
		}
		if issueID := strings.TrimSpace(finding.XrayIssueID); issueID != "" && strings.EqualFold(vulnID, issueID) {
			return true
		}
	}
	return false
}

// xrayComponentRefMatchesFinding compares an Xray component reference such as
// "deb://debian:bookworm:openssl:3.0.11" (with or without version) against a
// finding's Xray component ID, package name, and installed version.
func xrayComponentRefMatchesFinding(ref string, finding *models.Vulnerability) bool {
	normalize := func(value string) string {
		value = strings.ToLower(strings.TrimSpace(value))
		if index := strings.Index(value, "://"); index >= 0 {
			value = value[index+3:]
		}
		return value
	}
	refValue := normalize(ref)
	if refValue == "" {
		return false
	}
	if componentID := normalize(finding.ExternalComponentID); componentID != "" {
		if refValue == componentID || strings.HasPrefix(componentID, refValue+":") || strings.HasPrefix(refValue, componentID+":") {
			return true
		}
	}
	pkgName := normalize(finding.PkgName)
	if pkgName == "" {
		return false
	}
	nameMatches := refValue == pkgName || strings.HasPrefix(refValue, pkgName+":") || strings.HasSuffix(refValue, ":"+pkgName) || strings.Contains(refValue, ":"+pkgName+":")
	if !nameMatches {
		return false
	}
	version := normalize(finding.InstalledVersion)
	return version == "" || refValue == pkgName || strings.HasSuffix(refValue, ":"+pkgName) || strings.HasSuffix(refValue, ":"+version)
}

// restoreXrayIssueIDs fills in Xray issue IDs that a finding is missing. The
// violations API refers to findings only by that ID.
func restoreXrayIssueIDs(ctx context.Context, db *bun.DB, scanID uuid.UUID, summary *xraySummaryResponse) error {
	if summary == nil {
		return nil
	}
	restored := make(map[string]bool)
	for _, artifact := range summary.Artifacts {
		for _, issue := range artifact.Issues {
			vulnID, issueID := xrayIssueID(issue), strings.TrimSpace(issue.IssueID)
			if issueID == "" || restored[vulnID] {
				continue
			}
			restored[vulnID] = true
			if _, err := db.NewUpdate().Model((*models.Vulnerability)(nil)).
				Set("xray_issue_id = ?", issueID).
				Where("scan_id = ? AND vuln_id = ? AND COALESCE(xray_issue_id, '') = ''", scanID, vulnID).
				Exec(ctx); err != nil {
				return fmt.Errorf("failed to restore Xray issue IDs for scan %s: %w", scanID, err)
			}
		}
	}
	return nil
}

// clearXrayViolationContext removes watch and policy matches. It keeps
// xray_issue_id: that identifies the vulnerability, not a violation, and is
// needed to match refreshed violations to findings.
func clearXrayViolationContext(ctx context.Context, db *bun.DB, scanID uuid.UUID) error {
	if _, err := db.NewUpdate().Model((*models.Vulnerability)(nil)).
		Set("xray_violation_id = ''").
		Set("xray_watch_name = ''").
		Set("xray_watch_names = ?", []string{}).
		Set("xray_watch_policy_matches = ?", []models.JSONObject{}).
		Set("xray_matched_policies = ?", []models.JSONObject{}).
		Set("xray_violation_paths = ?", []string{}).
		Set("xray_component_physical_paths = ?", []string{}).
		Set("xray_source = ''").
		Set("xray_source_version = ''").
		Set("xray_source_id = ''").
		Set("xray_is_blocking = false").
		Set("xray_violation_raw = ?", models.JSONObject{}).
		Where("scan_id = ?", scanID).
		Exec(ctx); err != nil {
		return fmt.Errorf("failed to clear stale xray violation context for scan %s: %w", scanID, err)
	}
	return nil
}

func xrayViolationCandidateVulnIDs(violation xrayViolationRecord) []string {
	results := make([]string, 0, 4)
	seen := make(map[string]bool)
	add := func(value string) {
		value = strings.TrimSpace(strings.ToUpper(value))
		if value == "" || seen[value] {
			return
		}
		seen[value] = true
		results = append(results, value)
	}

	add(violation.IssueID)
	add(violation.ID)

	if rawCVEs, ok := violation.Raw["cves"]; ok {
		if entries, ok := rawCVEs.([]any); ok {
			for _, entry := range entries {
				switch typed := entry.(type) {
				case map[string]any:
					add(fmt.Sprint(typed["cve"]))
				case models.JSONObject:
					add(fmt.Sprint(typed["cve"]))
				}
			}
		}
	}

	return results
}

func dedupeStrings(values []string) []string {
	if len(values) == 0 {
		return []string{}
	}
	results := make([]string, 0, len(values))
	seen := make(map[string]bool)
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		results = append(results, value)
	}
	return results
}

func dedupeJSONObjects(values []models.JSONObject) []models.JSONObject {
	if len(values) == 0 {
		return []models.JSONObject{}
	}
	results := make([]models.JSONObject, 0, len(values))
	seen := make(map[string]bool)
	for _, value := range values {
		if value == nil {
			continue
		}
		encoded, err := json.Marshal(value)
		if err != nil {
			continue
		}
		key := string(encoded)
		if seen[key] {
			continue
		}
		seen[key] = true
		results = append(results, value)
	}
	return results
}

func persistXrayCycloneDXFallback(ctx context.Context, db *bun.DB, scan *models.Scan, client *xrayClient, exportComponentName, artifactPath, repoPath string) (int, error) {
	if scan == nil || client == nil {
		return 0, nil
	}
	if strings.TrimSpace(exportComponentName) == "" {
		exportComponentName = xrayExportComponentName(scan.ImageName, scan.ImageTag, scan.ImageDigest)
	}

	sbom, exportPath, err := client.exportComponentCycloneDX(ctx, exportComponentName, artifactPath, repoPath)
	if err != nil {
		return 0, err
	}

	components := dedupeSBOMComponents(ParseSBOMComponents(sbom, scan.ID))
	if len(components) > 0 {
		if err := PersistSBOMDocument(ctx, db, scan.ID, sbom, SBOMSourceXray, ""); err != nil {
			return 0, fmt.Errorf("failed to store Xray SBOM document from fallback export: %w", err)
		}
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Stored %d Xray SBOM components and dependency edges from %s.", len(components), exportPath))
	}

	vulns := ParseCycloneDXVulnerabilities(sbom, scan.ID)
	if len(vulns) == 0 {
		return 0, nil
	}

	if _, err := db.NewInsert().Model(&vulns).Exec(ctx); err != nil {
		return 0, fmt.Errorf("failed to store Xray vulnerabilities from fallback export: %w", err)
	}
	if err := LinkVulnerabilitiesToSBOM(ctx, db, scan.ID); err != nil {
		log.Warnf("Failed to link Xray CycloneDX fallback findings to components for scan %s: %v", scan.ID, err)
	}

	kbEntries := ExtractCycloneDXKBEntries(sbom)
	if err := upsertXrayKBEntries(ctx, db, scan, kbEntries, "Xray CycloneDX fallback"); err != nil {
		return 0, err
	}

	severityCounts := CountSeverities(vulns)
	scan.CriticalCount = severityCounts[models.SeverityCritical]
	scan.HighCount = severityCounts[models.SeverityHigh]
	scan.MediumCount = severityCounts[models.SeverityMedium]
	scan.LowCount = severityCounts[models.SeverityLow]
	scan.UnknownCount = severityCounts[models.SeverityUnknown]

	if _, err := db.NewUpdate().Model(scan).
		Column("critical_count", "high_count", "medium_count", "low_count", "unknown_count").
		Where("id = ?", scan.ID).
		Exec(ctx); err != nil {
		return 0, fmt.Errorf("failed to persist xray CycloneDX fallback severity counts: %w", err)
	}

	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Stored %d Xray vulnerabilities from %s.", len(vulns), exportPath))
	return len(vulns), nil
}

func upsertXrayKBEntries(ctx context.Context, db *bun.DB, scan *models.Scan, entries []models.VulnKBEntry, source string) error {
	if len(entries) == 0 {
		return nil
	}
	if err := upsertKBEntries(ctx, db, entries); err != nil {
		log.Warnf("%s KB upsert failed for scan %s (non-fatal): %v", source, scan.ID, err)
		return nil
	}
	log.Debugf("Upserted %d %s KB entries for scan %s", len(entries), source, scan.ID)
	return nil
}

func persistXraySBOMComponents(ctx context.Context, db *bun.DB, scan *models.Scan, client *xrayClient, exportComponentName, artifactPath, repoPath string) error {
	if scan == nil || client == nil {
		return nil
	}
	if strings.TrimSpace(exportComponentName) == "" {
		exportComponentName = xrayExportComponentName(scan.ImageName, scan.ImageTag, scan.ImageDigest)
	}

	sbom, exportPath, err := client.exportComponentCycloneDX(ctx, exportComponentName, artifactPath, repoPath)
	if err != nil {
		return err
	}

	components := dedupeSBOMComponents(ParseSBOMComponents(sbom, scan.ID))
	if len(components) == 0 {
		recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Xray component export for %s did not return SBOM components.", exportPath))
		return nil
	}

	if err := PersistSBOMDocument(ctx, db, scan.ID, sbom, SBOMSourceXray, ""); err != nil {
		return fmt.Errorf("failed to store Xray SBOM document: %w", err)
	}

	recordScanStepOutput(ctx, db, scan.ID, fmt.Sprintf("Stored %d Xray SBOM components from %s.", len(components), exportPath))
	return nil
}

func ParseXrayVulnerabilities(summary *xraySummaryResponse, scanID uuid.UUID) []models.Vulnerability {
	seen := make(map[string]bool)
	vulns := make([]models.Vulnerability, 0)

	for _, artifact := range summary.Artifacts {
		for _, issue := range artifact.Issues {
			components := issue.Components
			if len(components) == 0 {
				components = []xraySummaryComponent{{}}
			}

			for _, component := range components {
				vulnID := xrayIssueID(issue)
				pkgName := xrayPackageName(component)
				version := xrayPackageVersion(component)
				key := vulnID + "|" + pkgName + "|" + version
				if seen[key] {
					continue
				}
				seen[key] = true

				score, vector := xrayIssueScore(issue)
				vulns = append(vulns, models.Vulnerability{
					ScanID:              scanID,
					VulnID:              vulnID,
					PkgName:             pkgName,
					InstalledVersion:    version,
					FixedVersion:        strings.Join(component.FixedVersions, ", "),
					Severity:            normalizeXraySeverity(issue.Severity),
					Title:               issue.Summary,
					Description:         issue.Description,
					References:          xrayReferences(issue.References),
					DataSource:          xrayDataSource,
					ExternalComponentID: strings.TrimSpace(component.ComponentID),
					XrayIssueID:         strings.TrimSpace(issue.IssueID),
					CVSSScore:           score,
					CVSSVector:          vector,
				})
			}
		}
	}

	return vulns
}

func ParseXrayViolationVulnerabilities(response *xrayViolationsResponse, scanID uuid.UUID, fallbackPackage, fallbackVersion string) []models.Vulnerability {
	if response == nil {
		return nil
	}

	seen := make(map[string]bool)
	vulns := make([]models.Vulnerability, 0, len(response.Violations))
	for _, violation := range response.Violations {
		vulnID := strings.TrimSpace(violation.IssueID)
		if vulnID == "" {
			vulnID = strings.TrimSpace(violation.ID)
		}
		if vulnID == "" {
			vulnID = "XRAY-BLOCKED-UNKNOWN"
		}

		// Name the infected package when Xray reports it; the image itself is
		// only a stand-in for violations without component details.
		componentIDs := violation.InfectedComponents
		if len(componentIDs) == 0 {
			componentIDs = []string{""}
		}
		for _, componentID := range componentIDs {
			pkgName, version := splitXrayComponentID(componentID)
			if pkgName == "" {
				pkgName, version = firstNonEmpty(fallbackPackage, "blocked-artifact"), strings.TrimSpace(fallbackVersion)
			}

			key := vulnID + "|" + pkgName + "|" + version
			if seen[key] {
				continue
			}
			seen[key] = true

			vulns = append(vulns, models.Vulnerability{
				ScanID:                     scanID,
				VulnID:                     vulnID,
				PkgName:                    pkgName,
				InstalledVersion:           version,
				Severity:                   normalizeXraySeverity(violation.Severity),
				Title:                      strings.TrimSpace(violation.Summary),
				Description:                strings.TrimSpace(violation.Description),
				References:                 nil,
				DataSource:                 xrayDataSource,
				ExternalComponentID:        componentID,
				XrayIssueID:                strings.TrimSpace(violation.IssueID),
				XrayViolationID:            strings.TrimSpace(violation.ID),
				XrayWatchName:              strings.TrimSpace(violation.Watch),
				XrayWatchNames:             dedupeStrings([]string{strings.TrimSpace(violation.Watch)}),
				XrayWatchPolicyMatches:     xrayWatchPolicyMatchesToJSON(violation),
				XrayMatchedPolicies:        xrayViolationPoliciesToJSON(violation.Policies),
				XrayViolationPaths:         append([]string(nil), violation.ImpactArtifacts...),
				XrayComponentPhysicalPaths: append([]string(nil), violation.ComponentPhysicalPaths...),
				XraySource:                 strings.TrimSpace(violation.Source),
				XraySourceVersion:          strings.TrimSpace(violation.SourceVersion),
				XraySourceID:               strings.TrimSpace(violation.SourceID),
				XrayIsBlocking:             violation.IsBlocking,
				XrayViolationRaw:           violation.Raw,
			})
		}
	}

	return vulns
}

func xrayViolationPoliciesToJSON(policies []xrayViolationPolicy) []models.JSONObject {
	if len(policies) == 0 {
		return []models.JSONObject{}
	}
	results := make([]models.JSONObject, 0, len(policies))
	for _, policy := range policies {
		results = append(results, models.JSONObject{
			"policy":                 strings.TrimSpace(policy.PolicyName),
			"rule":                   strings.TrimSpace(policy.Rule),
			"is_build_failed":        policy.FailBuild,
			"fail_pull_request":      policy.FailPullRequest,
			"is_skip_not_applicable": policy.SkipNotApplicable,
			"is_blocking":            policy.IsBlocking,
		})
	}
	return results
}

func xrayWatchPolicyMatchesToJSON(violation xrayViolationRecord) []models.JSONObject {
	if len(violation.Policies) == 0 {
		return []models.JSONObject{}
	}

	watchName := strings.TrimSpace(violation.Watch)
	watchID := strings.TrimSpace(violation.WatchID)
	results := make([]models.JSONObject, 0, len(violation.Policies))
	for _, policy := range violation.Policies {
		results = append(results, models.JSONObject{
			"watch_name":             watchName,
			"watch_id":               watchID,
			"policy":                 strings.TrimSpace(policy.PolicyName),
			"rule":                   strings.TrimSpace(policy.Rule),
			"is_build_failed":        policy.FailBuild,
			"fail_pull_request":      policy.FailPullRequest,
			"is_skip_not_applicable": policy.SkipNotApplicable,
			"is_blocking":            policy.IsBlocking,
		})
	}

	return results
}

func ParseCycloneDXVulnerabilities(sbom *TrivySBOMOutput, scanID uuid.UUID) []models.Vulnerability {
	if sbom == nil || len(sbom.Vulnerabilities) == 0 {
		return nil
	}

	componentByRef := make(map[string]TrivySBOMComp, len(sbom.Components))
	for _, component := range sbom.Components {
		if ref := strings.TrimSpace(component.BOMRef); ref != "" {
			componentByRef[ref] = component
		}
	}

	seen := make(map[string]bool)
	vulns := make([]models.Vulnerability, 0, len(sbom.Vulnerabilities))
	for _, vulnerability := range sbom.Vulnerabilities {
		vulnID := strings.TrimSpace(vulnerability.ID)
		if vulnID == "" && vulnerability.Source != nil {
			vulnID = strings.TrimSpace(vulnerability.Source.Name)
		}
		if vulnID == "" {
			vulnID = "XRAY-CYCLONEDX-UNKNOWN"
		}

		severity, score, vector := cycloneDXVulnerabilityScore(vulnerability)
		references := cycloneDXVulnerabilityReferences(vulnerability)
		affects := vulnerability.Affects
		if len(affects) == 0 {
			affects = []TrivySBOMVulnerabilityAffect{{}}
		}

		for _, affect := range affects {
			component := componentByRef[strings.TrimSpace(affect.Ref)]
			pkgName := strings.TrimSpace(component.Name)
			if pkgName == "" {
				pkgName = "unknown"
			}
			version := strings.TrimSpace(component.Version)
			key := vulnID + "|" + pkgName + "|" + version
			if seen[key] {
				continue
			}
			seen[key] = true

			vulns = append(vulns, models.Vulnerability{
				ScanID:           scanID,
				VulnID:           vulnID,
				PkgName:          pkgName,
				InstalledVersion: version,
				Severity:         severity,
				Title:            strings.TrimSpace(vulnerability.Recommendation),
				Description:      strings.TrimSpace(vulnerability.Description),
				References:       references,
				DataSource:       xrayDataSource,
				CVSSScore:        score,
				CVSSVector:       vector,
			})
		}
	}

	return vulns
}

func cycloneDXVulnerabilityScore(vulnerability TrivySBOMVulnerability) (string, float64, string) {
	severity := models.SeverityUnknown
	bestScore := 0.0
	bestVector := ""

	for _, rating := range vulnerability.Ratings {
		normalizedSeverity := normalizeXraySeverity(rating.Severity)
		if xraySeverityRank(normalizedSeverity) > xraySeverityRank(severity) {
			severity = normalizedSeverity
		}
		if score, ok := xrayNumericValue(rating.Score); ok && score > bestScore {
			bestScore = score
			bestVector = strings.TrimSpace(rating.Vector)
		}
	}

	return severity, bestScore, bestVector
}

func cycloneDXVulnerabilityReferences(vulnerability TrivySBOMVulnerability) []string {
	seen := make(map[string]bool)
	references := make([]string, 0, len(vulnerability.Advisories)+1)
	for _, advisory := range vulnerability.Advisories {
		url := strings.TrimSpace(advisory.URL)
		if url == "" || seen[url] {
			continue
		}
		seen[url] = true
		references = append(references, url)
	}
	if vulnerability.Source != nil {
		url := strings.TrimSpace(vulnerability.Source.URL)
		if url != "" && !seen[url] {
			references = append(references, url)
		}
	}
	return references
}

func ExtractXrayKBEntries(summary *xraySummaryResponse) []models.VulnKBEntry {
	if summary == nil {
		return nil
	}

	seen := make(map[string]*models.VulnKBEntry)
	for _, artifact := range summary.Artifacts {
		for _, issue := range artifact.Issues {
			vulnID := xrayIssueID(issue)
			if vulnID == "" {
				continue
			}

			refs := xrayKBReferences(issue.References)
			score, vector := xrayIssueScore(issue)
			severity := normalizeXraySeverity(issue.Severity)

			entry, exists := seen[vulnID]
			if !exists {
				entry = &models.VulnKBEntry{
					VulnID:           vulnID,
					Description:      issue.Description,
					Severity:         severity,
					CVSSScore:        score,
					CVSSVector:       vector,
					References:       refs,
					ExploitAvailable: kbRefsContainExploit(refs),
				}
				seen[vulnID] = entry
				continue
			}

			if entry.Description == "" && issue.Description != "" {
				entry.Description = issue.Description
			}
			if xraySeverityRank(severity) > xraySeverityRank(entry.Severity) {
				entry.Severity = severity
			}
			if score > entry.CVSSScore {
				entry.CVSSScore = score
				entry.CVSSVector = vector
			}
			entry.References = mergeKBRefs(entry.References, refs)
			entry.ExploitAvailable = entry.ExploitAvailable || kbRefsContainExploit(refs)
		}
	}

	entries := make([]models.VulnKBEntry, 0, len(seen))
	for _, entry := range seen {
		entries = append(entries, *entry)
	}
	return entries
}

func ExtractXrayViolationKBEntries(response *xrayViolationsResponse) []models.VulnKBEntry {
	if response == nil {
		return nil
	}

	seen := make(map[string]*models.VulnKBEntry)
	for _, violation := range response.Violations {
		vulnID := strings.TrimSpace(violation.IssueID)
		if vulnID == "" {
			vulnID = strings.TrimSpace(violation.ID)
		}
		if vulnID == "" {
			continue
		}

		severity := normalizeXraySeverity(violation.Severity)
		entry, exists := seen[vulnID]
		if !exists {
			entry = &models.VulnKBEntry{
				VulnID:      vulnID,
				Description: strings.TrimSpace(violation.Description),
				Severity:    severity,
			}
			seen[vulnID] = entry
			continue
		}

		if entry.Description == "" && strings.TrimSpace(violation.Description) != "" {
			entry.Description = strings.TrimSpace(violation.Description)
		}
		if xraySeverityRank(severity) > xraySeverityRank(entry.Severity) {
			entry.Severity = severity
		}
	}

	entries := make([]models.VulnKBEntry, 0, len(seen))
	for _, entry := range seen {
		entries = append(entries, *entry)
	}
	return entries
}

func ExtractCycloneDXKBEntries(sbom *TrivySBOMOutput) []models.VulnKBEntry {
	if sbom == nil || len(sbom.Vulnerabilities) == 0 {
		return nil
	}

	seen := make(map[string]*models.VulnKBEntry)
	for _, vulnerability := range sbom.Vulnerabilities {
		vulnID := strings.TrimSpace(vulnerability.ID)
		if vulnID == "" && vulnerability.Source != nil {
			vulnID = strings.TrimSpace(vulnerability.Source.Name)
		}
		if vulnID == "" {
			continue
		}

		severity, score, vector := cycloneDXVulnerabilityScore(vulnerability)
		refs := cycloneDXKBReferences(vulnerability)

		entry, exists := seen[vulnID]
		if !exists {
			seen[vulnID] = &models.VulnKBEntry{
				VulnID:           vulnID,
				Description:      strings.TrimSpace(vulnerability.Description),
				Severity:         severity,
				CVSSScore:        score,
				CVSSVector:       vector,
				References:       refs,
				ExploitAvailable: kbRefsContainExploit(refs),
			}
			continue
		}

		if entry.Description == "" && strings.TrimSpace(vulnerability.Description) != "" {
			entry.Description = strings.TrimSpace(vulnerability.Description)
		}
		if xraySeverityRank(severity) > xraySeverityRank(entry.Severity) {
			entry.Severity = severity
		}
		if score > entry.CVSSScore {
			entry.CVSSScore = score
			entry.CVSSVector = vector
		}
		entry.References = mergeKBRefs(entry.References, refs)
		entry.ExploitAvailable = entry.ExploitAvailable || kbRefsContainExploit(refs)
	}

	entries := make([]models.VulnKBEntry, 0, len(seen))
	for _, entry := range seen {
		entries = append(entries, *entry)
	}
	return entries
}

func cycloneDXKBReferences(vulnerability TrivySBOMVulnerability) []models.KBRef {
	seen := make(map[string]bool)
	refs := make([]models.KBRef, 0, len(vulnerability.Advisories)+1)
	appendRef := func(url, source string) {
		url = strings.TrimSpace(url)
		source = strings.TrimSpace(source)
		if url == "" || seen[url+"|"+source] {
			return
		}
		seen[url+"|"+source] = true
		refs = append(refs, models.KBRef{URL: url, Source: source})
	}

	for _, advisory := range vulnerability.Advisories {
		appendRef(advisory.URL, "CycloneDX Advisory")
	}
	if vulnerability.Source != nil {
		appendRef(vulnerability.Source.URL, strings.TrimSpace(vulnerability.Source.Name))
	}
	return refs
}

func isRetriableXrayScanArtifactError(err error) bool {
	if isRetriableXrayRequestError(err) {
		return true
	}

	var httpErr *xrayHTTPError
	if !errors.As(err, &httpErr) {
		return false
	}

	body := strings.ToLower(strings.TrimSpace(httpErr.Body))
	if httpErr.StatusCode == http.StatusInternalServerError && strings.Contains(body, "failed to scan component") {
		return true
	}

	if httpErr.StatusCode == http.StatusConflict {
		return true
	}

	return false
}

func isRetriableXrayRequestError(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}

	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}

	normalizedErr := strings.ToLower(err.Error())
	if strings.Contains(normalizedErr, "client.timeout exceeded") || strings.Contains(normalizedErr, "context deadline exceeded") {
		return true
	}

	var httpErr *xrayHTTPError
	if !errors.As(err, &httpErr) {
		return false
	}

	switch httpErr.StatusCode {
	case http.StatusRequestTimeout, http.StatusTooManyRequests, http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return true
	default:
		return false
	}
}

func describeNonFatalXraySBOMImportError(err error) string {
	var httpErr *xrayHTTPError
	if errors.As(err, &httpErr) {
		body := strings.ToLower(strings.TrimSpace(httpErr.Body))
		switch httpErr.StatusCode {
		case http.StatusBadRequest:
			if strings.Contains(body, "one parameter or more are missing") {
				return "Xray returned vulnerability results, but its optional component export endpoint rejected the SBOM request. Vulnerability findings were imported; SBOM components were skipped."
			}
		case http.StatusForbidden, http.StatusUnauthorized:
			return "Xray returned vulnerability results, but the configured credentials do not have permission to export SBOM component details. Vulnerability findings were imported; SBOM components were skipped."
		case http.StatusNotFound:
			return "Xray returned vulnerability results, but it did not expose a component export for this artifact. Vulnerability findings were imported; SBOM components were skipped."
		}
	}

	return fmt.Sprintf("Xray returned vulnerability results, but the optional SBOM component import did not complete: %v", err)
}

func isRetriableRegistryRequestError(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	// Unexpected EOF during blob streaming is a transient connection drop.
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return true
	}

	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}

	normalizedErr := strings.ToLower(err.Error())
	if strings.Contains(normalizedErr, "client.timeout exceeded") ||
		strings.Contains(normalizedErr, "context deadline exceeded") ||
		strings.Contains(normalizedErr, "unexpected eof") ||
		strings.Contains(normalizedErr, "connection reset by peer") ||
		strings.Contains(normalizedErr, "connection refused") {
		return true
	}

	var httpErr *registryHTTPError
	if !errors.As(err, &httpErr) {
		return false
	}

	switch httpErr.StatusCode {
	case http.StatusRequestTimeout, http.StatusTooManyRequests, http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return true
	default:
		return false
	}
}

func isRetriableRegistryWarmupError(err error) bool {
	return isRetriableRegistryRequestError(err)
}

func xrayIssueID(issue xraySummaryIssue) string {
	for _, cve := range issue.CVEs {
		if cve.CVE != "" {
			return cve.CVE
		}
	}
	if issue.IssueID != "" {
		return issue.IssueID
	}
	if issue.Summary != "" {
		return issue.Summary
	}
	return "XRAY-UNKNOWN"
}

func xrayPackageName(component xraySummaryComponent) string {
	if component.Name != "" {
		return component.Name
	}
	if component.ComponentID == "" {
		return "unknown"
	}
	name, _ := splitXrayComponentID(component.ComponentID)
	return trimXrayDistribution(component.PackageType, name)
}

// trimXrayDistribution removes the release that Xray puts before OS package
// names, for example "3.24:zlib" for Alpine. Names of OS packages never contain
// a colon themselves; those of other ecosystems, such as Maven, do.
func trimXrayDistribution(packageType, name string) string {
	switch strings.ToLower(strings.TrimSpace(packageType)) {
	case "alpine", "apk", "deb", "debian", "rpm":
		if trimmed := name[strings.LastIndex(name, ":")+1:]; trimmed != "" {
			return trimmed
		}
	}
	return name
}

func xrayPackageVersion(component xraySummaryComponent) string {
	if version := strings.TrimSpace(component.Version); version != "" {
		return version
	}
	_, version := splitXrayComponentID(component.ComponentID)
	return version
}

// splitXrayComponentID separates an Xray component identifier into package name
// and version. OS packages carry their distribution first, for example
// "deb://debian:bookworm:openssl:3.0.11-1", "rpm://9:openssl:1:3.0.7-1.el9"
// (with an epoch), and "alpine://3.18:busybox:1.36.1-r0".
func splitXrayComponentID(componentID string) (name, version string) {
	componentID = strings.TrimSpace(componentID)
	scheme, rest, hasScheme := strings.Cut(componentID, "://")
	if !hasScheme {
		return componentID, ""
	}
	distributionParts := 0
	switch strings.ToLower(scheme) {
	case "deb":
		distributionParts = 2
	case "rpm", "alpine":
		distributionParts = 1
	}
	if distributionParts > 0 {
		if parts := strings.SplitN(rest, ":", distributionParts+2); len(parts) == distributionParts+2 {
			return parts[distributionParts], parts[distributionParts+1]
		} else if len(parts) == distributionParts+1 {
			return parts[distributionParts], ""
		}
		return rest, ""
	}
	name = rest
	if separator := strings.LastIndex(rest, ":"); separator > 0 {
		name, version = rest[:separator], rest[separator+1:]
	}
	if strings.EqualFold(scheme, "docker") {
		name = name[strings.LastIndex(name, "/")+1:]
	}
	return name, version
}

func xrayIssueScore(issue xraySummaryIssue) (float64, string) {
	bestScore := 0.0
	bestVector := ""

	for _, cve := range issue.CVEs {
		if score, vector, ok := xrayCVEScore(cve); ok && score > bestScore {
			bestScore = score
			bestVector = vector
		}
	}

	if bestScore > 0 {
		return bestScore, bestVector
	}

	if score, ok := xrayNumericValue(issue.CVSS3Max); ok && score > 0 {
		return score, ""
	}
	if score, ok := xrayNumericValue(issue.CVSS2Max); ok && score > 0 {
		return score, ""
	}

	return 0, ""
}

func xrayCVEScore(cve xraySummaryCVE) (float64, string, bool) {
	if score, vector, ok := xrayScoreVector(cve.CVSSV3Score, cve.CVSSV3Vector); ok {
		return score, vector, true
	}
	if score, vector, ok := xrayCombinedScoreVector(cve.CVSSV3); ok {
		return score, vector, true
	}
	if score, vector, ok := xrayScoreVector(cve.CVSSScore, cve.CVSSVector); ok {
		return score, vector, true
	}
	if score, vector, ok := xrayScoreVector(cve.CVSSV2Score, cve.CVSSV2Vector); ok {
		return score, vector, true
	}
	if score, vector, ok := xrayCombinedScoreVector(cve.CVSSV2); ok {
		return score, vector, true
	}
	return 0, "", false
}

func xrayScoreVector(raw any, vector string) (float64, string, bool) {
	score, ok := xrayNumericValue(raw)
	if !ok || score <= 0 {
		return 0, "", false
	}
	return score, strings.TrimSpace(vector), true
}

func xrayCombinedScoreVector(raw any) (float64, string, bool) {
	text, ok := xrayStringValue(raw)
	if !ok {
		return 0, "", false
	}

	text = strings.TrimSpace(text)
	if text == "" {
		return 0, "", false
	}

	scorePart, vectorPart, hasVector := strings.Cut(text, "/")
	score, err := strconv.ParseFloat(strings.TrimSpace(scorePart), 64)
	if err != nil || score <= 0 {
		return 0, "", false
	}

	if !hasVector {
		return score, "", true
	}

	return score, strings.TrimSpace(vectorPart), true
}

func xrayNumericValue(raw any) (float64, bool) {
	switch value := raw.(type) {
	case nil:
		return 0, false
	case float64:
		return value, true
	case float32:
		return float64(value), true
	case int:
		return float64(value), true
	case int64:
		return float64(value), true
	case json.Number:
		parsed, err := value.Float64()
		if err != nil {
			return 0, false
		}
		return parsed, true
	case string:
		parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil {
			return 0, false
		}
		return parsed, true
	default:
		return 0, false
	}
}

func xrayStringValue(raw any) (string, bool) {
	switch value := raw.(type) {
	case nil:
		return "", false
	case string:
		return value, true
	case json.Number:
		return value.String(), true
	default:
		return "", false
	}
}

func normalizeXraySeverity(severity string) string {
	switch strings.ToUpper(strings.TrimSpace(severity)) {
	case models.SeverityCritical:
		return models.SeverityCritical
	case models.SeverityHigh:
		return models.SeverityHigh
	case "MEDIUM", "MODERATE":
		return models.SeverityMedium
	case models.SeverityLow:
		return models.SeverityLow
	default:
		return models.SeverityUnknown
	}
}

func xraySeverityRank(severity string) int {
	switch normalizeXraySeverity(severity) {
	case models.SeverityCritical:
		return 4
	case models.SeverityHigh:
		return 3
	case models.SeverityMedium:
		return 2
	case models.SeverityLow:
		return 1
	default:
		return 0
	}
}

func hasMissingXraySummaryError(summary *xraySummaryResponse) bool {
	if summary == nil {
		return false
	}

	for _, item := range summary.Errors {
		normalized := strings.ToLower(strings.TrimSpace(item.Error))
		if normalized == "" {
			continue
		}
		if strings.Contains(normalized, "artifact doesn't exist") || strings.Contains(normalized, "not indexed/cached in xray") {
			return true
		}
	}

	return false
}

func normalizeRegistryContentType(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return ""
	}
	if idx := strings.Index(trimmed, ";"); idx >= 0 {
		trimmed = trimmed[:idx]
	}
	return strings.TrimSpace(trimmed)
}

func isRegistryManifestIndex(mediaType string, manifest *registryManifest) bool {
	if manifest == nil {
		return false
	}
	normalized := normalizeRegistryContentType(mediaType)
	return normalized == "application/vnd.oci.image.index.v1+json" || normalized == "application/vnd.docker.distribution.manifest.list.v2+json" || len(manifest.Manifests) > 0
}

func validateXrayImagePlatform(imageConfig models.JSONObject, platform string) error {
	if platform == "" {
		return nil
	}
	parts := strings.Split(strings.TrimSpace(platform), "/")
	os, _ := imageConfig["os"].(string)
	arch, _ := imageConfig["architecture"].(string)
	variant, _ := imageConfig["variant"].(string)
	if len(parts) < 2 || !strings.EqualFold(parts[0], os) || !strings.EqualFold(parts[1], arch) || (len(parts) >= 3 && !strings.EqualFold(parts[2], variant)) {
		return fmt.Errorf("requested platform %q does not match image configuration %s/%s/%s", platform, os, arch, variant)
	}
	return nil
}

func selectManifestDescriptors(items []registryManifestDescriptor, platform string) []registryManifestDescriptor {
	if len(items) == 0 {
		return nil
	}

	if platform != "" {
		var matched []registryManifestDescriptor
		for _, item := range items {
			if manifestDescriptorMatchesPlatform(item, platform) {
				matched = append(matched, item)
			}
		}
		return matched
	}

	for _, item := range items {
		if manifestDescriptorMatchesPlatform(item, "linux/amd64") {
			return []registryManifestDescriptor{item}
		}
	}

	return []registryManifestDescriptor{items[0]}
}

func manifestDescriptorMatchesPlatform(item registryManifestDescriptor, platform string) bool {
	if item.Platform == nil || strings.TrimSpace(platform) == "" {
		return false
	}
	parts := strings.Split(strings.TrimSpace(platform), "/")
	if len(parts) < 2 {
		return false
	}
	if !strings.EqualFold(item.Platform.OS, parts[0]) || !strings.EqualFold(item.Platform.Architecture, parts[1]) {
		return false
	}
	if len(parts) >= 3 {
		return strings.EqualFold(item.Platform.Variant, parts[2])
	}
	return true
}

func registryManifestPath(imageRepoPath, reference string) string {
	return "/v2/" + strings.TrimPrefix(imageRepoPath, "/") + "/manifests/" + url.PathEscape(reference)
}

func registryBlobPath(imageRepoPath, digest string) string {
	return "/v2/" + strings.TrimPrefix(imageRepoPath, "/") + "/blobs/" + url.PathEscape(digest)
}

func formatXraySummaryErrors(items []xraySummaryError) string {
	if len(items) == 0 {
		return "artifact summary remained empty"
	}

	parts := make([]string, 0, len(items))
	for _, item := range items {
		message := strings.TrimSpace(item.Error)
		if message == "" {
			continue
		}
		if item.Identifier != "" {
			parts = append(parts, item.Identifier+": "+message)
			continue
		}
		parts = append(parts, message)
	}
	if len(parts) == 0 {
		return "artifact summary remained empty"
	}
	return strings.Join(parts, "; ")
}

func xrayReferences(values []any) []string {
	refs := make([]string, 0, len(values))
	seen := make(map[string]bool)
	for _, value := range values {
		switch typed := value.(type) {
		case string:
			trimmed := strings.TrimSpace(typed)
			if trimmed != "" && !seen[trimmed] {
				seen[trimmed] = true
				refs = append(refs, trimmed)
			}
		case map[string]any:
			for _, key := range []string{"url", "reference", "href"} {
				candidate, _ := typed[key].(string)
				candidate = strings.TrimSpace(candidate)
				if candidate != "" && !seen[candidate] {
					seen[candidate] = true
					refs = append(refs, candidate)
					break
				}
			}
		}
	}
	return refs
}

func xrayKBReferences(values []any) []models.KBRef {
	refs := make([]models.KBRef, 0, len(values))
	for _, value := range values {
		switch typed := value.(type) {
		case string:
			trimmed := strings.TrimSpace(typed)
			if trimmed != "" {
				refs = append(refs, models.KBRef{URL: trimmed, Source: xrayDataSource})
			}
		case map[string]any:
			urlValue := ""
			for _, key := range []string{"url", "reference", "href"} {
				candidate, _ := typed[key].(string)
				candidate = strings.TrimSpace(candidate)
				if candidate != "" {
					urlValue = candidate
					break
				}
			}
			if urlValue == "" {
				continue
			}

			source := xrayDataSource
			for _, key := range []string{"source", "name", "provider"} {
				candidate, _ := typed[key].(string)
				candidate = strings.TrimSpace(candidate)
				if candidate != "" {
					source = candidate
					break
				}
			}
			refs = append(refs, models.KBRef{URL: urlValue, Source: source})
		}
	}
	return mergeKBRefs(nil, refs)
}

func xrayImageMetadataFields(config models.JSONObject) (string, string, string) {
	architecture := xrayJSONObjectString(config, "architecture")
	osValue := xrayJSONObjectString(config, "os")
	if osValue == "" {
		return architecture, "", ""
	}
	return architecture, osValue, osValue
}

func xrayJSONObjectString(value models.JSONObject, key string) string {
	if value == nil {
		return ""
	}
	raw, ok := value[key]
	if !ok || raw == nil {
		return ""
	}
	return strings.TrimSpace(fmt.Sprint(raw))
}

func parseXrayCycloneDXExport(payload []byte) (*TrivySBOMOutput, error) {
	var direct TrivySBOMOutput
	if err := json.Unmarshal(payload, &direct); err == nil && (strings.TrimSpace(direct.BOMFormat) != "" || len(direct.Components) > 0) {
		return &direct, nil
	}
	reader, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		return nil, fmt.Errorf("failed to open Xray export ZIP: %w", err)
	}

	for _, file := range reader.File {
		if !strings.HasSuffix(strings.ToLower(file.Name), ".json") {
			continue
		}
		handle, err := file.Open()
		if err != nil {
			return nil, fmt.Errorf("failed to open %s in Xray export ZIP: %w", file.Name, err)
		}
		body, readErr := io.ReadAll(handle)
		handle.Close()
		if readErr != nil {
			return nil, fmt.Errorf("failed to read %s in Xray export ZIP: %w", file.Name, readErr)
		}

		var sbom TrivySBOMOutput
		if err := json.Unmarshal(body, &sbom); err != nil {
			continue
		}
		if strings.TrimSpace(sbom.BOMFormat) == "" && len(sbom.Components) == 0 {
			continue
		}
		return &sbom, nil
	}

	return nil, fmt.Errorf("no CycloneDX JSON document found in Xray export ZIP")
}

func dedupeSBOMComponents(components []models.SBOMComponent) []models.SBOMComponent {
	if len(components) == 0 {
		return nil
	}

	unique := make([]models.SBOMComponent, 0, len(components))
	seen := make(map[string]bool, len(components))
	for _, component := range components {
		key := strings.TrimSpace(component.PackageURL)
		if key == "" {
			key = component.Name + "|" + component.Version + "|" + component.Type
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		unique = append(unique, component)
	}

	return unique
}
