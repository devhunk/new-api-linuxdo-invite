package model

import "context"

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
