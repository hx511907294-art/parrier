import Link from 'next/link';
import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { Callout } from 'fumadocs-ui/components/callout';
import {
  CodeBlock,
  CodeBlockTab,
  CodeBlockTabs,
  CodeBlockTabsList,
  CodeBlockTabsTrigger,
  Pre,
} from 'fumadocs-ui/components/codeblock';
import { baseOptions, PITCH, REPO, SITE } from '@/lib/layout';

const INSTALL = [
  { os: 'Linux and macOS', command: `curl -fsSL ${SITE}/install | sh` },
  { os: 'Windows', command: `irm ${SITE}/install | iex` },
];

const FEATURES = [
  {
    title: 'Proof before report',
    text: 'Suspicions stay leads until a worker reproduces them. Medium severity and above also need proven impact, and every finding carries its request, result and a replay path.',
  },
  {
    title: 'Web, API and host',
    text: 'Crawling, recon, injection and auth probes, and identity replay across roles and tenants to catch broken access control.',
  },
  {
    title: 'Android',
    text: 'APK analysis, Frida hooks, SSL unpinning and traffic capture through Caido, on a rooted device or emulator.',
  },
  {
    title: 'MCP servers',
    text: 'Connect your own tools, such as an asset inventory, an issue tracker or a private scanner. The agents are required to use them.',
  },
  {
    title: 'Any model',
    text: 'Thirteen provider presets, a live model list per key, a different model per agent role and a spend cap per scan.',
  },
  {
    title: 'Dashboard and console',
    text: 'A web dashboard for several scans at once and a terminal console. Both drive the same engine.',
  },
  {
    title: 'Approvals',
    text: 'Destructive commands are always refused. Run fully automatic, or have risky actions wait for you.',
  },
  {
    title: 'Privacy masking',
    text: 'Hosts, emails, IPs and keys are tokenized before a model provider sees them, and restored in your local report.',
  },
];

const NEXT = [
  { title: 'Quick start', text: 'Install, connect a model and run your first scan.', href: '/start/quick-start/' },
  { title: 'How it works', text: 'The lead, its workers, approvals and the evidence bar.', href: '/start/how-it-works/' },
  { title: 'Models and providers', text: 'Presets, live model lists, prices and a model per role.', href: '/start/models/' },
  { title: 'Console', text: 'Commands and keys for the interactive console.', href: '/guides/console/' },
  { title: 'MCP servers', text: 'Give the agents your own tools.', href: '/guides/mcp-servers/' },
  { title: 'Scope and safety', text: 'Bans, exemptions and what stays in bounds.', href: '/guides/safety/' },
];

export function Home() {
  return (
    <HomeLayout {...baseOptions()} links={[{ text: 'Docs', url: '/start/quick-start/', active: 'none' }]}>
      <main className="home">
        <section className="home-hero">
          <p className="eyebrow">Black-box AI pentesting · alpha</p>
          {/* A non-breaking hyphen keeps "black-box" on one line. */}
          <h1>{PITCH.replace('black-box', 'black\u2011box')}</h1>
          <p className="lede">
            A lead agent plans the engagement and hands the testing to workers, each in a disposable Docker
            sandbox. Web apps, APIs, hosts and Android, tested from the outside, with nothing reported until it
            is reproduced.
          </p>
          <div className="home-actions">
            <Link href="/start/quick-start/" className="btn btn-primary">Quick start</Link>
            <Link href="/start/how-it-works/" className="btn">How it works</Link>
          </div>
        </section>

        <section className="home-install" aria-labelledby="install">
          <h2 id="install" className="eyebrow">Install</h2>
          <CodeBlockTabs defaultValue={INSTALL[0].os}>
            <CodeBlockTabsList>
              {INSTALL.map(({ os }) => (
                <CodeBlockTabsTrigger key={os} value={os}>{os}</CodeBlockTabsTrigger>
              ))}
            </CodeBlockTabsList>
            {INSTALL.map(({ os, command }) => (
              <CodeBlockTab key={os} value={os}>
                <CodeBlock>
                  <Pre><code><span className="line">{command}</span></code></Pre>
                </CodeBlock>
              </CodeBlockTab>
            ))}
          </CodeBlockTabs>
          <p className="note">
            Needs Docker with Compose v2; nothing else lands on your machine. Then run <code>parrier chat</code>,
            type <code>/model</code> and paste a key.
          </p>
          <Callout type="warn" title="Only test what you are allowed to">
            Parrier sends real attack traffic. Use it only on targets you own or are authorized in writing to test.
          </Callout>
        </section>

        <figure className="home-shot">
          <div className="bar" aria-hidden="true"><span /><span /><span /><span className="label">parrier chat</span></div>
          <img
            src="/brand/home.png"
            width={1600}
            height={840}
            alt="The Parrier console on launch: a target box, the model and budget line, and the run history."
          />
        </figure>

        <section aria-labelledby="features">
          <h2 id="features" className="eyebrow">What it does</h2>
          <ul className="feature-grid">
            {FEATURES.map(({ title, text }) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="next">
          <h2 id="next" className="eyebrow">Read next</h2>
          <ul className="next-grid">
            {NEXT.map(({ title, text, href }) => (
              <li key={href}>
                <Link href={href}>
                  <span className="title">{title} <span aria-hidden="true">→</span></span>
                  <span className="text">{text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <footer className="home-footer">
          <span>Parrier · PolyForm Noncommercial</span>
          <a href={REPO}>GitHub</a>
        </footer>
      </main>
    </HomeLayout>
  );
}
