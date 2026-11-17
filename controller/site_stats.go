package controller

import (
	"context"
	"net/http"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

// The site's opening date is independent of process restarts and upgrades.
var siteLaunchedAt = time.Date(2026, time.November, 15, 0, 0, 0, 0, time.FixedZone("UTC+8", 8*60*60)).Unix()

var siteStatsCache struct {
	sync.Mutex
	totalTokens int64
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
		siteStatsCache.totalTokens, siteStatsCache.err = model.GetSiteTotalTokens(ctx)
		cancel()
		siteStatsCache.refreshedAt = time.Now()
	}
	total, updatedAt, err := siteStatsCache.totalTokens, siteStatsCache.refreshedAt.Unix(), siteStatsCache.err
	siteStatsCache.Unlock()

	c.Header("Cache-Control", "no-store")
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"success": false, "message": "Site statistics temporarily unavailable"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"launched_at":  siteLaunchedAt,
			"total_tokens": total,
			"updated_at":   updatedAt,
			"server_time":  time.Now().Unix(),
		},
	})
}
