package scans

import (
	"justscan-backend/pkg/models"

	"github.com/google/uuid"
	"github.com/uptrace/bun"
)

// policyFailureCondition tells whether a scan failed a policy: Xray blocked it,
// or an organization policy the caller may see reports "fail". In an
// organization workspace only that organization's policies count; elsewhere all
// of the caller's organizations do (every organization for administrators).
// This is the same rule the dashboard uses for its "Policy failures" number.
func policyFailureCondition(scanIDExpr, externalStatusExpr string, orgID uuid.UUID, scoped, isAdmin bool, accessibleOrgIDs []uuid.UUID) (string, []interface{}) {
	blocked := "COALESCE(" + externalStatusExpr + ", '') = '" + models.ScanExternalStatusBlockedByXrayPolicy + "'"
	failed := "EXISTS (SELECT 1 FROM compliance_results cr WHERE cr.scan_id::text = " + scanIDExpr + "::text AND cr.status = 'fail'"
	switch {
	case scoped:
		return "(" + blocked + " OR " + failed + " AND cr.org_id = ?))", []interface{}{orgID}
	case isAdmin:
		return "(" + blocked + " OR " + failed + "))", nil
	case len(accessibleOrgIDs) == 0:
		return "(" + blocked + ")", nil
	default:
		return "(" + blocked + " OR " + failed + " AND cr.org_id IN (?)))", []interface{}{bun.In(accessibleOrgIDs)}
	}
}
