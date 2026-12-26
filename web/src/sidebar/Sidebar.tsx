import { AgentMark } from "../lib/AgentMark"
import { ChevronRight, ConciergeBell, Plus, Search, SquarePen, X } from "lucide-react"
import { type RefObject, useMemo, useState } from "react"
import { AGENT_IDS, type AgentId, type SessionMeta } from "../../../shared/protocol"
import { useClient } from "../lib/client"
import { ago, folderName, isTemporary } from "../lib/labels"
import { SessionRow } from "./SessionRow"
import { useWidth } from "./width"
import { dragSource } from "../panes/drag"

const SHOWN = 5
const RECENT = 6

type Stack = { title: string; sessions: SessionMeta[] }
type Project = { cwd: string; name: string; temporary: boolean; stacks: Stack[]; newest: number }

/** Scheduled runs repeat the same title, so they take one row together. */
function stack(sessions: SessionMeta[]): Stack[] {
  const stacks = new Map<string, SessionMeta[]>()
  for (const s of sessions) stacks.set(s.title, [...(stacks.get(s.title) ?? []), s])
  return [...stacks].map(([title, own]) => ({ title, sessions: own }))
}

function byProject(sessions: SessionMeta[]): Project[] {
  const folders = new Map<string, SessionMeta[]>()
  for (const s of sessions) {
    const folder = isTemporary(s.cwd) ? "" : s.cwd
    folders.set(folder, [...(folders.get(folder) ?? []), s])
  }
  return [...folders]
    .map(([cwd, own]) => ({ cwd, name: cwd ? folderName(cwd) : "临时文件夹", temporary: !cwd, stacks: stack(own), newest: own[0]!.updatedAt }))
    .sort((a, b) => Number(a.temporary) - Number(b.temporary) || b.newest - a.newest)
}

function usePins() {
  const [pins, setPins] = useState<string[]>(() => JSON.parse(localStorage.getItem("pins") ?? "[]"))
  const toggle = (key: string) => {
    const next = pins.includes(key) ? pins.filter((x) => x !== key) : [...pins, key]
    localStorage.setItem("pins", JSON.stringify(next))
    setPins(next)
  }
  return { pins, toggle }
}

export function Sidebar(p: {
  sessions: SessionMeta[]
  current: string | null
  unread: ReadonlySet<string>
  search: RefObject<HTMLInputElement | null>
  onSelect(key: string, beside?: boolean): void
  onNew(cwd?: string): void
  onAgent(agent: AgentId): void
  onDrag(e: React.MouseEvent): void
  chief: boolean
  onChief(): void
}) {
  const agents = useClient((s) => s.agents)
  const [only, setOnly] = useState<AgentId | null>(null)
  const [query, setQuery] = useState("")
  const { pins, toggle } = usePins()
  const { width, handle } = useWidth({ name: "sidebar", side: "left", least: 200, most: 520, initial: 288 })

  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = useMemo(() => (only ? p.sessions.filter((s) => s.agent === only) : p.sessions), [p.sessions, only])
  const found = words.length ? shown.filter((s) => words.every((w) => `${s.title} ${s.cwd}`.toLowerCase().includes(w))) : null
  const inbox = (
    [
      ["等你", shown.filter((s) => s.status === "waiting")],
      ["在跑", shown.filter((s) => s.status === "running")],
      ["做完了", shown.filter((s) => s.status === "idle" && p.unread.has(s.key))],
      ["置顶", shown.filter((s) => s.status === "idle" && !p.unread.has(s.key) && pins.includes(s.key))],
    ] as const
  ).filter(([, list]) => list.length)
  const listed = new Set(inbox.flatMap(([, list]) => list.map((s) => s.key)))
  const recent = stack(shown.filter((s) => !listed.has(s.key) && !isTemporary(s.cwd))).slice(0, RECENT)
  const projects = useMemo(() => byProject(shown), [shown])
  const present = AGENT_IDS.filter((id) => agents.some((a) => a.id === id && a.models.length) || p.sessions.some((s) => s.agent === id))

  const row = (s: SessionMeta, place = false) => (
    <SessionRow
      key={s.key}
      session={s}
      place={place}
      current={s.key === p.current}
      unread={p.unread.has(s.key)}
      pinned={pins.includes(s.key)}
      onPin={() => toggle(s.key)}
      onSelect={(beside) => p.onSelect(s.key, beside)}
    />
  )

  return (
    <nav style={{ width }} className="relative flex shrink-0 flex-col bg-sidebar select-none">
      <div {...handle} className="absolute inset-y-0 -right-1 z-30 w-2 cursor-col-resize outline-none focus-visible:bg-ring" />
      <div className="h-13 shrink-0" onMouseDown={p.onDrag} />
      <div className="flex flex-col gap-1 px-2.5 pb-3">
        <button {...dragSource(null)} onClick={() => p.onNew()} className={`row ${p.current === null ? "row-current" : ""}`}>
          <SquarePen />
          <span className="flex-1 text-left">新会话</span>
          <kbd>⌘N</kbd>
        </button>
        <button aria-pressed={p.chief} onClick={p.onChief} className={`row ${p.chief ? "row-current" : ""}`}>
          <ConciergeBell />
          <span className="flex-1 text-left">Chief</span>
          <kbd>⌘J</kbd>
        </button>
        <div className="row focus-within:bg-(--hover)">
          <Search />
          <input
            ref={p.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === "Escape") setQuery("")
              if (e.key === "Enter" && found?.[0]) p.onSelect(found[0].key, e.metaKey)
            }}
            placeholder="搜索"
            aria-label="搜索会话"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-foreground"
          />
          {query ? (
            <button aria-label="清空搜索" onClick={() => setQuery("")}>
              <X />
            </button>
          ) : (
            <kbd>⌘K</kbd>
          )}
        </div>
        <div role="radiogroup" aria-label="只看哪家" className="flex pt-1">
          <button role="radio" aria-checked={!only} onClick={() => setOnly(null)} className="provider">
            全部
          </button>
          {present.map((id) => {
            const name = agents.find((a) => a.id === id)?.name ?? id
            return (
              <button
                key={id}
                role="radio"
                aria-checked={only === id}
                aria-label={name}
                title={name}
                onClick={() => {
                  setOnly(only === id ? null : id)
                  if (only !== id && p.current === null) p.onAgent(id)
                }}
                className="provider"
              >
                <AgentMark id={id} />
              </button>
            )
          })}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-2.5 pb-4">
        {found ? (
          found.length ? (
            stack(found)
              .slice(0, 60)
              .map((s) => <StackRows key={s.title} stack={s} row={(x) => row(x, true)} />)
          ) : (
            <p className="px-2 py-2 text-muted-foreground">没有找到</p>
          )
        ) : (
          <>
            {inbox.map(([name, list]) => (
              <Section key={name} name={name} count={list.length}>
                {list.map((s) => row(s, true))}
              </Section>
            ))}
            <Section name="最近">
              {recent.map((s) => (
                <StackRows key={s.title} stack={s} row={(x) => row(x, true)} />
              ))}
            </Section>
            <h2 className="px-2 py-1.5 text-muted-foreground">项目</h2>
            {projects.map((project) => (
              <ProjectGroup key={project.cwd} project={project} row={row} onNew={p.onNew} />
            ))}
          </>
        )}
      </div>
    </nav>
  )
}

function ProjectGroup(p: { project: Project; row(s: SessionMeta): React.ReactNode; onNew(cwd: string): void }) {
  const { cwd, name, temporary, stacks, newest } = p.project
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const shown = all ? stacks : stacks.slice(0, SHOWN)
  return (
    <section className="group/project mb-2">
      <div className="flex items-center">
        <button title={cwd} aria-expanded={open} onClick={() => setOpen(!open)} className="row min-w-0 text-muted-foreground">
          <ChevronRight className={`transition-transform ${open ? "rotate-90" : ""}`} />
          <span className="truncate">{name}</span>
          {!open && <span className="ml-auto shrink-0 text-[12px]">{ago(newest)}</span>}
        </button>
        {!temporary && (
          <button
            aria-label={`在 ${name} 开新会话`}
            onClick={() => p.onNew(cwd)}
            className="icon-button opacity-0 group-hover/project:opacity-100 focus-visible:opacity-100"
          >
            <Plus />
          </button>
        )}
      </div>
      {open && shown.map((s) => <StackRows key={s.title} stack={s} row={p.row} />)}
      {open && !all && stacks.length > shown.length && (
        <button onClick={() => setAll(true)} className="row pl-8 text-muted-foreground">
          还有 {stacks.length - shown.length} 个
        </button>
      )}
    </section>
  )
}

function StackRows({ stack, row }: { stack: Stack; row(s: SessionMeta): React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const [latest, ...earlier] = stack.sessions
  return (
    <>
      {row(latest!)}
      {earlier.length > 0 && (
        <button aria-expanded={open} onClick={() => setOpen(!open)} className="row h-6 pl-8 text-[12px] text-muted-foreground">
          {open ? "收起" : `同名的还有 ${earlier.length} 次`}
        </button>
      )}
      {open && earlier.map(row)}
    </>
  )
}

function Section({ name, count, children }: { name: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="mb-4">
      <h2 className="px-2 py-1.5 text-muted-foreground">
        {name}
        {count !== undefined && <span className="pl-1.5">{count}</span>}
      </h2>
      {children}
    </section>
  )
}
