package model

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestContentGuardSuspensionDatabaseMatrix(t *testing.T) {
	for _, dialect := range []common.DatabaseType{common.DatabaseTypeSQLite, common.DatabaseTypeMySQL, common.DatabaseTypePostgreSQL} {
		t.Run(string(dialect), func(t *testing.T) {
			useContentGuardSuspensionDB(t, dialect)
			t.Run("rolling window and manual clear", testContentGuardSuspensionLifecycle)
			t.Run("concurrent hits", testContentGuardSuspensionConcurrentHits)
			t.Run("migrates an existing user", testContentGuardSuspensionMigration)
		})
	}
}

func useContentGuardSuspensionDB(t *testing.T, dialect common.DatabaseType) {
	t.Helper()
	var driver gorm.Dialector
	switch dialect {
	case common.DatabaseTypeSQLite:
		// Use a deferred transaction with real concurrent connections, so
		// the test exercises the application-level SQLite write lock.
		databasePath := filepath.Join(t.TempDir(), "guard.db")
		driver = sqlite.Open(databasePath + "?_pragma=busy_timeout(10000)&_pragma=journal_mode(WAL)")
	case common.DatabaseTypeMySQL:
		dsn := os.Getenv("TEST_MYSQL_DSN")
		if dsn == "" {
			t.Skip("TEST_MYSQL_DSN is not configured")
		}
		driver = mysql.Open(dsn)
	case common.DatabaseTypePostgreSQL:
		dsn := os.Getenv("TEST_POSTGRES_DSN")
		if dsn == "" {
			t.Skip("TEST_POSTGRES_DSN is not configured")
		}
		driver = postgres.Open(dsn)
	}
	prefix := fmt.Sprintf("guard_test_%x_", time.Now().UnixNano())
	db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: prefix}})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(8)

	previousDB, previousType, previousRedis := DB, common.MainDatabaseType(), common.RedisEnabled
	DB = db
	common.SetMainDatabaseType(dialect)
	common.RedisEnabled = false
	initCol()
	t.Cleanup(func() {
		assert.NoError(t, db.Migrator().DropTable(&UserSession{}, &User{}))
		assert.NoError(t, sqlDB.Close())
		DB = previousDB
		common.SetMainDatabaseType(previousType)
		common.RedisEnabled = previousRedis
		initCol()
	})

	require.NoError(t, db.AutoMigrate(&User{}, &UserSession{}))
	require.NoError(t, db.AutoMigrate(&User{}, &UserSession{}))
	var version string
	query := "SELECT version()"
	if dialect == common.DatabaseTypeSQLite {
		query = "SELECT sqlite_version()"
	}
	require.NoError(t, db.Raw(query).Scan(&version).Error)
	t.Logf("database version: %s", version)
}

func testContentGuardSuspensionLifecycle(t *testing.T) {
	const password = "sample password for model test"
	hash, err := common.HashAccountPassword(password)
	require.NoError(t, err)
	user := User{
		Username: "guard_lifecycle", Password: hash, Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, AffCode: "guard_lifecycle",
	}
	require.NoError(t, DB.Create(&user).Error)
	now := common.GetTimestamp()
	previous := newTestUserSession("guard-previous-session", user.Id, now)
	require.NoError(t, CreateAuthorizedUserSession(previous))

	until, err := RecordContentGuardRejection(user.Id, "old", now-contentGuardWindowSeconds)
	require.NoError(t, err)
	assert.Zero(t, until)
	for _, reqID := range []string{"a", "a", "b", "c", "d"} {
		until, err := RecordContentGuardRejection(user.Id, reqID, now)
		require.NoError(t, err)
		assert.Zero(t, until)
	}

	until, err = RecordContentGuardRejection(user.Id, "e", now)
	require.NoError(t, err)
	assert.Equal(t, now+contentGuardSuspensionSeconds, until)
	suspended, err := GetSelfUserById(user.Id)
	require.NoError(t, err)
	assert.Equal(t, until, suspended.SuspendedUntil)
	assert.EqualValues(t, 2, suspended.AuthVersion)
	assert.Equal(t, common.UserStatusEnabled, suspended.Status)
	staleLogin := newTestUserSession("guard-stale-login", user.Id, now)
	require.ErrorIs(t, CreateAuthorizedUserSession(staleLogin), ErrUserSessionInactive)
	storedPrevious, err := GetUserSessionBySID(previous.SID)
	require.NoError(t, err)
	assert.Equal(t, UserSessionStatusRevoked, storedPrevious.Status)
	assert.Equal(t, "content_guard_suspension", storedPrevious.RevokedReason)
	activeCount, err := CountActiveUserSessions(user.Id, until+1)
	require.NoError(t, err)
	assert.Zero(t, activeCount)
	activeSessions, err := ListActiveUserSessions(user.Id, previous.SID, until+1)
	require.NoError(t, err)
	assert.Empty(t, activeSessions)

	sameAccount := User{Username: user.Username, Password: password}
	assert.ErrorIs(t, sameAccount.ValidateAndFill(), ErrInvalidCredentials)

	unchanged, err := RecordContentGuardRejection(user.Id, "retry-while-suspended", until-1)
	require.NoError(t, err)
	assert.Zero(t, unchanged)
	unchanged, err = RecordContentGuardRejection(user.Id, "first-after-expiry", until)
	require.NoError(t, err)
	assert.Zero(t, unchanged)

	assert.ErrorIs(t, ClearContentGuardSuspension(user.Id, common.RoleCommonUser), ErrContentGuardSuspensionPermission)
	require.NoError(t, ClearContentGuardSuspension(user.Id, common.RoleAdminUser))
	require.NoError(t, ClearContentGuardSuspension(user.Id, common.RoleAdminUser))
	require.NoError(t, suspended.Update(false))
	sameAccount = User{Username: user.Username, Password: password}
	require.NoError(t, sameAccount.ValidateAndFill())
	assert.Zero(t, sameAccount.SuspendedUntil)
	assert.Empty(t, sameAccount.ContentGuardHits)
	assert.EqualValues(t, 3, sameAccount.AuthVersion)
	require.ErrorIs(t, CreateAuthorizedUserSession(staleLogin), ErrUserSessionInactive)
	newLogin := newTestUserSession("guard-fresh-login", user.Id, now)
	newLogin.UserAuthVersion = sameAccount.AuthVersion
	require.NoError(t, CreateAuthorizedUserSession(newLogin))

	for _, user := range []User{
		{Username: "guard_admin", AffCode: "guard_admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled},
		{Username: "guard_disabled", AffCode: "guard_disabled", Role: common.RoleCommonUser, Status: common.UserStatusDisabled},
	} {
		require.NoError(t, DB.Create(&user).Error)
		for n := range contentGuardThreshold {
			until, err := RecordContentGuardRejection(user.Id, fmt.Sprint(n), now)
			require.NoError(t, err)
			assert.Zero(t, until)
		}
		var persisted User
		require.NoError(t, DB.First(&persisted, user.Id).Error)
		assert.Empty(t, persisted.ContentGuardHits)
		assert.Zero(t, persisted.SuspendedUntil)
		if user.Role == common.RoleAdminUser {
			assert.ErrorIs(t, ClearContentGuardSuspension(user.Id, common.RoleAdminUser), ErrContentGuardSuspensionPermission)
		}
	}

	require.NoError(t, DB.Model(&user).Updates(map[string]any{
		"status": common.UserStatusDisabled, "suspended_until": until,
	}).Error)
	require.NoError(t, ClearContentGuardSuspension(user.Id, common.RoleAdminUser))
	manuallyDisabled, err := GetUserById(user.Id, false)
	require.NoError(t, err)
	assert.Equal(t, common.UserStatusDisabled, manuallyDisabled.Status)
	assert.Zero(t, manuallyDisabled.SuspendedUntil)
}

func testContentGuardSuspensionConcurrentHits(t *testing.T) {
	user := User{
		Username: "guard_concurrent", AffCode: "guard_concurrent",
		Role: common.RoleCommonUser, Status: common.UserStatusEnabled,
	}
	require.NoError(t, DB.Create(&user).Error)
	requestIDs := []string{"1", "2", "3", "3", "4", "5"}
	type result struct {
		until int64
		err   error
	}
	results := make(chan result, len(requestIDs))
	start := make(chan struct{})
	now := common.GetTimestamp()
	for _, id := range requestIDs {
		go func() {
			<-start
			until, err := RecordContentGuardRejection(user.Id, id, now)
			results <- result{until: until, err: err}
		}()
	}
	close(start)
	var suspensions int
	for range requestIDs {
		got := <-results
		assert.NoError(t, got.err)
		if got.until > 0 {
			suspensions++
			assert.Equal(t, now+contentGuardSuspensionSeconds, got.until)
		}
	}
	assert.Equal(t, 1, suspensions)
	var persisted User
	require.NoError(t, DB.First(&persisted, user.Id).Error)
	assert.Empty(t, persisted.ContentGuardHits)
	assert.Equal(t, now+contentGuardSuspensionSeconds, persisted.SuspendedUntil)
	assert.EqualValues(t, 2, persisted.AuthVersion)
}

func testContentGuardSuspensionMigration(t *testing.T) {
	user := User{
		Username: "guard_existing", AffCode: "guard_existing",
		Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 4,
	}
	require.NoError(t, DB.Create(&user).Error)
	// Recreate the preceding users schema by removing the two added columns.
	require.NoError(t, DB.Migrator().DropColumn(&User{}, "ContentGuardHits"))
	require.NoError(t, DB.Migrator().DropColumn(&User{}, "SuspendedUntil"))
	require.NoError(t, DB.AutoMigrate(&User{}))
	require.NoError(t, DB.AutoMigrate(&User{}))
	profile, err := GetSelfUserById(user.Id)
	require.NoError(t, err)
	assert.Equal(t, user.Username, profile.Username)
	assert.Equal(t, user.AuthVersion, profile.AuthVersion)
	assert.Zero(t, profile.SuspendedUntil)
	require.True(t, DB.Migrator().HasIndex(&User{}, "Username"))
	require.Error(t, DB.Create(&User{Username: user.Username, AffCode: "different"}).Error)
}

func TestContentGuardSuspensionCacheRejectsStaleMetadata(t *testing.T) {
	setupUserUpdateTestState(t)
	useUserCacheMiniRedis(t)
	user := createUserBindTestUser(t)
	require.NoError(t, populateUserCache(user))
	stale := user.ToBaseUser()
	now := common.GetTimestamp()
	session := newTestUserSession("guard-cache-session", user.Id, now)
	require.NoError(t, CreateAuthorizedUserSession(session))
	_, err := GetUserSessionCached(session.SID)
	require.NoError(t, err)
	for n := range contentGuardThreshold {
		_, err := RecordContentGuardRejection(user.Id, fmt.Sprint(n), now)
		require.NoError(t, err)
	}

	cached, err := GetUserCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, now+contentGuardSuspensionSeconds, cached.SuspendedUntil)
	_, err = GetUserSessionCached(session.SID)
	assert.ErrorIs(t, err, ErrUserSessionInactive)
	assert.ErrorIs(t, writeUserCache(stale, true), ErrUserAuthCachePending)
	require.NoError(t, ClearContentGuardSuspension(user.Id, common.RoleAdminUser))
	assert.ErrorIs(t, writeUserCache(cached, true), ErrUserAuthCachePending)
	cleared, err := GetUserCache(user.Id)
	require.NoError(t, err)
	assert.Zero(t, cleared.SuspendedUntil)
}
