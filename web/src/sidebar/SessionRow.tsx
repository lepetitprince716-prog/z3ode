import { Ellipsis, Hand, LoaderCircle } from "lucide-react"
import { useState } from "react"
import type { SessionMeta } from "../../../shared/protocol"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { request, useClient } from "../lib/client"
import { dragSource } from "../panes/drag"
import { ago, folderName, TINT } from "../lib/labels"
import { AgentMark } from "../lib/AgentMark"

export function StatusMark({ session }: { session: SessionMeta }) {
  if (session.status === "waiting") return <Hand aria-label="在等你" className="text-(--waiting)" />
  if (session.status === "running") return <LoaderCircle aria-label="在跑" className="animate-spin" style={{ color: TINT[session.agent] }} />
  return <AgentMark id={session.agent} />
}

export function SessionRow({
  session,
  current,
  unread,
  pinned,
  place,
  onPin,
  onSelect,
}: {
  session: SessionMeta
  current: boolean
  unread: boolean
  pinned: boolean
  place: boolean
  onPin(): void
  onSelect(beside: boolean): void
}) {
  const agent = useClient((s) => s.agents.find((a) => a.id === session.agent))
  const [draft, setDraft] = useState<string | null>(null)

  const rename = () => {
    const title = draft?.trim()
    setDraft(null)
    if (title && title !== session.title) void request("rename", { key: session.key, title })
  }

  if (draft !== null)
    return (
      <input
        autoFocus
        aria-label="会话名"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={rename}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === "Enter") rename()
          if (e.key === "Escape") setDraft(null)
        }}
        className="row bg-background outline-none"
      />
    )

  return (
    <div className="group/session relative">
      <button
        {...dragSource(session.key)}
        title={session.title}
        onClick={(e) => onSelect(e.metaKey)}
        className={`inbox-row ${current ? "row-current" : ""}`}
      >
        <StatusMark session={session} />
        <span className="min-w-0 flex-1">
          <span className="flex">
            <span className={`flex-1 truncate ${unread || session.status === "waiting" ? "font-bold" : ""}`}>{session.title}</span>
            <span className="shrink-0 pl-2 text-[12px] text-muted-foreground group-hover/session:invisible">
              {session.status === "running" ? "" : ago(session.updatedAt)}
            </span>
          </span>
          {place && (
            <span className="block truncate text-[12px] text-muted-foreground">
              {[folderName(session.cwd), session.activity].filter(Boolean).join("　")}
            </span>
          )}
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            aria-label="会话操作"
            className="icon-button absolute top-0.5 right-0.5 opacity-0 group-hover/session:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <Ellipsis />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
          <DropdownMenuItem onSelect={() => onSelect(true)}>在旁边打开</DropdownMenuItem>
          <DropdownMenuItem onSelect={onPin}>{pinned ? "取消置顶" : "置顶"}</DropdownMenuItem>
          {session.status !== "idle" && <DropdownMenuItem onSelect={() => void request("stop", { key: session.key })}>停止</DropdownMenuItem>}
          {agent?.canRename && <DropdownMenuItem onSelect={() => setTimeout(() => setDraft(session.title))}>改名</DropdownMenuItem>}
          {agent?.canArchive && <DropdownMenuItem onSelect={() => void request("archive", { key: session.key })}>归档</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
