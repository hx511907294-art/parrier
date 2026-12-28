package tui

import "sort"

// sortAgents orders the rail: lead first, then everyone by BIRTH (the
// sequence they first appeared at): a row that exists never moves, and a new
// agent appends below — a name-sorted list reshuffles rows every time a
// worker with an earlier name shows up.
// The comparator must be a TOTAL order: the old one returned "equivalent"
// for any two non-lead kinds (worker vs reviewer vs system), so the stable
// sort inherited the random order of the underlying map iteration — the rail
// rows swapped places on every snapshot (the flicker bug).
func sortAgents(agents []AgentState) {
	sort.SliceStable(agents, func(i, j int) bool {
		li, lj := agents[i].Kind == KindLead, agents[j].Kind == KindLead
		if li != lj {
			return li
		}
		if agents[i].FirstSeq != agents[j].FirstSeq {
			return agents[i].FirstSeq < agents[j].FirstSeq
		}
		// Deterministic tiebreak: agents born on the same event (same FirstSeq)
		// must not inherit the random order of the underlying map iteration —
		// a reshuffling rail cannot be clicked.
		return agents[i].Name < agents[j].Name
	})
}
