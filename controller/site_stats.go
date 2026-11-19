package controller

import (
	"context"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

var siteLocation = time.FixedZone("UTC+8", 8*60*60)

// The site's opening date is independent of process restarts and upgrades.
var siteLaunchedAt = time.Date(2026, time.November, 15, 0, 0, 0, 0, siteLocation).Unix()

var siteStatsCache struct {
	sync.Mutex
	stats       model.SiteStats
	refreshedAt time.Time
	err         error
}

var siteTrendCache struct {
	sync.Mutex
	points      []model.SiteTrendPoint
	refreshedAt time.Time
	err         error
}

// GetSiteStats exposes only site-wide aggregates, never per-user usage.
func GetSiteStats(c *gin.Context) {
	siteStatsCache.Lock()
	ttl := time.Minute
	if siteStatsCache.err != nil {
		ttl = 10 * time.Second
	}
	if time.Since(siteStatsCache.refreshedAt) >= ttl {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 3*time.Second)
		now := time.Now().In(siteLocation)
		todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, siteLocation).Unix()
		siteStatsCache.stats, siteStatsCache.err = model.GetSiteStats(ctx, todayStart)
		cancel()
		siteStatsCache.refreshedAt = time.Now()
	}
	stats, updatedAt, err := siteStatsCache.stats, siteStatsCache.refreshedAt.Unix(), siteStatsCache.err
	siteStatsCache.Unlock()

	c.Header("Cache-Control", "no-store")
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"success": false, "message": "Site statistics temporarily unavailable"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"launched_at":        siteLaunchedAt,
			"total_tokens":       stats.TotalTokens,
			"total_requests":     stats.TotalRequests,
			"today_tokens":       stats.TodayTokens,
			"today_requests":     stats.TodayRequests,
			"active_users_today": stats.ActiveUsersToday,
			"total_users":        stats.TotalUsers,
			"enabled_models":     stats.EnabledModels,
			"updated_at":         updatedAt,
			"server_time":        time.Now().Unix(),
		},
	})
}

// GetSiteStatsTrend returns the last N days of site-wide usage. Values are
// aggregated totals only; no per-user data is exposed.
func GetSiteStatsTrend(c *gin.Context) {
	days := 7
	if raw := c.Query("days"); raw != "" {
		if parsed, parseErr := strconv.Atoi(raw); parseErr == nil && parsed > 0 && parsed <= 30 {
			days = parsed
		}
	}

	siteTrendCache.Lock()
	if len(siteTrendCache.points) < 30 || time.Since(siteTrendCache.refreshedAt) >= time.Minute {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 3*time.Second)
		now := time.Now().In(siteLocation)
		todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, siteLocation).Unix()
		todayDay := model.DayIndex(todayStart)
		siteTrendCache.points, siteTrendCache.err = model.GetSiteStatsTrend(ctx, todayDay-29, 30)
		cancel()
		siteTrendCache.refreshedAt = time.Now()
	}
	all, updatedAt, err := siteTrendCache.points, siteTrendCache.refreshedAt.Unix(), siteTrendCache.err
	siteTrendCache.Unlock()

	c.Header("Cache-Control", "no-store")
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"success": false, "message": "Site trend temporarily unavailable"})
		return
	}

	points := all
	if len(points) > days {
		points = points[len(points)-days:]
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"days":        points,
			"updated_at":  updatedAt,
			"server_time": time.Now().Unix(),
		},
	})
}
