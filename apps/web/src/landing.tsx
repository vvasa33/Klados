import { ArrowDown, ArrowRight, ArrowUpRight, Bot, Command, GitBranch, Github, Layers3, ListChecks, Terminal } from "lucide-react"
import { Link } from "react-router-dom"
import "./landing.css"

const repository = "https://github.com/vvasa33/Klados"
const features = [
  { icon: Layers3, title: "Shared context", description: "Keep decisions, findings, and source evidence in a project workspace your team and agents can search." },
  { icon: ListChecks, title: "Human-approved work", description: "Turn findings into task proposals. Review the evidence, approve the work, and inspect the result." },
  { icon: GitBranch, title: "Codebase relationships", description: "Explore relevant Graphify entities, dependencies, and snapshot revisions alongside the task." },
]

export function Landing() {
  return <div className="landing" id="top">
    <a className="skip" href="#landing-main">Skip to content</a>
    <header className="landing-header">
      <div className="landing-width landing-nav">
        <a className="landing-brand" href="#top"><span className="landing-mark"><Command size={17} /></span>Klados</a>
        <nav aria-label="Main navigation">
          <a className="landing-nav-docs" href="#how-it-works">How it works</a>
          <a href={repository} aria-label="GitHub repository"><Github size={17} /><span>GitHub</span></a>
          <Link className="landing-signin" to="/overview">Sign in <ArrowUpRight size={14} /></Link>
        </nav>
      </div>
    </header>
    <main id="landing-main" tabIndex={-1}>
      <section className="landing-width landing-hero">
        <div className="landing-intro">
          <h1>Shared context.<br />Better agent work.</h1>
          <p>Give your team and its coding agents the same project knowledge, task queue, and review process.</p>
          <div className="landing-actions">
            <a className="landing-button primary" href={repository}><Github size={18} /> View repository <ArrowUpRight size={15} /></a>
            <a className="landing-button secondary" href="#how-it-works">How it works <ArrowDown size={15} /></a>
          </div>
        </div>
        <figure className="landing-example">
          <div className="example-header"><Terminal size={17} /><span>Example workflow</span><span className="example-protocol">MCP</span></div>
          <div className="example-body">
            <div className="example-line"><span className="example-icon"><GitBranch size={17} /></span>
              <div><strong>Finding</strong><p>Sign-in fails after key rotation.</p></div></div>
            <div className="example-line"><span className="example-icon"><ListChecks size={17} /></span>
              <div><strong>Proposed task</strong><p>Verify the rotation flow in staging.</p></div></div>
            <div className="example-line"><span className="example-icon"><Bot size={17} /></span>
              <div><strong>Agent result</strong><p>Test evidence ready for human review.</p></div></div>
          </div>
          <figcaption>One project, from finding to reviewed result.</figcaption>
        </figure>
      </section>
      <section className="landing-band" id="how-it-works">
        <div className="landing-width">
          <h2>From evidence to execution</h2>
          <div className="landing-features">{features.map(({ icon: Icon, title, description }) =>
            <article key={title}><Icon size={21} /><h3>{title}</h3><p>{description}</p></article>
          )}</div>
          <div className="landing-clients"><div><h3>Use the coding client you already have</h3>
            <p>Connect Codex, Claude Code, or Cursor through MCP.</p></div>
            <a className="landing-inline" href={repository + "#remote-mcp"}>Read the setup guide <ArrowRight size={16} /></a></div>
        </div>
      </section>
    </main>
    <footer className="landing-width landing-footer">
      <a className="landing-brand" href="#top"><span className="landing-mark"><Command size={15} /></span>Klados</a>
      <a href={repository}><Github size={17} /> GitHub <ArrowUpRight size={13} /></a>
    </footer>
  </div>
}
