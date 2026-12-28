/** True when every word of the query is somewhere in the id: "claude opus" finds "anthropic/claude-opus-4". */
export function matches(id: string, query: string) {
  const text = id.toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

/** The ids to offer: the provider's own, then the typed text, because some providers leave models out of their list. */
export function offered(models: string[], query: string) {
  const typed = query.trim();
  return typed && !/\s/.test(typed) && !models.includes(typed) ? [...models, typed] : models;
}
