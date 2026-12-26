import { useSyncExternalStore } from "react"
import type { Step } from "../../../shared/describe"
import type { Item } from "../../../shared/protocol"

export const VIEWS = ["brief", "focus", "full"] as const
export type View = (typeof VIEWS)[number]
export const VIEW_NAME: Record<View, string> = { brief: "极简", focus: "专注", full: "完全" }

const listeners = new Set<() => void>()
let current = (localStorage.getItem("view") as View | null) ?? "focus"

export function setView(view: View) {
  current = view
  localStorage.setItem("view", view)
  for (const l of listeners) l()
}

export const useView = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => current
  )

export type Progress = { id: string; steps: Step[]; said: Extract<Item, { kind: "text" }>[] }
export type Row = { id: string; item: Exclude<Item, Step> } | { id: string; step: Step } | { id: string; progress: Progress }

const isStep = (i: Item): i is Step => i.kind === "thinking" || i.kind === "tool"
const visible = (i: Item) => !("text" in i) || i.text.trim() !== "" || (i.kind === "user" && Boolean(i.images?.length))

/** Focus keeps one line of progress, the plan and the answer for each turn. */
function focusTurn(turn: Item[]): Row[] {
  const steps = turn.filter(isStep)
  const texts = turn.filter((i) => i.kind === "text")
  const lastStep = turn.findLastIndex(isStep)
  const after = turn.slice(lastStep + 1).filter((i) => i.kind === "text")
  const answer = after.length ? after : texts.slice(-1)
  const rows: Row[] = turn.filter((i) => i.kind === "user").map((item) => ({ id: item.id, item }))
  if (steps.length)
    rows.push({ id: `progress:${steps[0]!.id}`, progress: { id: steps[0]!.id, steps, said: texts.filter((t) => !answer.includes(t)) } })
  const plan = turn.findLast((i) => i.kind === "plan")
  if (plan) rows.push({ id: plan.id, item: plan })
  for (const item of answer) rows.push({ id: item.id, item })
  for (const item of turn) if (item.kind === "error") rows.push({ id: item.id, item })
  return rows
}

export function toRows(all: Item[], view: View): Row[] {
  const items = all.filter(visible)
  if (view === "full") return items.map((i) => (isStep(i) ? { id: i.id, step: i } : { id: i.id, item: i }))
  if (view === "brief") return items.flatMap((i) => (isStep(i) || i.kind === "plan" ? [] : [{ id: i.id, item: i }]))
  const turns: Item[][] = []
  for (const i of items) {
    if (i.kind === "user" || !turns.length) turns.push([])
    turns.at(-1)!.push(i)
  }
  return turns.flatMap(focusTurn)
}
