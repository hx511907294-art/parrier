package tui

import (
	"fmt"
	"strings"
)

// roleAssignmentLabel is one panel row's route, including a broken provider
// reference honestly instead of silently inheriting the lead.
func roleAssignmentLabel(role string, assignments map[string]roleModelAssignment, profiles []providerProfile) string {
	assignment, ok := assignments[role]
	if !ok {
		return "inherit lead"
	}
	pr, found := profileByID(profiles, assignment.ProviderID)
	if !found || strings.TrimSpace(assignment.Model) == "" {
		return "needs assignment"
	}
	return pr.Label + " · " + assignment.Model
}

// roleModelSummary makes the launch/welcome strip show which roles diverge.
func roleModelSummary(assignments map[string]roleModelAssignment) string {
	if len(assignments) == 0 {
		return ""
	}
	parts := make([]string, 0, len(agentRoleContracts))
	for _, contract := range agentRoleContracts {
		if contract.ID == "lead" {
			continue
		}
		if a, ok := assignments[contract.ID]; ok {
			parts = append(parts, contract.ID+":"+a.Model)
		}
	}
	inherited := len(agentRoleContracts) - 1 - len(parts)
	if inherited > 0 {
		parts = append(parts, fmt.Sprintf("%d use lead", inherited))
	}
	return strings.Join(parts, " · ")
}

func roleSuffix(assignments map[string]roleModelAssignment) string {
	if summary := roleModelSummary(assignments); summary != "" {
		return " | " + summary
	}
	return ""
}
