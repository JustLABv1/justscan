package scans

import (
	"context"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"justscan-backend/compliance"
	"justscan-backend/functions/authz"
	"justscan-backend/pkg/models"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/uptrace/bun"
)

// ArtifactSummary is the latest visible scan for one image name and tag pair.
// ScanCount deliberately covers the pair's complete visible history, while the
// remaining fields describe its newest scan.
type ArtifactSummary struct {
	ImageName            string                        `json:"image_name"`
	ImageTag             string                        `json:"image_tag"`
	ScanCount            int                           `json:"scan_count"`
	LatestScanID         string                        `json:"latest_scan_id"`
	LatestStatus         string                        `json:"latest_status"`
	LatestExternalStatus string                        `json:"latest_external_status,omitempty"`
	LatestCurrentStep    string                        `json:"latest_current_step,omitempty"`
	LatestScanAt         time.Time                     `json:"latest_scan_at"`
	OwnerType            string                        `json:"owner_type,omitempty"`
	OwnerUserID          *uuid.UUID                    `json:"owner_user_id,omitempty"`
	OwnerOrgID           *uuid.UUID                    `json:"owner_org_id,omitempty"`
	CriticalCount        int                           `json:"critical_count"`
	HighCount            int                           `json:"high_count"`
	MediumCount          int                           `json:"medium_count"`
	LowCount             int                           `json:"low_count"`
	UnknownCount         int                           `json:"unknown_count"`
	PolicyFailed         bool                          `json:"policy_failed"`
	ComplianceSummary    *models.ScanComplianceSummary `json:"compliance_summary,omitempty"`
	IntelligenceSummary  *models.IntelligenceSummary   `json:"intelligence_summary,omitempty"`
	Tags                 []models.Tag                  `json:"tags,omitempty"`
}

// ArtifactFilterOptions describes only filters that can match at least one
// visible image tag in the current scope and search result.
type ArtifactFilterOptions struct {
	Statuses      []string `json:"statuses"`
	HasCritical   bool     `json:"has_critical"`
	HasPolicyFail bool     `json:"has_policy_fail"`
}

func loadArtifactFilterOptions(
	ctx context.Context,
	db *bun.DB,
	baseQuery string,
	baseArgs []interface{},
	policyFailed string,
	policyFailedArgs []interface{},
) (ArtifactFilterOptions, error) {
	options := ArtifactFilterOptions{Statuses: []string{}}

	rows, err := db.QueryContext(ctx, baseQuery+`
SELECT l.latest_status, l.latest_external_status, l.critical_count
FROM latest l`, baseArgs...)
	if err != nil {
		return options, err
	}
	defer rows.Close()

	statuses := make(map[string]struct{})
	for rows.Next() {
		var status, externalStatus string
		var criticalCount int
		if err := rows.Scan(&status, &externalStatus, &criticalCount); err != nil {
			return options, err
		}
		if status != "" {
			statuses[status] = struct{}{}
		}
		if externalStatus != "" {
			statuses[externalStatus] = struct{}{}
		}
		options.HasCritical = options.HasCritical || criticalCount > 0
	}
	if err := rows.Err(); err != nil {
		return options, err
	}
	for status := range statuses {
		options.Statuses = append(options.Statuses, status)
	}
	sort.Strings(options.Statuses)

	if err := db.QueryRowContext(ctx, baseQuery+"SELECT EXISTS (SELECT 1 FROM latest l WHERE "+policyFailed+")",
		append(append([]interface{}{}, baseArgs...), policyFailedArgs...)...).Scan(&options.HasPolicyFail); err != nil {
		return options, err
	}

	return options, nil
}

// artifactOrder maps the sort parameter to a fixed ORDER BY clause. Scans that
// are still running stay on top in every order.
func artifactOrder(raw string) string {
	const active = "CASE WHEN l.latest_status IN ('pending', 'queued', 'running') THEN 0 ELSE 1 END, "
	const newest = "l.latest_scan_at DESC, l.latest_scan_id DESC"
	switch raw {
	case "image_asc":
		return active + "l.image_name ASC, l.image_tag ASC"
	case "scan_count_desc":
		return active + "l.scan_count DESC, " + newest
	case "risk_desc":
		return active + "l.critical_count DESC, l.high_count DESC, l.medium_count DESC, l.low_count DESC, l.unknown_count DESC, " + newest
	default:
		return active + newest
	}
}

// ListScanArtifacts returns one current row per image name and tag pair.
// Filters describe the latest scan for the pair, never an arbitrary historical run.
func ListScanArtifacts(db *bun.DB) gin.HandlerFunc {
	return func(c *gin.Context) {
		userID, isAdmin, accessibleOrgIDs, ok := authz.RequireOwnershipContext(c, db)
		if !ok {
			return
		}

		page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
		limit, _ := strconv.Atoi(c.DefaultQuery("limit", "30"))
		if page < 1 {
			page = 1
		}
		if limit < 1 || limit > 100 {
			limit = 30
		}
		offset := (page - 1) * limit

		userWhere, userArgs := scanOwnershipWhere(userID, isAdmin, accessibleOrgIDs, "s")
		scopeWhere, scopeArgs := scanScopeWhere(c, userID, "s")
		searchWhere := "1=1"
		var searchArgs []interface{}
		imageWhere := "1=1"
		var imageArgs []interface{}
		if imageName := strings.TrimSpace(c.Query("image")); imageName != "" {
			imageWhere = "s.image_name = ?"
			imageArgs = append(imageArgs, imageName)
		}
		timeWhere, timeArgs := parseImageOverviewTime(c)
		if query := strings.TrimSpace(c.Query("q")); query != "" {
			pattern := "%" + query + "%"
			searchWhere = `(
    s.image_name ILIKE ?
    OR s.image_tag ILIKE ?
    OR (s.image_name || ':' || s.image_tag) ILIKE ?
    OR EXISTS (
        SELECT 1
        FROM scan_tags AS st
        JOIN tags AS t ON t.id = st.tag_id
        WHERE st.scan_id = s.id AND t.name ILIKE ?
    )
)`
			searchArgs = []interface{}{pattern, pattern, pattern, pattern}
		}

		baseArgs := append([]interface{}{}, userArgs...)
		baseArgs = append(baseArgs, scopeArgs...)
		baseArgs = append(baseArgs, imageArgs...)
		baseArgs = append(baseArgs, searchArgs...)
		baseArgs = append(baseArgs, timeArgs...)
		latestStatusWhere, latestStatusArgs := latestImageStatusWhereClause(c.Query("status"))
		criticalWhere := "1=1"
		switch strings.TrimSpace(c.Query("critical")) {
		case "yes":
			criticalWhere = "l.critical_count > 0"
		case "no":
			criticalWhere = "l.critical_count = 0"
		}
		scopedOrgID, orgScoped := scopedOrgIDFromRequest(c)
		policyFailed, policyFailedArgs := policyFailureCondition("l.latest_scan_id", "l.latest_external_status", scopedOrgID, orgScoped, isAdmin, accessibleOrgIDs)
		policyWhere := "1=1"
		var policyArgs []interface{}
		if strings.TrimSpace(c.Query("policy")) == "fail" {
			policyWhere, policyArgs = policyFailed, policyFailedArgs
		}
		intelligenceWhere := "1=1"
		var intelligenceArgs []interface{}
		if intelligence := strings.ToLower(strings.TrimSpace(c.Query("intelligence"))); intelligence != "" {
			condition, conditionArgs, supported := scanIntelligenceFilterCondition("l.latest_scan_id", intelligence)
			if !supported {
				c.JSON(http.StatusBadRequest, gin.H{"error": "unsupported intelligence filter"})
				return
			}
			intelligenceWhere = condition
			intelligenceArgs = conditionArgs
		}

		baseQuery := `
WITH ranked AS (
    SELECT
        s.image_name,
        s.image_tag,
        s.id::text AS latest_scan_id,
        s.status AS latest_status,
        COALESCE(s.external_status, '') AS latest_external_status,
        COALESCE(s.current_step, '') AS latest_current_step,
        s.created_at AS latest_scan_at,
        s.owner_type,
        s.owner_user_id,
        s.owner_org_id,
        s.critical_count,
        s.high_count,
        s.medium_count,
        s.low_count,
        s.unknown_count,
        COUNT(*) OVER (PARTITION BY s.image_name, s.image_tag) AS scan_count,
        ROW_NUMBER() OVER (
            PARTITION BY s.image_name, s.image_tag
            ORDER BY s.created_at DESC, s.id DESC
        ) AS row_number
    FROM scans s
    WHERE ` + userWhere + ` AND ` + scopeWhere + ` AND ` + imageWhere + ` AND ` + searchWhere + ` AND ` + timeWhere + `
), latest AS (
    SELECT * FROM ranked WHERE row_number = 1
)
`

		filterOptions, err := loadArtifactFilterOptions(
			c.Request.Context(), db, baseQuery, baseArgs, policyFailed, policyFailedArgs,
		)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load artifact filter options"})
			return
		}

		countQuery := baseQuery + `
SELECT COUNT(*)
FROM latest l
WHERE ` + latestStatusWhere + ` AND ` + criticalWhere + ` AND ` + policyWhere + ` AND ` + intelligenceWhere
		countArgs := append([]interface{}{}, baseArgs...)
		countArgs = append(countArgs, latestStatusArgs...)
		countArgs = append(countArgs, policyArgs...)
		countArgs = append(countArgs, intelligenceArgs...)

		var total int
		if err := db.QueryRowContext(c.Request.Context(), countQuery, countArgs...).Scan(&total); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to count scan artifacts"})
			return
		}

		dataQuery := baseQuery + `
SELECT
    l.image_name,
    l.image_tag,
    l.scan_count,
    l.latest_scan_id,
    l.latest_status,
    l.latest_external_status,
    l.latest_current_step,
    l.latest_scan_at,
    l.owner_type,
    l.owner_user_id,
    l.owner_org_id,
    l.critical_count,
    l.high_count,
    l.medium_count,
    l.low_count,
    l.unknown_count,
    ` + policyFailed + ` AS policy_failed
FROM latest l
WHERE ` + latestStatusWhere + ` AND ` + criticalWhere + ` AND ` + policyWhere + ` AND ` + intelligenceWhere + `
ORDER BY ` + artifactOrder(c.Query("sort")) + `
LIMIT ? OFFSET ?`
		dataArgs := append([]interface{}{}, baseArgs...)
		dataArgs = append(dataArgs, policyFailedArgs...)
		dataArgs = append(dataArgs, latestStatusArgs...)
		dataArgs = append(dataArgs, policyArgs...)
		dataArgs = append(dataArgs, intelligenceArgs...)
		dataArgs = append(dataArgs, limit, offset)

		rows, err := db.QueryContext(c.Request.Context(), dataQuery, dataArgs...)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load scan artifacts"})
			return
		}
		defer rows.Close()

		artifacts := make([]ArtifactSummary, 0)
		for rows.Next() {
			var artifact ArtifactSummary
			if err := rows.Scan(
				&artifact.ImageName,
				&artifact.ImageTag,
				&artifact.ScanCount,
				&artifact.LatestScanID,
				&artifact.LatestStatus,
				&artifact.LatestExternalStatus,
				&artifact.LatestCurrentStep,
				&artifact.LatestScanAt,
				&artifact.OwnerType,
				&artifact.OwnerUserID,
				&artifact.OwnerOrgID,
				&artifact.CriticalCount,
				&artifact.HighCount,
				&artifact.MediumCount,
				&artifact.LowCount,
				&artifact.UnknownCount,
				&artifact.PolicyFailed,
			); err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to scan artifact row"})
				return
			}
			artifacts = append(artifacts, artifact)
		}
		if err := rows.Err(); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to read scan artifacts"})
			return
		}

		if len(artifacts) > 0 {
			scanIDs := make([]uuid.UUID, 0, len(artifacts))
			artifactIndexByScanID := make(map[uuid.UUID]int, len(artifacts))
			for index := range artifacts {
				scanID, parseErr := uuid.Parse(artifacts[index].LatestScanID)
				if parseErr != nil {
					continue
				}
				scanIDs = append(scanIDs, scanID)
				artifactIndexByScanID[scanID] = index
			}

			var scanTags []models.ScanTag
			if err := db.NewSelect().
				Model(&scanTags).
				Relation("Tag").
				Where("scan_tag.scan_id IN (?)", bun.In(scanIDs)).
				Scan(c.Request.Context(), &scanTags); err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load artifact tags"})
				return
			}
			for _, scanTag := range scanTags {
				if scanTag.Tag == nil {
					continue
				}
				if index, ok := artifactIndexByScanID[scanTag.ScanID]; ok {
					artifacts[index].Tags = append(artifacts[index].Tags, *scanTag.Tag)
				}
			}
			for index := range artifacts {
				sort.Slice(artifacts[index].Tags, func(left, right int) bool {
					return artifacts[index].Tags[left].Name < artifacts[index].Tags[right].Name
				})
			}

			if orgScoped {
				summaries, summaryErr := buildScanComplianceSummaries(c.Request.Context(), db, scanIDs, scopedOrgID)
				if summaryErr != nil {
					c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load artifact compliance summaries"})
					return
				}
				for scanID, summary := range summaries {
					if index, ok := artifactIndexByScanID[scanID]; ok {
						artifacts[index].ComplianceSummary = summary
					}
				}
			}
			intelligenceSummaries, intelligenceErr := compliance.LoadIntelligenceSummaries(
				c.Request.Context(), db, scanIDs,
			)
			if intelligenceErr != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load artifact intelligence summaries"})
				return
			}
			for scanID, summary := range intelligenceSummaries {
				if index, ok := artifactIndexByScanID[scanID]; ok {
					artifacts[index].IntelligenceSummary = summary
				}
			}
		}

		c.JSON(http.StatusOK, gin.H{"data": artifacts, "total": total, "page": page, "limit": limit, "filters": filterOptions})
	}
}
