import { useEffect, useState, type CSSProperties, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { ClaudeMark, CodexMark, CursorMark, GithubMark, Logo, Named, SlackMark } from "./logo"
import "./landing.css"

const repository = "https://github.com/vvasa33/Klados"
const features = [
  { title: "Shared context", description: "Decisions, findings, and source evidence stay in one project workspace." },
  { title: "Human-approved work", description: "Findings become proposals. People review the evidence and the result." },
  { title: "Codebase relationships", description: "Graphify entities, dependencies, and snapshots sit beside the task." },
]
const clients = [
  { name: "Codex", Mark: CodexMark },
  { name: "Claude Code", Mark: ClaudeMark },
  { name: "Cursor", Mark: CursorMark },
]

type Beat = { title: string; body: string; logo: ReactNode; tone?: string; notes?: string[] }

const beats: Beat[] = [
  { title: "Edward in Slack", body: "Sign-in fails after key rotation.", logo: <SlackMark size={14} /> },
  { title: "Klados", body: "Saved to context. Drafting a plan from the thread.", logo: <Logo size={14} /> },
  { title: "Context", body: "", logo: null, notes: ["#auth thread", "Rotation decision"] },
  { title: "Plan", body: "Verify the rotation flow in staging.", logo: <Logo size={14} />, tone: "plan" },
  { title: "Implementing", body: "feat/rotation-check", logo: <GithubMark size={14} /> },
  { title: "Back to you", body: "Ready to merge.", logo: <GithubMark size={14} />, tone: "ready" },
]

function Story() {
  const [step, setStep] = useState(0)
  const [reduce, setReduce] = useState(false)
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const apply = () => setReduce(media.matches)
    apply()
    media.addEventListener("change", apply)
    return () => media.removeEventListener("change", apply)
  }, [])
  useEffect(() => {
    if (reduce) return
    const id = window.setInterval(() => setStep((current) => current + 1), 1800)
    return () => window.clearInterval(id)
  }, [reduce])
  const shown = reduce ? beats.length - 1 : step % beats.length
  const cycle = reduce ? 0 : Math.floor(step / beats.length)
  return <div className="landing-panel story" aria-label="From a Slack message to a merge">
    <div className="story-head"><span className="live-dot" /> From Slack to merge</div>
    <div className="story-thread" key={cycle}>
      {beats.map((beat, index) => <div className={index <= shown ? "beat on" : "beat"} key={beat.title}>
        {beat.notes ? <div className="context-notes"><span>Context</span>{beat.notes.map((note) => <em key={note}>{note}</em>)}</div>
          : <div className={`landing-card story-card ${beat.tone ?? ""}`}>
            <span className="story-who">{beat.logo}<strong>{beat.title}</strong></span>
            <small>{beat.body}</small>
          </div>}
      </div>)}
    </div>
  </div>
}

function ClientBar() {
  const row = [...clients, ...clients, ...clients, ...clients]
  return <div className="client-marquee">
    <div className="marquee-label">
      <h3>Use the coding client you already have</h3>
      <a href={repository + "#remote-mcp"}>Read the setup guide</a>
    </div>
    <div className="marquee">
      {[0, 1].map((copy) => <div className="marquee-group" key={copy}>{row.map((client, index) =>
        <span className="client-chip" key={`${copy}-${client.name}-${index}`}><Named logo={<client.Mark size={16} />}>{client.name}</Named></span>)}</div>)}
    </div>
  </div>
}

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
        <Story />
      </section>
      <section className="landing-width landing-band" id="how-it-works">
        <div className="orbit">
          <div className="orbit-ellipse" aria-hidden="true">
            <div className="orbit-spin">
              {features.map((feature, index) => <div className="orbit-arm" key={feature.title} style={{ "--angle": `${index * 120}deg` } as CSSProperties}>
                <article className="orbit-note"><h3>{feature.title}</h3><p>{feature.description}</p></article>
              </div>)}
            </div>
          </div>
          <div className="hub">
            <Logo size={28} />
            <h2>From evidence to execution</h2>
            <p>Context, approval, and the result stay in one place.</p>
          </div>
        </div>
        <ClientBar />
      </section>
    </main>
    <footer className="landing-width landing-footer">
      <a className="landing-brand" href="#top"><Logo /> Klados</a>
      <a href={repository}><Named logo={<GithubMark size={14} />}>GitHub</Named></a>
    </footer>
  </div>
}
