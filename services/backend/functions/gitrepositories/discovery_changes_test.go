package gitrepositories

import (
	"context"
	"reflect"
	"testing"
	"time"

	"justscan-backend/pkg/models"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/pgdialect"
)

func TestDiscoveryRefChanges(t *testing.T) {
	images := func(refs ...string) []models.GitRepositoryRunImage {
		result := []models.GitRepositoryRunImage{}
		for _, ref := range refs {
			result = append(result, models.GitRepositoryRunImage{FullRef: ref})
		}
		return result
	}
	for _, test := range []struct {
		name              string
		current, previous []models.GitRepositoryRunImage
		added, removed    []string
	}{
		{"unchanged", images("app:1"), images("app:1"), []string{}, []string{}},
		{"tag changed", images("app:2"), images("app:1"), []string{"app:2"}, []string{"app:1"}},
		{"empty current snapshot", images(), images("app:1"), []string{}, []string{"app:1"}},
		{"reintroduced reference", images("app:1", "app:2"), images("app:2"), []string{"app:1"}, []string{}},
		{"digest changed", images("app@sha256:new"), images("app@sha256:old"), []string{"app@sha256:new"}, []string{"app@sha256:old"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			added, removed := discoveryRefChanges(test.current, test.previous)
			if !reflect.DeepEqual(added, test.added) || !reflect.DeepEqual(removed, test.removed) {
				t.Fatalf("got added %v removed %v; want added %v removed %v", added, removed, test.added, test.removed)
			}
		})
	}
}

func TestDiscoveryChangesKeepsHistoricalLocations(t *testing.T) {
	sqlDB, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	db := bun.NewDB(sqlDB, pgdialect.New())
	defer db.Close()
	now := time.Now().UTC().Truncate(time.Second)
	repositoryID, runID, previousID := uuid.New(), uuid.New(), uuid.New()
	run := models.GitRepositoryRun{ID: runID, RepositoryID: repositoryID, Ref: "main", CreatedAt: now}
	// The prior snapshot must be from this repository and Git ref, successful,
	// dry-run only, and older than the snapshot being compared.
	mock.ExpectQuery("SELECT .*repository_id = '" + repositoryID.String() + "' AND ref = 'main' AND trigger = 'dry_run' AND status = 'completed'.*created_at, id.*<.*ORDER BY created_at DESC, id DESC").
		WillReturnRows(sqlmock.NewRows([]string{"id", "repository_id", "ref", "completed_at"}).AddRow(previousID, repositoryID, "main", now.Add(-time.Hour)))
	mock.ExpectQuery("SELECT .*git_repository_run_images.*run_id = '" + runID.String() + "'").
		WillReturnRows(sqlmock.NewRows([]string{"full_ref"}).AddRow("app:2"))
	mock.ExpectQuery("SELECT .*git_repository_run_images.*run_id = '" + previousID.String() + "'").
		WillReturnRows(sqlmock.NewRows([]string{"full_ref"}).AddRow("app:1"))
	mock.ExpectQuery("SELECT DISTINCT ON .*r.repository_id = '" + repositoryID.String() + "' AND r.ref = 'main' AND r.trigger = 'dry_run' AND r.status = 'completed'.*NOT EXISTS.*current.run_id = '" + runID.String() + "'.*current.full_ref = ri.full_ref").
		WillReturnRows(sqlmock.NewRows([]string{"id", "run_id", "full_ref", "locations", "last_seen_at"}).
			AddRow(uuid.New(), previousID, "app:1", `{"items":[{"file":"deploy.yaml","path":"spec.image"}]}`, now.Add(-time.Hour)).
			AddRow(uuid.New(), uuid.New(), "older:1", `{"items":[]}`, now.Add(-24*time.Hour)))
	changes, err := GetDiscoveryChanges(context.Background(), db, run)
	if err != nil {
		t.Fatal(err)
	}
	if len(changes.NotFound) != 2 || changes.NotFound[0].FullRef != "app:1" || changes.NotFound[0].Locations["items"] == nil || !changes.NotFound[0].LastSeenAt.Equal(now.Add(-time.Hour)) {
		t.Fatalf("historical references lost their metadata: %#v", changes.NotFound)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestFirstDiscoveryHasNoComparison(t *testing.T) {
	sqlDB, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	db := bun.NewDB(sqlDB, pgdialect.New())
	defer db.Close()
	mock.ExpectQuery("SELECT .*git_repository_runs").WillReturnRows(sqlmock.NewRows([]string{"id"}))
	changes, err := GetDiscoveryChanges(context.Background(), db, models.GitRepositoryRun{})
	if err != nil {
		t.Fatal(err)
	}
	if changes.PreviousRun != nil || len(changes.Added) != 0 || changes.NotFound == nil {
		t.Fatalf("first discovery must have no invented comparison: %#v", changes)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}
