package launch

import (
	"fmt"
	"strings"

	"parrier/internal/config"
)

// RoleAssignment is the persisted, secret-free role route. The provider
// profile owns credentials; this is only a reference plus a model id.
type RoleAssignment struct {
	ProviderID string `json:"provider_id"`
	Model      string `json:"model"`
}

type RoleContract struct {
	ID       string
	Function string
}

// RoleContracts is the canonical role list. Lead uses the selected
// provider profile; every other role may override it here.
var RoleContracts = []RoleContract{
	{ID: "lead", Function: "Plan, coordinate, and finish the engagement"},
	{ID: "recon", Function: "Map surfaces · never confirms findings"},
	{ID: "exploit", Function: "Test promising attack paths within scope"},
	{ID: "validate", Function: "Reproduce or reject findings · verify impact"},
	{ID: "report", Function: "Turn validated evidence into artifacts"},
	{ID: "cleanup", Function: "Restore target and device state"},
	{ID: "reviewer", Function: "Independently audit evidence and coverage"},
}

func CopyRoleAssignments(in map[string]RoleAssignment) map[string]RoleAssignment {
	out := make(map[string]RoleAssignment, len(in))
	for role, assignment := range in {
		out[role] = assignment
	}
	return out
}

func ProfileByID(profiles []Profile, id string) (Profile, bool) {
	for _, pr := range profiles {
		if pr.ID == id {
			return pr, true
		}
	}
	return Profile{}, false
}

// ResolveRoleModels turns the operator's secret-free assignments into complete
// launch connections. Incomplete pricing is returned separately so launch can
// go unbudgeted instead of charging one provider's rates for another.
func ResolveRoleModels(assignments map[string]RoleAssignment, profiles []Profile) (config.RoleModels, bool, error) {
	out := config.RoleModels{}
	incompletePricing := false
	for _, contract := range RoleContracts {
		role := contract.ID
		if role == "lead" {
			continue
		}
		assignment, ok := assignments[role]
		if !ok {
			continue
		}
		pr, found := ProfileByID(profiles, assignment.ProviderID)
		if !found || strings.TrimSpace(assignment.Model) == "" {
			return nil, incompletePricing, fmt.Errorf("%s needs a provider/model assignment", role)
		}
		out[role] = config.RoleModel{
			Model: assignment.Model, APIKey: pr.APIKey, BaseURL: pr.BaseURL, Protocol: pr.Protocol,
		}
		if pr.Prices != nil {
			rm := out[role]
			rm.InputMtok, rm.CachedInputMtok, rm.OutputMtok = pr.Prices.InputMtok, pr.Prices.CachedInputMtok, pr.Prices.OutputMtok
			out[role] = rm
		}
		incompletePricing = incompletePricing || !pr.Prices.Complete()
	}
	return out, incompletePricing, nil
}
