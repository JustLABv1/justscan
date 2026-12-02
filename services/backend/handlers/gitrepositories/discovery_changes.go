package gitrepositories

import (
	"net/http"

	gitservice "justscan-backend/functions/gitrepositories"
	"justscan-backend/pkg/models"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/uptrace/bun"
)

func GetDiscoveryChanges(db *bun.DB) gin.HandlerFunc {
	return func(c *gin.Context) {
		repository, ok := load(c, db)
		if !ok {
			return
		}
		id, err := uuid.Parse(c.Param("runId"))
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid run ID"})
			return
		}
		var run models.GitRepositoryRun
		if err := db.NewSelect().Model(&run).Where("id = ? AND repository_id = ?", id, repository.ID).Scan(c.Request.Context()); err != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "run not found"})
			return
		}
		if run.Trigger != "dry_run" || run.Status != models.GitRepositoryRunCompleted {
			c.JSON(http.StatusBadRequest, gin.H{"error": "comparison requires a completed discovery"})
			return
		}
		changes, err := gitservice.GetDiscoveryChanges(c.Request.Context(), db, run)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to compare discovery snapshots"})
			return
		}
		c.JSON(http.StatusOK, changes)
	}
}
