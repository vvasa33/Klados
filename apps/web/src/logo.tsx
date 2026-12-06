import type { ReactNode } from "react"

function Frame({ size = 16, children }: { size?: number; children: ReactNode }) {
  return <span className="mark" style={{ width: size, height: size }}>{children}</span>
}

export function Logo({ size = 20 }: { size?: number }) {
  return <Frame size={size}><svg className="logo" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <g transform="translate(8 8) scale(0.82) translate(-8 -8)">
      <path d="M4.2 3.1V12.9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M5.65 3.1a1.45 1.45 0 1 1-2.9 0 1.45 1.45 0 0 1 2.9 0Z" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.65 12.9a1.45 1.45 0 1 1-2.9 0 1.45 1.45 0 0 1 2.9 0Z" stroke="currentColor" strokeWidth="1.4" />
      <path d="M13.25 6.2a1.45 1.45 0 1 1-2.9 0 1.45 1.45 0 0 1 2.9 0Z" stroke="currentColor" strokeWidth="1.4" />
      <path d="M4.2 4.6C4.2 6.2 6.3 6.2 8.1 6.2H10.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </g>
  </svg></Frame>
}

export function GithubMark({ size = 16 }: { size?: number }) {
  return <Frame size={size}><svg viewBox="0 0 16 16" aria-hidden="true">
    <path fill="currentColor" d="M8 1.2a6.8 6.8 0 0 0-2.15 13.25c.34.06.46-.15.46-.33v-1.16c-1.89.41-2.29-.91-2.29-.91-.31-.78-.76-.99-.76-.99-.62-.42.05-.41.05-.41.68.05 1.04.7 1.04.7.6 1.04 1.59.74 1.98.56.06-.44.24-.74.43-.91-1.51-.17-3.09-.76-3.09-3.36 0-.74.26-1.35.7-1.82-.07-.17-.3-.87.07-1.81 0 0 .57-.18 1.86.7a6.4 6.4 0 0 1 3.38 0c1.29-.88 1.86-.7 1.86-.7.37.94.14 1.64.07 1.81.44.47.7 1.08.7 1.82 0 2.61-1.59 3.19-3.1 3.36.24.21.46.62.46 1.25v1.85c0 .18.12.4.47.33A6.8 6.8 0 0 0 8 1.2Z" />
  </svg></Frame>
}

export function SlackMark({ size = 16 }: { size?: number }) {
  return <Frame size={size}><svg viewBox="0 0 16 16" aria-hidden="true">
    <g transform="translate(8 8) scale(0.11) translate(-63.5 -63.5)">
      <path fill="#E01E5A" d="M27.2 80c0 7.3-5.9 13.2-13.2 13.2C6.7 93.2.8 87.3.8 80c0-7.3 5.9-13.2 13.2-13.2h13.2V80zm6.6 0c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2v33c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V80z" />
      <path fill="#36C5F0" d="M47 27c-7.3 0-13.2-5.9-13.2-13.2C33.8 6.5 39.7.6 47 .6c7.3 0 13.2 5.9 13.2 13.2V27H47zm0 6.7c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H13.9C6.6 60.1.7 54.2.7 46.9c0-7.3 5.9-13.2 13.2-13.2H47z" />
      <path fill="#2EB67D" d="M99.9 46.9c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H99.9V46.9zm-6.6 0c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V13.8C66.9 6.5 72.8.6 80.1.6c7.3 0 13.2 5.9 13.2 13.2v33.1z" />
      <path fill="#ECB22E" d="M80.1 99.9c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V99.9h13.2zm0-6.6c-7.3 0-13.2-5.9-13.2-13.2 0-7.3 5.9-13.2 13.2-13.2h33.1c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H80.1z" />
    </g>
  </svg></Frame>
}

export function CodexMark({ size = 16 }: { size?: number }) {
  return <Frame size={size}><svg viewBox="0 0 16 16" aria-hidden="true">
    <path fill="currentColor" d="M8 1.15 9.35 3.4l2.55-.55.55 2.55L14.85 6.7 13.4 8l1.45 1.3-2.4 1.3-.55 2.55-2.55-.55L8 14.85 6.65 12.6l-2.55.55-.55-2.55L1.15 9.3 2.6 8 1.15 6.7l2.4-1.3.55-2.55 2.55.55L8 1.15Zm0 3.05a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Z" />
  </svg></Frame>
}

export function ClaudeMark({ size = 16 }: { size?: number }) {
  return <Frame size={size}><svg viewBox="0 0 16 16" aria-hidden="true">
    <path fill="#D97757" d="M8 1.1 9.05 5.2l3.95-1.55-1.7 3.9 4.05.55-3.7 1.75 1.15 3.95L8 11.15 4.2 13.8l1.15-3.95L1.65 8.1l4.05-.55-1.7-3.9L7 5.2 8 1.1Z" />
  </svg></Frame>
}

export function CursorMark({ size = 16 }: { size?: number }) {
  return <Frame size={size}><svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M8 1.8 13.2 4.7v6.6L8 14.2 2.8 11.3V4.7L8 1.8Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    <path d="M8 8.1 13.2 4.9M8 8.1V14M8 8.1 2.8 4.9" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
  </svg></Frame>
}

export function Named({ logo, children }: { logo: ReactNode; children: ReactNode }) {
  return <span className="named">{logo}{children}</span>
}
