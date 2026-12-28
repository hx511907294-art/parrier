/** The Parrier mark: a shark fin cut by a sabre stroke. Same drawing as app/icon.svg. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 4 64 56" className={className} aria-hidden>
      <mask id="mark-cut" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
        <path fill="#fff" d="M0 0h64v64H0z" />
        <path fill="none" stroke="#000" strokeWidth="9" d="M72 16C46 34 26 42-6 47" />
      </mask>
      <path fill="currentColor" mask="url(#mark-cut)" d="M3 58C20 52 26 16 56 5 43 19 42 45 60 58z" />
      <path fill="var(--text-color-kumo-brand)" d="M63 22C44 36 24 45 1 48l7-6c20-4 38-11 55-20z" />
    </svg>
  );
}
