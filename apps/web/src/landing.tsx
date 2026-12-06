import { Glass } from "glisse"
import { LandingStory } from "./landing-story"
import { Button } from "../components/ui/button"
import { ArrowDown, ArrowRight, Check, CircleCheck, FileText, GitPullRequest, Pause, Play, Workflow } from "lucide-react"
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

function WorkflowFeatures() {
  return <section className="landing-workflow" id="how-it-works" aria-labelledby="landing-workflow-title">
    <div className="landing-width workflow-layout">
      <header className="workflow-intro">
        <h2 id="landing-workflow-title">From evidence to execution</h2>
        <p>Give agents the context to do the work and give reviewers the evidence to decide what ships.</p>
      </header>
      <Glass variant="regular" className="workflow-square">
        <article className="workflow-feature workflow-context">
          <FileText size={22} aria-hidden="true" />
          <h3>Shared context</h3>
          <p>Keep decisions, findings, and original sources attached to the work they inform.</p>
          <div className="workflow-evidence">
            <figure>
              <figcaption>Example task brief</figcaption>
              <img src="/landing/task-evidence.webp" alt="The Klados task brief links a GitHub decision and the original Slack conversation."
                width={780} height={491} loading="lazy" />
            </figure>
            <div className="workflow-sources">
              <Named logo={<SlackMark size={16} />}>Slack</Named>
              <Named logo={<GithubMark size={16} />}>GitHub</Named>
            </div>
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
      </Glass>
    </div>
  </section>
}

function ClientBar() {
  const [paused, setPaused] = useState(false)
  return <section className="landing-width client-marquee" aria-labelledby="landing-clients-title">
    <div className="marquee-label">
      <h2 id="landing-clients-title">Use the coding client you already have</h2>
      <div className="marquee-actions">
        <a href={repository + "#connect-your-editor"}>Read the setup guide <ArrowRight size={15} aria-hidden="true" /></a>
        <Button variant="ghost" className="icon-button marquee-control" aria-controls="client-logo-track"
          aria-label={paused ? "Play client logos" : "Pause client logos"} onClick={() => setPaused((current) => !current)}>
          {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
        </Button>
      </div>
    </div>
    <Glass variant="regular" className="marquee">
      <div className="marquee-window">
        <div className="marquee-track" id="client-logo-track" data-paused={paused}>
          {[0, 1].map((copy) => <div className="marquee-group" key={copy} aria-hidden={copy === 1}>
            {[0, 1, 2].map((set) => <ul className="marquee-set" key={set} role="list" aria-hidden={set > 0}>
              {clients.map(({ name, mark }) => <li key={name}>
                <Named logo={<img src={mark} alt="" width={20} height={20} />}>{name}</Named>
              </li>)}
            </ul>)}
          </div>)}
        </div>
      </div>
    </Glass>
  </section>
}

export function Landing() {
  return <div className="landing" id="top" data-theme="dark" data-glisse-refraction="off">
    <a className="skip" href="#landing-main">Skip to content</a>
    <header className="landing-header">
      <div className="landing-width landing-nav">
        <a className="landing-brand" href="#top"><Logo size={26} /> Klados</a>
        <nav aria-label="Main navigation">
          <a href="#how-it-works">How it works</a>
          <a href={repository}><Named logo={<GithubMark size={16} />}>GitHub</Named></a>
          <Button asChild variant="outline"><Link to="/overview" className="landing-sign-in">Sign in</Link></Button>
        </nav>
      </div>
    </header>
    <main id="landing-main" tabIndex={-1}>
      <section className="landing-width landing-hero">
        <div className="landing-intro">
          <h1>Give coding agents <span>the whole picture.</span></h1>
          <p>Share project decisions, tasks, and code dependencies with your agents. Your team decides what ships.</p>
          <div className="landing-actions">
            <Button asChild><Link to="/overview" className="landing-primary">Sign in <ArrowRight size={17} aria-hidden="true" /></Link></Button>
            <Button asChild variant="outline"><a href="#how-it-works" className="landing-secondary">How it works</a></Button>
          </div>
        </div>
        <LandingStory />
      </section>
      <WorkflowFeatures />
      <ClientBar />
      <Glass variant="regular" role="region" className="landing-width landing-start" id="get-started" aria-labelledby="landing-start-title">
        <div>
          <h2 id="landing-start-title">Get started with Klados</h2>
          <p>Sign in to open your team’s workspace.</p>
        </div>
        <div className="landing-actions">
          <Button asChild><Link to="/overview" className="landing-primary">Sign in <ArrowRight size={17} aria-hidden="true" /></Link></Button>
        </div>
      </Glass>
    </main>
    <footer className="landing-footer">
      <div className="landing-width">
        <a className="landing-brand" href="#top"><Logo size={22} /> Klados</a>
        <a href={repository}><Named logo={<GithubMark size={16} />}>GitHub</Named></a>
      </div>
    </footer>
  </div>
}
