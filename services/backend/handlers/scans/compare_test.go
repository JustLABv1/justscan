package scans

import (
	"testing"

	"justscan-backend/pkg/models"
)

func TestSortCompareVulnsPutsTheMostSevereFirst(t *testing.T) {
	t.Parallel()

	vulns := []compareVuln{
		{VulnID: "CVE-5", Severity: "UNKNOWN"},
		{VulnID: "CVE-4", Severity: models.SeverityLow},
		{VulnID: "CVE-3", PkgName: "b", Severity: models.SeverityHigh, CVSSScore: 7},
		{VulnID: "CVE-3", PkgName: "a", Severity: models.SeverityHigh, CVSSScore: 7},
		{VulnID: "CVE-2", Severity: models.SeverityHigh, CVSSScore: 8},
		{VulnID: "CVE-1", Severity: models.SeverityCritical},
	}
	sortCompareVulns(vulns)

	got := ""
	for _, v := range vulns {
		got += v.VulnID + v.PkgName + " "
	}
	if want := "CVE-1 CVE-2 CVE-3a CVE-3b CVE-4 CVE-5 "; got != want {
		t.Fatalf("order = %q, want %q", got, want)
	}
}
