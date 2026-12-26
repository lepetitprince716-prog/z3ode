import { LoaderCircle, Square } from "lucide-react"
import { Fragment, useEffect, useMemo, useState } from "react"
import { activity } from "../../../shared/describe"
import type { SessionMeta } from "../../../shared/protocol"
import { AgentMark } from "../lib/AgentMark"
import { request, useThread } from "../lib/client"
import { elapsed } from "../lib/labels"
import { AskView } from "./AskView"
import { Message } from "./Message"
import { Plan, ProgressRow, StepRow } from "./Steps"
import { type Row, toRows, type View } from "./view"

const isYours = (row?: Row) => row !== undefined && "item" in row && row.item.kind === "user"

export function Transcript({ session, speaker, view }: { session: SessionMeta; speaker: string; view: View }) {
  const thread = useThread(session.key)
  const rows = useMemo(() => toRows(thread.items, view), [thread.items, view])
  const running = thread.startedAt !== null
  const last = thread.items.at(-1)
  const doing =
    !last || last.kind === "user" ? `等 ${speaker} 开口` : last.kind === "text" ? "在写" : last.kind === "plan" ? "在理步骤" : activity(thread.items)
  const name = (
    <p className="speaker">
      <AgentMark id={session.agent} />
      {speaker}
    </p>
  )
  return (
    <>
      {rows.map((row, i) => (
        <Fragment key={row.id}>
          {!isYours(row) && (i === 0 || isYours(rows[i - 1])) && name}
          {"step" in row ? (
            <StepRow step={row.step} expanded />
          ) : "progress" in row ? (
            <ProgressRow progress={row.progress} />
          ) : row.item.kind === "note" ? (
            <p className="mt-4 line-clamp-2 text-[13px] text-muted-foreground">{row.item.text}</p>
          ) : row.item.kind === "plan" ? (
            <Plan steps={row.item.steps} />
          ) : (
            <Message item={row.item} streaming={running && i === rows.length - 1} />
          )}
        </Fragment>
      ))}
      {thread.asks.map((ask) => (
        <AskView key={ask.id} ask={ask} onAnswer={(answer) => void request("answer", { key: session.key, ask: ask.id, answer })} />
      ))}
      {running && isYours(rows.at(-1)) && name}
      {running && thread.asks.length === 0 && (
        <Working since={thread.startedAt!} doing={doing} onStop={() => void request("stop", { key: session.key })} />
      )}
    </>
  )
}

function Working({ since, doing, onStop }: { since: number; doing: string; onStop(): void }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div role="status" className="mt-5 flex items-center gap-2 text-muted-foreground">
      <LoaderCircle className="size-4 shrink-0 animate-spin" />
      <span className="truncate text-foreground">{doing}</span>
      <span className="shrink-0">{elapsed(Math.max(0, now - since))}</span>
      <button title="停止 Esc" onClick={onStop} className="quiet-button shrink-0">
        <Square className="fill-current" />
        停止
      </button>
    </div>
  )
}
