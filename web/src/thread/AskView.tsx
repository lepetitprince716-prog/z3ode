import { useState } from "react"
import type { Answer, Ask } from "../../../shared/protocol"
import { Button } from "@/components/ui/button"

export function AskView({ ask, onAnswer }: { ask: Ask; onAnswer(answer: Answer): void }) {
  return ask.kind === "approval" ? <Approval ask={ask} onAnswer={onAnswer} /> : <Questions ask={ask} onAnswer={onAnswer} />
}

function Approval({ ask, onAnswer }: { ask: Extract<Ask, { kind: "approval" }>; onAnswer(answer: Answer): void }) {
  const first = ask.options.findIndex((o) => o.tone === "allow")
  return (
    <section aria-label="等你确认" className="ask">
      <p className="font-medium">{ask.title ? "要运行这个吗？" : "等你选一个"}</p>
      <pre className="step-text">{ask.detail || ask.title}</pre>
      <div className="flex gap-2">
        {ask.options.map((o, i) => (
          <Button key={o.id} variant={i === first ? "default" : "secondary"} onClick={() => onAnswer({ option: o.id })}>
            {o.label}
          </Button>
        ))}
      </div>
    </section>
  )
}

function Questions({ ask, onAnswer }: { ask: Extract<Ask, { kind: "question" }>; onAnswer(answer: Answer): void }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [typed, setTyped] = useState<Record<string, string>>({})
  const answers = Object.fromEntries(
    ask.questions.map((q) => [q.id, typed[q.id]?.trim() ? [...(q.multiple ? (picked[q.id] ?? []) : []), typed[q.id]!.trim()] : (picked[q.id] ?? [])])
  )
  const complete = ask.questions.every((q) => answers[q.id]!.length)

  const toggle = (q: (typeof ask.questions)[number], label: string) => {
    const now = picked[q.id] ?? []
    const next = !q.multiple ? [label] : now.includes(label) ? now.filter((x) => x !== label) : [...now, label]
    setPicked({ ...picked, [q.id]: next })
    if (!q.multiple) setTyped({ ...typed, [q.id]: "" })
  }

  return (
    <section aria-label="等你回答" className="ask">
      {ask.questions.map((q) => (
        <fieldset key={q.id} className="flex flex-col gap-1">
          <legend className="mb-2 font-medium">{q.text}</legend>
          {q.options.map((o) => {
            const on = picked[q.id]?.includes(o.label) ?? false
            return (
              <button key={o.label} role={q.multiple ? "checkbox" : "radio"} aria-checked={on} onClick={() => toggle(q, o.label)} className="choice">
                <span>{o.label}</span>
                {o.description && <span className="text-muted-foreground">{o.description}</span>}
              </button>
            )
          })}
          <input
            aria-label="自己写"
            placeholder="自己写"
            value={typed[q.id] ?? ""}
            onChange={(e) => setTyped({ ...typed, [q.id]: e.target.value })}
            className="choice outline-none placeholder:text-muted-foreground"
          />
        </fieldset>
      ))}
      <div className="flex gap-2">
        <Button disabled={!complete} onClick={() => onAnswer({ answers })}>
          回答
        </Button>
        <Button variant="secondary" onClick={() => onAnswer({ option: "dismiss" })}>
          跳过
        </Button>
      </div>
    </section>
  )
}
