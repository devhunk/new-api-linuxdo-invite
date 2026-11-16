package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/schema"
)

func cnyTopUpTestDatabase(t *testing.T, dialect string) *gorm.DB {
	t.Helper()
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
	prefix := fmt.Sprintf("cny_topup_%d_", time.Now().UnixNano())
	db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: prefix}})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
	if dialect == "postgres" {
		schemaName := strings.TrimSuffix(prefix, "_")
		require.NoError(t, db.Exec("CREATE SCHEMA ?", clause.Table{Name: schemaName}).Error)
		t.Cleanup(func() {
			assert.NoError(t, db.Exec("DROP SCHEMA ? CASCADE", clause.Table{Name: schemaName}).Error)
		})
		require.NoError(t, db.Exec("SET search_path TO ?", clause.Table{Name: schemaName}).Error)
	} else {
		t.Cleanup(func() {
			assert.NoError(t, db.Migrator().DropTable(&model.Log{}, &model.TopUp{}, &model.User{}))
		})
	}
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.TopUp{}, &model.Log{}))
	versionSQL := "SELECT version()"
	if dialect == "sqlite" {
		versionSQL = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionSQL).Scan(&version).Error)
	t.Logf("database version: %s", version)
	return db
}

func cnyTopUpTestRequest(t *testing.T, handler gin.HandlerFunc, userID int, body string) map[string]any {
	t.Helper()
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("id", userID)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/user/topup", strings.NewReader(body))
	ctx.Request.Header.Set("Content-Type", "application/json")
	handler(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)
	var response map[string]any
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	return response
}

func TestCNYTopUpDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			db := cnyTopUpTestDatabase(t, dialect)
			previousDB, previousLogDB := model.DB, model.LOG_DB
			previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
			previousRedis, previousBatch := common.RedisEnabled, common.BatchUpdateEnabled
			previousQuotaPerUnit := common.QuotaPerUnit
			previousDisplay := operation_setting.GetGeneralSetting().QuotaDisplayType
			previousRate, previousPrice := operation_setting.USDExchangeRate, operation_setting.Price
			previousMinimum := operation_setting.MinTopUp
			previousPayAddress, previousEpayID, previousEpayKey := operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey
			previousMethods := operation_setting.PayMethods
			previousPaymentSetting := *operation_setting.GetPaymentSetting()
			previousRatios := common.TopupGroupRatio2JSONString()
			previousServerAddress, previousGinMode := system_setting.ServerAddress, gin.Mode()
			t.Cleanup(func() {
				model.DB, model.LOG_DB = previousDB, previousLogDB
				common.SetDatabaseTypes(previousMainType, previousLogType)
				common.RedisEnabled, common.BatchUpdateEnabled = previousRedis, previousBatch
				common.QuotaPerUnit = previousQuotaPerUnit
				operation_setting.GetGeneralSetting().QuotaDisplayType = previousDisplay
				operation_setting.USDExchangeRate, operation_setting.Price = previousRate, previousPrice
				operation_setting.MinTopUp = previousMinimum
				operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey = previousPayAddress, previousEpayID, previousEpayKey
				operation_setting.PayMethods = previousMethods
				*operation_setting.GetPaymentSetting() = previousPaymentSetting
				require.NoError(t, common.UpdateTopupGroupRatioByJSONString(previousRatios))
				system_setting.ServerAddress = previousServerAddress
				gin.SetMode(previousGinMode)
			})
			model.DB, model.LOG_DB = db, db
			common.SetDatabaseTypes(common.DatabaseType(dialect), common.DatabaseType(dialect))
			common.RedisEnabled, common.BatchUpdateEnabled = false, false
			common.QuotaPerUnit = 500000
			operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeCNY
			operation_setting.USDExchangeRate, operation_setting.Price = 7.3, 7.3
			operation_setting.MinTopUp = 1
			operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey = "https://payments.example.invalid", "test-merchant", "test-only-key"
			operation_setting.PayMethods = []map[string]string{{"type": "alipay", "name": "Alipay"}}
			*operation_setting.GetPaymentSetting() = operation_setting.PaymentSetting{}
			system_setting.ServerAddress = "https://relay.example.invalid"
			gin.SetMode(gin.TestMode)

			for _, tc := range []struct {
				amount string
				quota  int
				manual bool
			}{
				{"1", 68493, false},
				{"10", 684932, false},
				{"10.01", 685616, true},
				{"100", 6849315, true},
			} {
				t.Run("CNY="+tc.amount, func(t *testing.T) {
					username := "cny_" + strings.ReplaceAll(tc.amount, ".", "_")
					user := model.User{Username: username, AffCode: username, Status: common.UserStatusEnabled, Group: "vip"}
					require.NoError(t, db.Create(&user).Error)
					// CNY input is an explicit one-to-one amount, independent of legacy
					// USD pricing, group markups and preset discounts.
					operation_setting.Price = 99
					operation_setting.GetPaymentSetting().AmountDiscount = map[int]float64{1: 0.5, 10: 0.5, 100: 0.5}
					require.NoError(t, common.UpdateTopupGroupRatioByJSONString(`{"vip":2}`))
					body := fmt.Sprintf(`{"amount_cny":%s,"payment_method":"alipay"}`, tc.amount)
					quote := cnyTopUpTestRequest(t, RequestAmount, user.Id, body)
					require.Equal(t, "success", quote["message"])
					expectedMoney, err := strconv.ParseFloat(tc.amount, 64)
					require.NoError(t, err)
					assert.Equal(t, fmt.Sprintf("%.2f", expectedMoney), quote["data"])
					response := cnyTopUpTestRequest(t, RequestEpay, user.Id, body)
					require.Equal(t, "success", response["message"])
					params, ok := response["data"].(map[string]any)
					require.True(t, ok)
					assert.Equal(t, quote["data"], params["money"], "quote and checkout must charge the same CNY amount")
					var order model.TopUp
					require.NoError(t, db.Where("user_id = ?", user.Id).First(&order).Error)
					assert.Equal(t, model.PaymentProviderEpayCNY, order.PaymentProvider)
					assert.EqualValues(t, tc.quota, order.Amount)
					assert.Equal(t, expectedMoney, order.Money)
					assert.Equal(t, common.TopUpStatusPending, order.Status)
					assert.Equal(t, fmt.Sprintf("%.2f", order.Money), quote["data"])
					assert.Equal(t, order.TradeNo, params["out_trade_no"])

					// A pending order must keep its original credited quota even when
					// display currency, exchange rate or unit size changes afterwards.
					operation_setting.USDExchangeRate = 20
					common.QuotaPerUnit = 123456
					operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
					t.Cleanup(func() {
						operation_setting.USDExchangeRate, common.QuotaPerUnit = 7.3, 500000
						operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeCNY
					})
					if tc.manual {
						require.NoError(t, model.ManualCompleteTopUp(order.TradeNo, "127.0.0.1"))
						require.NoError(t, model.ManualCompleteTopUp(order.TradeNo, "127.0.0.1"))
					} else {
						done, err := model.RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
						require.NoError(t, err)
						assert.False(t, done)
					}
					done, err := model.RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
					require.NoError(t, err)
					assert.True(t, done)
					require.NoError(t, model.ManualCompleteTopUp(order.TradeNo, "127.0.0.1"))
					require.NoError(t, db.First(&user, user.Id).Error)
					assert.Equal(t, tc.quota, user.Quota, "callbacks and manual completion must credit exactly once")
					require.NoError(t, db.First(&order, order.Id).Error)
					assert.Equal(t, common.TopUpStatusSuccess, order.Status)
				})
			}

			for _, manual := range []bool{false, true} {
				t.Run(fmt.Sprintf("legacy_USD_manual=%v", manual), func(t *testing.T) {
					username := fmt.Sprintf("legacy_%v", manual)
					user := model.User{Username: username, AffCode: username, Status: common.UserStatusEnabled}
					require.NoError(t, db.Create(&user).Error)
					order := model.TopUp{UserId: user.Id, Amount: 2, Money: 14.6, TradeNo: fmt.Sprintf("legacy_%v", manual), PaymentMethod: "alipay", PaymentProvider: model.PaymentProviderEpay, Status: common.TopUpStatusPending}
					require.NoError(t, db.Create(&order).Error)
					if manual {
						require.NoError(t, model.ManualCompleteTopUp(order.TradeNo, "127.0.0.1"))
					} else {
						_, err := model.RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
						require.NoError(t, err)
					}
					require.NoError(t, db.First(&user, user.Id).Error)
					assert.Equal(t, 1_000_000, user.Quota, "existing epay orders still contain whole USD units")
				})
			}

			user := model.User{Username: "invalid_cny", AffCode: "invalid_cny", Status: common.UserStatusEnabled}
			require.NoError(t, db.Create(&user).Error)
			for _, body := range []string{
				`{"amount_cny":0}`, `{"amount_cny":-1}`,
				`{"amount_cny":10.001}`, `{"amount_cny":1e30}`,
				`{"amount_cny":9007199254740991}`, `{"amount_cny":0.99}`,
			} {
				t.Run("reject="+body, func(t *testing.T) {
					for _, handler := range []gin.HandlerFunc{RequestAmount, RequestEpay} {
						response := cnyTopUpTestRequest(t, handler, user.Id, body)
						assert.Equal(t, "error", response["message"])
					}
				})
			}
			var orderCount int64
			require.NoError(t, db.Model(&model.TopUp{}).Where("user_id = ?", user.Id).Count(&orderCount).Error)
			assert.Zero(t, orderCount, "invalid amounts must not create payment orders")
			require.NoError(t, db.Model(&user).Update("quota", common.MaxWalletQuota-1000).Error)
			for _, handler := range []gin.HandlerFunc{RequestAmount, RequestEpay} {
				response := cnyTopUpTestRequest(t, handler, user.Id, `{"amount_cny":10,"payment_method":"alipay"}`)
				assert.Equal(t, "error", response["message"])
				assert.Equal(t, "Top-up quota limit exceeded", response["data"])
			}
			require.NoError(t, db.Model(&model.TopUp{}).Where("user_id = ?", user.Id).Count(&orderCount).Error)
			assert.Zero(t, orderCount)
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, common.MaxWalletQuota-1000, user.Quota)
		})
	}
}
