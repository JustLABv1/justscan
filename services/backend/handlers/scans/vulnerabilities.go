package scans

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"justscan-backend/functions/authz"
	effectivesuppressions "justscan-backend/functions/suppressions"
	vulnerabilityintelligence "justscan-backend/functions/vulnerabilityintelligence"
	"justscan-backend/functions/vulnerabilityview"
	"justscan-backend/pkg/models"
	"justscan-backend/scanner"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/uptrace/bun"
)

// VulnerabilityResponse embeds Vulnerability and adds the FirstSeenAt field.
type VulnerabilityResponse struct {
	models.Vulnerability
	FirstSeenAt *time.Time `json:"first_seen_at"`
}

type packageRisk struct {
	Name string `json:"name"`
	// Severity is the worst severity among the package's findings.
	Severity string `json:"severity"`
	Critical int    `json:"critical"`
	High     int    `json:"high"`
	Total    int    `json:"total"`
	WithFix  int    `json:"with_fix"`
}

// packagePosture counts every package once, by the worst severity found in it.
// Total also includes the packages without findings.
type packagePosture struct {
	Total    int64 `json:"total"`
	Critical int64 `json:"critical"`
	High     int64 `json:"high"`
	Medium   int64 `json:"medium"`
	Low      int64 `json:"low"`
	Unknown  int64 `json:"unknown"`
}

func (p packagePosture) affected() int64 {
	return p.Critical + p.High + p.Medium + p.Low + p.Unknown
}

// severityRankExpr orders severities so that MAX picks the worst one.
const severityRankExpr = "CASE v.severity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 WHEN 'LOW' THEN 1 ELSE 0 END"

// loadPackagePosture returns nil when the scan has no SBOM. findings selects
// the vulnerabilities (alias v) to rate the packages by.
func loadPackagePosture(ctx context.Context, db *bun.DB, scanID uuid.UUID, findings *bun.SelectQuery) (*packagePosture, error) {
	total, err := packageCountQuery(db, scanID).Count(ctx)
	if err != nil || total == 0 {
		return nil, err
	}
	posture := &packagePosture{}
	if err := packagePostureQuery(db, findings).Scan(ctx, posture); err != nil {
		return nil, err
	}
	// Scanners may report findings for packages the SBOM does not list.
	posture.Total = max(total, posture.affected())
	return posture, nil
}

func packageCountQuery(db *bun.DB, scanID uuid.UUID) *bun.SelectQuery {
	names := db.NewSelect().
		TableExpr("sbom_components AS c").
		ColumnExpr("DISTINCT c.name").
		Where("c.scan_id = ?", scanID).
		Where("NOT c.is_root").
		Where("c.type = 'library'")
	return db.NewSelect().TableExpr("(?) AS packages", names)
}

func packagePostureQuery(db *bun.DB, findings *bun.SelectQuery) *bun.SelectQuery {
	ranked := findings.ColumnExpr("MAX(" + severityRankExpr + ") AS rank").GroupExpr("v.pkg_name")
	return db.NewSelect().
		TableExpr("(?) AS affected", ranked).
		ColumnExpr("COUNT(*) FILTER (WHERE rank = 4) AS critical").
		ColumnExpr("COUNT(*) FILTER (WHERE rank = 3) AS high").
		ColumnExpr("COUNT(*) FILTER (WHERE rank = 2) AS medium").
		ColumnExpr("COUNT(*) FILTER (WHERE rank = 1) AS low").
		ColumnExpr("COUNT(*) FILTER (WHERE rank = 0) AS unknown")
}

type VulnerabilitySummary struct {
	TopPackages []packageRisk `bun:"-" json:"top_packages,omitempty"`
	// Packages is missing when the scan has no SBOM.
	Packages            *packagePosture `bun:"-" json:"packages,omitempty"`
	Critical            int             `json:"critical"`
	High                int             `json:"high"`
	Medium              int             `json:"medium"`
	Low                 int             `json:"low"`
	WithFix             int             `json:"with_fix"`
	XrayPolicy          int             `json:"xray_policy"`
	IntelligenceChanged int             `json:"intelligence_changed"`
	IntelligenceRescan  int             `json:"intelligence_needs_rescan"`
	IntelligenceFix     int             `json:"intelligence_fix_available"`
}

func applyVulnerabilityFilters(c *gin.Context, q *bun.SelectQuery) *bun.SelectQuery {
	if sev := c.Query("severity"); sev != "" {
		parts := strings.Split(sev, ",")
		values := make([]string, 0, len(parts))
		for _, part := range parts {
			trimmed := strings.ToUpper(strings.TrimSpace(part))
			if trimmed != "" {
				values = append(values, trimmed)
			}
		}
		switch len(values) {
		case 0:
		case 1:
			q = q.Where("v.severity = ?", values[0])
		default:
			q = q.Where("v.severity IN (?)", bun.In(values))
		}
	}
	if search := strings.TrimSpace(c.Query("q")); search != "" {
		pattern := "%" + search + "%"
		q = q.Where("(v.vuln_id ILIKE ? OR v.pkg_name ILIKE ? OR v.title ILIKE ? OR v.description ILIKE ?)", pattern, pattern, pattern, pattern)
	}
	if pkg := c.Query("pkg"); pkg != "" {
		q = q.Where("v.pkg_name ILIKE ?", "%"+pkg+"%")
	}
	if c.Query("has_fix") == "true" {
		condition, args := fixAvailableCondition()
		q = q.Where(condition, args...)
	}
	if minCVSS := c.Query("min_cvss"); minCVSS != "" {
		q = q.Where("v.cvss_score >= ?", minCVSS)
	}
	if intelligence := strings.ToLower(strings.TrimSpace(c.Query("intelligence"))); intelligence != "" {
		q = applyIntelligenceFilter(q, intelligence)
	}
	return q
}

// fixAvailableCondition matches findings with a fix known at scan time or
// published since, so counts and filters agree with the "Fixed in" column.
func fixAvailableCondition() (string, []interface{}) {
	published, args, _ := intelligenceFilterCondition(models.PostureStateFixAvailable)
	return "(v.fixed_version != '' OR " + published + ")", args
}

func validateIntelligenceFilter(c *gin.Context) bool {
	filter := strings.ToLower(strings.TrimSpace(c.Query("intelligence")))
	if filter == "" {
		return true
	}
	if _, _, ok := intelligenceFilterCondition(filter); ok {
		return true
	}
	c.JSON(http.StatusBadRequest, gin.H{"error": "unsupported intelligence filter"})
	return false
}

func applyIntelligenceFilter(q *bun.SelectQuery, filter string) *bun.SelectQuery {
	condition, args, ok := intelligenceFilterCondition(filter)
	if !ok {
		return q
	}
	return q.Where(condition, args...)
}

func intelligenceFilterCondition(filter string) (string, []interface{}, bool) {
	prefix := "EXISTS (SELECT 1 FROM vulnerability_postures p JOIN scans intelligence_scan ON intelligence_scan.id = p.scan_id WHERE p.finding_id = v.id AND " + vulnerabilityintelligence.PostScanChangeCondition("p", "intelligence_scan") + " AND "
	switch filter {
	case "changed":
		return prefix + "p.state IS NOT NULL AND p.state <> ?)", []interface{}{models.PostureStateUnchanged}, true
	case models.PostureStateNeedsRescan:
		return prefix + "p.state = ?)", []interface{}{models.PostureStateNeedsRescan}, true
	case models.PostureStateFixAvailable:
		return prefix + "p.state = ?)", []interface{}{models.PostureStateFixAvailable}, true
	case models.PostureStateNotAffected:
		return prefix + "p.state = ?)", []interface{}{models.PostureStateNotAffected}, true
	case "disputed_rejected":
		return prefix + "p.state IN (?))", []interface{}{bun.In([]string{models.PostureStateDisputed, models.PostureStateRejected})}, true
	default:
		return "", nil, false
	}
}

// buildFirstSeenVulnerabilityQuery returns only vulnerability history that the
// requesting principal is allowed to see.  A scan's image name is not an
// authorization boundary: scans with the same image can belong to different
// users or organizations.  Keep the visibility predicate on the joined scan
// rows so a private scan cannot disclose its completed_at timestamp.
func buildFirstSeenVulnerabilityQuery(db *bun.DB, scanID uuid.UUID, imageName string, userID uuid.UUID, isAdmin bool, accessibleOrgIDs []uuid.UUID) *bun.SelectQuery {
	q := db.NewSelect().
		TableExpr("vulnerabilities AS v").
		ColumnExpr("v.vuln_id, v.pkg_name, MIN(s.completed_at) AS first_seen_at").
		Join("JOIN scans AS s ON s.id = v.scan_id").
		Where("s.image_name = ?", imageName).
		Where("s.status = ?", models.ScanStatusCompleted).
		Where("s.id != ?", scanID)

	return authz.ApplyOwnershipVisibility(q, "s", "user_id", "owner_user_id", "owner_org_id", "org_scans", "scan_id", userID, isAdmin, accessibleOrgIDs)
}

func ListVulnerabilities(db *bun.DB) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !validateIntelligenceFilter(c) {
			return
		}
		scanID, err := uuid.Parse(c.Param("id"))
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid scan ID"})
			return
		}

		page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
		limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
		if page < 1 {
			page = 1
		}
		if limit < 1 || limit > 500 {
			limit = 50
		}
		offset := (page - 1) * limit

		scan, userID, isAdmin, ok := LoadAuthorizedScan(c, db, scanID)
		if !ok {
			return
		}
		if scan.Status == models.ScanStatusCompleted {
			if _, err := scanner.EnsureScanImageDigest(c.Request.Context(), db, scan); err != nil {
				// Leave the response usable even if digest backfill is unavailable.
			}
		}

		orderExpr := vulnerabilityview.OrderExpr(c.Query("sort_by"), c.Query("sort_dir"))

		var vulns []models.Vulnerability
		q := db.NewSelect().
			TableExpr("vulnerabilities AS v").
			ColumnExpr("v.*").
			Where("v.scan_id = ?", scanID).
			OrderExpr(orderExpr).
			Limit(int64(limit)).
			Offset(int64(offset))

		q = applyVulnerabilityFilters(c, q)

		total, err := q.Count(c.Request.Context())
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to count vulnerabilities"})
			return
		}

		if err := q.Scan(c.Request.Context(), &vulns); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to list vulnerabilities"})
			return
		}

		if _, err := effectivesuppressions.ApplyEffectiveSuppressions(c.Request.Context(), db, scan, vulns); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to resolve suppressions"})
			return
		}

		// Enrich with KB entries
		var kbEntries []models.VulnKBEntry
		vulnIDs := make([]string, len(vulns))
		for i, v := range vulns {
			vulnIDs[i] = v.VulnID
		}
		if len(vulnIDs) > 0 {
			db.NewSelect().Model(&kbEntries).Where("vuln_id IN (?)", bun.In(vulnIDs)).Scan(c.Request.Context()) //nolint:errcheck
			kbMap := make(map[string]*models.VulnKBEntry, len(kbEntries))
			for i := range kbEntries {
				kbMap[kbEntries[i].VulnID] = &kbEntries[i]
			}
			for i := range vulns {
				if kb, ok := kbMap[vulns[i].VulnID]; ok {
					vulns[i].KBEntry = kb
				}
			}
		}

		// Load comments per vulnerability
		for i := range vulns {
			var comments []models.Comment
			db.NewSelect().Model(&comments).
				Where("vulnerability_id = ?", vulns[i].ID).
				OrderExpr("created_at ASC").
				Scan(c.Request.Context()) //nolint:errcheck
			vulns[i].Comments = comments
		}
		if err := scanner.AttachVulnerabilityIntelligence(c.Request.Context(), db, vulns); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load vulnerability intelligence"})
			return
		}

		// Batch-query first_seen_at for each vuln_id+pkg_name combination across
		// all OTHER completed scans of the same image. Excluding the current scan
		// means: if first_seen_at is non-null, the vulnerability existed before this
		// scan; if it is null, this is the first time we have ever seen it.
		type firstSeenRow struct {
			VulnID      string     `bun:"vuln_id"`
			PkgName     string     `bun:"pkg_name"`
			FirstSeenAt *time.Time `bun:"first_seen_at"`
		}
		var firstSeenRows []firstSeenRow
		accessibleOrgIDs, err := authz.ListAccessibleOrgIDs(c.Request.Context(), db, userID, isAdmin)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to resolve vulnerability history visibility"})
			return
		}
		firstSeenQuery := buildFirstSeenVulnerabilityQuery(db, scanID, scan.ImageName, userID, isAdmin, accessibleOrgIDs)
		if err := firstSeenQuery.GroupExpr("v.vuln_id, v.pkg_name").Scan(c.Request.Context(), &firstSeenRows); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load vulnerability history"})
			return
		}

		firstSeenMap := make(map[string]*time.Time, len(firstSeenRows))
		for i := range firstSeenRows {
			key := firstSeenRows[i].VulnID + "|" + firstSeenRows[i].PkgName
			firstSeenMap[key] = firstSeenRows[i].FirstSeenAt
		}

		// Build response with first_seen_at merged in
		response := make([]VulnerabilityResponse, len(vulns))
		for i, v := range vulns {
			key := v.VulnID + "|" + v.PkgName
			response[i] = VulnerabilityResponse{
				Vulnerability: v,
				FirstSeenAt:   firstSeenMap[key],
			}
		}

		c.JSON(http.StatusOK, gin.H{
			"data":  response,
			"total": total,
			"page":  page,
			"limit": limit,
		})
	}
}

func GetVulnerabilitySummary(db *bun.DB) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !validateIntelligenceFilter(c) {
			return
		}
		scanID, err := uuid.Parse(c.Param("id"))
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid scan ID"})
			return
		}

		if _, _, _, ok := LoadAuthorizedScan(c, db, scanID); !ok {
			return
		}

		baseQuery := db.NewSelect().
			TableExpr("vulnerabilities AS v").
			Where("v.scan_id = ?", scanID)
		baseQuery = applyVulnerabilityFilters(c, baseQuery)
		postScanChange := vulnerabilityintelligence.PostScanChangeCondition("p", "intelligence_scan")
		postScanExists := "EXISTS (SELECT 1 FROM vulnerability_postures p JOIN scans intelligence_scan ON intelligence_scan.id = p.scan_id WHERE p.finding_id = v.id AND " + postScanChange + " AND "

		fixAvailable, fixAvailableArgs := fixAvailableCondition()

		var summary VulnerabilitySummary
		if err := baseQuery.
			ColumnExpr("COUNT(*) FILTER (WHERE v.severity = 'CRITICAL') AS critical").
			ColumnExpr("COUNT(*) FILTER (WHERE v.severity = 'HIGH') AS high").
			ColumnExpr("COUNT(*) FILTER (WHERE v.severity = 'MEDIUM') AS medium").
			ColumnExpr("COUNT(*) FILTER (WHERE v.severity = 'LOW') AS low").
			ColumnExpr("COUNT(*) FILTER (WHERE "+fixAvailable+") AS with_fix", fixAvailableArgs...).
			ColumnExpr(`COUNT(*) FILTER (
				WHERE v.xray_is_blocking = true
					OR COALESCE(v.xray_watch_name, '') != ''
					OR COALESCE(jsonb_array_length(v.xray_watch_names), 0) > 0
					OR COALESCE(jsonb_array_length(v.xray_watch_policy_matches), 0) > 0
			) AS xray_policy`).
			ColumnExpr("COUNT(*) FILTER (WHERE "+postScanExists+"p.state IS NOT NULL AND p.state <> ?)) AS intelligence_changed", models.PostureStateUnchanged).
			ColumnExpr("COUNT(*) FILTER (WHERE "+postScanExists+"p.state = ?)) AS intelligence_needs_rescan", models.PostureStateNeedsRescan).
			ColumnExpr("COUNT(*) FILTER (WHERE "+postScanExists+"p.state = ?)) AS intelligence_fix_available", models.PostureStateFixAvailable).
			Scan(c.Request.Context(), &summary); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to summarize vulnerabilities"})
			return
		}

		if c.Query("include_packages") == "true" {
			packages := db.NewSelect().TableExpr("vulnerabilities AS v").Where("v.scan_id = ?", scanID)
			err := applyVulnerabilityFilters(c, packages).
				ColumnExpr("v.pkg_name AS name, COUNT(*) AS total").
				ColumnExpr("(ARRAY['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])[MAX("+severityRankExpr+") + 1] AS severity").
				ColumnExpr("COUNT(*) FILTER (WHERE v.severity = 'CRITICAL') AS critical").
				ColumnExpr("COUNT(*) FILTER (WHERE v.severity = 'HIGH') AS high").
				ColumnExpr("COUNT(*) FILTER (WHERE "+fixAvailable+") AS with_fix", fixAvailableArgs...).
				GroupExpr("v.pkg_name").OrderExpr("critical DESC, high DESC, total DESC, name ASC").Limit(5).
				Scan(c.Request.Context(), &summary.TopPackages)
			if err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to summarize packages"})
				return
			}
			findings := applyVulnerabilityFilters(c, db.NewSelect().TableExpr("vulnerabilities AS v").Where("v.scan_id = ?", scanID))
			if summary.Packages, err = loadPackagePosture(c.Request.Context(), db, scanID, findings); err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to summarize packages"})
				return
			}
		}
		c.JSON(http.StatusOK, summary)
	}
}
