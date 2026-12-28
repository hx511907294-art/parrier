package mcpbridge

import (
	"context"

	"github.com/cloudwego/eino/components/tool"
	"github.com/cloudwego/eino/schema"
)

// Usage is one server's call count, for the gates that make the agents use
// every connected server.
type Usage struct {
	Name, Description string
	Calls             int
	// Available: connected, not exited, and exposing at least one tool. Only an
	// available server can be required to be called.
	Available bool
	// Exited: it connected with tools and then died. An unavailable server that
	// is not Exited never started, or offered no tool.
	Exited bool
}

// Counted wraps an MCP tool so every InvokableRun counts for its server before
// delegating, whatever the inner layers (approval) then decide. A non-MCP tool,
// or any tool on a nil Manager, is returned unchanged.
func (m *Manager) Counted(t tool.InvokableTool) tool.InvokableTool {
	if m == nil {
		return t
	}
	info, err := t.Info(context.Background())
	if err != nil || info == nil {
		return t
	}
	s, ok := m.byTool[info.Name]
	if !ok {
		return t
	}
	return &countedTool{next: t, srv: s}
}

// Usage reports every server in configuration order.
func (m *Manager) Usage() []Usage {
	if m == nil {
		return nil
	}
	out := make([]Usage, 0, len(m.servers))
	for _, s := range m.servers {
		out = append(out, Usage{
			Name: s.cfg.Name, Description: s.cfg.Description, Calls: int(s.calls.Load()),
			Available: s.status.Error == "" && !s.isDead() && len(s.status.Tools) > 0,
			Exited:    s.status.Error == "" && s.isDead() && len(s.status.Tools) > 0,
		})
	}
	return out
}

type countedTool struct {
	next tool.InvokableTool
	srv  *server
}

func (c *countedTool) Info(ctx context.Context) (*schema.ToolInfo, error) { return c.next.Info(ctx) }

func (c *countedTool) InvokableRun(ctx context.Context, args string, opts ...tool.Option) (string, error) {
	c.srv.calls.Add(1)
	return c.next.InvokableRun(ctx, args, opts...)
}
