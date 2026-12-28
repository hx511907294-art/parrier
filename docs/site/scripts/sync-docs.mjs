// Generates the site pages that come from the project's Markdown sources in
// docs/. The source files stay the single place to edit; the generated pages are
// gitignored and rebuilt on every `dev` and `build`.

import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const here = import.meta.dirname;
const repoDocs = resolve(here, '../../');
const contentRoot = resolve(here, '../content/docs');
const repoUrl = 'https://github.com/ichioda/parrier/blob/main/docs/';

// from: source under docs/. to: page under content/docs/. nav: the sidebar label,
// when the source's title is too long for it.
const pages = [
	{
		from: 'CONTAINER.md',
		to: 'guides/container-runtime.md',
		description: 'How Parrier runs entirely in Docker: topology, networks, mounts, and what the daemon proxy allows.',
	},
	{
		from: 'MCP.md',
		to: 'guides/mcp-servers.md',
		description: 'Connect your own MCP servers: adding them in the dashboard, choosing them per run, and what they can reach.',
	},
	{
		from: 'PRIVACY.md',
		to: 'guides/privacy-gateway.md',
		nav: 'Privacy gateway',
		description: 'The per-run LLM privacy gateway: how target data is tokenized before it reaches a model provider.',
	},
	{
		from: 'EVENTS.md',
		to: 'reference/events.md',
		nav: 'Events',
		description: 'The engine-to-orchestrator event and control contract, schema version 2.',
	},
	{
		from: 'RUNTIME.md',
		to: 'reference/runtime.md',
		description: 'How a scan runs: the lead/worker loop, HITL gates, what is durable, and what --resume can recover.',
	},
];

// A link to another synced source becomes a link to its page; a link to any
// other file under docs/ goes to GitHub, as the site has no page for it.
const pageUrl = Object.fromEntries(pages.map((p) => [p.from, '/' + p.to.replace(/\.md$/, '/')]));
const relink = (body) =>
	body.replace(/\]\((?!https?:|#|\/)(?:docs\/)?([^)#\s]+)(#[^)\s]*)?\)/g, (match, file, hash = '') =>
		pageUrl[file] ? `](${pageUrl[file]}${hash})` : `](${new URL(file, repoUrl)}${hash})`,
	);

for (const page of pages) {
	const source = await readFile(resolve(repoDocs, page.from), 'utf8');
	const lines = source.split('\n');
	const heading = lines.findIndex((line) => line.startsWith('# '));
	if (heading < 0) {
		throw new Error(`${page.from}: no top-level heading to use as the page title`);
	}
	const title = lines[heading].slice(2).trim();
	// The site renders the title from frontmatter, so drop the source's H1 to avoid
	// showing it twice.
	const body = [...lines.slice(0, heading), ...lines.slice(heading + 1)].join('\n').replace(/^\s+/, '');
	const frontmatter = [
		'---',
		`title: ${JSON.stringify(title)}`,
		...(page.nav ? [`nav: ${JSON.stringify(page.nav)}`] : []),
		`source: ${JSON.stringify('docs/' + page.from)}`,
		`description: ${JSON.stringify(page.description)}`,
		'---',
		'',
		`<!-- Generated from docs/${page.from} by scripts/sync-docs.mjs. Edit the source, not this file. -->`,
		'',
	].join('\n');
	const target = resolve(contentRoot, page.to);
	await mkdir(dirname(target), { recursive: true });
	await writeFile(target, frontmatter + relink(body));
	console.log(`synced docs/${page.from} -> ${page.to}`);
}

// Brand images live once in the repo's assets/ folder (the README uses them too).
const brandRoot = resolve(here, '../public/brand');
await mkdir(brandRoot, { recursive: true });
for (const name of ['logo.png', 'home.png', 'dashboard-run.png', 'dashboard-mcp.png']) {
	await copyFile(resolve(here, '../../../assets', name), resolve(brandRoot, name));
	console.log(`copied assets/${name} -> public/brand/${name}`);
}

// The installers are published as /install.sh and /install.ps1. /install is no
// file: vercel.json rewrites it by User-Agent (PowerShell gets install.ps1,
// curl and everything else install.sh), so one URL serves every OS:
// `curl -fsSL <site>/install | sh` and `irm <site>/install | iex`. A static
// /install would win over the rewrite, so never publish one. The repo's
// install/ folder stays the source.
for (const name of ['install.sh', 'install.ps1']) {
	await copyFile(resolve(here, '../../../install', name), resolve(here, '../public', name));
	console.log(`copied install/${name} -> public/${name}`);
}
// An older build published /install as a file; remove it so the rewrite runs.
await rm(resolve(here, '../public/install'), { force: true, recursive: true });
