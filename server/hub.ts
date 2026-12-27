import { randomUUID } from "node:crypto"
import { stat } from "node:fs/promises"
import { AGENT_IDS as IDS, type AgentId, type AgentInfo, type Answer, type Ask, type Context, type Earlier, type Image, type Item, type Requests, type RunConfig, type ServerEvent, type SessionMeta } from "../shared/protocol"
import { dataUrl, errorText, type Live, type Role, type Sink, type Stored, within } from "./agent"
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
const LIST_MS = 90_000
const IDLE_CLOSE_MS = 10 * 60_000
/** A command left in the background, such as a server, may never end by itself. */
const BACKGROUND_CLOSE_MS = 2 * 60 * 60_000
/** A long conversation keeps this many items between turns, and its record has the rest. */
const HELD = 600
/** Reading a conversation again may take one part in this many of the time. */
const RELOAD_SHARE = 10
const UNRECORDED_RELOAD_MS = 15_000

type Open = {
  meta: SessionMeta
  items: Map<string, Item> | null
  /** The record has items from before these. */
  more?: boolean
  background?: number
  live?: Live
  opening?: Promise<Live>
  asks: Map<string, { ask: Ask; resolve(answer: Answer): void }>
  startedAt: number | null
  usedAt: number
  pane?: string
  reloading?: boolean
  /** What was read last, and when reading again is worth it. */
  read?: { stamp: string | null; at: number; restUntil: number }
  stale?: boolean
  record?: string | null
  used?: { model: string; effort?: string }
}

export type Viewer = { send(event: ServerEvent): void; keys: Set<string> }
type Extra = { wire?: string; kind?: "note"; role?: Role; title?: string }

const keyOf = (agent: AgentId, id: string) => `${agent}:${id}`

export class Hub {
  private sessions = new Map<string, Open>()
  private infos = new Map<AgentId, AgentInfo>()
  private viewers = new Set<Viewer>()
  private listSent = ""

  private dictation: Dictation
  readonly chief: Chief
  private listed: Promise<unknown> = Promise.resolve()
  private started = false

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
    for (const id of IDS) if (!FIRST.includes(id)) this.applyList(id, store.list(id))
    setInterval(() => {
      this.sleepIdle()
      this.dropUnwatched()
    }, 60_000)
  }

  join(send: (event: ServerEvent) => void): Viewer {
    const viewer = { send, keys: new Set<string>() }
    this.viewers.add(viewer)
    send({ t: "agents", agents: this.agents() })
    send({ t: "sessions", sessions: this.list() })
    send({ t: "chief", chief: this.chief.current })
    return viewer
  }

  leave(viewer: Viewer) {
    this.viewers.delete(viewer)
    this.dropUnwatched()
  }

  private emit(event: ServerEvent) {
    for (const viewer of this.viewers) if (!("key" in event) || viewer.keys.has(event.key)) viewer.send(event)
  }

  private emitList() {
    const sessions = this.list()
    const now = JSON.stringify(sessions)
    if (now === this.listSent) return
    this.listSent = now
    this.emit({ t: "sessions", sessions })
  }

  private watched = (key: string) => [...this.viewers].some((v) => v.keys.has(key))

  /** What is on disk is read again when someone looks, so memory follows what is on screen. */
  private dropUnwatched() {
    for (const s of this.sessions.values()) {
      if (!s.items || s.live || s.opening || s.reloading || (s.startedAt && !s.pane) || this.watched(s.meta.key)) continue
      s.items = null
      s.more = s.read = s.stale = undefined
    }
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
    this.started = true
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
      if (!s.read?.stamp && (before.status !== a.status || (a.status !== "idle" && Date.now() - (s.read?.at ?? 0) > UNRECORDED_RELOAD_MS))) s.stale = true
      if (s.items && this.watched(key)) void this.reload(s)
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

  private async stamp(s: Open): Promise<string | null> {
    s.record ??= (await AGENTS[s.meta.agent].record?.(this.stored(s)).catch(() => null)) ?? null
    const file = s.record && (await stat(s.record).catch(() => null))
    return file ? `${file.size}:${file.mtimeMs}` : null
  }

  private async reload(s: Open) {
    if (s.reloading || s.live || (s.read && Date.now() < s.read.restUntil)) return
    s.reloading = true
    try {
      const stamp = await this.stamp(s)
      if (!s.stale && (stamp === null || stamp === s.read?.stamp)) return
      const before = [...(s.items?.values() ?? [])]
      await this.read(s, stamp)
      if (s.live) return
      this.noteActivity(s)
      this.emitChanges(s, before)
    } catch {
      // The record is being replaced. The next look finds it.
    } finally {
      s.reloading = false
    }
  }

  private async read(s: Open, stamp: string | null, all = false) {
    const begun = Date.now()
    s.stale = false
    const loaded = await this.load(s, all).catch((error) => {
      s.stale = true
      throw error
    })
    // Words sent in the meantime are not in the record yet.
    if (s.items && (s.opening || (s.startedAt && !s.pane) || (s.live && !all))) return
    const now = Date.now()
    s.read = { stamp, at: now, restUntil: now + (now - begun) * RELOAD_SHARE }
    s.items = new Map(loaded.items.map((i) => [i.id, i]))
    s.more = loaded.more
    this.setUsed(s, loaded.used)
    if (loaded.context) this.setContext(s, loaded.context)
  }

  /** Sends only what is new when the conversation has grown at its end. */
  private emitChanges(s: Open, before: Item[]) {
    const now = [...(s.items?.values() ?? [])]
    const from = before.findIndex((i) => i.id === now[0]?.id)
    const known = before.slice(from)
    if (from < 0 || known.some((i, n) => i.id !== now[n]?.id)) return this.show(s)
    now.forEach((item, n) => {
      if (n >= known.length || (n >= now.length - PAGE && JSON.stringify(item) !== JSON.stringify(known[n]))) this.emit({ t: "item", key: s.meta.key, item })
    })
  }

  private async refreshAgent(agent: AgentId) {
    const list = await within(LIST_MS, AGENTS[agent].list())
    if (!FIRST.includes(agent)) this.store.saveList(agent, list)
    this.applyList(agent, list)
    this.emitList()
  }

  private applyList(agent: AgentId, list: Stored[]) {
    const stored = list.map((s) => ({ ...s, title: (this.store.title(keyOf(agent, s.id)) ?? s.title).replace(/^#+\s*/, "") }))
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
      if ((changed || known.stale) && !known.live && known.items && this.watched(key)) {
        known.stale = true
        void this.reload(known)
      }
    }
    for (const [key, s] of this.sessions) if (s.meta.agent === agent && !seen.has(key) && !s.live && !s.opening && !s.pane) this.sessions.delete(key)
  }

  /** Resting CLIs take turns, so that no more than one is woken at a time. */
  private refreshing: Promise<null> | null = null
  refresh() {
    this.refreshing ??= (async () => {
      await Promise.all(FIRST.map((id) => this.refreshAgent(id).catch(() => {})))
      if (this.started) for (const id of IDS) if (!FIRST.includes(id) && (await AGENTS[id].worthListing!())) await this.refreshAgent(id).catch(() => {})
      return null
    })().finally(() => (this.refreshing = null))
    return this.refreshing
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

  private async load(s: Open, all = false) {
    const loaded = await AGENTS[s.meta.agent].load(this.stored(s), all)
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
    if (!s.live) await this.read(s, await this.stamp(s))
  }

  private stored = (s: Open): Stored => ({ id: s.meta.id, title: s.meta.title, cwd: s.meta.cwd, updatedAt: s.meta.updatedAt })

  async open(key: string, all = false) {
    const s = this.get(key)
    const older = all && s.more && !s.startedAt
    if (!s.items || older || (s.stale && !s.live && !s.startedAt)) await this.read(s, await this.stamp(s), older)
    this.show(s, all)
    return null
  }

  private show(s: Open, all = false) {
    const items = [...(s.items?.values() ?? [])]
    const shown = all ? items : items.slice(-PAGE)
    const earlier: Earlier = s.more ? "some" : items.length - shown.length
    this.emit({ t: "items", key: s.meta.key, items: shown, earlier, asks: [...s.asks.values()].map((a) => a.ask), startedAt: s.startedAt })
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
      if (AGENTS[s.meta.agent].record && s.items && s.items.size > HELD * 2) {
        s.items = new Map([...s.items].slice(-HELD))
        s.more = true
      }
    }
    return {
      background: (count) => {
        s.background = count
      },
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
        s.background = 0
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
      s.stale = true
      void this.reload(s)
      return null
    }
    if (!s.items) await this.open(key)
    this.remember(s, p.config)
    void this.deliver(s, () => this.connect(s, p.config), p, extra)
    return null
  }

  readonly handlers: { [K in keyof Requests]: (p: Requests[K]["params"], viewer: Viewer) => Promise<Requests[K]["result"]> } = {
    watch: async (p, viewer) => {
      viewer.keys = new Set(p.keys)
      this.dropUnwatched()
      return null
    },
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
      if (!s.items || (s.more && !s.startedAt)) await this.read(s, await this.stamp(s), true)
      return { path: this.store.writeHandoff(s.meta, [...s.items!.values()]) }
    },
    archive: async (p) => {
      const s = this.get(p.key)
      s.live?.close()
      await AGENTS[s.meta.agent].archive?.(this.stored(s))
      this.sessions.delete(p.key)
      this.emitList()
      return null
    },
  }

  private sleepIdle() {
    for (const s of this.sessions.values()) {
      if (!s.live || s.startedAt || s.asks.size || Date.now() - s.usedAt < (s.background ? BACKGROUND_CLOSE_MS : IDLE_CLOSE_MS)) continue
      s.live.close()
      s.live = undefined
      s.background = 0
      this.patch(s, { host: null })
    }
  }

  get unattended() {
    return !this.viewers.size && ![...this.sessions.values()].some((s) => s.live && (s.startedAt || s.asks.size || (s.background && Date.now() - s.usedAt < BACKGROUND_CLOSE_MS)))
  }

  close() {
    this.dictation.close()
    for (const s of this.sessions.values()) s.live?.close()
  }
}
