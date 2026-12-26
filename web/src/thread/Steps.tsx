import { ChevronRight, CircleCheck, CircleDashed, LoaderCircle } from "lucide-react"
import { memo, useState } from "react"
import { describe, type Step, summarize } from "../../../shared/describe"
import type { PlanStep } from "../../../shared/protocol"
import type { Progress } from "./view"

export const ProgressRow = memo(function ProgressRow({ progress: { steps, said } }: { progress: Progress }) {
  const [open, setOpen] = useState(false)
  const failed = steps.filter((s) => s.kind === "tool" && s.status === "error").length
  return (
    <div className="mt-4 text-muted-foreground">
      <button aria-expanded={open} onClick={() => setOpen(!open)} className="step">
        <span className="truncate">{summarize(steps)}</span>
        {failed > 0 && <span className="shrink-0">{failed} 次没成</span>}
        <ChevronRight className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div className="pl-4">
          {said.map((s) => (
            <p key={s.id} className="py-1 whitespace-pre-wrap">
              {s.text}
            </p>
          ))}
          {steps.map((s) => (
            <StepRow key={s.id} step={s} />
          ))}
        </div>
      )}
    </div>
  )
})

export const StepRow = memo(function StepRow({ step, expanded = false }: { step: Step; expanded?: boolean }) {
  const [choice, setChoice] = useState<boolean | null>(null)
  const open = choice ?? expanded
  return (
    <div className={`text-muted-foreground ${expanded ? "mt-3" : ""}`}>
      <button aria-expanded={open} onClick={() => setChoice(!open)} className="step">
        <span className="truncate">{describe(step)}</span>
        {step.kind === "tool" && step.status === "error" && <span className="shrink-0 text-destructive">没成</span>}
      </button>
      {open &&
        (step.kind === "thinking" ? (
          <p className="pb-2 leading-relaxed whitespace-pre-wrap">{step.text}</p>
        ) : (
          <div className="flex flex-col gap-2 pb-2">
            {step.input && step.input !== step.title && <pre className="step-text">{step.input}</pre>}
            {step.output && <pre className="step-text">{step.output}</pre>}
          </div>
        ))}
    </div>
  )
})

const PLAN_ICON = { done: CircleCheck, running: LoaderCircle, pending: CircleDashed }
const PLAN_LABEL = { done: "做完", running: "正在做", pending: "还没做" }

export function Plan({ steps }: { steps: PlanStep[] }) {
  return (
    <ol className="mt-4 flex flex-col gap-1.5">
      {steps.map((s, i) => {
        const Icon = PLAN_ICON[s.status]
        return (
          <li key={i} className={`flex items-baseline gap-2 ${s.status === "running" ? "font-medium" : "text-muted-foreground"}`}>
            <Icon aria-label={PLAN_LABEL[s.status]} className={`size-4 shrink-0 translate-y-0.5 ${s.status === "running" ? "animate-spin" : ""}`} />
            {s.text}
          </li>
        )
      })}
    </ol>
  )
}
