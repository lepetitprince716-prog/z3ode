import { ArrowDown } from "lucide-react"
import { useEffect, useState } from "react"
import { useStickToBottomContext } from "use-stick-to-bottom"
import type { AgentId, Image, RunConfig, SessionMeta } from "../../../shared/protocol"
import { ChatContainerContent, ChatContainerRoot } from "@/components/ui/chat-container"
import { Composer } from "../composer/Composer"
import { useFloating } from "../composer/floating"
import { PaneBar } from "../panes/PaneBar"
import { ContextMeter } from "../composer/ContextMeter"
import { ModelPicker } from "../composer/ModelPicker"
import { PermissionPicker } from "../composer/PermissionPicker"
import { AgentMark } from "../lib/AgentMark"
import { holdThread, openThread, request, useClient, useThread, useThreadLoaded } from "../lib/client"
import { Transcript } from "./Transcript"
import { useView } from "./view"

export function ThreadView({
  session,
  focused,
  onHandoff,
}: {
  session: SessionMeta
  focused: boolean
  onHandoff(agent: AgentId, draft: string): void
}) {
  const thread = useThread(session.key)
  const view = useView()
  const { open } = useFloating()
  const loaded = useThreadLoaded(session.key)
  const agents = useClient((s) => s.agents)
  const agent = agents.find((a) => a.id === session.agent)
  const [chosen, setChosen] = useState<RunConfig | null>(null)
  const [error, setError] = useState("")
  const config = chosen ?? session.config ?? agent?.defaults
  const running = thread.startedAt !== null
  const [openedAt] = useState(Date.now)
  const activeElsewhere = !session.host && openedAt - session.updatedAt < 120_000

  useEffect(() => {
    const release = holdThread(session.key)
    openThread(session.key).catch((e: Error) => setError(e.message))
    return release
  }, [session.key])

  const send = async (text: string, images: Image[]) => {
    if (!config) return
    await request("send", { key: session.key, config, text, images })
  }

  const handoff = async (to: AgentId) => {
    if (to === session.agent) return
    const { path } = await request("handoff", { key: session.key })
    onHandoff(to, `先读 ${path}，这是我和 ${agent?.name ?? session.agent} 刚才的对话，然后接着往下做。`)
  }

  return (
    <>
      <ChatContainerRoot className="relative min-h-0 flex-1">
        <ChatContainerContent className="mx-auto max-w-180 px-6 pt-4 pb-10">
          {thread.earlier !== 0 && (
            <button onClick={() => void request("open", { key: session.key, all: true })} className="quiet-button mx-auto">
              {thread.earlier === "some" ? "更早的" : `更早的 ${thread.earlier} 条`}
            </button>
          )}
          {!loaded && !error && <p className="py-20 text-center text-muted-foreground">正在读取…</p>}
          {error && <p className="py-20 text-center text-destructive">{error}</p>}
          <Transcript session={session} speaker={agent?.name ?? session.agent} view={view} />
        </ChatContainerContent>
        <JumpToEnd />
      </ChatContainerRoot>
      {activeElsewhere && <p className="px-5 pb-1 text-muted-foreground">这个会话两分钟内在别的窗口动过，可能还开着</p>}
      <PaneBar agent={agent} draftKey={session.key} cwd={session.cwd}>
        {agent && config && session.host !== "herdr" && (
          <>
            <PermissionPicker options={agent.permissions} value={config.permission} onChange={(permission) => setChosen({ ...config, permission })} />
            {session.context && <ContextMeter context={session.context} />}
            <ModelPicker agents={agents} agent={agent} config={config} onAgent={handoff} onConfig={setChosen} />
          </>
        )}
        {session.host === "herdr" && (
          <>
            {session.context && <ContextMeter context={session.context} />}
            <span className="flex min-w-0 items-center gap-2 px-2">
              <AgentMark id={session.agent} />
              <span className="truncate">{agent?.models.find((m) => m.id === session.config?.model)?.name}</span>
              <span className="shrink-0 text-muted-foreground">在 Herdr 里</span>
            </span>
          </>
        )}
      </PaneBar>
      {focused && open && (
        <Composer
          key={session.key}
          title={session.title}
          draftKey={session.key}
          cwd={session.cwd}
          agent={agent}
          textOnly={session.host === "herdr"}
          placeholder={running ? "接着说" : "回复"}
          onSend={send}
        />
      )}
    </>
  )
}

export function JumpToEnd() {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext()
  if (isAtBottom) return null
  return (
    <button
      aria-label="回到最新"
      onClick={() => void scrollToBottom()}
      className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-popover p-2 shadow-md ring-1 ring-foreground/10"
    >
      <ArrowDown className="size-4" />
    </button>
  )
}
