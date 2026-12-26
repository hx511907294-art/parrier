package tui

import (
	tea "charm.land/bubbletea/v2"

	"parrier/internal/llm"
)

// templateSupports reports which wire protocols a preset offers on stageProtocol.
func (p *providersPanel) templateSupports() []llm.Protocol {
	tpl := providerTemplates[p.chosenTemplate]
	if tpl.Protocol == llm.ProtocolOpenAI && anthropicBaseFor(tpl.BaseURL) != "" {
		return []llm.Protocol{llm.ProtocolOpenAI, llm.ProtocolAnthropic}
	}
	return []llm.Protocol{tpl.Protocol}
}

func (p *providersPanel) handleProtocolKey(key string) tea.Cmd {
	switch key {
	case "esc":
		p.stage, p.cursor = stageTemplate, p.chosenTemplate
	case "up":
		p.cursor = (p.cursor - 1 + len(p.templateSupports())) % len(p.templateSupports())
	case "down":
		p.cursor = (p.cursor + 1) % len(p.templateSupports())
	case "enter":
		p.chosenProtocol = p.templateSupports()[p.cursor]
		p.stage = stageKey
		p.key.SetValue("")
		return p.focus()
	}
	return nil
}
