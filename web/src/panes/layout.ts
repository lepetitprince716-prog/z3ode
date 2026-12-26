import type { AgentId } from "../../../shared/protocol"

export type Pane = { id: string; session: string | null; cwd: string | null; agent?: AgentId }
export type Column = { id: string; panes: Pane[] }
export type Layout = { columns: Column[]; focused: string }

const pane = (session: string | null = null, cwd: string | null = null): Pane => ({ id: crypto.randomUUID(), session, cwd })
const column = (...panes: Pane[]): Column => ({ id: crypto.randomUUID(), panes })

export const panesOf = (l: Layout) => l.columns.flatMap((c) => c.panes)

const update = (l: Layout, id: string, patch: Partial<Pane>): Layout => ({
  ...l,
  columns: l.columns.map((c) => ({ ...c, panes: c.panes.map((p) => (p.id === id ? { ...p, ...patch } : p)) })),
})

export const focus = (l: Layout, id: string): Layout => (l.focused === id ? l : { ...l, focused: id })

export function show(l: Layout, session: string | null, cwd: string | null = null, id = l.focused): Layout {
  const already = session && panesOf(l).find((p) => p.session === session)
  return already ? focus(l, already.id) : focus(update(l, id, { session, ...(cwd ? { cwd } : {}) }), id)
}

export function divide(l: Layout, direction: "right" | "down", session: string | null = null, id = l.focused): Layout {
  const already = session && panesOf(l).find((p) => p.session === session)
  if (already) return focus(l, already.id)
  const source = panesOf(l).find((p) => p.id === id)
  const added = pane(session, source?.cwd ?? null)
  const columns = l.columns.flatMap((c) => {
    const at = c.panes.findIndex((p) => p.id === id)
    if (at < 0) return [c]
    return direction === "right" ? [c, column(added)] : [{ ...c, panes: c.panes.toSpliced(at + 1, 0, added) }]
  })
  return { columns, focused: added.id }
}

export function close(l: Layout, id = l.focused): Layout {
  const panes = panesOf(l)
  if (panes.length === 1) return l
  const at = panes.findIndex((p) => p.id === id)
  const columns = l.columns.map((c) => ({ ...c, panes: c.panes.filter((p) => p.id !== id) })).filter((c) => c.panes.length)
  return { columns, focused: l.focused === id ? (panes[at - 1] ?? panes[at + 1])!.id : l.focused }
}

export function beside(l: Layout, id: string, agent: AgentId): { layout: Layout; pane: string } {
  const layout = divide(l, "right", null, id)
  return { layout: update(layout, layout.focused, { agent }), pane: layout.focused }
}

export const withAgent = (l: Layout, id: string, agent: AgentId) => update(l, id, { agent })

export type Side = "left" | "right" | "up" | "down" | "center"

/** Puts a session, or a new conversation, beside a pane. A session that is already visible moves there. */
export function place(l: Layout, id: string, side: Side, session: string | null): Layout {
  const visible = session ? panesOf(l).find((p) => p.session === session) : undefined
  if (visible?.id === id) return focus(l, id)
  const base = visible ? close(l, visible.id) : l
  if (side === "center") return show(base, session, null, id)
  const target = panesOf(base).find((p) => p.id === id)!
  const added = visible ?? pane(session, target.cwd)
  const after = side === "right" || side === "down" ? 1 : 0
  const columns = base.columns.flatMap((c) => {
    const at = c.panes.findIndex((p) => p.id === id)
    if (at < 0) return [c]
    if (side === "up" || side === "down") return [{ ...c, panes: c.panes.toSpliced(at + after, 0, added) }]
    return after ? [c, column(added)] : [column(added), c]
  })
  return { columns, focused: added.id }
}

const isEmpty = (p: Pane) => p.session === null

/** Adds a session without disturbing what is there: an unused pane first, then the emptiest place in a near-square grid. */
export function join(l: Layout, session: string, isFree = isEmpty): Layout {
  const panes = panesOf(l)
  if (panes.some((p) => p.session === session)) return l
  const free = panes.find((p) => isEmpty(p) && isFree(p))
  if (free) return update(l, free.id, { session })
  const added = pane(session)
  if (l.columns.length < Math.ceil(Math.sqrt(panes.length + 1))) return { ...l, columns: [...l.columns, column(added)] }
  const shortest = Math.min(...l.columns.map((c) => c.panes.length))
  const at = l.columns.findIndex((c) => c.panes.length === shortest)
  return { ...l, columns: l.columns.with(at, { ...l.columns[at]!, panes: [...l.columns[at]!.panes, added] }) }
}

export function grid(sessions: string[]): Layout {
  const first = pane(sessions[0] ?? null)
  return sessions.slice(1).reduce((l, s) => join(l, s), { columns: [column(first)], focused: first.id })
}

/** Columns that no longer fit side by side move under the shortest ones. */
export function fit(columns: Column[], most: number): Column[] {
  const kept = columns.slice(0, most)
  for (const p of columns.slice(most).flatMap((c) => c.panes)) {
    const shortest = Math.min(...kept.map((c) => c.panes.length))
    const at = kept.findLastIndex((c) => c.panes.length === shortest)
    kept[at] = { ...kept[at]!, panes: [...kept[at]!.panes, p] }
  }
  return kept
}

export function step(l: Layout, by: 1 | -1): Layout {
  const panes = panesOf(l)
  const at = panes.findIndex((p) => p.id === l.focused)
  return focus(l, panes[(at + by + panes.length) % panes.length]!.id)
}
