import { readdirSync, statSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import type { AgentId, Context, Item, Permission, RunConfig } from "../shared/protocol"
import { type Agent, clip, errorText, planStatus, pretty, type Sink, within } from "./agent"
import { Rpc } from "./rpc"

export type AcpSpec = {
  id: AgentId
  name: string
  command: string[]
  /** The CLI's own mode for each permission. A missing `full` mode is answered here instead. */
  modes: Partial<Record<Permission, string>>
  permission: Permission
  /** Where it keeps its conversations, below the home folder. */
  records: string[]
}

type ToolItem = Extract<Item, { kind: "tool" }>
type Session = {
  sink?: Sink
  replay?: Item[]
  tools: Map<string, ToolItem>
  streaming?: { kind: string; id: string }
  count: number
  permission: Permission
  context?: Context
}
type Command = { name: string; description: string }

const IDLE_EXIT_MS = 90_000
const RELIST_MS = 10 * 60_000
/** A CLI still writes to its own records while it quits. */
const LEAVING_MS = 3000

const contentText = (c: any): string =>
  c?.type === "text" ? c.text : c?.type === "content" ? contentText(c.content) : c?.type === "diff" ? `${c.path}\n${c.newText}` : c?.type ? `[${c.type}]` : ""

const fresh = (permission: Permission = "ask"): Session => ({ tools: new Map(), count: 0, permission })
const settled = (i: Item): Item => (i.kind === "tool" && i.status === "running" ? { ...i, status: "ok" } : i)

export function createAcpAgent(spec: AcpSpec, patience = 60_000): Agent {
  const sessions = new Map<string, Session>()
  const permissions = (["ask", "auto", "full"] as const).filter((p) => p !== "auto" || spec.modes.auto)
  let commands: Command[] = []
  let connection: Promise<Rpc> | undefined
  let current: Rpc | undefined
  let idle: Timer | undefined
  let calls = 0
  let usedAt = 0
  let listedAt = 0

  /** These CLIs take hundreds of megabytes each, so one stays only while a conversation needs it. */
  async function use<T>(work: (rpc: Rpc) => Promise<T>, byUser = true): Promise<T> {
    calls++
    if (byUser) usedAt = Date.now()
    try {
      const working = connect().then(work)
      return await (byUser ? working : within(patience, working))
    } finally {
      calls--
      if (byUser) usedAt = Date.now()
      settle()
    }
  }

  function settle() {
    clearTimeout(idle)
    if (calls || !connection || [...sessions.values()].some((s) => s.sink)) return
    idle = setTimeout(() => {
      const leaving = current
      connection = current = undefined
      listedAt = Date.now() + LEAVING_MS
      leaving?.kill()
    }, Math.max(1000, usedAt + IDLE_EXIT_MS - Date.now()))
  }

  function connect(): Promise<Rpc> {
    clearTimeout(idle)
    if (connection) return connection
    const opening = (async () => {
      const [program, ...args] = spec.command
      const path = Bun.which(program!)
      if (!path) throw new Error(`这台电脑上没有 ${spec.name}`)
      const rpc = new Rpc([path, ...args], { notify, request, exit: () => connection === opening && exit() }, homedir())
      current = rpc
      try {
        await within(patience, rpc.call("initialize", { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "z3ode", version: "0.1.0" } }))
      } catch (error) {
        rpc.kill()
        throw error
      }
      return rpc
    })()
    connection = opening
    opening.catch(() => {
      if (connection === opening) connection = undefined
    })
    return opening
  }

  function explain(error: Error): never {
    if (/authentication/i.test(error.message)) throw new Error(`${spec.name} 的登录失效了，在它自己的命令行里重新登录一次就能用。`)
    throw error
  }

  function exit() {
    connection = undefined
    clearTimeout(idle)
    for (const { sink } of sessions.values()) sink?.closed(`${spec.name} 退出了，再发一条会重新连接。`)
    sessions.clear()
  }

  function stream(session: Session, sessionId: string, kind: "text" | "thinking" | "user", text: string) {
    if (session.streaming?.kind !== kind) {
      session.streaming = { kind, id: `${sessionId}:${Date.now()}:${session.count++}` }
      const item: Item = { id: session.streaming.id, kind, text: "" }
      if (session.replay) session.replay.push(item)
      else session.sink?.item(item)
    }
    if (!session.replay) return session.sink?.delta(session.streaming.id, text)
    const last = session.replay.at(-1)
    if (last && "text" in last) last.text += text
  }

  function tool(session: Session, u: any) {
    session.streaming = undefined
    const before = session.tools.get(u.toolCallId)
    const output = u.content?.map(contentText).join("\n") || pretty(u.rawOutput)
    const raw = u.rawInput
    const item: ToolItem = {
      id: u.toolCallId,
      kind: "tool",
      name: before?.name ?? u.kind ?? "tool",
      title: u.title ?? before?.title ?? "",
      input: raw ? clip(raw.command ?? raw.CommandLine ?? pretty(raw)) : (before?.input ?? ""),
      output: output ? clip(output) : (before?.output ?? ""),
      status: u.status === "completed" ? "ok" : u.status === "failed" ? "error" : (before?.status ?? "running"),
    }
    session.tools.set(item.id, item)
    if (!session.replay) return session.sink?.item(item)
    const index = session.replay.findIndex((i) => i.id === item.id)
    if (index < 0) session.replay.push(item)
    else session.replay[index] = item
  }

  function notify(method: string, p: any) {
    if (method !== "session/update") return
    const u = p.update
    if (u.sessionUpdate === "available_commands_update") {
      commands = u.availableCommands.map((c: Command) => ({ name: c.name, description: c.description }))
      return
    }
    const session = sessions.get(p.sessionId)
    if (!session) return
    if (u.sessionUpdate === "usage_update") {
      session.context = { used: u.used, size: u.size || null }
      if (u.used) session.sink?.context(session.context)
      return
    }
    if (u.sessionUpdate === "plan") {
      const item: Item = { id: `plan:${p.sessionId}:${session.count}`, kind: "plan", steps: u.entries.map((e: any) => ({ text: e.content, status: planStatus(e.status) })) }
      return session.replay ? undefined : session.sink?.item(item)
    }
    if (u.sessionUpdate === "user_message_chunk") return session.replay && stream(session, p.sessionId, "user", contentText(u.content))
    if (u.sessionUpdate === "agent_message_chunk") return stream(session, p.sessionId, "text", contentText(u.content))
    if (u.sessionUpdate === "agent_thought_chunk") return stream(session, p.sessionId, "thinking", contentText(u.content))
    if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") return tool(session, u)
  }

  async function request(method: string, p: any): Promise<unknown> {
    const session = sessions.get(p?.sessionId)
    if (method !== "session/request_permission" || !session?.sink) throw new Error(`${method} is not supported by this client`)
    const allow = p.options.find((o: any) => o.kind === "allow_once") ?? p.options.find((o: any) => o.kind === "allow_always")
    if (session.permission === "full" && allow) return { outcome: { outcome: "selected", optionId: allow.optionId } }
    const labels: Record<string, string> = { allow_once: "允许", allow_always: "以后都允许", reject_once: "拒绝", reject_always: "以后都拒绝" }
    const raw = p.toolCall.rawInput
    const answer = await session.sink.ask({
      id: p.toolCall.toolCallId,
      kind: "approval",
      title: p.toolCall.title ?? "",
      detail: raw?.command ?? raw?.CommandLine ?? pretty(raw),
      options: p.options.map((o: any) => ({ id: o.optionId, label: labels[o.kind] ?? o.name, tone: o.kind.startsWith("allow") ? "allow" : "deny" })),
    })
    return { outcome: "option" in answer && answer.option !== "deny" ? { outcome: "selected", optionId: answer.option } : { outcome: "cancelled" } }
  }

  const optionOf = (options: any[] | undefined, category: string) => options?.find((o) => o.category === category)

  async function configure(rpc: Rpc, sessionId: string, options: any[] | undefined, config: RunConfig): Promise<any[] | undefined> {
    let current = options
    const set = async (category: string, value: string | undefined) => {
      const option = optionOf(current, category)
      if (!option || !value || option.currentValue === value || !flat(option).some((o) => o.value === value)) return
      const result = await rpc.call("session/set_config_option", { sessionId, configId: option.id, value })
      current = result.configOptions ?? current
    }
    await set("model", config.model)
    await set("thought_level", config.effort)
    await set("mode", spec.modes[config.permission] ?? spec.modes.ask)
    return current
  }

  async function replay(rpc: Rpc, id: string, cwd: string) {
    const session: Session & { replay: Item[] } = { ...fresh(), replay: [] }
    sessions.set(id, session)
    const { configOptions } = (await rpc.call("session/load", { sessionId: id, cwd, mcpServers: [] }).finally(() => sessions.delete(id))) ?? {}
    return { items: session.replay.map(settled), context: session.context?.used ? session.context : undefined, configOptions }
  }

  return {
    async worthListing() {
      if (connection) return true
      return Date.now() - listedAt > RELIST_MS && spec.records.some((path) => changedAt(`${homedir()}/${path}`) > listedAt)
    },
    info: () => use(async (rpc) => {
      const { sessionId, configOptions } = await rpc.call("session/new", { cwd: tmpdir(), mcpServers: [] })
      for (let waited = 0; !commands.length && waited < 1500; waited += 100) await Bun.sleep(100)
      await Promise.race([rpc.call("session/close", { sessionId }).catch(() => {}), Bun.sleep(1000)])
      const model = optionOf(configOptions, "model")
      const thought = optionOf(configOptions, "thought_level")
      const efforts = thought ? flat(thought).map((o) => o.value) : []
      const effort = thought?.currentValue ?? ""
      return {
        id: spec.id,
        name: spec.name,
        models: flat(model).map((o) => ({ id: o.value, name: o.name, efforts, defaultEffort: effort })),
        permissions,
        defaults: { model: model.currentValue, effort, permission: spec.permission },
        commands,
        canRename: false,
        canArchive: false,
      }
    }, false),
    list() {
      listedAt = Date.now()
      return use(async (rpc) => {
        const { sessions: stored } = await rpc.call("session/list", {})
        return stored.slice(0, 60).map((s: any) => ({ id: s.sessionId, title: s.title ?? "", cwd: s.cwd, updatedAt: Date.parse(s.updatedAt) || 0 }))
      }, false)
    },
    load: (s) => use((rpc) => replay(rpc, s.id, s.cwd)),
    open: (cwd, config, sink, resume) => use(async (rpc) => {
      const started = resume ? { sessionId: resume, configOptions: (await replay(rpc, resume, cwd)).configOptions } : await rpc.call("session/new", { cwd, mcpServers: [] }).catch(explain)
      const id: string = started.sessionId
      const session: Session = { ...fresh(config.permission), sink }
      sessions.set(id, session)
      let options = await configure(rpc, id, started.configOptions, config)
      let turn: Promise<void> = Promise.resolve()

      const run = async (text: string, images: { mediaType: string; data: string }[], next: RunConfig) => {
        sink.turnStarted()
        try {
          options = await configure(rpc, id, options, next)
          session.permission = next.permission
          session.streaming = undefined
          const before = session.count + session.tools.size
          const { stopReason } = await rpc.call("session/prompt", {
            sessionId: id,
            prompt: [...images.map((i) => ({ type: "image", mimeType: i.mediaType, data: i.data })), ...(text ? [{ type: "text", text }] : [])],
          })
          const silent = stopReason === "end_turn" && session.count + session.tools.size === before
          sink.turnEnded(silent ? `${spec.name} 没有给出任何回答，先在它自己的命令行里确认登录还有效。` : undefined)
        } catch (error) {
          sink.turnEnded(errorText(error))
        }
      }
      return {
        id,
        // ACP takes one prompt at a time, so a message sent during a turn waits for it.
        async send(text, images, next) {
          turn = turn.then(() => run(text, images, next))
        },
        async stop() {
          rpc.notify("session/cancel", { sessionId: id })
        },
        close() {
          sessions.delete(id)
          settle()
        },
      }
    }),
  }
}

function changedAt(path: string): number {
  const stat = statSync(path, { throwIfNoEntry: false })
  if (!stat?.isDirectory()) return stat?.mtimeMs ?? 0
  return Math.max(stat.mtimeMs, ...readdirSync(path).map((name) => statSync(`${path}/${name}`, { throwIfNoEntry: false })?.mtimeMs ?? 0))
}

/** Select options may come in named groups. */
const flat = (option: any): { value: string; name: string }[] => option?.options.flatMap((o: any) => o.options ?? [o]) ?? []
