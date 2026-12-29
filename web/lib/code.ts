// Picks a highlighting language for text an agent did not tag.

const shell = /^(\$ |(curl|wget|nmap|sqlmap|nc|ncat|ffuf|gobuster|nikto|echo|cat|python3?|sudo|ssh|git|docker|export|for|while) )/;

/** "text" when nothing clearly fits. */
export function sniffLang(code: string): string {
  const s = code.trim();
  const first = s.split("\n", 1)[0];
  if (/^HTTP\/[\d.]+ \d{3}/.test(first) || /^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS) \S+ HTTP\/[\d.]+$/.test(first)) return "http";
  if (shell.test(first)) return "bash";
  if (s.startsWith("{") || s.startsWith("[")) {
    try {
      JSON.parse(s);
      return "json";
    } catch {
      // a log line in brackets
    }
  }
  if (/^(<!doctype |<\?xml |<[a-z][\w-]*[\s>/])/i.test(s)) return "html";
  if (/^(import \w|from \S+ import |def \w+\(|print\()/m.test(s)) return "python";
  if (/^(const |let |console\.|async function|function \w+\()/m.test(s)) return "javascript";
  if (/^(select|insert into|update \w+ set|delete from)\b/i.test(s)) return "sql";
  return "text";
}

/** Sentences, not output to copy: shown as formatted text. */
export function isProse(s: string): boolean {
  if (sniffLang(s) !== "text") return false;
  const lines = s.split("\n").filter((l) => l.trim());
  if (lines.some((l) => /^( {4}|\t)/.test(l))) return false;
  return lines.filter((l) => /[.!?:]$/.test(l.trim()) || /^\s*([-*>]|\d+\.) /.test(l)).length * 2 >= lines.length;
}
