package admins

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"justscan-backend/config"
	"justscan-backend/middlewares"
	"justscan-backend/pkg/models"
	"justscan-backend/scanner"

	"github.com/gin-gonic/gin"
	"github.com/uptrace/bun"
)

const (
	maintenanceEnabledKey = "maintenance.enabled"
	maintenanceMessageKey = "maintenance.message"
)

func upsertSystemSetting(c *gin.Context, db *bun.DB, key string, value string) error {
	setting := &models.SystemSetting{
		Key:       key,
		Value:     value,
		UpdatedAt: time.Now(),
	}

	_, err := db.NewInsert().Model(setting).
		On("CONFLICT (key) DO UPDATE").
		Set("value = EXCLUDED.value, updated_at = EXCLUDED.updated_at").
		Exec(c.Request.Context())

	if err == nil {
		if resolver := config.GetResolver(); resolver != nil {
			resolver.Invalidate(key)
		}
	}
	return err
}

// applyEffectiveScannerSettings fills in scanner values that were never saved in
// the database, so the admin page shows what the config file or environment
// actually set instead of its own defaults.
func applyEffectiveScannerSettings(result map[string]string, effective scanner.ScannerSettings) {
	// `timeout_seconds` was the original admin API key. Keep returning it as
	// an alias while persistence uses the canonical command_timeout_seconds
	// name consumed by scanner processes.
	if value, ok := result["scanner.command_timeout_seconds"]; ok {
		if _, exists := result["scanner.timeout_seconds"]; !exists {
			result["scanner.timeout_seconds"] = value
		}
	}
	if value, ok := result["scanner.timeout_seconds"]; ok {
		if _, exists := result["scanner.command_timeout_seconds"]; !exists {
			result["scanner.command_timeout_seconds"] = value
		}
	}
	for key, value := range map[string]string{
		"scanner.enable_trivy":                  strconv.FormatBool(effective.EnableTrivy),
		"scanner.enable_grype":                  strconv.FormatBool(effective.EnableGrype),
		"scanner.enable_osv_java_augmentation":  strconv.FormatBool(effective.EnableOSVJavaAugmentation),
		"scanner.concurrency":                   strconv.Itoa(effective.Concurrency),
		"scanner.command_timeout_seconds":       strconv.Itoa(effective.CommandTimeoutSeconds),
		"scanner.timeout_seconds":               strconv.Itoa(effective.CommandTimeoutSeconds),
		"scanner.db_max_age_hours":              strconv.Itoa(effective.DBMaxAgeHours),
		"scanner.xray_concurrency":              strconv.Itoa(effective.XrayConcurrency),
		"scanner.xray_max_active":               strconv.Itoa(effective.XrayMaxActive),
		"scanner.xray_warmup_timeout_seconds":   strconv.Itoa(effective.XrayWarmupTimeoutSeconds),
		"scanner.xray_provider_timeout_seconds": strconv.Itoa(effective.XrayProviderTimeoutSeconds),
		"scanner.xray_timeout_seconds":          strconv.Itoa(effective.XrayTimeoutSeconds),
	} {
		if _, exists := result[key]; !exists {
			result[key] = value
		}
	}
}

// GetSettings returns all system settings.
func GetSettings(c *gin.Context, db *bun.DB) {
	var settings []models.SystemSetting
	db.NewSelect().Model(&settings).Scan(c.Request.Context()) //nolint:errcheck

	result := make(map[string]string)
	for _, s := range settings {
		result[s.Key] = s.Value
	}
	applyEffectiveScannerSettings(result, scanner.EffectiveScannerSettings())
	c.JSON(http.StatusOK, result)
}

// UpdateMaintenanceSettings updates the user-facing maintenance mode settings.
func UpdateMaintenanceSettings(c *gin.Context, db *bun.DB) {
	var req struct {
		Enabled bool   `json:"enabled"`
		Message string `json:"message"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return
	}

	message := strings.TrimSpace(req.Message)
	if message == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "maintenance message cannot be empty"})
		return
	}
	if len(message) > 500 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "maintenance message must be 500 characters or fewer"})
		return
	}

	enabledValue := "false"
	if req.Enabled {
		enabledValue = "true"
	}
	if err := upsertSystemSetting(c, db, maintenanceEnabledKey, enabledValue); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update maintenance mode"})
		return
	}
	if err := upsertSystemSetting(c, db, maintenanceMessageKey, message); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update maintenance message"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"enabled": req.Enabled, "message": message})
}

// UpdatePublicScanEnabled enables or disables the public scan feature.
func UpdatePublicScanEnabled(c *gin.Context, db *bun.DB) {
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return
	}

	value := "false"
	if req.Enabled {
		value = "true"
	}

	if err := upsertSystemSetting(c, db, "public_scan_enabled", value); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update setting"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"enabled": req.Enabled})
}

// UpdateRateLimit updates the public scan rate limit per hour.
func UpdateRateLimit(c *gin.Context, db *bun.DB) {
	var req struct {
		Limit int `json:"limit"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Limit < 1 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "limit must be a positive integer"})
		return
	}

	if err := upsertSystemSetting(c, db, "public_scan_rate_limit", strconv.Itoa(req.Limit)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update rate limit"})
		return
	}

	middlewares.SetPublicScanRateLimit(req.Limit)

	c.JSON(http.StatusOK, gin.H{"limit": req.Limit})
}

// UpdateRegistrationRateLimit updates the registration rate limit per IP per hour.
func UpdateRegistrationRateLimit(c *gin.Context, db *bun.DB) {
	var req struct {
		Limit int `json:"limit"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Limit < 1 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "limit must be a positive integer"})
		return
	}

	if err := upsertSystemSetting(c, db, "register_rate_limit", strconv.Itoa(req.Limit)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update registration rate limit"})
		return
	}

	middlewares.SetAuthRegisterRateLimit(req.Limit)

	c.JSON(http.StatusOK, gin.H{"limit": req.Limit})
}

// UpdateAPILogRetention updates the retention period (in days) for api_request_logs.
func UpdateAPILogRetention(c *gin.Context, db *bun.DB) {
	var req struct {
		Days int `json:"days"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Days < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "days must be a non-negative integer"})
		return
	}
	if err := upsertSystemSetting(c, db, "api_log_retention_days", strconv.Itoa(req.Days)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update API log retention"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"days": req.Days})
}

// UpdateXRayLogRetention updates the retention period (in days) for xray_request_logs.
func UpdateXRayLogRetention(c *gin.Context, db *bun.DB) {
	var req struct {
		Days int `json:"days"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Days < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "days must be a non-negative integer"})
		return
	}
	if err := upsertSystemSetting(c, db, "xray_log_retention_days", strconv.Itoa(req.Days)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update xRay log retention"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"days": req.Days})
}

// UpdateScannerSettings updates DB-backed scanner settings.
func UpdateScannerSettings(c *gin.Context, db *bun.DB) {
	var req struct {
		XrayConcurrency            *int `json:"xray_concurrency"`
		XrayMaxActive              *int `json:"xray_max_active"`
		XrayWarmupTimeoutSeconds   *int `json:"xray_warmup_timeout_seconds"`
		XrayProviderTimeoutSeconds *int `json:"xray_provider_timeout_seconds"`
		XrayTimeoutSeconds         *int `json:"xray_timeout_seconds"`

		EnableTrivy               *bool `json:"enable_trivy"`
		EnableGrype               *bool `json:"enable_grype"`
		Concurrency               *int  `json:"concurrency"`
		TimeoutSeconds            *int  `json:"timeout_seconds"`
		CommandTimeoutSeconds     *int  `json:"command_timeout_seconds"`
		DBMaxAgeHours             *int  `json:"db_max_age_hours"`
		EnableOSVJavaAugmentation *bool `json:"enable_osv_java_augmentation"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	boolStr := func(v bool) string {
		if v {
			return "true"
		}
		return "false"
	}
	settings := map[string]string{}
	if req.EnableTrivy != nil {
		settings["scanner.enable_trivy"] = boolStr(*req.EnableTrivy)
	}
	if req.EnableGrype != nil {
		settings["scanner.enable_grype"] = boolStr(*req.EnableGrype)
	}
	if req.Concurrency != nil {
		if *req.Concurrency < 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "concurrency must be >= 1"})
			return
		}
		settings["scanner.concurrency"] = strconv.Itoa(*req.Concurrency)
	}
	timeoutSeconds := req.TimeoutSeconds
	if req.CommandTimeoutSeconds != nil {
		// Accept the canonical name as well as the original admin API field.
		timeoutSeconds = req.CommandTimeoutSeconds
	}
	if timeoutSeconds != nil {
		if *timeoutSeconds < 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "timeout_seconds must be >= 1"})
			return
		}
		settings["scanner.command_timeout_seconds"] = strconv.Itoa(*timeoutSeconds)
	}
	if req.DBMaxAgeHours != nil {
		if *req.DBMaxAgeHours < 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "db_max_age_hours must be >= 1"})
			return
		}
		settings["scanner.db_max_age_hours"] = strconv.Itoa(*req.DBMaxAgeHours)
	}
	if req.EnableOSVJavaAugmentation != nil {
		settings["scanner.enable_osv_java_augmentation"] = boolStr(*req.EnableOSVJavaAugmentation)
	}
	if req.XrayConcurrency != nil {
		if *req.XrayConcurrency < 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "xray_concurrency must be >= 1"})
			return
		}
		settings["scanner.xray_concurrency"] = strconv.Itoa(*req.XrayConcurrency)
	}
	if req.XrayMaxActive != nil {
		if *req.XrayMaxActive < 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "xray_max_active must be >= 1"})
			return
		}
		settings["scanner.xray_max_active"] = strconv.Itoa(*req.XrayMaxActive)
	}
	if req.XrayWarmupTimeoutSeconds != nil {
		if *req.XrayWarmupTimeoutSeconds < 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "xray_warmup_timeout_seconds must be >= 1"})
			return
		}
		settings["scanner.xray_warmup_timeout_seconds"] = strconv.Itoa(*req.XrayWarmupTimeoutSeconds)
	}
	if req.XrayProviderTimeoutSeconds != nil {
		if *req.XrayProviderTimeoutSeconds < 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "xray_provider_timeout_seconds must be >= 1"})
			return
		}
		settings["scanner.xray_provider_timeout_seconds"] = strconv.Itoa(*req.XrayProviderTimeoutSeconds)
	}
	if req.XrayTimeoutSeconds != nil {
		if *req.XrayTimeoutSeconds < 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "xray_timeout_seconds must be >= 1"})
			return
		}
		settings["scanner.xray_timeout_seconds"] = strconv.Itoa(*req.XrayTimeoutSeconds)
	}
	for key, value := range settings {
		if err := upsertSystemSetting(c, db, key, value); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update setting: " + key})
			return
		}
	}
	restartRequired := make([]string, 0, 3)
	if req.XrayConcurrency != nil {
		restartRequired = append(restartRequired, "xray_concurrency")
	}
	if req.XrayMaxActive != nil {
		restartRequired = append(restartRequired, "xray_max_active")
	}
	if req.Concurrency != nil {
		// Worker goroutines are intentionally fixed at process start. This is
		// explicit so an operator knows a concurrency change takes effect on
		// the next backend restart instead of believing capacity changed live.
		restartRequired = append(restartRequired, "concurrency")
	}
	c.JSON(http.StatusOK, gin.H{
		"updated":          settings,
		"restart_required": restartRequired,
		"live_applies": []string{
			"enable_trivy", "enable_grype", "command_timeout_seconds",
			"db_max_age_hours", "enable_osv_java_augmentation",
			"xray_warmup_timeout_seconds", "xray_provider_timeout_seconds", "xray_timeout_seconds",
		},
	})
}

// UpdateAuthSettings updates DB-backed authentication settings.
func UpdateAuthSettings(c *gin.Context, db *bun.DB) {
	var req struct {
		LocalAuthEnabled *bool `json:"local_auth_enabled"`
		SignInEnabled    *bool `json:"sign_in_enabled"`
		SignUpEnabled    *bool `json:"sign_up_enabled"`
		SSOOnly          *bool `json:"sso_only"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if req.LocalAuthEnabled == nil && req.SignInEnabled == nil && req.SignUpEnabled == nil && req.SSOOnly == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "no settings provided"})
		return
	}
	settings := map[string]bool{}
	if req.LocalAuthEnabled != nil {
		settings["auth.local_enabled"] = *req.LocalAuthEnabled
	}
	if req.SignInEnabled != nil {
		settings["auth.sign_in_enabled"] = *req.SignInEnabled
	}
	if req.SignUpEnabled != nil {
		settings["auth.sign_up_enabled"] = *req.SignUpEnabled
	}
	if req.SSOOnly != nil {
		settings["auth.sso_only"] = *req.SSOOnly
	}
	for key, enabled := range settings {
		if err := upsertSystemSetting(c, db, key, strconv.FormatBool(enabled)); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update auth settings"})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"local_auth_enabled": config.LocalAuthEnabled(),
		"sign_in_enabled":    config.SignInEnabled(),
		"sign_up_enabled":    config.SignUpEnabled(),
		"sso_only":           config.SSOOnly(),
	})
}
