import { existsSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { basename } from "node:path"
import type { AgentInfo, Chief as State, Image, Job, Persona, Proposal, RunConfig, ServerEvent, SessionMeta, Task, Worker } from "../../shared/protocol"
import { CHIEF_AGENTS } from "../../shared/protocol"
import { errorText, type Role } from "../agent"
import type { HerdrAgent } from "../herdr"
import { herdrAsk, herdrKey, herdrOpening, herdrPrompt, herdrStatus } from "../herdr"
import { saveImages } from "../images"
import { devices } from "./devices"
import { canHost, host } from "./host"
import { SCHEMAS, type Tool } from "./mcp"
import { board, NOTE, PERSONAS, standing, type TaskLine, taskLine, tierOf } from "./prompt"
import { relay, type Said } from "./words"

const REMEMBERED = 40
const PROJECTS = 24
const REPORTED = 1500
const READ = 6000
/** A manager that keeps answering its own workers stops here until the user speaks again. */
const MOST_NOTES = 20

export type Saved = { state: State; said: Said[]; count: number; tasks: number }
type Words = { text: string; images: Image[]; config: RunConfig }
type Extra = { wire?: string; kind?: "note"; role?: Role; title?: string }

export type Office = {
  sessions(): SessionMeta[]
  /** Resolves once the conversations on disk are known, and with them the projects. */
  listed(): Promise<unknown>
  infos(): AgentInfo[]
  begin(p: Words & { agent: Worker["agent"]; cwd: string }, extra?: Extra): Promise<string>
  say(key: string, p: Words, extra?: Extra): Promise<unknown>
  /** What the agent said last, and the first thing it was told. */
  words(key: string): Promise<{ last: string; first: string }>
  adopt(key: string, task: Task): void
  emit(event: ServerEvent): void
  save(saved: Saved): void
}

const plain = (text: string) => text.replace(/\s+/g, "")
const nameOf = (path: string) => (path === homedir() ? "主目录" : basename(path))
const isTemporary = (path: string) => /\/tmp\/|\/var\/folders\//.test(path)

export class Chief {
  readonly tools: Tool[]
  private state: State
  private said: Said[]
  private count: number
  private made: number
  private told = ""
  private notes = 0
  role: Role | null = null

  constructor(
    private office: Office,
    private folder: string,
    saved?: Saved,
  ) {
    mkdirSync(folder, { recursive: true })
    this.state = saved?.state ?? { key: null, mode: "secretary", workers: null, persona: PERSONAS[0]!.id, personas: [], proposals: [], tasks: [] }
    this.state.personas = [...PERSONAS, ...this.state.personas.filter((p) => p.own)]
    this.state.tasks = this.state.tasks.map((t) => (t.key ? t : { ...t, ask: undefined, problem: t.problem ?? "app 关掉时它还没开工，话没送到。划掉重派就行" }))
    this.said = saved?.said ?? []
    this.count = saved?.count ?? 0
    this.made = saved?.tasks ?? 0
    const manages = () => {
      if (this.state.mode !== "manager") throw new Error("你现在是秘书，不能自己派活。用 propose 推荐，由用户点。")
    }
    this.tools = [
      { name: "propose", ...SCHEMAS.propose, run: async (p) => this.propose(p) },
      {
        name: "dispatch",
        ...SCHEMAS.dispatch,
        run: async (p) => {
          manages()
          const jobs = this.jobs(p)
          const tasks = jobs.map((job) => this.launch(job, relay(this.said, p.messages, job.part, p.note)))
          return `已派出：\n${tasks.map((t) => `${t.id}「${t.title}」`).join("\n")}\n它们停下来或等人时，你会收到任务动态。`
        },
      },
      {
        name: "tell",
        ...SCHEMAS.tell,
        run: async (p) => {
          if (p.note) manages()
          const task = this.task(p.task)
          if (!task.key) throw new Error("它还没开工，等一下再传")
          const words = p.note && !p.messages?.length ? { text: `（下面是 chief 的安排，不是用户原话）\n${p.note}`, images: [] } : relay(this.said, p.messages, undefined, p.note)
          await this.office.say(task.key, { ...words, config: task.worker.config })
          return `已原样送到 ${task.id}`
        },
      },
      { name: "tasks", ...SCHEMAS.tasks, run: async () => this.lines().map(taskLine).join("\n") || "还没有任务" },
      {
        name: "read",
        ...SCHEMAS.read,
        run: async (p) => {
          const { key } = this.task(p.task)
          return key ? (await this.office.words(key)).last.slice(-READ) || "它还没说话" : "它还没开工"
        },
      },
      {
        name: "devices",
        ...SCHEMAS.devices,
        run: async () =>
          (await devices())
            .map((d) => `${d.name}：${d.state === "ok" ? `GPU ${d.gpu ?? "?"}%` : d.state === "asleep" ? "睡着" : "连不上"}。在跑：${d.running.map((r) => `${r.title}${r.who ? `（${r.who}）` : ""}`).join("；") || "无"}。在排：${d.queued.map((q) => q.title).join("；") || "无"}`)
            .join("\n") || "没有登记别的设备",
      },
      {
        name: "arrange",
        ...SCHEMAS.arrange,
        run: async (p) => {
          const keys = (p.tasks as string[]).flatMap((id) => this.task(id).key ?? [])
          this.office.emit({ t: "arrange", tab: p.tab, keys })
          return "排好了"
        },
      },
    ]
  }

  get current(): State {
    return { ...this.state, workers: this.workers() }
  }

  isOwn = (key: string) => key === this.state.key

  private changed() {
    this.office.save({
      state: this.state,
      said: this.said.slice(-REMEMBERED).map((s) => ({ ...s, images: [] })),
      count: this.count,
      tasks: this.made,
    })
    this.office.emit({ t: "chief", chief: this.current })
  }

  private workers(): State["workers"] {
    if (this.state.workers) return this.state.workers
    const infos = this.office.infos().filter((i) => CHIEF_AGENTS.includes(i.id) && i.models.length)
    const all = infos.flatMap((info) => info.models.map((model) => ({ info, model })))
    if (!all.length) return null
    const pick = (tier: string) => {
      const { info, model } = all.find((x) => tierOf(x.model.id) === tier) ?? all[0]!
      return { info, model }
    }
    const cheap = pick("cheap")
    const top = pick("top")
    return {
      secretary: { agent: cheap.info.id, config: { model: cheap.model.id, effort: cheap.model.efforts[0] ?? "", permission: "ask" } },
      manager: { agent: top.info.id, config: { model: top.model.id, effort: top.model.defaultEffort, permission: "ask" } },
    }
  }

  private worker(): Worker {
    const workers = this.workers()
    if (!workers) throw new Error("还没有连上任何 agent")
    return workers[this.state.mode === "manager" ? "manager" : "secretary"]
  }

  private task(id: string): Task {
    const task = this.state.tasks.find((t) => t.id === id)
    if (!task) throw new Error(`没有 ${id} 这个任务`)
    return task
  }

  private change(id: string, patch: Partial<Task>) {
    this.state.tasks = this.state.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t))
    this.changed()
  }

  private lines(): TaskLine[] {
    const sessions = new Map(this.office.sessions().map((s) => [s.key, s]))
    return this.state.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      project: nameOf(t.cwd),
      worker: `${t.worker.agent} ${t.worker.config.model}`,
      session: t.key ? sessions.get(t.key) : undefined,
    }))
  }

  private projects() {
    const paths = [...new Set(this.office.sessions().filter((s) => !s.chief).map((s) => s.cwd))]
    return paths
      .filter((path) => !isTemporary(path) && existsSync(path))
      .slice(0, PROJECTS)
      .map((path) => ({ name: nameOf(path), path }))
  }

  private jobs(p: { tasks: any[] }): Job[] {
    const projects = this.projects()
    const infos = this.office.infos()
    return p.tasks.map((t) => {
      const project = projects.find((x) => x.path === t.project || x.name === t.project)
      if (!project) throw new Error(`没有「${t.project}」这个项目。可选：${projects.map((x) => x.name).join("、")}`)
      const info = infos.find((i) => i.id === t.agent && i.models.length)
      const model = info?.models.find((m) => m.id === t.model)
      if (!info || !model) throw new Error(`${t.agent} 没有 ${t.model} 这个模型，从人手表里选`)
      const effort = model.efforts.includes(t.effort) ? t.effort : model.defaultEffort
      return {
        id: crypto.randomUUID(),
        title: String(t.title).slice(0, 40),
        cwd: project.path,
        worker: { agent: info.id, config: { model: model.id, effort, permission: info.defaults.permission } },
        why: String(t.why),
        ...(t.part ? { part: String(t.part) } : {}),
      }
    })
  }

  private propose(p: { tasks: any[]; messages?: number[] }): string {
    const jobs = this.jobs(p)
    for (const job of jobs) relay(this.said, p.messages, job.part)
    const messages = p.messages?.length ? p.messages : this.said.slice(-1).map((s) => s.number)
    this.state.proposals = [...this.state.proposals, { id: crypto.randomUUID(), messages, jobs }]
    this.changed()
    return "卡片已经给用户看了，等用户点。用一句话说你推荐谁就行，不要重复卡片内容。"
  }

  private launch(job: Job, words: { text: string; images: Image[] }): Task {
    const task: Task = { id: `T${++this.made}`, title: job.title, cwd: job.cwd, worker: job.worker, key: null, pane: null, createdAt: Date.now() }
    this.state.tasks = [...this.state.tasks, task]
    this.changed()
    void this.open(task, words).catch((error) => this.change(task.id, { problem: errorText(error) }))
    return task
  }

  private async open(task: Task, words: { text: string; images: Image[] }) {
    const { agent, config } = task.worker
    if (!canHost(agent)) {
      const key = await this.office.begin({ agent, cwd: task.cwd, config, ...words }, { title: task.title })
      this.change(task.id, { key })
      this.office.emit({ t: "arrange", tab: null, keys: [key] })
      return
    }
    const name = `hd-${task.id.toLowerCase()}-${crypto.randomUUID().slice(0, 4)}`
    const pane = await host({ name, title: task.title, project: nameOf(task.cwd), cwd: task.cwd, agent, config })
    this.change(task.id, { pane })
    const text = [words.text, ...saveImages(words.images)].filter(Boolean).join("\n")
    do {
      await this.untilReady(task.id, pane)
      await herdrPrompt(pane, text)
    } while (await this.swallowed(task.id, pane))
    void this.checkDelivery(task.id, text)
  }

  private async untilReady(id: string, pane: string) {
    // An opening page may appear a moment after the agent calls itself ready.
    for (let clear = 0; clear < 3; ) {
      const status = await herdrStatus(pane)
      if (status === "gone") throw new Error("它在开工前退出了")
      const now = status === "blocked" ? await herdrAsk(pane) : await herdrOpening(pane)
      if (now?.id !== this.task(id).ask?.id) this.change(id, { ask: now ?? undefined })
      clear = now || status === "unknown" ? 0 : clear + 1
      await Bun.sleep(700)
    }
  }

  /** An opening page can still cover the input after the words were typed. Without a record of its own, the agent never got them. */
  private async swallowed(id: string, pane: string): Promise<boolean> {
    for (let i = 0; i < 20; i++) {
      if (this.task(id).key) return false
      if (await herdrOpening(pane)) return true
      await Bun.sleep(1000)
    }
    return false
  }

  async answer(id: string, option: string) {
    const { pane } = this.task(id)
    if (!pane) return
    this.change(id, { ask: undefined })
    await herdrKey(pane, option)
  }

  /** The words pass through a terminal on their way, so the agent's own record is compared with what was sent. */
  private async checkDelivery(id: string, sent: string) {
    for (let i = 0; i < 30; i++) {
      await Bun.sleep(2000)
      const { key } = this.task(id)
      const first = key && (await this.office.words(key).catch(() => null))?.first
      if (!first) continue
      if (!plain(first).includes(plain(sent))) this.change(id, { problem: "它收到的话和你的原话对不上，点进去看一眼" })
      return
    }
    if (!this.task(id).key) this.change(id, { problem: "Herdr 里开了工，但没找到它的对话记录" })
  }

  /** Herdr names the session behind a pane some time after the agent starts. */
  hosted(agents: HerdrAgent[]) {
    for (const task of this.state.tasks) {
      const found = !task.key && task.pane && agents.find((a) => a.pane === task.pane && a.agent === task.worker.agent)
      if (!found) continue
      const key = `${found.agent}:${found.session}`
      this.office.adopt(key, task)
      this.change(task.id, { key })
      this.office.emit({ t: "arrange", tab: null, keys: [key] })
    }
  }

  noticed(before: SessionMeta, after: SessionMeta) {
    if (this.state.mode !== "manager" || !this.state.key || before.status === after.status || after.status === "running") return
    const task = this.state.tasks.find((t) => t.key === after.key)
    if (!task || this.notes >= MOST_NOTES) return
    this.notes++
    void (async () => {
      const last = after.status === "idle" ? (await this.office.words(after.key)).last.slice(-REPORTED) : (after.activity ?? "")
      const text = after.status === "idle" ? `任务动态：${task.id}「${task.title}」停下来了。它最后说：\n${last}` : `任务动态：${task.id}「${task.title}」在等用户点头：${last}`
      const { config } = this.worker()
      if (this.state.key) await this.office.say(this.state.key, { text, images: [], config }, { wire: `<${NOTE}>${text}</${NOTE}>`, kind: "note" })
    })().catch(() => {})
  }

  async say(p: { text: string; images: Image[] }) {
    if (!this.role) throw new Error("chief 还没准备好")
    await this.office.listed()
    const { agent, config } = this.worker()
    const number = ++this.count
    this.said = [...this.said, { number, ...p }].slice(-REMEMBERED)
    this.notes = 0
    const persona = this.state.personas.find((x) => x.id === this.state.persona) ?? PERSONAS[0]!
    const rules = standing(this.state.mode, persona, this.office.infos())
    const session = this.state.key && this.office.sessions().find((s) => s.key === this.state.key)
    const same = session && session.agent === agent
    if (!same) this.told = ""
    const wire = board({ number, tasks: this.lines(), projects: this.projects(), ...(this.told === rules ? {} : { standing: rules }) }) + p.text
    this.told = rules
    if (same) await this.office.say(session.key, { ...p, config }, { wire })
    else this.state.key = await this.office.begin({ agent, cwd: this.folder, config, ...p }, { wire, role: this.role, title: "Chief" })
    this.changed()
  }

  set(p: { mode?: State["mode"]; persona?: string; personas?: Persona[]; worker?: Worker }) {
    if (p.worker && !CHIEF_AGENTS.includes(p.worker.agent)) throw new Error("它不能当 chief：没法拦住它改文件")
    if (p.mode) this.state.mode = p.mode
    if (p.persona) this.state.persona = p.persona
    if (p.personas) this.state.personas = [...PERSONAS, ...p.personas.filter((x) => x.own)]
    const workers = this.workers()
    if (p.worker && workers) this.state.workers = { ...workers, [this.state.mode === "manager" ? "manager" : "secretary"]: { ...p.worker, config: { ...p.worker.config, permission: "ask" } } }
    this.changed()
  }

  private take(id: string): Proposal {
    const proposal = this.state.proposals.find((p) => p.id === id)
    if (!proposal) throw new Error("这张卡片已经处理过了")
    return proposal
  }

  send(id: string, jobs: Job[]) {
    const { messages } = this.take(id)
    const words = jobs.map((job) => relay(this.said, messages, job.part))
    this.state.proposals = this.state.proposals.filter((p) => p.id !== id)
    jobs.forEach((job, i) => this.launch(job, words[i]!))
  }

  decline(id: string) {
    this.state.proposals = this.state.proposals.filter((p) => p.id !== id)
    this.changed()
  }

  start(p: { cwd: string; worker: Worker; text: string; images: Image[] }) {
    const title = p.text.split("\n")[0]!.slice(0, 40) || "图片"
    this.launch({ id: "", title, cwd: p.cwd, worker: p.worker, why: "" }, p)
  }

  forget(id: string) {
    this.state.tasks = this.state.tasks.filter((t) => t.id !== id)
    this.changed()
  }

  restart() {
    this.state.key = null
    this.state.proposals = []
    this.told = ""
    this.changed()
  }
}
