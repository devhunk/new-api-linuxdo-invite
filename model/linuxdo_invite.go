package model

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	sqlitedriver "github.com/glebarez/go-sqlite"
	"github.com/go-sql-driver/mysql"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"
	sqlite "modernc.org/sqlite/lib"
)

const (
	LinuxDOInviteAvailable = "available"
	LinuxDOInviteUsed      = "used"
	LinuxDOInviteDisabled  = "disabled"
)

var (
	ErrLinuxDOInviteUnavailable = errors.New("A valid LinuxDO invitation code is required")
	ErrLinuxDOAlreadyRegistered = errors.New("LinuxDO account has already been registered")
)

// LinuxDOInvite is a registration admission code, independent of affiliate and
// quota redemption codes. Plaintext is never persisted or included in lists.
type LinuxDOInvite struct {
	Id            int64   `json:"id" gorm:"primaryKey"`
	CodeHash      string  `json:"-" gorm:"type:char(64);not null;uniqueIndex"`
	CreatedBy     int     `json:"created_by" gorm:"not null"`
	CreatedAt     int64   `json:"created_at" gorm:"not null"`
	Status        string  `json:"status" gorm:"type:varchar(16);not null;index"`
	UsedBy        int     `json:"used_by"`
	UsedAt        int64   `json:"used_at"`
	UsedLinuxDOID *string `json:"-" gorm:"column:used_linuxdo_id;type:varchar(128);uniqueIndex"`
}

type GeneratedLinuxDOInvite struct {
	Id        int64  `json:"id"`
	Code      string `json:"code"`
	CreatedAt int64  `json:"created_at"`
}

func linuxDOInviteHash(code string) string {
	digest := sha256.Sum256([]byte(strings.ToUpper(strings.TrimSpace(code))))
	return hex.EncodeToString(digest[:])
}

func GenerateLinuxDOInvites(creator, count int) ([]GeneratedLinuxDOInvite, error) {
	if creator <= 0 || count < 1 || count > 100 {
		return nil, errors.New("Invitation code count must be between 1 and 100")
	}
	generated := make([]GeneratedLinuxDOInvite, 0, count)
	err := DB.Transaction(func(tx *gorm.DB) error {
		for range count {
			random := make([]byte, 20)
			if _, err := rand.Read(random); err != nil {
				return err
			}
			code := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(random)
			invite := LinuxDOInvite{CodeHash: linuxDOInviteHash(code), CreatedBy: creator, CreatedAt: time.Now().Unix(), Status: LinuxDOInviteAvailable}
			if err := tx.Create(&invite).Error; err != nil {
				return err
			}
			generated = append(generated, GeneratedLinuxDOInvite{Id: invite.Id, Code: code, CreatedAt: invite.CreatedAt})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return generated, nil
}

func GetLinuxDOInvites(offset, limit int) ([]LinuxDOInvite, int64, error) {
	var total int64
	if err := DB.Model(&LinuxDOInvite{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	items := make([]LinuxDOInvite, 0)
	err := DB.Order("id DESC").Offset(max(0, offset)).Limit(max(1, min(100, limit))).Find(&items).Error
	return items, total, err
}

func DisableLinuxDOInvite(id int64) error {
	result := DB.Model(&LinuxDOInvite{}).Where("id = ? AND status = ?", id, LinuxDOInviteAvailable).Update("status", LinuxDOInviteDisabled)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errors.New("Invitation code is unavailable")
	}
	return nil
}

// RegisterLinuxDOUserWithInviteWithTx joins the caller's auth-flow transaction.
// The conditional claim and nullable unique subject enforce single use and
// prevent concurrent registration of the same identity.
func RegisterLinuxDOUserWithInviteWithTx(tx *gorm.DB, user *User, code, affiliateCode string) error {
	if tx == nil || user == nil || user.LinuxDOId == "" || len(strings.TrimSpace(code)) != 32 {
		return ErrLinuxDOInviteUnavailable
	}
	// A permanently deleted account leaves its invitation history behind.
	// Release that identity reservation while keeping the old code spent.
	owner := tx.Unscoped().Model(&User{}).Select("1").Where("users.id = linux_do_invites.used_by")
	orphan := tx.Model(&LinuxDOInvite{}).
		Where("used_linuxdo_id = ? AND status = ? AND used_by > 0 AND NOT EXISTS (?)", user.LinuxDOId, LinuxDOInviteUsed, owner)
	var previous LinuxDOInvite
	if err := orphan.Session(&gorm.Session{}).Select("id").Limit(1).Find(&previous).Error; err != nil {
		return err
	}
	if previous.Id != 0 {
		if err := orphan.Where("id = ?", previous.Id).Update("used_linuxdo_id", nil).Error; err != nil {
			return err
		}
	}
	now := time.Now().Unix()
	result := tx.Model(&LinuxDOInvite{}).Where("code_hash = ? AND status = ?", linuxDOInviteHash(code), LinuxDOInviteAvailable).
		Updates(map[string]any{"status": LinuxDOInviteUsed, "used_at": now, "used_linuxdo_id": user.LinuxDOId})
	if result.Error != nil {
		if linuxDOInviteClaimConflict(result.Error) {
			return ErrLinuxDOAlreadyRegistered
		}
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrLinuxDOInviteUnavailable
	}
	var existing int64
	if err := tx.Unscoped().Model(&User{}).Where("linux_do_id = ?", user.LinuxDOId).Count(&existing).Error; err != nil {
		return err
	}
	if existing != 0 {
		return ErrLinuxDOAlreadyRegistered
	}
	if affiliateCode != "" {
		var inviter User
		if err := tx.Select("id").Where("aff_code = ?", affiliateCode).First(&inviter).Error; err == nil {
			user.InviterId = inviter.Id
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
	}
	// Match existing OAuth username preference, including deleted accounts.
	if user.Username != "" && len(user.Username) <= UserNameMaxLength {
		if err := tx.Unscoped().Model(&User{}).Where("username = ?", user.Username).Count(&existing).Error; err != nil {
			return err
		}
	} else {
		existing = 1
	}
	if existing != 0 {
		// A provider subject is predictable and its fallback name may already
		// be owned by an unrelated account. A fresh 60-bit suffix also lets a
		// genuine random collision be retried without consuming code or flow.
		random := make([]byte, 8)
		if _, err := rand.Read(random); err != nil {
			return err
		}
		suffix := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(random)
		user.Username = "linuxdo_" + suffix[:UserNameMaxLength-len("linuxdo_")]
	}
	if err := user.InsertWithTx(tx, user.InviterId); err != nil {
		return err
	}
	return tx.Model(&LinuxDOInvite{}).Where("code_hash = ? AND status = ? AND used_linuxdo_id = ?", linuxDOInviteHash(code), LinuxDOInviteUsed, user.LinuxDOId).Update("used_by", user.Id).Error
}

func linuxDOInviteClaimConflict(err error) bool {
	var sqliteErr *sqlitedriver.Error
	var mysqlErr *mysql.MySQLError
	var postgresErr *pgconn.PgError
	return errors.Is(err, gorm.ErrDuplicatedKey) ||
		(errors.As(err, &sqliteErr) && sqliteErr.Code() == sqlite.SQLITE_CONSTRAINT_UNIQUE) ||
		(errors.As(err, &mysqlErr) && mysqlErr.Number == 1062) ||
		(errors.As(err, &postgresErr) && postgresErr.Code == "23505")
}
