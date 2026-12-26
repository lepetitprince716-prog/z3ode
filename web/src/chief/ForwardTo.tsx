import { Check, ChevronDown, Plus } from "lucide-react"
import { useState } from "react"
import type { AgentId, AgentInfo, Chief, Image, RunConfig, SessionMeta, Task } from "../../../shared/protocol"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { ModelPicker } from "../composer/ModelPicker"
import { FolderPicker, foldersOf } from "../FolderPicker"
import { AgentMark } from "../lib/AgentMark"
import { request, useClient } from "../lib/client"

type Forward = {
  tasks: Task[]
  task: Task | null
  agent?: AgentInfo
  config?: RunConfig
  cwd?: string
  onTask(id: string | null): void
  onAgent(id: AgentId): void
  onConfig(config: RunConfig): void
  onCwd(cwd: string): void
  send(text: string, images: Image[]): Promise<void>
}

export function useForward(chief: Chief, sessions: SessionMeta[]): Forward {
  const agents = useClient((s) => s.agents)
  const [to, setTo] = useState<string | null>(null)
  const [agentId, setAgentId] = useState<AgentId | null>(null)
  const [configs, setConfigs] = useState<Partial<Record<AgentId, RunConfig>>>({})
  const [folder, setFolder] = useState<string | null>(null)
  const tasks = chief.tasks.filter((t) => t.key && sessions.some((s) => s.key === t.key)).reverse()
  const task = tasks.find((t) => t.id === to) ?? null
  const usable = agents.filter((a) => a.models.length)
  const agent = agents.find((a) => a.id === (task ? task.worker.agent : agentId)) ?? usable[0]
  const config = task ? task.worker.config : agent && (configs[agent.id] ?? agent.defaults)
  const cwd = folder ?? localStorage.getItem("cwd") ?? foldersOf(sessions)[0]
  return {
    tasks,
    task,
    agent,
    config,
    cwd,
    onTask: setTo,
    onAgent: setAgentId,
    onConfig: (next) => agent && setConfigs({ ...configs, [agent.id]: next }),
    onCwd: setFolder,
    async send(text, images) {
      if (!agent || !config) throw new Error("还没有连上任何 agent")
      if (task) await request("send", { key: task.key!, config, text, images })
      else if (cwd) await request("chiefStart", { cwd, worker: { agent: agent.id, config }, text, images })
      else throw new Error("先选一个文件夹")
    },
  }
}

export function ForwardTo(p: Forward & { agents: AgentInfo[]; sessions: SessionMeta[] }) {
  return (
    <div className="flex flex-wrap items-center">
      <DropdownMenu>
        <DropdownMenuTrigger className="quiet-button">
          {p.task ? <AgentMark id={p.task.worker.agent} /> : <Plus />}
          <span className="truncate">{p.task ? `转给「${p.task.title}」` : "开一个新任务"}</span>
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuItem onSelect={() => p.onTask(null)} className="h-9">
            <Plus />
            开一个新任务
            {!p.task && <Check className="ml-auto" />}
          </DropdownMenuItem>
          {p.tasks.map((t) => (
            <DropdownMenuItem key={t.id} onSelect={() => p.onTask(t.id)} className="h-9">
              <AgentMark id={t.worker.agent} />
              <span className="truncate">{t.title}</span>
              {t.id === p.task?.id && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {!p.task && <FolderPicker folders={foldersOf(p.sessions)} cwd={p.cwd} onCwd={p.onCwd} className="quiet-button" />}
      {!p.task && p.agent && p.config && (
        <ModelPicker byPrice agents={p.agents} agent={p.agent} config={p.config} onAgent={p.onAgent} onConfig={p.onConfig} />
      )}
    </div>
  )
}
