/** The Helm compass mark. Brass on the current surface. */
export function HelmMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="5.5" stroke="var(--brass)" strokeWidth="1.75" />
      <circle cx="12" cy="12" r="1.6" fill="var(--brass)" />
      <path
        d="M12 2.75v3.5M12 17.75v3.5M2.75 12h3.5M17.75 12h3.5"
        stroke="var(--brass)"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}
