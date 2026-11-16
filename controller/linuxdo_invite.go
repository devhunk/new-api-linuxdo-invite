package controller

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type linuxDORegistrationRequiredError struct{}

func (*linuxDORegistrationRequiredError) Error() string {
	return "LinuxDO registration requires an invitation"
}

// Only identity data obtained from the OAuth provider is saved. Access tokens,
// callback codes and invitation plaintext never enter the pending flow.
type linuxDORegistrationPayload struct {
	ProviderUserID string `json:"provider_user_id"`
	Username       string `json:"username"`
	DisplayName    string `json:"display_name"`
	TrustLevel     int    `json:"trust_level"`
	AffiliateCode  string `json:"affiliate_code,omitempty"`
}

// A transferable bearer flow alone does not prevent login CSRF. Bind both
// stages to the browser that requested OAuth state, using a distinct cookie
// for each flow so concurrent tabs cannot overwrite one another.
func linuxDOBrowserCookieName(token string) string {
	digest := sha256.Sum256([]byte(token))
	return "linuxdo_auth_" + hex.EncodeToString(digest[:12])
}

func writeLinuxDOBrowserCookie(c *gin.Context, token string, maxAge int) {
	value := token
	if maxAge < 0 {
		value = ""
	}
	http.SetCookie(c.Writer, &http.Cookie{
		Name: linuxDOBrowserCookieName(token), Value: value, Path: "/api/oauth",
		MaxAge: maxAge, HttpOnly: true, Secure: common.SessionCookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}

func validLinuxDORequestOrigin(c *gin.Context) bool {
	origin, err := url.Parse(c.GetHeader("Origin"))
	return c.GetHeader("Sec-Fetch-Site") != "cross-site" &&
		(c.GetHeader("Origin") == "" || (err == nil && (origin.Scheme == "http" || origin.Scheme == "https") && origin.Host == c.Request.Host))
}

func validLinuxDOBrowser(c *gin.Context, token string) bool {
	cookie, err := c.Cookie(linuxDOBrowserCookieName(token))
	return err == nil && token != "" && subtle.ConstantTimeCompare([]byte(cookie), []byte(token)) == 1
}

func startLinuxDORegistration(c *gin.Context, identity *oauth.OAuthUser, affiliateCode string) {
	trustLevel, valid := identity.Extra["trust_level"].(int)
	if !valid || trustLevel < common.LinuxDOMinimumTrustLevel {
		handleOAuthError(c, &oauth.TrustLevelError{Required: common.LinuxDOMinimumTrustLevel, Current: trustLevel})
		return
	}
	payload, err := common.Marshal(linuxDORegistrationPayload{
		ProviderUserID: identity.ProviderUserID, Username: identity.Username,
		DisplayName: identity.DisplayName, TrustLevel: trustLevel, AffiliateCode: affiliateCode,
	})
	if err != nil {
		writeSecurityOperationError(c, err)
		return
	}
	expiresAt := time.Now().Add(oauthAuthFlowTTL)
	token, _, err := model.CreateAuthFlow(model.AuthFlowCreate{
		Purpose: model.AuthFlowPurposeLinuxDORegister, Provider: "linuxdo", Intent: model.AuthFlowIntentLogin,
		Payload: string(payload), ExpiresAt: expiresAt,
	})
	if err != nil {
		writeSecurityOperationError(c, err)
		return
	}
	setAuthNoStore(c)
	writeLinuxDOBrowserCookie(c, token, int(oauthAuthFlowTTL.Seconds()))
	common.ApiSuccess(c, gin.H{"registration_required": true, "provider": "linuxdo", "flow_token": token, "expires_at": expiresAt.Unix()})
}

func RegisterLinuxDOWithInvite(c *gin.Context) {
	setAuthNoStore(c)
	// Browser submissions must be same-origin JSON; normal HTML forms cannot
	// bypass this check even when the upstream CORS policy permits API clients.
	if c.ContentType() != "application/json" || !validLinuxDORequestOrigin(c) {
		writeAccountStatusError(c, http.StatusForbidden, "Invalid parameters")
		return
	}

	var request struct {
		FlowToken  string `json:"flow_token"`
		InviteCode string `json:"invite_code"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil || len(request.FlowToken) > 128 || len(request.InviteCode) > 128 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if !validLinuxDOBrowser(c, request.FlowToken) {
		common.ApiErrorT(c, "LinuxDO registration authorization has expired. Please sign in again.")
		return
	}
	if !common.LinuxDOOAuthEnabled {
		common.ApiErrorT(c, "{{provider}} login and registration has not been enabled by administrator", providerParams("Linux DO"))
		return
	}
	if !common.RegisterEnabled {
		common.ApiErrorT(c, "New user registration has been disabled by administrator")
		return
	}
	if strings.TrimSpace(request.InviteCode) == "" {
		common.ApiErrorT(c, model.ErrLinuxDOInviteUnavailable.Error())
		return
	}
	var user *model.User
	var inviteID int64
	_, err := model.ConsumeAuthFlowWithAction(request.FlowToken, model.AuthFlowMatch{
		Purpose: model.AuthFlowPurposeLinuxDORegister, Provider: "linuxdo", Intent: model.AuthFlowIntentLogin,
	}, func(tx *gorm.DB, flow *model.AuthFlow) error {
		var payload linuxDORegistrationPayload
		if err := common.UnmarshalJsonStr(flow.Payload, &payload); err != nil || payload.ProviderUserID == "" {
			return model.ErrAuthFlowInvalid
		}
		if !common.LinuxDOOAuthEnabled || !common.RegisterEnabled {
			return &OAuthRegistrationDisabledError{}
		}
		if payload.TrustLevel < common.LinuxDOMinimumTrustLevel {
			return &oauth.TrustLevelError{Required: common.LinuxDOMinimumTrustLevel, Current: payload.TrustLevel}
		}
		displayName := payload.DisplayName
		if displayName == "" {
			displayName = payload.Username
		}
		if displayName == "" {
			displayName = "Linux DO User"
		}
		user = &model.User{Username: payload.Username, DisplayName: displayName, LinuxDOId: payload.ProviderUserID, Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
		if err := model.RegisterLinuxDOUserWithInviteWithTx(tx, user, request.InviteCode, payload.AffiliateCode); err != nil {
			return err
		}
		var invite model.LinuxDOInvite
		if err := tx.Where("used_by = ?", user.Id).First(&invite).Error; err != nil {
			return err
		}
		inviteID = invite.Id
		return nil
	})
	if err != nil {
		switch {
		case errors.Is(err, model.ErrAuthFlowExpired), errors.Is(err, model.ErrAuthFlowInvalid), errors.Is(err, model.ErrAuthFlowConsumed):
			common.ApiErrorT(c, "LinuxDO registration authorization has expired. Please sign in again.")
		case errors.Is(err, model.ErrLinuxDOInviteUnavailable):
			common.ApiErrorT(c, model.ErrLinuxDOInviteUnavailable.Error())
		case errors.Is(err, model.ErrLinuxDOAlreadyRegistered):
			common.ApiErrorT(c, model.ErrLinuxDOAlreadyRegistered.Error())
		default:
			var trust *oauth.TrustLevelError
			var disabled *OAuthRegistrationDisabledError
			if errors.As(err, &trust) {
				handleOAuthError(c, trust)
			} else if errors.As(err, &disabled) {
				common.ApiErrorT(c, "New user registration has been disabled by administrator")
			} else {
				writeSecurityOperationError(c, err)
			}
		}
		return
	}
	writeLinuxDOBrowserCookie(c, request.FlowToken, -1)
	user.FinalizeOAuthUserCreation(user.InviterId)
	c.Set("login_method", "oauth:linuxdo")
	params := map[string]any{"success": true, "invitation_id": inviteID}
	model.RecordOperationAuditLog(user.Id, user.Role, auditContentEN("user.linuxdo_register", params), c.ClientIP(), "user.linuxdo_register", params, nil, &model.AuditRequestInfo{
		Method: c.Request.Method, Route: c.FullPath(), Path: c.Request.URL.Path, Status: http.StatusOK, Success: true,
	}, c)
	setupLogin(user, nil, c)
}

func GetLinuxDOInvites(c *gin.Context) {
	page := common.GetPageQuery(c)
	page.Page = max(1, page.Page)
	page.PageSize = max(1, min(100, page.PageSize))
	items, total, err := model.GetLinuxDOInvites(page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		writeSecurityOperationError(c, err)
		return
	}
	page.SetItems(items)
	page.SetTotal(int(total))
	setAuthNoStore(c)
	common.ApiSuccess(c, page)
}

func CreateLinuxDOInvites(c *gin.Context) {
	setAuthNoStore(c)
	var request struct {
		Count int `json:"count"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if request.Count < 1 || request.Count > 100 {
		common.ApiErrorT(c, "Invitation code count must be between 1 and 100")
		return
	}
	codes, err := model.GenerateLinuxDOInvites(c.GetInt("id"), request.Count)
	if err != nil {
		writeSecurityOperationError(c, err)
		return
	}
	recordManageAudit(c, "admin.linuxdo_invite_create", map[string]any{"count": request.Count, "success": true})
	common.ApiSuccess(c, gin.H{"codes": codes})
}

func DisableLinuxDOInvite(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.DisableLinuxDOInvite(id); err != nil {
		common.ApiErrorT(c, "Invitation code is unavailable")
		return
	}
	recordManageAudit(c, "admin.linuxdo_invite_disable", map[string]any{"invitation_id": id, "success": true})
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": nil})
}
