import { grid, join, type Layout, type Pane, panesOf, show, close as closePane, focus } from "./layout"

/** A null name follows the projects inside the tab. */
export type Tab = { id: string; name: string | null; layout: Layout }
export type Tabs = { list: Tab[]; active: string }

const STORED = "tabs"
const MOST = 6

const tab = (layout: Layout, name: string | null = null): Tab => ({ id: crypto.randomUUID(), name, layout })

export function restore(): Tabs {
  const saved = localStorage.getItem(STORED)
  if (saved) return JSON.parse(saved) as Tabs
  const before = localStorage.getItem("layout")
  const only = tab(before ? (JSON.parse(before) as Layout) : grid([]))
  return { list: [only], active: only.id }
}

export const save = (t: Tabs) => localStorage.setItem(STORED, JSON.stringify(t))

export const activeTab = (t: Tabs) => t.list.find((x) => x.id === t.active)!
export const activate = (t: Tabs, id: string): Tabs => ({ ...t, active: id })
export const holding = (t: Tabs, session: string) => t.list.find((x) => panesOf(x.layout).some((p) => p.session === session))

const patch = (t: Tabs, id: string, change: (tab: Tab) => Tab): Tabs => ({ ...t, list: t.list.map((x) => (x.id === id ? change(x) : x)) })

export const change = (t: Tabs, next: (l: Layout) => Layout): Tabs => patch(t, t.active, (x) => ({ ...x, layout: next(x.layout) }))
export const rename = (t: Tabs, id: string, name: string): Tabs => patch(t, id, (x) => ({ ...x, name: name.trim() || null }))

export function add(t: Tabs, name: string | null = null, sessions: string[] = []): Tabs {
  const added = tab(grid(sessions), name)
  return { list: [...t.list, added], active: added.id }
}

export function close(t: Tabs, id: string): Tabs {
  if (t.list.length === 1) return t
  const at = t.list.findIndex((x) => x.id === id)
  const list = t.list.toSpliced(at, 1)
  return { list, active: t.active === id ? list[Math.max(0, at - 1)]!.id : t.active }
}

export function move(t: Tabs, id: string, to: number): Tabs {
  const moved = t.list.find((x) => x.id === id)!
  return { ...t, list: t.list.filter((x) => x.id !== id).toSpliced(to, 0, moved) }
}

function without(l: Layout, session: string): Layout {
  const pane = panesOf(l).find((p) => p.session === session)
  if (!pane) return l
  return panesOf(l).length > 1 ? closePane(l, pane.id) : grid([])
}

/** Moves a session into a tab, out of wherever it was. */
export function send(t: Tabs, id: string, session: string): Tabs {
  if (holding(t, session)?.id === id) return t
  return { ...t, list: t.list.map((x) => ({ ...x, layout: x.id === id ? join(x.layout, session) : without(x.layout, session) })) }
}

/** Brings a session to the front, in the tab that has it or in this one. */
export function reveal(t: Tabs, session: string, isFree?: (p: Pane) => boolean): Tabs {
  const home = holding(t, session)
  if (home) return patch(activate(t, home.id), home.id, (x) => ({ ...x, layout: show(x.layout, session) }))
  const next = arrange(t, null, [session], isFree)
  return change(next, (l) => focus(l, panesOf(l).find((p) => p.session === session)!.id))
}

/** A named tab shows exactly these sessions. Without a name they join the tab in front, while it has room. */
export function arrange(t: Tabs, name: string | null, sessions: string[], isFree?: (p: Pane) => boolean): Tabs {
  if (name) {
    const cleared = t.list.map((x) => (x.name === name ? x : { ...x, layout: sessions.reduce(without, x.layout) }))
    const known = cleared.find((x) => x.name === name)
    if (!known) return add({ ...t, list: cleared }, name, sessions)
    return { list: cleared.map((x) => (x === known ? { ...x, layout: grid(sessions) } : x)), active: known.id }
  }
  return sessions.reduce((next, session) => {
    if (holding(next, session)) return next
    const { layout } = activeTab(next)
    const room = panesOf(layout).length < MOST || panesOf(layout).some((p) => p.session === null)
    return room ? change(next, (l) => join(l, session, isFree)) : add(next, null, [session])
  }, t)
}
