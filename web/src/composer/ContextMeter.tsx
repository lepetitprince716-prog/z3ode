import type { Context } from "../../../shared/protocol"

const RADIUS = 6
const LENGTH = 2 * Math.PI * RADIUS

const count = (n: number) => (n >= 10_000 ? `${+(n / 10_000).toFixed(1)} 万` : String(n))

export function ContextMeter({ context: { used, size } }: { context: Context }) {
  if (!size) return <span className="shrink-0 px-2 text-muted-foreground">上下文 {count(used)}</span>
  const share = Math.min(1, used / size)
  return (
    <span
      role="meter"
      aria-label="上下文"
      aria-valuenow={used}
      aria-valuemin={0}
      aria-valuemax={size}
      aria-valuetext={`${count(used)}，共 ${count(size)}`}
      className={`group/context flex h-7 shrink-0 items-center gap-1.5 px-2 ${share >= 0.8 ? "text-(--waiting)" : "text-muted-foreground"}`}
    >
      <svg viewBox="0 0 16 16" className="size-4 -rotate-90" fill="none" strokeWidth="2.5">
        <circle cx="8" cy="8" r={RADIUS} stroke="currentColor" opacity="0.25" />
        <circle cx="8" cy="8" r={RADIUS} stroke="currentColor" strokeLinecap="round" strokeDasharray={`${share * LENGTH} ${LENGTH}`} />
      </svg>
      <span className="group-hover/context:hidden">
        <span className="@max-lg:hidden">上下文 </span>
        {Math.round(share * 100)}%
      </span>
      <span className="hidden group-hover/context:inline">
        {count(used)} / {count(size)}
      </span>
    </span>
  )
}
