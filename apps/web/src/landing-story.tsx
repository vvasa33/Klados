import { Glass } from "glisse"
import { ArrowUp, Check, Database, FileText, GitBranch, ListFilter, MousePointer2, Pause, Play, Search } from "lucide-react"
import { useState, type CSSProperties, type ReactNode } from "react"
import { Button } from "../components/ui/button"
import { Logo, Named, SlackMark } from "./logo"
import "./landing-story.css"

function EdwardAvatar() {
  return <span className="thread-avatar thread-avatar-edward" aria-hidden="true">E</span>
}

function KladosAvatar() {
  return <span className="thread-avatar thread-avatar-klados" aria-hidden="true"><Logo size={19} /></span>
}

function LoadingDots() {
  return <span className="thread-loading" aria-hidden="true"><i /><i /><i /></span>
}

function Message({ children, typed = true }: { children: string; typed?: boolean }) {
  return <p className="thread-message">
    <LoadingDots />
    {typed ? <>
      <span className="sr-only">{children}</span>
      <span aria-hidden="true">{children.match(/\S+\s*/g)?.map((word, index) =>
        <span className="thread-word" key={index} style={{ "--word": index } as CSSProperties}>{word}</span>)}</span>
    </> : <span className="thread-response">{children}</span>}
  </p>
}

function Result({ at, label, icon, children }: { at: number; label: string; icon: ReactNode; children: ReactNode }) {
  return <div className="thread-result" style={{ "--start": at } as CSSProperties}>
    <span className="thread-result-label">{icon}{label}</span>
    <span className="thread-result-value"><LoadingDots /><span className="thread-response">{children}</span></span>
  </div>
}

function Approval() {
  return <div className="thread-approval">
    <span className="thread-check" aria-hidden="true">
      <Check size={15} />
      <span className="thread-cursor"><MousePointer2 size={17} /><EdwardAvatar /></span>
    </span>
    <span className="thread-approval-label">
      <span className="sr-only">Edward approves the plan.</span>
      <span className="thread-approval-pending" aria-hidden="true">Approve plan</span>
      <span className="thread-approval-done" aria-hidden="true">Approved by Edward</span>
    </span>
  </div>
}

export function LandingStory() {
  const [paused, setPaused] = useState(false)
  return <Glass variant="regular" className="landing-story" role="region" aria-labelledby="landing-story-title">
    <header className="thread-header">
      <div>
        <h2 id="landing-story-title"><Named logo={<SlackMark size={19} />}>From Slack to merge</Named></h2>
        <span className="thread-channel">Thread in #auth</span>
      </div>
      <Button variant="ghost" className="icon-button story-control" aria-label={paused ? "Play workflow demo" : "Pause workflow demo"}
        onClick={() => setPaused((current) => !current)}>
        {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
      </Button>
    </header>
    <ol className="story-thread" role="list" data-paused={paused}>
      <li className="thread-step thread-original" style={{ "--start": 0 } as CSSProperties}>
        <EdwardAvatar />
        <div>
          <div className="thread-sender"><strong>Edward</strong><span>9:41 AM</span></div>
          <Message typed={false}>Sign-in fails after key rotation. Can you take a look?</Message>
        </div>
      </li>
      <li className="thread-step thread-reply" style={{ "--start": 1.8 } as CSSProperties}>
        <KladosAvatar />
        <div>
          <div className="thread-sender"><strong>Klados</strong><span className="thread-app-label">APP</span><span>9:42 AM</span></div>
          <Message>Investigating Now.</Message>
        </div>
      </li>
      <li className="thread-step thread-event" style={{ "--start": 3.45 } as CSSProperties}>
        <Search size={17} aria-hidden="true" />
        <div>
          <strong>Search tools</strong>
          <Message>Searching the knowledge base and auth logs.</Message>
          <div className="thread-results thread-search-results">
            <Result at={4.45} label="Knowledge base" icon={<Database size={13} aria-hidden="true" />}>
              #auth thread and rotation decision
            </Result>
            <Result at={5.2} label="Auth logs" icon={<ListFilter size={13} aria-hidden="true" />}>
              Expired token rejected after rotation
            </Result>
          </div>
        </div>
      </li>
      <li className="thread-step thread-event" style={{ "--start": 7.15 } as CSSProperties}>
        <FileText size={17} aria-hidden="true" />
        <div>
          <strong>Drafting the plan</strong>
          <div className="thread-plan">
            <Message>{"Reproduce the failure.\nUpdate token validation to honor the rotation window.\nVerify sign-in in staging."}</Message>
          </div>
          <Approval />
        </div>
      </li>
      <li className="thread-step thread-event" style={{ "--start": 13.2 } as CSSProperties}>
        <GitBranch size={17} aria-hidden="true" />
        <div>
          <strong>Implementation</strong>
          <Message>The fix is in. Running the staging checks.</Message>
          <div className="thread-results thread-build-results">
            <Result at={14.55} label="Staging tests" icon={<Check size={13} aria-hidden="true" />}>All passed</Result>
            <Result at={15.9} label="Git push" icon={<ArrowUp size={13} aria-hidden="true" />}>
              <code>feat/rotation-check</code> pushed
            </Result>
          </div>
        </div>
      </li>
      <li className="thread-step thread-reply thread-report" style={{ "--start": 17.8 } as CSSProperties}>
        <KladosAvatar />
        <div>
          <div className="thread-sender"><strong>Klados</strong><span className="thread-app-label">APP</span><span>9:48 AM</span></div>
          <div className="thread-report-recipient"><Named logo={<SlackMark size={13} />}>Direct message to Edward</Named></div>
          <Message>Edward, sign-in passes in staging. I pushed the fix and included the test results. Ready for you to review and merge.</Message>
        </div>
      </li>
    </ol>
  </Glass>
}
