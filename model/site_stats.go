package model

import "context"

// GetSiteTotalTokens reads the durable dashboard totals together with the
// current batch. Hold the batch lock across both reads so a concurrent flush
// cannot count the same tokens twice or omit them.
func GetSiteTotalTokens(ctx context.Context) (int64, error) {
	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()

	var total int64
	err := DB.WithContext(ctx).Model(&QuotaData{}).
		Select("COALESCE(SUM(token_used), 0)").Scan(&total).Error
	if err != nil {
		return 0, err
	}
	for _, batch := range CacheQuotaData {
		total += int64(batch.TokenUsed)
	}
	return total, nil
}
