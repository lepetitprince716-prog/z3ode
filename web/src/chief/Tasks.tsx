import { MessageSquare, X } from "lucide-react"
import type { Chief, SessionMeta, Task } from "../../../shared/protocol"
import { AgentMark } from "../lib/AgentMark"
import { request, useClient } from "../lib/client"
import { folderName } from "../lib/labels"
import { dragSource } from "../panes/drag"
import { AskView } from "../thread/AskView"

const ORDER = { waiting: 0, running: 1, idle: 2 }

function stateOf(task: Task, session?: SessionMeta) {
  if (task.problem) return { text: task.problem, tone: "text-destructive" }
  if (task.ask) return { text: "开工前要你点头", tone: "text-(--waiting)" }
  if (!session) return { text: task.key ? "对话不在了" : "正在开工", tone: "text-muted-foreground" }
  if (session.status === "waiting") return { text: session.activity ? `等你：${session.activity}` : "等你", tone: "text-(--waiting)" }
  if (session.status === "running") return { text: session.activity || "在跑", tone: "text-foreground" }
  return { text: session.activity ? `停了：${session.activity}` : "停了", tone: "text-muted-foreground" }
}

export function Tasks({ chief, sessions, onTalk }: { chief: Chief; sessions: SessionMeta[]; onTalk(key: string): void }) {
  const agents = useClient((s) => s.agents)
  if (!chief.tasks.length) return null
  const rows = chief.tasks
    .map((task) => ({ task, session: sessions.find((s) => s.key === task.key) }))
    .sort((a, b) => (a.task.ask ? -1 : ORDER[a.session?.status ?? "running"]) - (b.task.ask ? -1 : ORDER[b.session?.status ?? "running"]) || b.task.createdAt - a.task.createdAt)
  return (
    <section aria-label="任务" className="max-h-[36vh] shrink-0 overflow-y-auto px-2 pb-2">
      <h2 className="px-2 py-1.5 text-muted-foreground">任务 {rows.length}</h2>
      {rows.map(({ task, session }) => {
        const state = stateOf(task, session)
        const model = agents.find((a) => a.id === task.worker.agent)?.models.find((m) => m.id === task.worker.config.model)?.name ?? task.worker.config.model
        return (
          <div key={task.id} {...(session ? dragSource(session.key) : {})} className="group/task rounded-lg px-2 py-1.5 hover:bg-(--hover)">
            <div className="flex items-start gap-2">
              <span className="mt-0.5">
                <AgentMark id={task.worker.agent} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate">{task.title}</p>
                <p className="truncate text-[12px] text-muted-foreground">
                  {folderName(task.cwd)}，{model}
                </p>
                <p title={state.text} className={`line-clamp-2 text-[12px] ${state.tone}`}>
                  {state.text}
                </p>
              </div>
              <button disabled={!session} onClick={() => onTalk(session!.key)} aria-label={`直接聊：${task.title}`} className="quiet-button shrink-0 disabled:opacity-40">
                <MessageSquare />
                直接聊
              </button>
              <button
                aria-label={`从账上划掉 ${task.title}`}
                title="从账上划掉，对话还在"
                onClick={() => void request("chiefForget", { task: task.id })}
                className="icon-button"
              >
                <X />
              </button>
            </div>
            {task.ask && <AskView ask={task.ask} onAnswer={(answer) => "option" in answer && void request("chiefAnswer", { task: task.id, option: answer.option })} />}
          </div>
        )
      })}
    </section>
  )
}
