import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { Saved } from "./chief/chief"
import type { AgentId, AgentInfo, Item, RunConfig, SessionMeta } from "../shared/protocol"
import type { Stored } from "./agent"

type Known = { cwd: string; title: string; config: RunConfig }
/** Raise this when AgentInfo changes shape, so that an older cache is ignored. */
const INFOS_VERSION = 2

type State = { chief?: Saved; lists?: Partial<Record<AgentId, Stored[]>>; cachedInfos?: { version: number; infos: AgentInfo[] }; windows?: Record<string, number>; agents: Partial<Record<AgentId, RunConfig>>; sessions: Record<string, Known> }

export class Store {
  private state: State = { agents: {}, sessions: {} }

  constructor(private path: string) {
    mkdirSync(dirname(path), { recursive: true })
    try {
      this.state = JSON.parse(readFileSync(path, "utf8"))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  chief = () => this.state.chief

  saveChief(chief: Saved) {
    this.state.chief = chief
    this.save()
  }

  config = (agent: AgentId) => this.state.agents[agent]
  cwd = (key: string) => this.state.sessions[key]?.cwd
  title = (key: string) => this.state.sessions[key]?.title
  sessionConfig = (key: string) => this.state.sessions[key]?.config

  window = (model: string) => this.state.windows?.[model]

  saveWindow(model: string, size: number) {
    if (this.window(model) === size) return
    this.state.windows = { ...this.state.windows, [model]: size }
    this.save()
  }

  writeHandoff(session: SessionMeta, items: Item[]): string {
    const folder = join(dirname(this.path), "handoff")
    mkdirSync(folder, { recursive: true })
    const path = join(folder, `${session.key.replace(/[^\w-]+/g, "-")}.md`)
    const said = items.flatMap((i) => (i.kind === "user" ? [`## 用户\n\n${i.text}`] : i.kind === "text" ? [`## ${session.agent}\n\n${i.text}`] : []))
    writeFileSync(path, `# ${session.title}\n\n文件夹：${session.cwd}\n\n${said.slice(-60).join("\n\n")}\n`, { mode: 0o600 })
    return path
  }

  list = (agent: AgentId) => this.state.lists?.[agent] ?? []

  saveList(agent: AgentId, list: Stored[]) {
    if (JSON.stringify(list) === JSON.stringify(this.list(agent))) return
    this.state.lists = { ...this.state.lists, [agent]: list }
    this.save()
  }

  infos = () => (this.state.cachedInfos?.version === INFOS_VERSION ? this.state.cachedInfos.infos : [])

  saveInfos(infos: AgentInfo[]) {
    this.state.cachedInfos = { version: INFOS_VERSION, infos }
    this.save()
  }

  rename(key: string, title: string) {
    const known = this.state.sessions[key]
    if (!known) return
    known.title = title
    this.save()
  }

  /** A named agent takes this choice as its default for the next conversation. */
  remember(key: string, agent: AgentId | null, known: Known) {
    if (agent) this.state.agents[agent] = known.config
    this.state.sessions[key] = known
    this.save()
  }

  private save() {
    writeFileSync(`${this.path}.next`, JSON.stringify(this.state, null, 2))
    renameSync(`${this.path}.next`, this.path)
  }
}
