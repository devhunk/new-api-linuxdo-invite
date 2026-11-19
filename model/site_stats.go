package model

import (
	"context"
	"time"
)

// SiteStats holds site-wide aggregates exposed on the public home page.
type SiteStats struct {
	TotalTokens      int64
	TotalRequests    int64
	TodayTokens      int64
	TodayRequests    int64
	ActiveUsersToday int64
	TotalUsers       int64
	EnabledModels    int64
}

// GetSiteStats reads durable dashboard totals together with the current batch.
// Hold the batch lock across both reads so a concurrent flush cannot count the
// same tokens twice or omit them.
func GetSiteStats(ctx context.Context, todayStart int64) (SiteStats, error) {
	var stats SiteStats
	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()

	err := DB.WithContext(ctx).Model(&QuotaData{}).
		Select(`COALESCE(SUM(token_used), 0) AS total_tokens,
			COALESCE(SUM(count), 0) AS total_requests,
			COALESCE(SUM(CASE WHEN created_at >= ? THEN token_used ELSE 0 END), 0) AS today_tokens,
			COALESCE(SUM(CASE WHEN created_at >= ? THEN count ELSE 0 END), 0) AS today_requests`,
			todayStart, todayStart).
		Scan(&stats).Error
	if err != nil {
		return SiteStats{}, err
	}

	var activeUserIds []int
	err = DB.WithContext(ctx).Model(&QuotaData{}).
		Where("created_at >= ?", todayStart).
		Distinct("user_id").
		Pluck("user_id", &activeUserIds).Error
	if err != nil {
		return SiteStats{}, err
	}
	activeUsers := make(map[int]struct{}, len(activeUserIds))
	for _, userId := range activeUserIds {
		activeUsers[userId] = struct{}{}
	}

	for _, batch := range CacheQuotaData {
		stats.TotalTokens += int64(batch.TokenUsed)
		stats.TotalRequests += int64(batch.Count)
		if batch.CreatedAt >= todayStart {
			stats.TodayTokens += int64(batch.TokenUsed)
			stats.TodayRequests += int64(batch.Count)
			activeUsers[batch.UserID] = struct{}{}
		}
	}
	stats.ActiveUsersToday = int64(len(activeUsers))

	err = DB.WithContext(ctx).Model(&User{}).Count(&stats.TotalUsers).Error
	if err != nil {
		return SiteStats{}, err
	}
	err = DB.WithContext(ctx).Model(&Ability{}).
		Where("enabled = ?", true).
		Distinct("model").
		Count(&stats.EnabledModels).Error
	if err != nil {
		return SiteStats{}, err
	}
	return stats, nil
}

// SiteTrendPoint is one day of site-wide usage, bucketed in UTC+8.
type SiteTrendPoint struct {
	Date        string `json:"date"`
	Tokens      int64  `json:"tokens"`
	Requests    int64  `json:"requests"`
	ActiveUsers int64  `json:"active_users"`
}

const (
	siteDaySeconds  = int64(86400)
	siteUTCOffset   = int64(8 * 3600)
	siteTrendMaxDay = 30
)

// DayIndex converts a unix timestamp to the site's local day index.
func DayIndex(ts int64) int64 {
	return (ts + siteUTCOffset) / siteDaySeconds
}

// GetSiteStatsTrend returns one point per day, oldest first, including days
// without traffic. Durable rows are aggregated in SQL; the in-memory batch is
// folded into the current day so the chart matches GetSiteStats.
func GetSiteStatsTrend(ctx context.Context, startDay int64, days int) ([]SiteTrendPoint, error) {
	if days < 1 {
		days = 1
	}
	if days > siteTrendMaxDay {
		days = siteTrendMaxDay
	}

	start := startDay*siteDaySeconds - siteUTCOffset
	end := start + int64(days)*siteDaySeconds

	var rows []struct {
		DayIndex    int64
		Tokens      int64
		Requests    int64
		ActiveUsers int64
	}
	err := DB.WithContext(ctx).Model(&QuotaData{}).
		Select(`CAST(FLOOR((created_at + ?) / 86400.0) AS INTEGER) AS day_index,
			COALESCE(SUM(token_used), 0) AS tokens,
			COALESCE(SUM(count), 0) AS requests,
			COUNT(DISTINCT user_id) AS active_users`, siteUTCOffset).
		Where("created_at >= ? AND created_at < ?", start, end).
		Group("day_index").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	points := make([]SiteTrendPoint, days)
	byDay := make(map[int64]int, days)
	for i := 0; i < days; i++ {
		day := startDay + int64(i)
		points[i].Date = time.Unix(day*siteDaySeconds-siteUTCOffset, 0).
			In(time.FixedZone("UTC+8", int(siteUTCOffset))).
			Format("2006-01-02")
		byDay[day] = i
	}
	for _, row := range rows {
		i, ok := byDay[row.DayIndex]
		if !ok {
			continue
		}
		points[i].Tokens = row.Tokens
		points[i].Requests = row.Requests
		points[i].ActiveUsers = row.ActiveUsers
	}

	CacheQuotaDataLock.Lock()
	todayUsers := make(map[int]struct{})
	for _, batch := range CacheQuotaData {
		i, ok := byDay[DayIndex(batch.CreatedAt)]
		if !ok {
			continue
		}
		points[i].Tokens += int64(batch.TokenUsed)
		points[i].Requests += int64(batch.Count)
		if DayIndex(batch.CreatedAt) == startDay+int64(days)-1 {
			todayUsers[batch.UserID] = struct{}{}
		}
	}
	last := days - 1
	if len(todayUsers) > int(points[last].ActiveUsers) {
		points[last].ActiveUsers = int64(len(todayUsers))
	}
	CacheQuotaDataLock.Unlock()

	return points, nil
}
