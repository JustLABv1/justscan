package scans

import (
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestPolicyFailureConditionScopes(t *testing.T) {
	org := uuid.New()
	tests := []struct {
		name            string
		scoped, isAdmin bool
		accessible      []uuid.UUID
		wantOrgClause   string
		wantArgs        int
	}{
		{"organization workspace", true, false, []uuid.UUID{org}, "cr.org_id = ?", 1},
		{"organization workspace as administrator", true, true, nil, "cr.org_id = ?", 1},
		{"personal workspace", false, false, []uuid.UUID{org}, "cr.org_id IN (?)", 1},
		{"administrator without scope", false, true, nil, "compliance_results", 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			condition, args := policyFailureCondition("l.id", "l.external_status", org, tt.scoped, tt.isAdmin, tt.accessible)
			if !strings.Contains(condition, tt.wantOrgClause) || !strings.Contains(condition, "blocked_by_xray_policy") {
				t.Errorf("unexpected condition %q", condition)
			}
			if len(args) != tt.wantArgs || strings.Count(condition, "?") != tt.wantArgs {
				t.Errorf("got %d args for %q, want %d", len(args), condition, tt.wantArgs)
			}
			if strings.Count(condition, "(") != strings.Count(condition, ")") {
				t.Errorf("unbalanced condition %q", condition)
			}
		})
	}

	// Without any organization, policy results of others must stay out.
	condition, _ := policyFailureCondition("l.id", "l.external_status", uuid.Nil, false, false, nil)
	if strings.Contains(condition, "compliance_results") {
		t.Errorf("user without organizations must not match policy results: %q", condition)
	}
}
