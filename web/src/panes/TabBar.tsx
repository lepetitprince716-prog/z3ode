import { PenLine, Plus, X } from "lucide-react"
import { useState } from "react"
import type { SessionMeta } from "../../../shared/protocol"
import { folderName } from "../lib/labels"
import { isNative } from "../lib/native"
import { endDrag, useDragged } from "./drag"
import { panesOf } from "./layout"
import { activate, add, close, move, rename, send, type Tab, type Tabs } from "./tabs"

function nameOf(tab: Tab, sessions: SessionMeta[]) {
  if (tab.name) return tab.name
  const shown = panesOf(tab.layout).flatMap((p) => sessions.find((s) => s.key === p.session) ?? [])
  return [...new Set(shown.map((s) => folderName(s.cwd)))].join("、") || "空标签"
}

export function TabBar(p: { tabs: Tabs; sessions: SessionMeta[]; sidebar: boolean; onTabs(change: (t: Tabs) => Tabs): void; onDrag(e: React.MouseEvent): void }) {
  const dragged = useDragged()
  const [moving, setMoving] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  return (
    <div onMouseDown={p.onDrag} className={`flex h-11 shrink-0 items-end gap-1 overflow-x-auto bg-sidebar px-2 ${!p.sidebar && isNative ? "pl-22" : ""}`}>
      <div role="tablist" aria-label="标签页" className="flex min-w-0 items-end gap-1 pb-1">
        {p.tabs.list.map((tab, i) => {
          const name = nameOf(tab, p.sessions)
          const active = tab.id === p.tabs.active
          return (
            <div
              key={tab.id}
              role="tab"
              tabIndex={0}
              aria-selected={active}
              data-over={over === tab.id || undefined}
              draggable={renaming !== tab.id}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => p.onTabs((t) => activate(t, tab.id))}
              onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && p.onTabs((t) => activate(t, tab.id))}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move"
                e.dataTransfer.setData("text/plain", tab.id)
                setMoving(tab.id)
              }}
              onDragEnd={() => {
                setMoving(null)
                setOver(null)
              }}
              onDragOver={(e) => {
                if (!moving && !dragged?.session) return
                e.preventDefault()
                setOver(tab.id)
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault()
                if (moving) p.onTabs((t) => move(t, moving, i))
                else if (dragged?.session) p.onTabs((t) => activate(send(t, tab.id, dragged.session!), tab.id))
                setOver(null)
                endDrag()
              }}
              className="tab"
            >
              {renaming === tab.id ? (
                <input
                  autoFocus
                  aria-label="标签页名字"
                  defaultValue={name}
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => {
                    const value = e.target.value
                    if (value !== name) p.onTabs((t) => rename(t, tab.id, value))
                    setRenaming(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === "Escape") e.currentTarget.value = name
                    if (e.key === "Enter" || e.key === "Escape") {
                      e.preventDefault()
                      e.currentTarget.blur()
                    }
                  }}
                  className="w-32 bg-transparent outline-none"
                />
              ) : (
                <span onDoubleClick={() => setRenaming(tab.id)} className="truncate pr-1">
                  {name}
                </span>
              )}
              {active && renaming !== tab.id && (
                <button aria-label={`给 ${name} 改名`} title="改名" onClick={() => setRenaming(tab.id)} className="tab-button">
                  <PenLine />
                </button>
              )}
              {p.tabs.list.length > 1 && (
                <button
                  aria-label={`关掉标签页 ${name}`}
                  title="关掉标签页，会话还在"
                  onClick={(e) => {
                    e.stopPropagation()
                    p.onTabs((t) => close(t, tab.id))
                  }}
                  className="tab-button"
                >
                  <X />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <button
        aria-label="新标签页"
        title="新标签页 ⌘T"
        onClick={() => p.onTabs((t) => add(t))}
        onDragOver={(e) => dragged?.session && e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          if (!dragged?.session) return
          p.onTabs((t) => {
            const next = add(t)
            return send(next, next.active, dragged.session!)
          })
          endDrag()
        }}
        className="icon-button mb-1.5"
      >
        <Plus />
      </button>
    </div>
  )
}
