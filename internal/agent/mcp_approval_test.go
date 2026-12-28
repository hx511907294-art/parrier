package agent

import (
	"context"
	"strings"
	"testing"
)

const mcpTestTool = "mcp_inv__lookup_host"

func mcpMatrix(t *testing.T, policy string) *PolicyMatrix {
	t.Helper()
	m, err := NewPolicyMatrix(policy)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func TestMCPToolUnlistedIsL1(t *testing.T) {
	m := mcpMatrix(t, `{"mode":"supervised"}`)
	if got := m.Classify(mcpTestTool, "{}"); got != RiskL1 {
		t.Fatalf("Classify = %s, want L1", got)
	}
	if !m.RequiresApproval(mcpTestTool, "{}") {
		t.Fatal("supervised mode should require approval")
	}
}

func TestMCPToolExplicitOverride(t *testing.T) {
	m := mcpMatrix(t, `{"tools":{"`+mcpTestTool+`":"L0"}}`)
	if got := m.Classify(mcpTestTool, "{}"); got != RiskL0 {
		t.Fatalf("Classify = %s, want L0", got)
	}
}

func TestMCPToolForbidden(t *testing.T) {
	var ran int32
	m := mcpMatrix(t, `{"tools":{"`+mcpTestTool+`":"FORBIDDEN"}}`)
	gated := NewApprovalTool(recorderTool{name: mcpTestTool, ran: &ran}, m, "lead")
	out, err := gated.InvokableRun(context.Background(), "{}")
	if err != nil || !strings.Contains(out, "FORBIDDEN") || ran != 0 {
		t.Fatalf("want refusal: out=%q err=%v ran=%d", out, err, ran)
	}
}

func TestMCPToolAutoMode(t *testing.T) {
	if mcpMatrix(t, `{"mode":"auto"}`).RequiresApproval(mcpTestTool, "{}") {
		t.Fatal("auto mode should not require approval")
	}
}
