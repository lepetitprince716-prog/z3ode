import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { SessionMeta } from "../../shared/protocol"
import { CHIEF_DRAFT, ChiefPanel } from "./chief/ChiefPanel"
import { readDraft } from "./composer/drafts"
import { closeComposer, isComposerOpen, onSpace, openComposer } from "./composer/floating"
import { onArrange, onStatus, request, useClient } from "./lib/client"
import { native } from "./lib/native"
import { close, divide, type Layout, type Pane, panesOf, show, step, withAgent } from "./panes/layout"
import { Panes } from "./panes/Panes"
import { TabBar } from "./panes/TabBar"
import * as Tab from "./panes/tabs"
import { Sidebar } from "./sidebar/Sidebar"
import { setView } from "./thread/view"

const dragWindow = (e: React.MouseEvent) => {
  if (e.button !== 0 || (e.target as Element).closest("button,a,input,textarea,[role=menuitem]")) return
  void native({ type: e.detail === 2 ? "zoom" : "drag" })
}

const isFree = (p: Pane) => !readDraft(p.id).text && !readDraft(p.id).files.length
const chiefInput = () => document.querySelector<HTMLTextAreaElement>(`[data-draft="${CHIEF_DRAFT}"] textarea`)

export function App() {
  const all = useClient((s) => s.sessions)
  const sessions = useMemo(() => all.filter((s) => !s.chief), [all])
  const chief = useClient((s) => s.chief)
  const [chiefOpen, setChiefOpen] = useState(() => localStorage.getItem("chief-open") === "yes")
  const connected = useClient((s) => s.connected)
  const [tabs, setTabs] = useState(Tab.restore)
  const { layout } = Tab.activeTab(tabs)
  const tabbed = chiefOpen || tabs.list.length > 1
  /** Where Space and Esc go: whichever side of the window was clicked last. */
  const [side, setSide] = useState<"panes" | "chief">("chief")
  const toChief = chiefOpen && side === "chief"
  const [sidebar, setSidebar] = useState(true)
  const [unread, setUnread] = useState<ReadonlySet<string>>(new Set())
  const search = useRef<HTMLInputElement>(null)
  const panes = panesOf(layout)
  const current = panes.find((p) => p.id === layout.focused)?.session ?? null

  const runningNow = all.find((s) => s.key === (toChief ? chief?.key : current) && s.status === "running")?.key

  const change = useCallback((next: (l: Layout) => Layout) => setTabs((t) => Tab.change(t, next)), [])
  const toggleChief = useCallback(() => {
    setSide("chief")
    setChiefOpen((open) => {
      localStorage.setItem("chief-open", open ? "no" : "yes")
      return !open
    })
  }, [])
  const talk = useCallback((key: string) => {
    setSide("panes")
    setTabs((t) => Tab.reveal(t, key, isFree))
    openComposer()
  }, [])
  const select = (key: string, beside = false) => {
    closeComposer()
    setSide("panes")
    if (beside) change((l) => divide(l, "right", key))
    else setTabs((t) => (Tab.holding(t, key) ? Tab.reveal(t, key) : Tab.change(t, (l) => show(l, key))))
  }

  useEffect(() => Tab.save(tabs), [tabs])
  useEffect(() => onArrange((e) => setTabs((t) => Tab.arrange(t, e.tab, e.keys, isFree))), [])

  useEffect(() => {
    window.herdrOpen = (key) => {
      closeComposer()
      if (key === chief?.key) setChiefOpen(true)
      else setTabs((t) => Tab.reveal(t, key, isFree))
    }
    window.herdrClosePane = () => {
      if (panes.length > 1) change((l) => close(l))
      else if (tabs.list.length > 1) setTabs((t) => Tab.close(t, t.active))
      else return false
      return true
    }
  }, [change, panes.length, tabs.list.length, chief?.key])

  useEffect(() => {
    const refresh = () => void request("refresh", {}).catch(() => {})
    window.addEventListener("focus", refresh)
    const timer = setInterval(() => !document.hidden && refresh(), 20_000)
    return () => {
      window.removeEventListener("focus", refresh)
      clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (onSpace(e, () => (toChief ? chiefInput()?.focus() : openComposer()))) return
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=menu],[data-slot=popover-content]")) {
        if (isComposerOpen()) closeComposer()
        else if (runningNow) void request("stop", { key: runningNow })
        return
      }
      if (!e.metaKey) return
      const chord = `${e.altKey ? "alt+" : ""}${e.shiftKey ? "shift+" : ""}${e.key.toLowerCase()}`
      const actions: Record<string, () => void> = {
        n: () => {
          setSide("panes")
          change((l) => show(l, null))
          openComposer()
        },
        k: () => {
          setSidebar(true)
          requestAnimationFrame(() => search.current?.select())
        },
        b: () => setSidebar((v) => !v),
        j: toggleChief,
        ...(tabbed ? { t: () => setTabs((t) => Tab.add(t)) } : {}),
        d: () => change((l) => divide(l, "right")),
        "1": () => setView("brief"),
        "2": () => setView("focus"),
        "3": () => setView("full"),
        "shift+d": () => change((l) => divide(l, "down")),
        "alt+arrowright": () => change((l) => step(l, 1)),
        "alt+arrowleft": () => change((l) => step(l, -1)),
      }
      const action = actions[chord]
      if (!action) return
      e.preventDefault()
      action()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [change, runningNow, toChief, tabbed, toggleChief])

  const waiting = sessions.filter((s) => s.status === "waiting").length
  useEffect(() => void native({ type: "badge", count: waiting }), [waiting])

  const visible = panes.map((p) => p.session).join("\n")
  useEffect(() => setUnread((u) => new Set([...u].filter((key) => !visible.split("\n").includes(key)))), [visible])
  useEffect(
    () =>
      onStatus((before: SessionMeta, after: SessionMeta) => {
        if (before.status === after.status || (document.hasFocus() && visible.split("\n").includes(after.key))) return
        if (after.status === "idle" && !after.chief) setUnread((u) => new Set(u).add(after.key))
        const body = after.status === "waiting" ? "在等你" : after.status === "idle" ? "做完了" : null
        if (body) void native({ type: "notify", key: after.key, title: after.title, body })
      }),
    [visible]
  )

  return (
    <div className="flex h-screen overflow-hidden text-[14px]">
      {sidebar && (
        <Sidebar
          sessions={sessions}
          current={current}
          onSelect={select}
          onNew={(cwd) => {
            setSide("panes")
            change((l) => show(l, null, cwd))
            openComposer()
          }}
          search={search}
          unread={unread}
          onAgent={(agent) => change((l) => withAgent(l, l.focused, agent))}
          onDrag={dragWindow}
          chief={chiefOpen}
          onChief={toggleChief}
        />
      )}
      <main onMouseDownCapture={() => setSide("panes")} className="flex min-w-0 flex-1 flex-col">
        {tabbed && <TabBar tabs={tabs} sessions={sessions} sidebar={sidebar} onTabs={setTabs} onDrag={dragWindow} />}
        <Panes
          key={tabs.active}
          layout={layout}
          sessions={sessions}
          sidebar={sidebar}
          tabbed={tabbed}
          active={!toChief}
          onLayout={change}
          onSidebar={() => setSidebar(!sidebar)}
          onDrag={dragWindow}
        />
      </main>
      {chiefOpen && chief && (
        <div
          className="flex"
          onMouseDownCapture={() => {
            setSide("chief")
            closeComposer()
          }}
        >
          <ChiefPanel chief={chief} sessions={all} onTalk={talk} onClose={toggleChief} onDrag={dragWindow} />
        </div>
      )}
      {!connected && (
        <p role="status" className="fixed bottom-4 left-4 rounded-lg bg-popover px-3 py-2 shadow-md">
          正在重新连接…
        </p>
      )}
    </div>
  )
}
