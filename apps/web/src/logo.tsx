export function Logo({ size = 20 }: { size?: number }) {
  return <svg className="logo" width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4.2 3.1V12.9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M5.65 3.1a1.45 1.45 0 1 1-2.9 0 1.45 1.45 0 0 1 2.9 0Z" stroke="currentColor" strokeWidth="1.4" />
    <path d="M5.65 12.9a1.45 1.45 0 1 1-2.9 0 1.45 1.45 0 0 1 2.9 0Z" stroke="currentColor" strokeWidth="1.4" />
    <path d="M13.25 6.2a1.45 1.45 0 1 1-2.9 0 1.45 1.45 0 0 1 2.9 0Z" stroke="currentColor" strokeWidth="1.4" />
    <path d="M4.2 4.6C4.2 6.2 6.3 6.2 8.1 6.2H10.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
}
