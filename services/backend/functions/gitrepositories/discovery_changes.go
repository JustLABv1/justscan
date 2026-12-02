package gitrepositories

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"justscan-backend/pkg/models"

	"github.com/uptrace/bun"
)

// DiscoveryChanges compares successful discovery snapshots of the same Git ref.
// Missing references are historical observations, never deletion requests.
type DiscoveryChanges struct {
	PreviousRun *models.GitRepositoryRun `json:"previous_run"`
	Added       []string                 `json:"added"`
	Removed     []string                 `json:"removed"`
	NotFound    []MissingDiscoveryImage  `json:"not_found"`
}

type MissingDiscoveryImage struct {
	models.GitRepositoryRunImage `bun:"embed"`
	LastSeenAt                   time.Time `bun:"last_seen_at" json:"last_seen_at"`
}

func GetDiscoveryChanges(ctx context.Context, db *bun.DB, run models.GitRepositoryRun) (*DiscoveryChanges, error) {
	result := &DiscoveryChanges{Added: []string{}, Removed: []string{}, NotFound: []MissingDiscoveryImage{}}
	var previous models.GitRepositoryRun
	err := db.NewSelect().Model(&previous).
		Where("repository_id = ? AND ref = ? AND trigger = ? AND status = ?", run.RepositoryID, run.Ref, "dry_run", models.GitRepositoryRunCompleted).
		Where("(created_at, id) < (?, ?)", run.CreatedAt, run.ID).
		OrderExpr("created_at DESC, id DESC").Limit(1).Scan(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return result, nil
	}
	if err != nil {
		return nil, err
	}
	result.PreviousRun = &previous
	var current, prior []models.GitRepositoryRunImage
	if err := db.NewSelect().Model(&current).Where("run_id = ?", run.ID).OrderExpr("full_ref ASC").Scan(ctx); err != nil {
		return nil, err
	}
	if err := db.NewSelect().Model(&prior).Where("run_id = ?", previous.ID).OrderExpr("full_ref ASC").Scan(ctx); err != nil {
		return nil, err
	}
	result.Added, result.Removed = discoveryRefChanges(current, prior)
	// Retain the last location of every reference absent from this snapshot,
	// including images that disappeared more than one discovery ago.
	if err := db.NewSelect().TableExpr("git_repository_run_images AS ri").
		ColumnExpr("DISTINCT ON (ri.full_ref) ri.*, r.completed_at AS last_seen_at").
		Join("JOIN git_repository_runs AS r ON r.id = ri.run_id").
		Where("r.repository_id = ? AND r.ref = ? AND r.trigger = ? AND r.status = ?", run.RepositoryID, run.Ref, "dry_run", models.GitRepositoryRunCompleted).
		Where("(r.created_at, r.id) < (?, ?)", run.CreatedAt, run.ID).
		Where("NOT EXISTS (SELECT 1 FROM git_repository_run_images AS current WHERE current.run_id = ? AND current.full_ref = ri.full_ref)", run.ID).
		OrderExpr("ri.full_ref, r.created_at DESC, r.id DESC").Scan(ctx, &result.NotFound); err != nil {
		return nil, err
	}
	return result, nil
}

func discoveryRefChanges(current, previous []models.GitRepositoryRunImage) (added, removed []string) {
	added, removed = []string{}, []string{}
	currentRefs, previousRefs := map[string]bool{}, map[string]bool{}
	for _, image := range current {
		currentRefs[image.FullRef] = true
	}
	for _, image := range previous {
		previousRefs[image.FullRef] = true
		if !currentRefs[image.FullRef] {
			removed = append(removed, image.FullRef)
		}
	}
	for _, image := range current {
		if !previousRefs[image.FullRef] {
			added = append(added, image.FullRef)
		}
	}
	return added, removed
}
