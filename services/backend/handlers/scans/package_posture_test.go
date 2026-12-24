package scans

import (
	"context"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/pgdialect"
)

func TestLoadPackagePosture(t *testing.T) {
	for _, test := range []struct {
		name  string
		sbom  int
		total int64
	}{
		{name: "without an SBOM", sbom: 0},
		{name: "counts clean packages", sbom: 412, total: 412},
		{name: "never fewer than the affected packages", sbom: 2, total: 3},
	} {
		t.Run(test.name, func(t *testing.T) {
			sqlDB, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			db := bun.NewDB(sqlDB, pgdialect.New())
			defer db.Close()
			mock.ExpectQuery("sbom_components").WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(test.sbom))
			if test.sbom > 0 {
				mock.ExpectQuery("GROUP BY v.pkg_name").WillReturnRows(
					sqlmock.NewRows([]string{"critical", "high", "medium", "low", "unknown"}).AddRow(0, 2, 0, 0, 1))
			}
			findings := db.NewSelect().TableExpr("vulnerabilities AS v")
			posture, err := loadPackagePosture(context.Background(), db, uuid.New(), findings)
			if err != nil {
				t.Fatal(err)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
			if test.sbom == 0 {
				if posture != nil {
					t.Fatalf("expected no posture, got %+v", posture)
				}
				return
			}
			if posture.Total != test.total || posture.High != 2 || posture.Unknown != 1 {
				t.Fatalf("unexpected posture %+v", posture)
			}
		})
	}
}
