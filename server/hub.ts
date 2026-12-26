import { randomUUID } from "node:crypto"
import { AGENT_IDS as IDS, type AgentId, type AgentInfo, type Answer, type Ask, type Context, type Image, type Item, type Requests, type RunConfig, type ServerEvent, type SessionMeta } from "../shared/protocol"
import { dataUrl, errorText, type Live, type Role, type Sink, type Stored } from "./agent"
import { activity } from "../shared/describe"
import { AGENTS } from "./agents"
import { Chief } from "./chief/chief"
import { devices } from "./chief/devices"
import { noteIn, tierOf, withoutBoard } from "./chief/prompt"
import { Dictation } from "./dictation"
import { saveImages } from "./images"
import { type HerdrAgent, herdrAgents, herdrAsk, herdrKey, herdrPrompt } from "./herdr"
import { Store } from "./store"

/** These two are quick to start. The others start one at a time so that opening the app stays light. */
const FIRST: AgentId[] = ["claude", "codex"]
const HERDR_POLL_MS = 2000
const PAGE = 300
const IDLE_CLOSE_MS = 30 * 60_000

type Open = {
  meta: SessionMeta
  items: Map<string, Item> | null
  live?: Live
  opening?: Promise<Live>
  asks: Map<string, { ask: Ask; resolve(answer: Answer): void }>
  startedAt: number | null
  usedAt: number
  pane?: string
  reloading?: boolean
  used?: { model: string; effort?: string }
}

type Extra = { wire?: string; kind?: "note"; role?: Role; title?: string }

const keyOf = (agent: AgentId, id: string) => `${agent}:${id}`

export class Hub {
  private sessions = new Map<string, Open>()
  private infos = new Map<AgentId, AgentInfo>()
  private viewers = new Set<(event: ServerEvent) => void>()

  private dictation: Dictation
  readonly chief: Chief
  private listed: Promise<unknown> = Promise.resolve()

  constructor(
    private store: Store,
    folder: string,
    private chiefFolder: string,
  ) {
    this.chief = new Chief(
      {
        sessions: () => this.list(),
        listed: () => this.listed,
        infos: () => this.agents(),
        begin: (p, extra) => this.begin(p, extra),
        say: (key, p, extra) => this.say(key, p, extra),
        words: (key) => this.words(key),
        adopt: (key, task) => {
          const s = this.get(key)
          this.store.remember(key, null, { cwd: task.cwd, title: task.title, config: task.worker.config })
          this.patch(s, { title: task.title, config: task.worker.config })
        },
        emit: (event) => this.emit(event),
        save: (saved) => this.store.saveChief(saved),
      },
      chiefFolder,
      store.chief(),
    )
    this.dictation = new Dictation(folder, (event) => this.emit({ t: "dictation", event }))
    for (const info of store.infos()) this.infos.set(info.id, info)
    setInterval(() => this.sleepIdle(), 60_000)
  }

  join(send: (event: ServerEvent) => void) {
    this.viewers.add(send)
    send({ t: "agents", agents: this.agents() })
    send({ t: "sessions", sessions: this.list() })
    send({ t: "chief", chief: this.chief.current })
    return () => void this.viewers.delete(send)
  }

  private emit(event: ServerEvent) {
    for (const send of this.viewers) send(event)
  }

  private agents = () =>
    IDS.flatMap((id) => this.infos.get(id) ?? []).map((info) => ({ ...info, models: info.models.map((m) => ({ ...m, tier: tierOf(m.id) })) }))

  private list() {
    return [...this.sessions.values()].map((s) => (this.chief.isOwn(s.meta.key) || s.meta.cwd === this.chiefFolder ? { ...s.meta, chief: true as const } : s.meta)).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async start() {
    void this.watchHerdr()
    const lists = new Map(FIRST.map((id) => [id, this.refreshAgent(id).catch(() => {})]))
    this.listed = Promise.all(lists.values())
    const prepare = async (id: AgentId) => {
        const known = this.infos.get(id)
        const failed = (error: unknown): AgentInfo => ({
          id, name: known?.name ?? id, models: [], permissions: [], commands: [], defaults: { model: "", effort: "", permission: "ask" }, canRename: false, canArchive: false, error: errorText(error),
        })
        const [info] = await Promise.all([AGENTS[id].info().catch(failed), lists.get(id) ?? this.refreshAgent(id).catch(() => {})])
        const remembered = this.store.config(id)
        if (remembered && info.models.some((m) => m.id === remembered.model)) info.defaults = remembered
        this.infos.set(id, info)
        for (const s of this.sessions.values()) if (s.meta.agent === id && s.used && !s.meta.config) this.setUsed(s)
        this.store.saveInfos(this.agents().filter((i) => !i.error))
        this.emit({ t: "agents", agents: this.agents() })
        this.emit({ t: "chief", chief: this.chief.current })
    }
    await Promise.all(FIRST.map(prepare))
    for (const id of IDS) if (!FIRST.includes(id)) await prepare(id)
  }

  private async watchHerdr() {
    while (true) {
      const agents = await herdrAgents().catch(() => [])
      this.applyHerdr(agents)
      await Bun.sleep(HERDR_POLL_MS)
    }
  }

  private applyHerdr(agents: HerdrAgent[]) {
    const present = new Set<string>()
    for (const a of agents) {
      const key = keyOf(a.agent, a.session)
      present.add(key)
      let s = this.sessions.get(key)
      if (!s) {
        s = {
          meta: { key, agent: a.agent, id: a.session, title: a.title || "未命名", cwd: a.cwd, updatedAt: Date.now(), status: "idle", host: "herdr" },
          items: null, asks: new Map(), startedAt: null, usedAt: 0,
        }
        this.sessions.set(key, s)
      }
      if (s.live || s.opening) continue
      s.pane = a.pane
      const before = s.meta
      if (before.host !== "herdr" || before.status !== a.status) this.patch(s, { host: "herdr", status: a.status, ...(before.status !== a.status ? { updatedAt: Date.now() } : {}) })
      if ((a.status === "idle") !== (s.startedAt === null)) this.setTurn(s, a.status === "idle" ? null : Date.now())
      if (a.status === "waiting") void this.askFromHerdr(s, a.pane)
      else if (s.asks.size) this.clearAsks(s)
      if (s.items && (a.status !== "idle" || before.status !== a.status)) void this.reload(s)
    }
    this.chief.hosted(agents)
    for (const s of this.sessions.values()) {
      if (!s.pane || present.has(s.meta.key)) continue
      s.pane = undefined
      this.clearAsks(s)
      if (s.startedAt) this.setTurn(s, null)
      if (!s.live) this.patch(s, { host: null, status: "idle" })
    }
  }

  private async askFromHerdr(s: Open, pane: string) {
    const ask = await herdrAsk(pane).catch(() => null)
    if (!ask || s.asks.has(ask.id) || s.meta.status !== "waiting") return
    s.asks.clear()
    s.asks.set(ask.id, { ask, resolve: (answer) => void ("option" in answer && herdrKey(pane, answer.option)) })
    this.emit({ t: "asks", key: s.meta.key, asks: [ask] })
    this.patch(s, { activity: ask.kind === "approval" ? (ask.detail.split("\n").at(-1) ?? "") : "" })
  }

  private clearAsks(s: Open) {
    s.asks.clear()
    this.emit({ t: "asks", key: s.meta.key, asks: [] })
  }

  private async reload(s: Open) {
    if (s.reloading) return
    s.reloading = true
    try {
      const loaded = await this.load(s)
      if (s.live) return
      s.items = new Map(loaded.items.map((i) => [i.id, i]))
      this.setUsed(s, loaded.used)
      if (loaded.context) this.setContext(s, loaded.context)
      this.noteActivity(s)
      await this.open(s.meta.key)
    } finally {
      s.reloading = false
    }
  }

  private async refreshAgent(agent: AgentId) {
    const stored = (await AGENTS[agent].list()).map((s) => ({ ...s, title: (this.store.title(keyOf(agent, s.id)) ?? s.title).replace(/^#+\s*/, "") }))
    const seen = new Set<string>()
    for (const s of stored) {
      const key = keyOf(agent, s.id)
      seen.add(key)
      const cwd = this.store.cwd(key) ?? s.cwd
      const known = this.sessions.get(key)
      if (!known) {
        this.sessions.set(key, {
          meta: { key, agent, id: s.id, title: s.title || "未命名", cwd, updatedAt: s.updatedAt, status: "idle", host: null, config: this.store.sessionConfig(key) },
          items: null, asks: new Map(), startedAt: null, usedAt: 0,
        })
        continue
      }
      const changed = s.updatedAt > known.meta.updatedAt
      known.meta = { ...known.meta, title: s.title || known.meta.title, updatedAt: Math.max(s.updatedAt, known.meta.updatedAt) }
      if (changed && !known.live && known.items) void this.reload(known)
    }
    for (const [key, s] of this.sessions) if (s.meta.agent === agent && !seen.has(key) && !s.live && !s.opening && !s.pane) this.sessions.delete(key)
    this.emit({ t: "sessions", sessions: this.list() })
  }

  refresh() {
    return Promise.all(IDS.filter((id) => AGENTS[id].awake?.() ?? true).map((id) => this.refreshAgent(id).catch(() => {}))).then(() => null)
  }

  private get(key: string): Open {
    const session = this.sessions.get(key)
    if (!session) throw new Error("找不到这个会话")
    return session
  }

  private setUsed(s: Open, used = s.used) {
    s.used = used
    const info = this.infos.get(s.meta.agent)
    if (!used || !info) return
    const model = info.models.find((m) => m.id === used.model)
    const known = s.meta.config?.model === used.model ? s.meta.config.effort : undefined
    this.patch(s, { config: { ...info.defaults, ...s.meta.config, model: used.model, effort: used.effort ?? known ?? model?.defaultEffort ?? "" } })
  }

  private async load(s: Open) {
    const loaded = await AGENTS[s.meta.agent].load(this.stored(s))
    if (s.meta.cwd !== this.chiefFolder) return loaded
    const items = loaded.items.map((i): Item => {
      if (i.kind !== "user") return i
      const note = noteIn(i.text)
      return note ? { id: i.id, kind: "note", text: note } : { ...i, text: withoutBoard(i.text) }
    })
    return { ...loaded, items }
  }

  private async words(key: string) {
    const s = this.get(key)
    if (!s.items || s.pane) await this.reloadItems(s)
    const items = [...(s.items?.values() ?? [])]
    const said = (kind: "text" | "user") => (i: Item) => i.kind === kind && Boolean(i.text)
    const last = items.findLast(said("text"))
    const first = items.find(said("user"))
    return { last: last?.kind === "text" ? last.text : "", first: first?.kind === "user" ? first.text : "" }
  }

  private async reloadItems(s: Open) {
    if (s.live) return
    s.items = new Map((await this.load(s)).items.map((i) => [i.id, i]))
  }

  private stored = (s: Open): Stored => ({ id: s.meta.id, title: s.meta.title, cwd: s.meta.cwd, updatedAt: s.meta.updatedAt })

  async open(key: string, all = false) {
    const s = this.get(key)
    if (!s.items) {
      const loaded = await this.load(s)
      s.items ??= new Map(loaded.items.map((i) => [i.id, i]))
      this.setUsed(s, loaded.used)
      if (loaded.context) this.setContext(s, loaded.context)
    }
    const items = [...s.items.values()]
    const shown = all ? items : items.slice(-PAGE)
    this.emit({ t: "items", key, items: shown, earlier: items.length - shown.length, asks: [...s.asks.values()].map((a) => a.ask), startedAt: s.startedAt })
    return null
  }

  private patch(s: Open, patch: Partial<SessionMeta>) {
    const before = s.meta
    s.meta = { ...before, ...patch, ...(this.chief.isOwn(before.key) ? { chief: true as const } : {}) }
    this.emit({ t: "session", session: s.meta })
    this.chief.noticed(before, s.meta)
  }

  private setContext(s: Open, context: Context) {
    const model = s.meta.config?.model ?? s.meta.agent
    if (context.size) this.store.saveWindow(model, context.size)
    const size = context.size ?? s.meta.context?.size ?? this.store.window(model) ?? null
    this.patch(s, { context: { used: context.used, size } })
  }

  private put(s: Open, item: Item) {
    s.items ??= new Map()
    s.items.set(item.id, item)
    this.emit({ t: "item", key: s.meta.key, item })
    if (s.startedAt) this.noteActivity(s)
  }

  private noteActivity(s: Open) {
    const now = s.items ? activity([...s.items.values()].slice(-30)) : ""
    if (now !== s.meta.activity) this.patch(s, { activity: now })
  }

  private setTurn(s: Open, startedAt: number | null) {
    s.startedAt = startedAt
    s.usedAt = Date.now()
    this.emit({ t: "turn", key: s.meta.key, startedAt })
  }

  private sink(s: Open): Sink {
    const settleTools = () => {
      for (const i of s.items?.values() ?? []) if (i.kind === "tool" && i.status === "running") this.put(s, { ...i, status: "error" })
    }
    const finish = (error?: string) => {
      settleTools()
      for (const { resolve } of s.asks.values()) resolve({ option: "deny" })
      s.asks.clear()
      this.emit({ t: "asks", key: s.meta.key, asks: [] })
      if (error) this.put(s, { id: randomUUID(), kind: "error", text: error })
      this.setTurn(s, null)
      this.noteActivity(s)
      this.patch(s, { status: "idle", updatedAt: Date.now() })
    }
    return {
      item: (item) => {
        const before = s.items?.get(item.id)
        // A start event can arrive empty after deltas; the text already shown stays.
        this.put(s, before && "text" in before && "text" in item && !item.text ? before : item)
      },
      delta: (id, text) => {
        const item = s.items?.get(id)
        if (!item || !("text" in item)) return
        s.items!.set(id, { ...item, text: item.text + text })
        this.emit({ t: "delta", key: s.meta.key, id, text })
      },
      ask: (ask) =>
        new Promise((resolve) => {
          s.asks.set(ask.id, { ask, resolve })
          this.emit({ t: "asks", key: s.meta.key, asks: [...s.asks.values()].map((a) => a.ask) })
          this.patch(s, { status: "waiting", activity: ask.kind === "question" ? ask.questions[0]!.text : ask.detail.split("\n")[0]! })
        }),
      context: (context) => this.setContext(s, context),
      turnStarted: () => {
        if (!s.startedAt) this.setTurn(s, Date.now())
        if (s.meta.status === "idle") this.patch(s, { status: "running" })
      },
      turnEnded: (error) => {
        finish(error)
        setTimeout(() => void this.refreshAgent(s.meta.agent).catch(() => {}), 1500)
      },
      closed: (error) => {
        s.live = undefined
        s.meta = { ...s.meta, host: null }
        if (s.startedAt || error) finish(error)
      },
    }
  }

  private connect(s: Open, config: RunConfig): Promise<Live> {
    if (s.live) return Promise.resolve(s.live)
    s.opening ??= AGENTS[s.meta.agent]
      .open(s.meta.cwd, config, this.sink(s), s.meta.id, this.chief.isOwn(s.meta.key) ? this.chief.role! : undefined)
      .then((live) => {
        this.patch(s, { host: "app" })
        return (s.live = live)
      })
      .finally(() => (s.opening = undefined))
    return s.opening
  }

  private remember(s: Open, config: RunConfig) {
    this.store.remember(s.meta.key, s.meta.cwd === this.chiefFolder ? null : s.meta.agent, { cwd: s.meta.cwd, title: s.meta.title, config })
    s.meta.config = config
  }

  private async deliver(s: Open, live: () => Promise<Live>, p: { text: string; images: Image[]; config: RunConfig }, extra: Extra = {}) {
    this.put(s, extra.kind ? { id: randomUUID(), kind: extra.kind, text: p.text } : { id: randomUUID(), kind: "user", text: p.text, images: p.images.map(dataUrl) })
    this.setTurn(s, s.startedAt ?? Date.now())
    this.patch(s, { status: s.meta.status === "waiting" ? "waiting" : "running", updatedAt: Date.now() })
    try {
      await (await live()).send(extra.wire ?? p.text, p.images, p.config)
    } catch (error) {
      this.sink(s).turnEnded(errorText(error))
    }
  }

  private async begin(p: { agent: AgentId; cwd: string; config: RunConfig; text: string; images: Image[] }, extra: Extra = {}) {
    const title = extra.title ?? (p.text.split("\n")[0]!.slice(0, 60) || "图片")
    const s: Open = {
      meta: { key: "", agent: p.agent, id: "", title, cwd: p.cwd, updatedAt: Date.now(), status: "running", host: "app" },
      items: new Map(), asks: new Map(), startedAt: null, usedAt: Date.now(),
    }
    const live = await AGENTS[p.agent].open(p.cwd, p.config, this.sink(s), undefined, extra.role)
    s.live = live
    s.meta = { ...s.meta, id: live.id, key: keyOf(p.agent, live.id), ...(extra.role ? { chief: true as const } : {}) }
    this.sessions.set(s.meta.key, s)
    this.remember(s, p.config)
    void this.deliver(s, async () => live, p, extra)
    return s.meta.key
  }

  private async say(key: string, p: { text: string; images: Image[]; config: RunConfig }, extra: Extra = {}) {
    const s = this.get(key)
    if (s.pane) {
      await herdrPrompt(s.pane, [p.text, ...saveImages(p.images)].filter(Boolean).join("\n"))
      void this.reload(s)
      return null
    }
    if (!s.items) await this.open(key)
    this.remember(s, p.config)
    void this.deliver(s, () => this.connect(s, p.config), p, extra)
    return null
  }

  readonly handlers: { [K in keyof Requests]: (p: Requests[K]["params"]) => Promise<Requests[K]["result"]> } = {
    open: (p) => this.open(p.key, p.all),
    dictate: async (p) => {
      if (p.action === "start") void this.dictation.start(p.agent)
      else this.dictation[p.action]()
      return null
    },
    refresh: () => this.refresh(),
    create: async (p) => ({ key: await this.begin(p) }),
    send: (p) => this.say(p.key, p),
    chiefSay: async (p) => {
      await this.chief.say(p)
      return null
    },
    chiefSet: async (p) => {
      this.chief.set(p)
      return null
    },
    chiefDispatch: async (p) => {
      this.chief.send(p.proposal, p.jobs)
      return null
    },
    chiefDecline: async (p) => {
      this.chief.decline(p.proposal)
      return null
    },
    chiefStart: async (p) => {
      this.chief.start(p)
      return null
    },
    chiefAnswer: async (p) => {
      await this.chief.answer(p.task, p.option)
      return null
    },
    chiefForget: async (p) => {
      this.chief.forget(p.task)
      return null
    },
    chiefRestart: async () => {
      this.chief.restart()
      return null
    },
    devices,
    stop: async (p) => {
      const s = this.get(p.key)
      if (s.pane) await herdrKey(s.pane, "esc")
      else await s.live?.stop()
      return null
    },
    answer: async (p) => {
      const s = this.get(p.key)
      const pending = s.asks.get(p.ask)
      s.asks.delete(p.ask)
      this.emit({ t: "asks", key: p.key, asks: [...s.asks.values()].map((a) => a.ask) })
      if (!s.asks.size) this.patch(s, { status: s.startedAt ? "running" : "idle" })
      pending?.resolve(p.answer)
      return null
    },
    rename: async (p) => {
      const s = this.get(p.key)
      await AGENTS[s.meta.agent].rename?.(this.stored(s), p.title)
      this.store.rename(p.key, p.title)
      this.patch(s, { title: p.title })
      return null
    },
    handoff: async (p) => {
      const s = this.get(p.key)
      if (!s.items) await this.open(p.key)
      return { path: this.store.writeHandoff(s.meta, [...s.items!.values()]) }
    },
    archive: async (p) => {
      const s = this.get(p.key)
      s.live?.close()
      await AGENTS[s.meta.agent].archive?.(this.stored(s))
      this.sessions.delete(p.key)
      this.emit({ t: "sessions", sessions: this.list() })
      return null
    },
  }

  private sleepIdle() {
    for (const s of this.sessions.values()) {
      if (!s.live || s.startedAt || s.asks.size || Date.now() - s.usedAt < IDLE_CLOSE_MS) continue
      s.live.close()
      s.live = undefined
      this.patch(s, { host: null })
    }
  }

  get unattended() {
    return !this.viewers.size && ![...this.sessions.values()].some((s) => s.live && (s.startedAt || s.asks.size))
  }

  close() {
    this.dictation.close()
    for (const s of this.sessions.values()) s.live?.close()
  }
}
