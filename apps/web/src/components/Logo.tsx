export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className={className}>
      <rect width="48" height="48" rx="6" className="fill-ink" />
      <g transform="translate(1 -1)" fill="none" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M35.22 29.45A13 13 0 1 1 29.5 13.74" className="stroke-canvas" />
        <path d="M16 25l5.5 5.5 16-18" stroke="var(--color-saffron-400)" />
      </g>
    </svg>
  );
}

export function LogoArcs({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={className}>
      <g fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor">
        <path d="M35.22 29.45A13 13 0 1 1 29.5 13.74" />
        <path d="M16 25l5.5 5.5 16-18" />
      </g>
    </svg>
  );
}
