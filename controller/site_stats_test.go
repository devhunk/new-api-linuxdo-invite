package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestSiteStatsDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{
				TablePrefix: fmt.Sprintf("site_stats_%d_", time.Now().UnixNano()),
			}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
			require.NoError(t, db.AutoMigrate(&model.QuotaData{}, &model.User{}, &model.Ability{}))
			t.Cleanup(func() {
				assert.NoError(t, db.Migrator().DropTable(&model.Ability{}, &model.User{}, &model.QuotaData{}))
			})
			versionSQL := "SELECT version()"
			if dialect == "sqlite" {
				versionSQL = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionSQL).Scan(&version).Error)
			t.Logf("database version: %s", version)

			previousDB, previousBatches := model.DB, model.CacheQuotaData
			previousStats, previousRefresh, previousError := siteStatsCache.stats, siteStatsCache.refreshedAt, siteStatsCache.err
			model.DB, model.CacheQuotaData = db, make(map[string]*model.QuotaData)
			t.Cleanup(func() {
				model.DB, model.CacheQuotaData = previousDB, previousBatches
				siteStatsCache.stats, siteStatsCache.refreshedAt, siteStatsCache.err = previousStats, previousRefresh, previousError
			})

			// Empty history is a genuine zero, not an unavailable statistic.
			siteStatsCache.refreshedAt = time.Time{}
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/site_stats", nil)
			GetSiteStats(ctx)
			require.Equal(t, http.StatusOK, recorder.Code)
			var payload struct {
				Success bool             `json:"success"`
				Data    map[string]int64 `json:"data"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
			assert.True(t, payload.Success)
			assert.Equal(t, map[string]int64{
				"launched_at": 1794672000, "total_tokens": 0, "total_requests": 0,
				"today_tokens": 0, "today_requests": 0, "active_users_today": 0,
				"total_users": 0, "enabled_models": 0,
				"updated_at": payload.Data["updated_at"], "server_time": payload.Data["server_time"],
			}, payload.Data)
			assert.InDelta(t, time.Now().Unix(), payload.Data["updated_at"], 2)
			assert.Equal(t, "no-store", recorder.Header().Get("Cache-Control"))

			require.NoError(t, db.Create(&[]model.User{
				{Username: "site-user-1", Password: "site-test-password", AffCode: "aff-site-user-1", Role: 1, Status: 1},
				{Username: "site-user-2", Password: "site-test-password", AffCode: "aff-site-user-2", Role: 1, Status: 1},
			}).Error)
			deletedUser := model.User{Username: "site-user-deleted", Password: "site-test-password", AffCode: "aff-site-user-deleted", Role: 1, Status: 1}
			require.NoError(t, db.Create(&deletedUser).Error)
			require.NoError(t, db.Delete(&deletedUser).Error)
			require.NoError(t, db.Create(&[]model.Ability{
				{Group: "default", Model: "model-a", ChannelId: 1, Enabled: true},
				{Group: "vip", Model: "model-a", ChannelId: 2, Enabled: true},
				{Group: "default", Model: "model-b", ChannelId: 3, Enabled: false},
			}).Error)

			// Count every user/group/model, including history before opening day;
			// the total must not overflow at the signed 32-bit boundary.
			require.NoError(t, db.Create(&[]model.QuotaData{
				{UserID: 1, ModelName: "model-a", UseGroup: "default", CreatedAt: 1, TokenUsed: 1500000000, Count: 3},
				{UserID: 2, ModelName: "model-b", UseGroup: "vip", CreatedAt: 1794672000, TokenUsed: 1500000000, Count: 5},
			}).Error)
			model.LogQuotaData(model.QuotaDataLogParams{UserID: 3, ModelName: "model-c", CreatedAt: 1794672000, TokenUsed: 75})
			todayStart := time.Now().Add(-time.Hour).Unix()
			stats, err := model.GetSiteStats(t.Context(), todayStart)
			require.NoError(t, err)
			assert.Equal(t, model.SiteStats{
				TotalTokens: 3000000075, TotalRequests: 9,
				TotalUsers: 2, EnabledModels: 1,
			}, stats)

			// After the batch is persisted and removed, the total is unchanged.
			require.NoError(t, db.Create(&model.QuotaData{UserID: 3, TokenUsed: 75, Count: 1, CreatedAt: 1794672000}).Error)
			model.CacheQuotaData = make(map[string]*model.QuotaData)
			stats, err = model.GetSiteStats(t.Context(), todayStart)
			require.NoError(t, err)
			assert.Equal(t, int64(3000000075), stats.TotalTokens)
			assert.Equal(t, int64(9), stats.TotalRequests)

			// Today's bucket is counted separately, and active users deduplicate.
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: 3, ModelName: "model-c", UseGroup: "default",
				CreatedAt: time.Now().Unix(), TokenUsed: 100, Count: 2,
			}).Error)
			stats, err = model.GetSiteStats(t.Context(), todayStart)
			require.NoError(t, err)
			assert.Equal(t, int64(3000000175), stats.TotalTokens)
			assert.Equal(t, int64(11), stats.TotalRequests)
			assert.Equal(t, int64(100), stats.TodayTokens)
			assert.Equal(t, int64(2), stats.TodayRequests)
			assert.Equal(t, int64(1), stats.ActiveUsersToday)

			siteStatsCache.refreshedAt = time.Time{}
			recorder = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/site_stats", nil)
			GetSiteStats(ctx)
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
			assert.Equal(t, int64(3000000175), payload.Data["total_tokens"])
			assert.Equal(t, int64(2), payload.Data["total_users"])
			assert.Equal(t, int64(1), payload.Data["enabled_models"])

			// A database outage cannot turn the public counter into a false zero.
			require.NoError(t, db.Migrator().DropTable(&model.QuotaData{}))
			recorder = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/site_stats", nil)
			GetSiteStats(ctx)
			assert.Equal(t, http.StatusOK, recorder.Code, "a fresh cached result survives a database outage")
			siteStatsCache.refreshedAt = time.Now().Add(-2 * time.Minute)
			recorder = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/site_stats", nil)
			GetSiteStats(ctx)
			assert.Equal(t, http.StatusServiceUnavailable, recorder.Code)
			var failed map[string]any
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &failed))
			assert.Equal(t, false, failed["success"])
			assert.NotContains(t, failed, "data")
		})
	}
}
