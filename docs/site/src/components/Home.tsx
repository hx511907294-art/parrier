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

const MORE = [
  {
    title: 'Web, API and host',
    text: 'Crawling, recon, injection and auth probes, and identity replay across roles and tenants to catch broken access control.',
  },
  {
    title: 'Android',
    text: 'APK analysis, Frida hooks, SSL unpinning and traffic capture through Caido, on a rooted device or emulator.',
  },
  {
    title: 'Any model',
    text: 'Thirteen provider presets, a live model list per key, a different model per agent role and a spend cap per scan.',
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

/** The logo's parry stroke, on its own. */
function Slash({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="1 22 62 26" preserveAspectRatio="none" aria-hidden="true">
      <path fill="currentColor" d="M63 22C44 36 24 45 1 48l7-6c20-4 38-11 55-20z" />
    </svg>
  );
}

export function Home() {
  return (
    <HomeLayout {...baseOptions()} links={[{ text: 'Docs', url: '/start/quick-start/', active: 'none' }]}>
      <main className="home">
        <section className="home-hero">
          <div className="home-pitch">
            {/* A non-breaking hyphen keeps "black-box" on one line. */}
            <h1>{PITCH.replace('black-box', 'black\u2011box')}</h1>
            <p className="lede">
              Give it a target. A lead agent plans the attack, workers carry it out from disposable Docker
              sandboxes, and a hunch stays a hunch until someone reproduces it.
            </p>
            <div className="home-actions">
              <Link href="/start/quick-start/" className="btn btn-primary">Quick start</Link>
              <Link href="/start/how-it-works/" className="btn">How it works</Link>
            </div>
          </div>
          <div className="home-mascot">
            <Slash className="slash" />
            <img
              src="/mascot.webp"
              width={1100}
              height={1380}
              fetchPriority="high"
              alt="Parrier's mascot, a white-shark girl in a fencing jacket, sitting cross-legged with her chin on one hand and a foil in the other."
            />
          </div>
        </section>

        <section className="home-install" aria-labelledby="install">
          <div>
            <h2 id="install">Install it</h2>
            <p>
              Needs Docker with Compose v2; nothing else lands on your machine. Then run <code>parrier web</code>{' '}
              for the dashboard, or <code>parrier chat</code> for the terminal.
            </p>
          </div>
          <div>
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
            <Callout type="warn" title="Only test what you are allowed to">
              Parrier sends real attack traffic. Use it only on targets you own or are authorized in writing to test.
            </Callout>
          </div>
        </section>

        <section className="home-show" aria-labelledby="proof">
          <div className="copy">
            <h2 id="proof">No proof, no finding</h2>
            <p>
              Suspicions stay leads until a worker reproduces them. Medium severity and above also need proven
              impact. What reaches the report comes with its request, its result and a way to replay it.
            </p>
            <Link href="/start/how-it-works/">How findings are confirmed</Link>
          </div>
          <img
            src="/brand/dashboard-run.png"
            width={1440}
            height={900}
            loading="lazy"
            alt="A scan in the dashboard: the agents on the left, and their conversation with two confirmed findings."
          />
        </section>

        <section className="home-show flip" aria-labelledby="tools">
          <div className="copy">
            <h2 id="tools">Your tools, and they get used</h2>
            <p>
              Connect an asset inventory, an issue tracker or a private scanner over MCP and say what it is for.
              The agents can't finish a scan while a connected server sits untouched.
            </p>
            <Link href="/guides/mcp-servers/">Connect an MCP server</Link>
          </div>
          <img
            src="/brand/dashboard-mcp.png"
            width={1440}
            height={900}
            loading="lazy"
            alt="MCP servers in the dashboard settings: an inventory, an issue tracker and a reversing helper."
          />
        </section>

        <section className="home-show" aria-labelledby="terminal">
          <div className="copy">
            <h2 id="terminal">Happy in a terminal, too</h2>
            <p>
              The console drives the same engine. Paste a target, watch the agents work, and steer, pause or stop
              any one of them mid-scan.
            </p>
            <Link href="/guides/console/">Console commands and keys</Link>
          </div>
          <img
            src="/brand/home.png"
            width={1600}
            height={840}
            loading="lazy"
            alt="The Parrier console on launch: a target box with the model and budget line under it."
          />
        </section>

        <section className="home-more" aria-labelledby="more">
          <h2 id="more">The rest of the kit</h2>
          <dl>
            {MORE.map(({ title, text }) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="home-next" aria-labelledby="next">
          <h2 id="next">Where to go from here</h2>
          <ul>
            {NEXT.map(({ title, text, href }) => (
              <li key={href}>
                <Link href={href}>
                  <span className="title">{title}</span>
                  <span className="text">{text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <footer className="home-footer">
          <span>Parrier, under PolyForm Noncommercial. Screenshots use made-up targets.</span>
          <a href={REPO}>GitHub</a>
        </footer>
      </main>
    </HomeLayout>
  );
}
