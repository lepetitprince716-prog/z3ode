import { RotateCcw, X } from "lucide-react"
import { useEffect } from "react"
import { CHIEF_AGENTS } from "../../../shared/protocol"
import type { AgentId, Chief, ChiefMode, Image, RunConfig, SessionMeta } from "../../../shared/protocol"
import { ChatContainerContent, ChatContainerRoot } from "@/components/ui/chat-container"
import { Composer } from "../composer/Composer"
import { ContextMeter } from "../composer/ContextMeter"
import { cheapFirst, ModelPicker } from "../composer/ModelPicker"
import { holdThread, openThread, request, useClient, useThread } from "../lib/client"
import { JumpToEnd } from "../thread/ThreadView"
import { Transcript } from "../thread/Transcript"
import { Devices } from "./Devices"
import { ForwardTo, useForward } from "./ForwardTo"
import { PersonaPicker } from "./PersonaPicker"
import { ProposalCard } from "./ProposalCard"
import { Tasks } from "./Tasks"
import { useWidth } from "../sidebar/width"

export const CHIEF_DRAFT = "chief"

const MODES: { id: ChiefMode; name: string; does: string; asks: string }[] = [
  { id: "secretary", name: "秘书", does: "推荐人手，你点了才派", asks: "要办什么事？" },
  { id: "forward", name: "转发", does: "原话直接给 worker，不经过 chief", asks: "原话直接转过去" },
  { id: "manager", name: "管理", does: "自己拆活、派活、推进到底", asks: "想达成什么？" },
]

export function ChiefPanel(p: { chief: Chief; sessions: SessionMeta[]; onTalk(key: string): void; onClose(): void; onDrag(e: React.MouseEvent): void }) {
  const { chief } = p
  const { width, handle } = useWidth({ name: "chief", side: "right", least: 320, most: 640, initial: 400 })
  const agents = useClient((s) => s.agents)
  const session = p.sessions.find((s) => s.key === chief.key)
  const thread = useThread(chief.key ?? "")
  const persona = chief.personas.find((x) => x.id === chief.persona) ?? chief.personas[0]!
  const mode = MODES.find((m) => m.id === chief.mode)!
  const worker = chief.workers?.[chief.mode === "manager" ? "manager" : "secretary"]
  const agent = agents.find((a) => a.id === worker?.agent)
  const forward = useForward(chief, p.sessions)
  const forwarding = chief.mode === "forward"

  useEffect(() => {
    if (!chief.key) return
    const release = holdThread(chief.key)
    void openThread(chief.key).catch(() => {})
    return release
  }, [chief.key])

  const setWorker = (agent: AgentId, config: RunConfig) => void request("chiefSet", { worker: { agent, config } })
  const useAgent = (id: AgentId) => {
    const info = agents.find((a) => a.id === id)!
    const model = chief.mode === "manager" ? info.models.find((m) => m.id === info.defaults.model) : cheapFirst(info.models)[0]
    if (model) setWorker(id, { model: model.id, effort: chief.mode === "manager" ? model.defaultEffort : (model.efforts[0] ?? ""), permission: "ask" })
  }
  const send = async (text: string, images: Image[]) => {
    if (forwarding) await forward.send(text, images)
    else await request("chiefSay", { text, images })
  }

  return (
    <aside style={{ width }} aria-label="Chief" className="relative flex shrink-0 flex-col bg-sidebar">
      <div {...handle} aria-label="Chief 宽度" className="absolute inset-y-0 -left-1 z-30 w-2 cursor-col-resize outline-none focus-visible:bg-ring" />
      <header onMouseDown={p.onDrag} className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-3">
        <PersonaPicker chief={chief} />
        <div role="radiogroup" aria-label="Chief 怎么做事" className="ml-auto flex">
          {MODES.map((m) => (
            <button key={m.id} role="radio" aria-checked={m.id === chief.mode} title={m.does} onClick={() => void request("chiefSet", { mode: m.id })} className="view">
              {m.name}
            </button>
          ))}
        </div>
        <button aria-label="和 Chief 重新聊" title="和 Chief 重新聊，任务都留着" onClick={() => void request("chiefRestart", {})} className="icon-button">
          <RotateCcw />
        </button>
        <button aria-label="收起 Chief" title="收起 Chief ⌘J" onClick={p.onClose} className="icon-button">
          <X />
        </button>
      </header>
      <Tasks chief={chief} sessions={p.sessions} onTalk={p.onTalk} />
      <Devices sessions={p.sessions} />
      <section data-draft={CHIEF_DRAFT} data-docked tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
        <ChatContainerRoot className="relative min-h-0 flex-1">
          <ChatContainerContent className="px-4 pt-3 pb-6">
            <p className="text-muted-foreground">{mode.does}</p>
            {session && <Transcript session={session} speaker={persona.name} view="brief" />}
            {chief.proposals.map((proposal) => (
              <ProposalCard key={proposal.id} proposal={proposal} agents={agents} />
            ))}
          </ChatContainerContent>
          <JumpToEnd />
        </ChatContainerRoot>
        <div className="flex flex-col gap-1 px-3 pb-3">
          {forwarding && <ForwardTo {...forward} agents={agents} sessions={p.sessions} />}
          <Composer
            docked
            title={persona.name}
            draftKey={CHIEF_DRAFT}
            agent={forwarding ? forward.agent : agent}
            placeholder={!forwarding && thread.startedAt !== null ? "接着说" : mode.asks}
            onSend={send}
          />
          {!forwarding && agent && worker && (
            <div className="flex items-center justify-end">
              {session?.context && <ContextMeter context={session.context} />}
              <ModelPicker byPrice agents={agents.filter((a) => CHIEF_AGENTS.includes(a.id))} agent={agent} config={worker.config} onAgent={useAgent} onConfig={(config) => setWorker(agent.id, config)} />
            </div>
          )}
        </div>
      </section>
    </aside>
  )
}
