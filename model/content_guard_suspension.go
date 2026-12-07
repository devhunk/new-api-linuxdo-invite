package model

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
)

const (
	contentGuardThreshold               = 5
	contentGuardWindowSeconds     int64 = 24 * 60 * 60
	contentGuardSuspensionSeconds int64 = 24 * 60 * 60
	contentGuardSuspensionReason        = "content_guard_suspension"
)

var ErrContentGuardSuspensionPermission = errors.New("insufficient permission to clear content guard suspension")

type contentGuardHit struct {
	RequestHash string `json:"request_hash"`
	At          int64  `json:"at"`
}

// RecordContentGuardRejection counts one distinct rejected request within the
// rolling window and returns the deadline only when it applies a new suspension.
func RecordContentGuardRejection(userID int, requestID string, now int64) (int64, error) {
	if userID <= 0 || requestID == "" || now <= 0 {
		return 0, nil
	}
	digest := sha256.Sum256([]byte(requestID))
	requestHash := hex.EncodeToString(digest[:])

	var nextAuthVersion int64
	var suspendedUntil int64
	var revokedSessions []UserSession
	if err := DB.Transaction(func(tx *gorm.DB) error {
		user, err := lockUserForAuthWrite(tx, userID, "id", "role", "status", "suspended_until", "content_guard_hits")
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if user.Status != common.UserStatusEnabled || user.Role >= common.RoleAdminUser || user.SuspendedUntil > now {
			return nil
		}

		var hits []contentGuardHit
		if user.ContentGuardHits != "" {
			if err := common.UnmarshalJsonStr(user.ContentGuardHits, &hits); err != nil {
				return err
			}
		}
		active := hits[:0]
		for _, hit := range hits {
			if hit.At <= now-contentGuardWindowSeconds {
				continue
			}
			if hit.RequestHash == requestHash {
				return nil
			}
			active = append(active, hit)
		}
		active = append(active, contentGuardHit{RequestHash: requestHash, At: now})
		updates := make(map[string]any, 2)
		if len(active) < contentGuardThreshold {
			encoded, err := common.Marshal(active)
			if err != nil {
				return err
			}
			updates["content_guard_hits"] = string(encoded)
		} else {
			suspendedUntil = now + contentGuardSuspensionSeconds
			updates["suspended_until"] = suspendedUntil
			updates["content_guard_hits"] = ""
			nextAuthVersion, err = IncrementUserAuthVersionWithTx(tx, userID)
			if err != nil {
				return err
			}
			sessions := tx.Model(&UserSession{}).Where(
				"user_id = ? AND status = ? AND expires_at > ?",
				userID, UserSessionStatusActive, now,
			)
			if common.RedisEnabled {
				if err := lockForUpdate(sessions.Session(&gorm.Session{})).
					Omit("refresh_hash", "previous_refresh_hash").Find(&revokedSessions).Error; err != nil {
					return err
				}
			}
			if err := sessions.Updates(map[string]any{
				"status": UserSessionStatusRevoked, "revoked_at": now, "revoked_reason": contentGuardSuspensionReason,
			}).Error; err != nil {
				return err
			}
		}
		return tx.Model(&user).Updates(updates).Error
	}); err != nil {
		return 0, err
	}
	if nextAuthVersion != 0 {
		err := publishContentGuardSuspension(userID, nextAuthVersion)
		for _, session := range revokedSessions {
			session.Status = UserSessionStatusRevoked
			session.RevokedAt = now
			session.RevokedReason = contentGuardSuspensionReason
			if cacheErr := writeUserSessionCache(session.cacheEntry(), time.Time{}); cacheErr != nil {
				common.SysLog(common.LogText("failed to finalize bulk user session revoke tombstone: %s", cacheErr.Error()))
			}
		}
		return suspendedUntil, err
	}
	return 0, nil
}

// ClearContentGuardSuspension clears the rolling count and temporary deadline.
// The manual account status is independent and is left unchanged.
func ClearContentGuardSuspension(userID, actorRole int) error {
	if actorRole < common.RoleAdminUser {
		return ErrContentGuardSuspensionPermission
	}
	var nextAuthVersion int64
	if err := DB.Transaction(func(tx *gorm.DB) error {
		user, err := lockUserForAuthWrite(tx, userID, "id", "role", "status", "suspended_until", "content_guard_hits")
		if err != nil {
			return err
		}
		if actorRole <= user.Role {
			return ErrContentGuardSuspensionPermission
		}
		if user.SuspendedUntil == 0 && user.ContentGuardHits == "" {
			return nil
		}
		if user.SuspendedUntil != 0 {
			nextAuthVersion, err = IncrementUserAuthVersionWithTx(tx, userID)
			if err != nil {
				return err
			}
		}
		return tx.Model(&user).Updates(map[string]any{
			"suspended_until":    0,
			"content_guard_hits": "",
		}).Error
	}); err != nil {
		return err
	}
	if nextAuthVersion != 0 {
		return publishContentGuardSuspension(userID, nextAuthVersion)
	}
	return nil
}

func publishContentGuardSuspension(userID int, authVersion int64) error {
	if err := publishCommittedUserAuthVersion(userID, authVersion); err != nil {
		return err
	}
	return PublishUserAuthCache(userID)
}
