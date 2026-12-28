package launch

import (
	"strings"

	"parrier/internal/llm"
)

// Template is one "connect a key" preset. Curated is the fallback list
// shown when the endpoint rejects /models — an honest label, not a claim that
// the ids exist: the coding-plan endpoints' /models behavior is unverified.
type Template struct {
	Name     string
	Protocol llm.Protocol
	BaseURL  string
	Curated  []string
}

// Templates is the built-in presets from the keymap overlay. Anthropic
// bases carry no /v1: llm.anthropicBase strips it, and the SDK appends
// "v1/messages" itself, so the canonical stored base is the bare host/path.
var Templates = []Template{
	{
		Name: "DeepSeek (API Key)", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://api.deepseek.com/v1",
	},
	{
		Name: "OpenRouter", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://openrouter.ai/api/v1",
	},
	{
		Name: "Kimi (API Key)", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://api.moonshot.ai/v1",
	},
	{
		Name: "GLM (API Key)", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://open.bigmodel.cn/api/paas/v4",
	},
	{
		Name: "Anthropic (API Key)", Protocol: llm.ProtocolAnthropic,
		BaseURL: "https://api.anthropic.com",
		Curated: []string{"claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"},
	},
	{
		Name: "Kimi for Coding", Protocol: llm.ProtocolAnthropic,
		BaseURL: "https://api.kimi.ai/coding/",
		Curated: []string{"k3.1-pro", "k3.1-pro-highspeed", "k3", "k3-256k", "kimi-for-coding", "kimi-for-coding-highspeed"},
	},
	{
		Name: "GLM Coding Plan", Protocol: llm.ProtocolAnthropic,
		BaseURL: "https://open.bigmodel.cn/api/anthropic",
		Curated: []string{"glm-4.6", "glm-4.5-air", "glm-4.5-flash"},
	},
	{
		Name: "CommandCode (API Key)", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://api.commandcode.ai/provider/v1",
	},
	{
		Name: "OpenCode Zen (API Key)", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://opencode.ai/zen/v1",
		Curated: []string{"deepseek-v4-pro", "kimi-k2.6", "glm-5.2", "grok-build-0.1", "deepseek-v4-flash-free"},
	},
	{
		Name: "OpenCode Go (Subscription)", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://opencode.ai/zen/go/v1",
	},
	{
		Name: "Alibaba DashScope (API Key)", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
		Curated: []string{"qwen3.8-max", "qwen-plus", "qwen-turbo", "qwen3-coder-plus"},
	},
	{
		Name: "NVIDIA NIM (API Key)", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://integrate.api.nvidia.com/v1",
	},
	{
		Name: "MiniMax (API Key)", Protocol: llm.ProtocolOpenAI,
		BaseURL: "https://api.minimax.io/v1",
		Curated: []string{"MiniMax-M3.1-Flash", "MiniMax-M3"},
	},
}

// AnthropicBaseFor maps an OpenAI-protocol base onto the same gateway's
// Anthropic Messages root (no trailing /v1 — the SDK appends it).
func AnthropicBaseFor(openAIBase string) string {
	b := strings.TrimRight(strings.TrimSpace(openAIBase), "/")
	switch {
	case strings.HasSuffix(b, "api.commandcode.ai/provider/v1"):
		return "https://api.commandcode.ai/provider"
	case strings.HasSuffix(b, "api.moonshot.ai/v1"):
		return "https://api.moonshot.ai/anthropic"
	case strings.HasSuffix(b, "open.bigmodel.cn/api/paas/v4"):
		return "https://open.bigmodel.cn/api/anthropic"
	case strings.HasSuffix(b, "opencode.ai/zen/v1"):
		return "https://opencode.ai/zen"
	case strings.HasSuffix(b, "opencode.ai/zen/go/v1"):
		return "https://opencode.ai/zen/go"
	}
	return ""
}

// MaskKey is the only rendering of an API key this package allows: first 3 +
// "…" + last 4. Anything shorter than 8 runes is masked outright — showing
// 3+4 of a 7-char string would print the whole secret.
func MaskKey(key string) string {
	r := []rune(strings.TrimSpace(key))
	switch {
	case len(r) == 0:
		return "—"
	case len(r) < 8:
		return "…"
	}
	return string(r[:3]) + "…" + string(r[len(r)-4:])
}

func Slug(s string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(s) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			dash = false
		case !dash && b.Len() > 0:
			b.WriteByte('-')
			dash = true
		}
	}
	return strings.Trim(b.String(), "-")
}
