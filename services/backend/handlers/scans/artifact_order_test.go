package scans

import (
	"strings"
	"testing"
)

func TestArtifactOrder(t *testing.T) {
	const active = "CASE WHEN l.latest_status IN"
	newest := artifactOrder("")
	for name, want := range map[string]string{
		"image_asc":       "l.image_name ASC, l.image_tag ASC",
		"scan_count_desc": "l.scan_count DESC, l.latest_scan_at DESC",
		"risk_desc":       "l.critical_count DESC, l.high_count DESC",
		"newest":          "l.latest_scan_at DESC, l.latest_scan_id DESC",
	} {
		got := artifactOrder(name)
		if !strings.HasPrefix(got, active) || !strings.Contains(got, want) {
			t.Errorf("artifactOrder(%q) = %q, want running scans first, then %q", name, got, want)
		}
	}
	// The value ends up in SQL, so anything unknown must fall back to the default.
	if got := artifactOrder("1; DROP TABLE scans"); got != newest {
		t.Errorf("unknown sort must use the default order, got %q", got)
	}
}
