import { Columns2, PanelLeft, Rows2, X } from "lucide-react"
import { Fragment, useLayoutEffect, useRef, useState } from "react"
import type { SessionMeta } from "../../../shared/protocol"
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { closeComposer, isComposerOpen, openComposer } from "../composer/floating"
import { saveDraft } from "../composer/drafts"
import { folderName } from "../lib/labels"
import { isNative } from "../lib/native"
import { DropZone } from "./DropZone"
import { NewThread } from "../NewThread"
import { ThreadView } from "../thread/ThreadView"
import { setView, useView, VIEW_NAME, VIEWS } from "../thread/view"
import { beside, close, divide, fit, focus, type Layout, type Pane, panesOf, place, show, withAgent } from "./layout"

type Props = {
  layout: Layout
  sessions: SessionMeta[]
  sidebar: boolean
  /** The tab bar above already leaves room for the window buttons. */
  tabbed: boolean
  /** False while the keyboard belongs to the chief. */
  active: boolean
  onLayout(change: (l: Layout) => Layout): void
  onSidebar(): void
  onDrag(e: React.MouseEvent): void
}

const PANE_WIDTH = 400
const PANE_HEIGHT = 300

function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight })
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry!.contentRect.width, height: entry!.contentRect.height }))
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  return { ref, size }
}

export function Panes(p: Props) {
  const { ref, size } = useSize()
  const columns = fit(p.layout.columns, Math.max(1, Math.floor(size.width / PANE_WIDTH)))
  return (
    <div ref={ref} className="min-h-0 min-w-0 flex-1">
      <ResizablePanelGroup key={columns.length} orientation="horizontal">
        {columns.map((column, x) => (
          <Fragment key={column.id}>
            {x > 0 && <ResizableHandle className="bg-transparent" />}
            <ResizablePanel id={column.id} minSize={280} style={{ overflowY: "auto" }}>
              <div style={{ height: Math.max(size.height, column.panes.length * PANE_HEIGHT) }}>
                <ResizablePanelGroup key={column.panes.length} orientation="vertical">
                  {column.panes.map((pane, y) => (
                    <Fragment key={pane.id}>
                      {y > 0 && <ResizableHandle className="bg-transparent" />}
                      <ResizablePanel id={pane.id} minSize={200}>
                        <PaneView {...p} pane={pane} corner={x === 0 && y === 0} />
                      </ResizablePanel>
                    </Fragment>
                  ))}
                </ResizablePanelGroup>
              </div>
            </ResizablePanel>
          </Fragment>
        ))}
      </ResizablePanelGroup>
    </div>
  )
}

function PaneView({ pane, corner, layout, sessions, sidebar, tabbed, active, onLayout, onSidebar, onDrag }: Props & { pane: Pane; corner: boolean }) {
  const session = sessions.find((s) => s.key === pane.session)
  const several = panesOf(layout).length > 1
  const focused = layout.focused === pane.id
  const wasOpen = useRef(false)
  return (
    <section
      aria-label={session?.title ?? "新会话"}
      tabIndex={-1}
      data-draft={session?.key ?? pane.id}
      data-focused={focused || undefined}
      onFocusCapture={(e) => {
        if (e.currentTarget.contains(e.target)) onLayout((l) => focus(l, pane.id))
      }}
      onMouseDownCapture={(e) => {
        if (!e.currentTarget.contains(e.target as Node)) return
        wasOpen.current = focused && isComposerOpen()
        onLayout((l) => focus(l, pane.id))
      }}
      onClick={(e) => {
        const target = e.target as Element
        if (!e.currentTarget.contains(target) || target.closest("header,footer,button,a,input,textarea,[role=dialog]")) return
        // A click asks for the input. Selecting text, by drag or double click, does not.
        if (!wasOpen.current && e.detail === 1 && getSelection()?.isCollapsed !== false) openComposer()
        else closeComposer()
      }}
      className="pane"
    >
      <DropZone onDrop={(dragged, side) => onLayout((l) => place(l, pane.id, side, dragged.session))} />
      <header onMouseDown={onDrag} className={`flex h-13 shrink-0 items-center gap-1 pr-3 ${corner && !sidebar && !tabbed && isNative ? "pl-22" : "pl-4"}`}>
        {corner && (
          <button aria-label={sidebar ? "收起侧栏" : "展开侧栏"} onClick={onSidebar} className="icon-button">
            <PanelLeft />
          </button>
        )}
        <h1 className={`mr-auto truncate px-1 font-medium select-none ${several && !focused ? "text-muted-foreground" : ""}`}>
          {session && several && <span className="font-normal text-muted-foreground">{folderName(session.cwd)}　</span>}
          {session?.title ?? ""}
        </h1>
        {session && <ViewSwitch />}
        <button aria-label="左右分屏" title="左右分屏 ⌘D" onClick={() => onLayout((l) => divide(l, "right", null, pane.id))} className="icon-button">
          <Columns2 />
        </button>
        <button aria-label="上下分屏" title="上下分屏 ⇧⌘D" onClick={() => onLayout((l) => divide(l, "down", null, pane.id))} className="icon-button">
          <Rows2 />
        </button>
        {several && (
          <button aria-label="关闭分屏" title="关闭分屏 ⌘W" onClick={() => onLayout((l) => close(l, pane.id))} className="icon-button">
            <X />
          </button>
        )}
      </header>
      {session ? (
        <ThreadView
          key={session.key}
          session={session}
          focused={focused && active}
          onHandoff={(agent, draft) =>
            onLayout((l) => {
              const next = beside(l, pane.id, agent)
              saveDraft(next.pane, { text: draft })
              return next.layout
            })
          }
        />
      ) : (
        <NewThread
          pane={pane.id}
          agentId={pane.agent}
          onAgent={(agent) => onLayout((l) => withAgent(l, pane.id, agent))}
          focused={focused && active}
          sessions={sessions}
          cwd={pane.cwd}
          onCwd={(cwd) => onLayout((l) => show(l, null, cwd, pane.id))}
          onCreated={(key) => onLayout((l) => show(l, key, null, pane.id))}
        />
      )}
    </section>
  )
}

function ViewSwitch() {
  const view = useView()
  return (
    <div role="radiogroup" aria-label="看多少" className="mr-1 flex shrink-0">
      {VIEWS.map((v, i) => (
        <button
          key={v}
          role="radio"
          aria-checked={v === view}
          title={`${VIEW_NAME[v]} ⌘${i + 1}`}
          onClick={() => setView(v === view ? VIEWS[(i + 1) % VIEWS.length]! : v)}
          className="view"
        >
          {VIEW_NAME[v]}
        </button>
      ))}
    </div>
  )
}
