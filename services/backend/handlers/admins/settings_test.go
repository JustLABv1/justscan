package admins

import (
	"testing"

	"justscan-backend/scanner"
)

func TestApplyEffectiveScannerSettings(t *testing.T) {
	t.Parallel()

	effective := scanner.ScannerSettings{EnableTrivy: true, EnableGrype: false, Concurrency: 5, CommandTimeoutSeconds: 900, DBMaxAgeHours: 48}

	result := map[string]string{}
	applyEffectiveScannerSettings(result, effective)
	for key, want := range map[string]string{
		"scanner.enable_trivy":     "true",
		"scanner.enable_grype":     "false",
		"scanner.concurrency":      "5",
		"scanner.timeout_seconds":  "900",
		"scanner.db_max_age_hours": "48",
	} {
		if result[key] != want {
			t.Errorf("%s = %q, want %q", key, result[key], want)
		}
	}

	stored := map[string]string{"scanner.enable_grype": "true", "scanner.timeout_seconds": "60"}
	applyEffectiveScannerSettings(stored, effective)
	if stored["scanner.enable_grype"] != "true" || stored["scanner.timeout_seconds"] != "60" || stored["scanner.command_timeout_seconds"] != "60" {
		t.Errorf("saved values were replaced: %v", stored)
	}
}
