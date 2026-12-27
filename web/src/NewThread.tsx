import { useEffect, useState } from "react"
import type { AgentId, Image, RunConfig, SessionMeta } from "../../shared/protocol"
import { Composer } from "./composer/Composer"
import { openComposer, useFloating } from "./composer/floating"
import { ModelPicker } from "./composer/ModelPicker"
import { PermissionPicker } from "./composer/PermissionPicker"
import { openThread, request, useClient } from "./lib/client"
import { folderName } from "./lib/labels"
import { FolderPicker, foldersOf } from "./FolderPicker"
import { PaneBar } from "./panes/PaneBar"

export function NewThread(p: {
  pane: string
  agentId?: AgentId
  onAgent(id: AgentId): void
  focused: boolean
  sessions: SessionMeta[]
  cwd: string | null
  onCwd(cwd: string): void
  onCreated(key: string): void
}) {
  const agents = useClient((s) => s.agents)
  const { open } = useFloating()
  const usable = agents.filter((a) => a.models.length)
  const agentId = p.agentId ?? localStorage.getItem("agent")
  const [configs, setConfigs] = useState<Partial<Record<AgentId, RunConfig>>>({})
  const [busy, setBusy] = useState(false)
  const agent = usable.find((a) => a.id === agentId) ?? usable.find((a) => a.id === "claude") ?? usable[0]
  const config = agent && (configs[agent.id] ?? agent.defaults)
  const setConfig = (next: RunConfig) => agent && setConfigs({ ...configs, [agent.id]: next })
  const folders = foldersOf(p.sessions)
  const cwd = p.cwd ?? localStorage.getItem("cwd") ?? folders[0]

  const start = async (text: string, images: Image[]) => {
    if (!agent || !config || !cwd) throw new Error("先选一个文件夹")
    setBusy(true)
    try {
      localStorage.setItem("agent", agent.id)
      localStorage.setItem("cwd", cwd)
      const { key } = await request("create", { agent: agent.id, cwd, config, text, images })
      await openThread(key)
      p.onCreated(key)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (p.focused) openComposer()
  }, [p.focused])

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col justify-end px-5">
        {!agents.length && (
          <p role="status" className="pb-2 text-muted-foreground">
            正在连接这台电脑上的 agent…
          </p>
        )}
        <FolderPicker folders={folders} cwd={cwd} onCwd={p.onCwd} />
      </div>
      <PaneBar agent={agent} draftKey={p.pane} cwd={cwd}>
        {agent && config && (
          <>
            <PermissionPicker options={agent.permissions} value={config.permission} onChange={(permission) => setConfig({ ...config, permission })} />
            <ModelPicker agents={agents} agent={agent} config={config} onAgent={p.onAgent} onConfig={setConfig} />
          </>
        )}
      </PaneBar>
      {p.focused && open && (
        <Composer
          title={cwd ? `新会话　${folderName(cwd)}` : "新会话"}
          draftKey={p.pane}
          cwd={cwd}
          agent={agent}
          busy={busy}
          placeholder="想做点什么？"
          onSend={start}
        />
      )}
    </>
  )
}
