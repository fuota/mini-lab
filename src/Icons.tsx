/** The few drawn icons the interface uses: one 16px grid, 2px round stroke, currentColor. Decorative: the button or label next to them carries the name. */
const PATHS = {
  back: "M10 3 5 8l5 5",
  next: "M6 3l5 5-5 5",
  check: "M3 8.5l3.2 3.2L13 4.8",
  caret: "M4 6l4 4 4-4",
} as const;

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
