import { ArrowDown, ArrowRight, Check, CircleCheck, FileText, GitBranch, GitPullRequest, Pause, Play, Workflow } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router-dom"
import { GithubMark, Logo, Named, SlackMark } from "./logo"
import "./landing.css"

const repository = "https://github.com/vvasa33/Klados"
const clients = [
  { name: "Codex", mark: "/client-marks/codex.svg" },
  { name: "Claude Code", mark: "/client-marks/claude-code.svg" },
  { name: "Cursor", mark: "/client-marks/cursor.svg" },
]

function Story() {
  const [paused, setPaused] = useState(false)
  return <section className="landing-story" aria-labelledby="landing-story-title">
    <header className="story-header">
      <h2 id="landing-story-title"><Named logo={<Logo size={20} />}>From Slack to merge</Named></h2>
      <button type="button" className="story-control" aria-label={paused ? "Play workflow demo" : "Pause workflow demo"}
        onClick={() => setPaused(!paused)}>
        {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
      </button>
    </header>
    <ol className="story-thread" role="list" data-paused={paused}>
      <li className="story-step">
        <SlackMark size={17} />
        <div><strong>Edward in Slack</strong><p>Sign-in fails after key rotation.</p></div>
      </li>
      <li className="story-step">
        <Logo size={17} />
        <div><strong>Klados</strong><p>I found the report and the decision behind the rotation.</p></div>
      </li>
      <li className="story-step">
        <FileText size={17} aria-hidden="true" />
        <div>
          <strong>Shared context</strong>
          <div className="story-evidence">
            <div><strong>#auth thread</strong><p>Sign-in fails after rotation.</p></div>
            <div><strong>Rotation decision</strong><p>Leave the session store untouched.</p></div>
          </div>
        </div>
      </li>
      <li className="story-step">
        <CircleCheck size={17} aria-hidden="true" />
        <div><strong>Klados creates a plan</strong><p>Edward approves checks in staging.</p></div>
      </li>
      <li className="story-step">
        <GitBranch size={17} aria-hidden="true" />
        <div><strong>Implementation runs</strong><p>Checks run on <code>feat/rotation-check</code>.</p></div>
      </li>
      <li className="story-step story-result">
        <GitPullRequest size={17} aria-hidden="true" />
        <div><strong>Back to Edward</strong><p>Staging passed. Ready for you to merge.</p></div>
      </li>
    </ol>
  </section>
}

function WorkflowFeatures() {
  return <section className="landing-workflow" id="how-it-works" aria-labelledby="landing-workflow-title">
    <div className="landing-width workflow-layout">
      <header className="workflow-intro">
        <h2 id="landing-workflow-title">From evidence to execution</h2>
        <p>Give agents the context to do the work and give reviewers the evidence to decide what ships.</p>
      </header>
      <div className="workflow-square">
        <article className="workflow-feature workflow-context">
          <FileText size={22} aria-hidden="true" />
          <h3>Shared context</h3>
          <p>Keep decisions, findings, and original sources attached to the work they inform.</p>
          <figure>
            <figcaption>Example task brief</figcaption>
            <img src="/landing/task-evidence.webp" alt="The Klados task brief links a GitHub decision and the original Slack conversation."
              width={780} height={491} loading="lazy" />
          </figure>
          <div className="workflow-sources">
            <Named logo={<SlackMark size={16} />}>Slack</Named>
            <Named logo={<GithubMark size={16} />}>GitHub</Named>
          </div>
        </article>
        <article className="workflow-feature workflow-review">
          <CircleCheck size={22} aria-hidden="true" />
          <h3>Human-approved work</h3>
          <p>Review a proposal before it runs and check the result before it ships.</p>
          <ol className="review-path" role="list">
            <li><FileText size={15} aria-hidden="true" /> Proposal drafted</li>
            <li><Check size={15} aria-hidden="true" /> Approved by a reviewer</li>
            <li><GitPullRequest size={15} aria-hidden="true" /> Result ready to review</li>
          </ol>
        </article>
        <article className="workflow-feature workflow-code">
          <Workflow size={22} aria-hidden="true" />
          <h3>Codebase relationships</h3>
          <p>Trace the code a change touches with Graphify dependencies and snapshots.</p>
          <div className="dependency-example">
            <code>TokenVerifier</code><span><ArrowDown size={13} aria-hidden="true" /> uses</span><code>SessionStore</code>
          </div>
        </article>
      </div>
    </div>
  </section>
}

function ClientBar() {
  return <section className="landing-width client-marquee" aria-labelledby="landing-clients-title">
    <div className="marquee-label">
      <h2 id="landing-clients-title">Use the coding client you already have</h2>
      <a href={repository + "#connect-your-editor"}>Read the setup guide <ArrowRight size={15} aria-hidden="true" /></a>
    </div>
    <div className="marquee">
      <div className="marquee-window">
        <div className="marquee-track">
          {[0, 1].map((copy) => <div className="marquee-group" key={copy} aria-hidden={copy === 1}>
            {[0, 1, 2].map((set) => <ul className="marquee-set" key={set} role="list" aria-hidden={set > 0}>
              {clients.map(({ name, mark }) => <li key={name}>
                <Named logo={<img src={mark} alt="" width={20} height={20} />}>{name}</Named>
              </li>)}
            </ul>)}
          </div>)}
        </div>
      </div>
    </div>
  </section>
}

export function Landing() {
  return <div className="landing" id="top">
    <a className="skip" href="#landing-main">Skip to content</a>
    <header className="landing-header">
      <div className="landing-width landing-nav">
        <a className="landing-brand" href="#top"><Logo size={26} /> Klados</a>
        <nav aria-label="Main navigation">
          <a href="#how-it-works">How it works</a>
          <a href={repository}><Named logo={<GithubMark size={16} />}>GitHub</Named></a>
          <Link to="/overview" className="landing-sign-in">Sign in</Link>
        </nav>
      </div>
    </header>
    <main id="landing-main" tabIndex={-1}>
      <section className="landing-width landing-hero">
        <div className="landing-intro">
          <h1>Give coding agents <span>the whole picture.</span></h1>
          <p>Share project decisions, tasks, and code dependencies with your agents. Your team decides what ships.</p>
          <div className="landing-actions">
            <Link to="/overview" className="landing-primary">Sign in <ArrowRight size={17} aria-hidden="true" /></Link>
            <a href="#how-it-works" className="landing-secondary">How it works</a>
          </div>
        </div>
        <Story />
      </section>
      <WorkflowFeatures />
      <ClientBar />
      <section className="landing-width landing-start" id="get-started" aria-labelledby="landing-start-title">
        <div>
          <h2 id="landing-start-title">Get started with Klados</h2>
          <p>Sign in to open your team’s workspace.</p>
        </div>
        <div className="landing-actions">
          <Link to="/overview" className="landing-primary">Sign in <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
      </section>
    </main>
    <footer className="landing-footer">
      <div className="landing-width">
        <a className="landing-brand" href="#top"><Logo size={22} /> Klados</a>
        <a href={repository}><Named logo={<GithubMark size={16} />}>GitHub</Named></a>
      </div>
    </footer>
  </div>
}
