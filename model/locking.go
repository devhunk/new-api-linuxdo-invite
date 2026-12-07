package model

import (
	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// lockForUpdate makes the next query emit SELECT ... FOR UPDATE so the matched
// rows stay locked until the surrounding transaction ends.
//
// GORM v2 silently ignores the legacy `Set("gorm:query_option", "FOR UPDATE")`
// from GORM v1, so that form does not lock anything. Always use this helper
// instead.
//
// SQLite has no FOR UPDATE syntax (the clause would be a syntax error), so it
// is skipped there; SQLite's single-writer model makes one of two conflicting
// transactions fail instead of both committing.
func lockForUpdate(tx *gorm.DB) *gorm.DB {
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		return tx
	}
	return tx.Clauses(clause.Locking{Strength: "UPDATE"})
}

func lockUserForAuthWrite(tx *gorm.DB, userID int, columns ...string) (User, error) {
	var user User
	// The default SQLite DSN already begins an immediate transaction. A custom
	// deferred DSN also needs a write before the read to avoid a stale snapshot.
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		if err := tx.Model(&User{}).Where("id = ?", userID).
			UpdateColumn("auth_version", gorm.Expr("auth_version")).Error; err != nil {
			return user, err
		}
	}
	err := lockForUpdate(tx).Select(columns).First(&user, userID).Error
	return user, err
}
