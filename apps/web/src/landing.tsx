import { Link } from "react-router-dom"
import { ClaudeMark, CodexMark, CursorMark, GithubMark, Logo, Named } from "./logo"
import "./landing.css"

const repository = "https://github.com/vvasa33/Klados"
const features = [
  { title: "Shared context", description: "Keep decisions, findings, and source evidence in a project workspace your team and agents can search." },
  { title: "Human-approved work", description: "Turn findings into task proposals. Review the evidence, approve the work, and inspect the result." },
  { title: "Codebase relationships", description: "Explore relevant Graphify entities, dependencies, and snapshot revisions alongside the task." },
]

export function Landing() {
  return <div className="landing" id="top">
    <a className="skip" href="#landing-main">Skip to content</a>
    <header className="landing-width landing-nav">
      <a className="landing-brand" href="#top"><Logo /> Klados</a>
      <nav aria-label="Main navigation">
        <a href="#how-it-works">How it works</a>
        <a href={repository}><Named logo={<GithubMark size={14} />}>GitHub</Named></a>
        <Link to="/overview">Sign in</Link>
      </nav>
    </header>
    <main id="landing-main" tabIndex={-1}>
      <section className="landing-width landing-hero">
        <div className="landing-intro">
          <h1>Shared context. Better agent work.</h1>
          <p>Give your team and its coding agents the same project knowledge, task queue, and review process.</p>
          <div className="landing-actions">
            <a href={repository}>View repository</a>
            <a href="#how-it-works">How it works</a>
          </div>
        </div>
        <div className="landing-panel">
          <div className="landing-card"><strong>Finding</strong><small>Sign-in fails after key rotation.</small></div>
          <div className="landing-card"><strong>Proposed task</strong><small className="tone-wait">Waiting · Verify the rotation flow in staging.</small></div>
          <div className="landing-card"><strong>Agent result</strong><small className="tone-good">Ready · Test evidence ready for human review.</small></div>
        </div>
      </section>
      <section className="landing-width landing-band" id="how-it-works">
        <h2>From evidence to execution</h2>
        <div className="landing-features">{features.map(({ title, description }) =>
          <article key={title}><h3>{title}</h3><p>{description}</p></article>)}</div>
        <div className="landing-clients"><div><h3>Use the coding client you already have</h3>
          <p>Connect <Named logo={<CodexMark size={14} />}>Codex</Named>, <Named logo={<ClaudeMark size={14} />}>Claude Code</Named>, or <Named logo={<CursorMark size={14} />}>Cursor</Named> through MCP.</p></div>
          <a href={repository + "#remote-mcp"}>Read the setup guide</a></div>
      </section>
    </main>
    <footer className="landing-width landing-footer">
      <a className="landing-brand" href="#top"><Logo /> Klados</a>
      <a href={repository}><Named logo={<GithubMark size={14} />}>GitHub</Named></a>
    </footer>
  </div>
}
