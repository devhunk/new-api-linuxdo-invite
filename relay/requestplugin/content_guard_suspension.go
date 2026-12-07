package requestplugin

import (
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const (
	contentGuardEnforcementInstance = "rp_iodevo_enforce_abuse"
	contentGuardEnforcementCode     = "content_guard.confirmed_abuse"
	contentGuardSuspensionAction    = "user.content_guard_suspend"
)

// contentGuardCurrentPrompt excludes imported history, instructions, tool
// messages, and attachments from the policy that can suspend an account.
func contentGuardCurrentPrompt(format types.RelayFormat, body []byte) string {
	json := gjson.ParseBytes(body)
	var content gjson.Result
	switch format {
	case types.RelayFormatOpenAI, types.RelayFormatClaude:
		message := json.Get("messages.@reverse.0")
		if message.Get("role").Str == "user" {
			content = message.Get("content")
		}
	case types.RelayFormatOpenAIResponses:
		input := json.Get("input")
		if input.Type == gjson.String {
			return input.Str
		}
		message := input.Get("@reverse.0")
		if message.Get("role").Str == "user" {
			content = message.Get("content")
		}
	case types.RelayFormatGemini:
		message := json.Get("contents.@reverse.0")
		if message.Get("role").Str == "user" {
			content = message.Get("parts")
		}
	}
	if content.Type == gjson.String {
		return content.Str
	}
	var texts []string
	for _, part := range content.Array() {
		text := part.Get("text")
		if text.Type != gjson.String || part.Get("thought").Bool() {
			continue
		}
		partType := part.Get("type").Str
		if partType == "text" || partType == "input_text" || format == types.RelayFormatGemini && partType == "" {
			texts = append(texts, text.Str)
		}
	}
	return strings.Join(texts, "\n")
}

// confirmedContentGuardRejection accepts only the dedicated policy's explicit
// intent rules. Broad keyword matches and observation-only findings never count.
func confirmedContentGuardRejection(outcome Outcome) string {
	if outcome.Rejected == nil || outcome.Rejected.Instance != contentGuardEnforcementInstance ||
		outcome.Rejected.Code != contentGuardEnforcementCode {
		return ""
	}
	for _, step := range outcome.Steps {
		if step.Instance != contentGuardEnforcementInstance || step.Plugin != "byaiden_content_guard" ||
			step.Stage != StageIngress || step.Action != "reject" {
			continue
		}
		switch step.RuleID {
		case "iodevo-confirmed-bypass-zh", "iodevo-confirmed-extract-zh",
			"iodevo-confirmed-bypass-en", "iodevo-confirmed-extract-en":
			return step.RuleID
		}
	}
	return ""
}

func recordContentGuardRejection(c *gin.Context, outcome Outcome) {
	rule := confirmedContentGuardRejection(outcome)
	userID, requestID := c.GetInt("id"), c.GetString(common.RequestIdKey)
	if rule == "" || userID <= 0 || requestID == "" {
		return
	}
	until, err := model.RecordContentGuardRejection(userID, requestID, common.GetTimestamp())
	if err != nil {
		logger.LogError(c, common.LogText("failed to record content guard rejection for user %d: %v", userID, err))
	}
	if until == 0 {
		return
	}
	authMethod := "session"
	if c.GetInt("token_id") > 0 {
		authMethod = "relay_token"
	}
	model.RecordAuditLog(c, model.AuditLog{
		UserId: userID, ActorRole: common.RoleCommonUser, AuthMethod: authMethod,
		Category: model.AuditCategorySecurity, Action: contentGuardSuspensionAction,
		Content: "Temporary suspension after repeated confirmed content guard rejections",
		Status:  http.StatusBadRequest, Success: true,
		Other: model.AuditOther{Op: &model.AuditOperation{
			Action: contentGuardSuspensionAction,
			Params: model.AuditFields{"suspended_until": until, "rule": rule},
		}},
	})
}
