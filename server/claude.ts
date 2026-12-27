import {
  archiveSession,
  getSessionMessages,
  listSessions,
  query,
  renameSession,
  type Options,
  type PermissionMode,
  type PermissionResult,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk"
import { randomUUID } from "node:crypto"
import { homedir } from "node:os"
import type { AgentInfo, Item, Model, Permission, PlanStep, RunConfig } from "../shared/protocol"
import { type Agent, clip, dataUrl, errorText, type Live, planStatus, pretty, type Role, type Sink, type Stored } from "./agent"
import { unwrapped } from "./pasted"

const HOME = process.env.CLAUDE_CONFIG_DIR ?? `${homedir()}/.claude`
const EXECUTABLE = Bun.which("claude") ?? `${homedir()}/.local/bin/claude`

const MODES: Record<Permission, PermissionMode> = { ask: "default", auto: "auto", full: "bypassPermissions" }

const base = (cwd: string): Options => ({
  cwd,
  pathToClaudeCodeExecutable: EXECUTABLE,
  settingSources: ["user", "project", "local"],
  systemPrompt: { type: "preset", preset: "claude_code" },
})

type Block = Record<string, any>
const blocks = (content: unknown): Block[] =>
  typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : []

const toolTitle = (input: Record<string, any>) =>
  String(
    input.description ?? input.file_path ?? input.command ?? input.pattern ?? input.query ?? input.url ?? input.skill ?? input.prompt ?? "",
  ).split("\n")[0]!

const toolInput = (input: Record<string, any>) => (typeof input.command === "string" ? input.command : pretty(input))

const resultText = (content: unknown) =>
  blocks(content)
    .map((b) => (b.type === "text" ? b.text : b.type === "image" ? "[图片]" : pretty(b)))
    .join("\n")

const PLAN_TOOLS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate"])

const INJECTED = /^\s*<(system-reminder|local-command|command-|task-notification|bash-|user-prompt-submit-hook|side-sessions-event|ci-monitor-event)/
const visible = (text: string) =>
  INJECTED.test(text) || text.startsWith("[Request interrupted")
    ? ""
    : text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim()

class Transcript {
  private plan = new Map<string, PlanStep>()
  private plans = 0
  readonly tools = new Map<string, Extract<Item, { kind: "tool" }>>()

  assistant(id: string, content: unknown): Item[] {
    return blocks(content).flatMap((b, i): Item[] => {
      const key = `${id}:${i}`
      if (b.type === "text" && b.text.trim()) return [{ id: key, kind: "text", text: b.text }]
      if (b.type === "thinking" && b.thinking.trim()) return [{ id: key, kind: "thinking", text: b.thinking }]
      if (b.type === "tool_use" || b.type === "server_tool_use") {
        const input = b.input ?? {}
        const item = { id: b.id, kind: "tool" as const, name: b.name, title: toolTitle(input), input: clip(toolInput(input)), output: "", status: "running" as const }
        this.tools.set(b.id, item)
        if (b.name === "TodoWrite" && Array.isArray(input.todos)) {
          this.plan = new Map(input.todos.map((t: any, n: number) => [String(n), { text: t.content, status: planStatus(t.status) }]))
          return [this.planItem()]
        }
        if (b.name === "TaskUpdate") {
          const step = this.plan.get(String(input.taskId))
          if (!step || !input.status) return []
          if (input.status === "deleted") this.plan.delete(String(input.taskId))
          else this.plan.set(String(input.taskId), { ...step, status: planStatus(input.status) })
          return [this.planItem()]
        }
        return b.name === "TaskCreate" ? [] : [item]
      }
      return []
    })
  }

  private planItem = (): Item => ({ id: `plan:${this.plans}`, kind: "plan", steps: [...this.plan.values()] })

  results(content: unknown): Item[] {
    return blocks(content).flatMap((b): Item[] => {
      const tool = b.type === "tool_result" ? this.tools.get(b.tool_use_id) : undefined
      if (!tool) return []
      const next = { ...tool, output: clip(resultText(b.content)), status: b.is_error ? ("error" as const) : ("ok" as const) }
      this.tools.set(tool.id, next)
      if (tool.name === "TaskCreate") {
        const id = /#(\d+)/.exec(next.output)?.[1]
        if (!id) return []
        if ([...this.plan.values()].every((s) => s.status === "done")) {
          this.plan.clear()
          this.plans++
        }
        const { subject } = JSON.parse(tool.input) as { subject: string }
        this.plan.set(id, { text: subject, status: "pending" })
        return [this.planItem()]
      }
      return PLAN_TOOLS.has(tool.name) ? [] : [next]
    })
  }
}

type Usage = { input_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null; output_tokens?: number | null }
const tokens = (u: Usage) => (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0)

function history(messages: Awaited<ReturnType<typeof getSessionMessages>>) {
  let used = 0
  let model = ""
  const transcript = new Transcript()
  const items = new Map<string, Item>()
  for (const m of messages) {
    if (m.parent_tool_use_id) continue
    const message = m.message as { content?: unknown; usage?: Usage; model?: string }
    if (m.type === "assistant" && message.model?.startsWith("claude-")) model = message.model
    if (m.type === "assistant" && message.usage) used = tokens(message.usage) || used
    if (m.type === "assistant") for (const item of transcript.assistant(m.uuid, message.content)) items.set(item.id, item)
    if (m.type !== "user") continue
    for (const item of transcript.results(message.content)) items.set(item.id, item)
    const parts = blocks(message.content)
    const text = parts.filter((b) => b.type === "text").map((b) => visible(b.text)).filter(Boolean).join("\n\n")
    const images = parts
      .filter((b) => b.type === "image" && b.source?.type === "base64")
      .map((b) => dataUrl({ mediaType: b.source.media_type, data: b.source.data }))
    if (text || images.length) items.set(m.uuid, { id: m.uuid, kind: "user", text: unwrapped(text), images })
  }
  return {
    items: [...items.values()].map((i): Item => (i.kind === "tool" && i.status === "running" ? { ...i, status: "ok" } : i)),
    context: used ? { used, size: null } : undefined,
    used: model ? { model } : undefined,
  }
}

class Inbox implements AsyncIterable<SDKUserMessage> {
  private queue: SDKUserMessage[] = []
  private wake?: () => void
  private ended = false
  push(message: SDKUserMessage) {
    this.queue.push(message)
    this.wake?.()
  }
  end() {
    this.ended = true
    this.wake?.()
  }
  async *[Symbol.asyncIterator]() {
    while (true) {
      const next = this.queue.shift()
      if (next) yield next
      else if (this.ended) return
      else await new Promise<void>((resolve) => (this.wake = resolve))
    }
  }
}

const chiefOptions = ({ url, token }: Role): Options => ({
  settingSources: [],
  strictMcpConfig: true,
  systemPrompt: "你按用户消息里 herdr-board 的说明做事。",
  tools: ["WebSearch", "WebFetch"],
  allowedTools: ["WebSearch", "WebFetch", "mcp__chief"],
  mcpServers: { chief: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } },
})

async function open(cwd: string, config: RunConfig, sink: Sink, resume?: string, role?: Role): Promise<Live> {
  const id = resume ?? randomUUID()
  const inbox = new Inbox()
  const transcript = new Transcript()
  let current = config
  let stopping = false
  let closing = false

  const q = query({
    prompt: inbox,
    options: {
      ...base(cwd),
      ...(role ? chiefOptions(role) : {}),
      ...(resume ? { resume } : { sessionId: id }),
      model: config.model,
      effort: config.effort as Options["effort"],
      permissionMode: MODES[config.permission],
      allowDangerouslySkipPermissions: true,
      includePartialMessages: true,
      canUseTool: async (name, input, options): Promise<PermissionResult> => {
        if (name === "AskUserQuestion") {
          const questions = (input.questions as any[]).map((x) => ({
            id: x.question as string,
            text: x.question as string,
            options: x.options ?? [],
            multiple: Boolean(x.multiSelect),
          }))
          const answer = await sink.ask({ id: options.toolUseID, kind: "question", questions })
          if (!("answers" in answer)) return { behavior: "deny", message: "The user dismissed the question." }
          const answers = Object.fromEntries(Object.entries(answer.answers).map(([k, v]) => [k, v.join(", ")]))
          return { behavior: "allow", updatedInput: { ...input, answers } }
        }
        const choices = [
          { id: "allow", label: "允许", tone: "allow" as const },
          ...(options.suggestions?.length ? [{ id: "always", label: "以后都允许", tone: "allow" as const }] : []),
          { id: "deny", label: "拒绝", tone: "deny" as const },
        ]
        const answer = await sink.ask({ id: options.toolUseID, kind: "approval", title: name, detail: toolInput(input), options: choices })
        const choice = "option" in answer ? answer.option : "deny"
        if (choice === "deny") return { behavior: "deny", message: "The user declined this action." }
        return { behavior: "allow", updatedInput: input, ...(choice === "always" ? { updatedPermissions: options.suggestions } : {}) }
      },
    },
  })

  void (async () => {
    let streaming = ""
    try {
      for await (const m of q) {
        if ("parent_tool_use_id" in m && m.parent_tool_use_id) continue
        if (m.type === "stream_event") {
          const e = m.event
          if (e.type === "message_start") {
            streaming = e.message.id
            sink.turnStarted()
          } else if (e.type === "content_block_delta") {
            const key = `${streaming}:${e.index}`
            if (e.delta.type === "text_delta") sink.delta(key, e.delta.text)
            else if (e.delta.type === "thinking_delta") sink.delta(key, e.delta.thinking)
          } else if (e.type === "content_block_start") {
            const key = `${streaming}:${e.index}`
            if (e.content_block.type === "text") sink.item({ id: key, kind: "text", text: "" })
            else if (e.content_block.type === "thinking") sink.item({ id: key, kind: "thinking", text: "" })
          }
        } else if (m.type === "assistant") {
          // Text and thinking already arrived as deltas under the stream's own ids.
          const used = tokens(m.message.usage)
          if (used) sink.context({ used, size: null })
          for (const item of transcript.assistant(m.message.id, m.message.content)) if (item.kind === "tool" || item.kind === "plan") sink.item(item)
        } else if (m.type === "user") {
          for (const item of transcript.results(m.message.content)) sink.item(item)
        } else if (m.type === "system" && m.subtype === "background_tasks_changed") {
          sink.background(m.tasks.filter((t) => !t.ambient).length)
        } else if (m.type === "result") {
          const failed = m.subtype !== "success" || m.is_error
          sink.turnEnded(failed && !stopping ? ("result" in m ? m.result : m.errors.join("\n")) || m.subtype : undefined)
          stopping = false
          void q
            .getContextUsage()
            .then((c) => sink.context({ used: c.totalTokens, size: c.maxTokens }))
            .catch(() => {})
        }
      }
      if (!closing) sink.closed()
    } catch (error) {
      if (!closing) sink.closed(errorText(error))
    }
  })()

  return {
    id,
    async send(text, images, next) {
      if (next.model !== current.model) await q.setModel(next.model)
      if (next.effort !== current.effort) await q.applyFlagSettings({ effortLevel: next.effort } as Parameters<typeof q.applyFlagSettings>[0])
      if (next.permission !== current.permission) await q.setPermissionMode(MODES[next.permission])
      current = next
      inbox.push({
        type: "user",
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [
            ...images.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mediaType as "image/png", data: i.data } })),
            ...(text ? [{ type: "text" as const, text }] : []),
          ],
        },
      })
    },
    async stop() {
      stopping = true
      await q.interrupt()
    },
    close() {
      closing = true
      inbox.end()
      q.close()
    },
  }
}

async function info(): Promise<AgentInfo> {
  const settings = await Bun.file(`${HOME}/settings.json`).json().catch(() => ({}))
  const inbox = new Inbox()
  const q = query({ prompt: inbox, options: base(homedir()) })
  const [supported, commands] = await Promise.all([q.supportedModels(), q.supportedCommands()]).finally(() => {
    inbox.end()
    q.close()
  })
  const models = new Map<string, Model>()
  const add = (id: string, name: string, efforts: string[]) => {
    if (!models.has(id)) models.set(id, { id, name, efforts, defaultEffort: "high" })
  }
  const configured: string | undefined = settings.model
  if (configured && !supported.some((m) => m.value === configured || m.resolvedModel === configured))
    add(configured, prettyModel(configured), ["low", "medium", "high", "xhigh", "max"])
  for (const m of supported) if (m.value !== "default") add(m.resolvedModel ?? m.value, m.displayName, m.supportedEffortLevels ?? [])
  const fallback = supported.find((m) => m.value === "default")?.resolvedModel
  const mode = settings.permissions?.defaultMode
  return {
    id: "claude",
    name: "Claude Code",
    models: [...models.values()],
    permissions: ["ask", "auto", "full"],
    defaults: {
      model: supported.find((m) => m.value === configured)?.resolvedModel ?? configured ?? fallback ?? [...models.keys()][0]!,
      effort: settings.effortLevel ?? "high",
      permission: mode === "bypassPermissions" ? "full" : mode === "auto" ? "auto" : "ask",
    },
    commands: commands.map((c) => ({ name: c.name, description: c.description })),
    canRename: true,
    canArchive: true,
  }
}

const prettyModel = (id: string) => {
  const [, family, ...version] = id.split("-")
  return family ? `${family[0]!.toUpperCase()}${family.slice(1)} ${version.join(".")}` : id
}

export const claude: Agent = {
  info,
  open,
  async list(): Promise<Stored[]> {
    const sessions = await listSessions({ limit: 200 })
    return sessions
      .filter((s) => !(s as { archived?: boolean }).archived)
      .map((s) => ({ id: s.sessionId, title: s.customTitle ?? s.summary, cwd: s.cwd ?? homedir(), updatedAt: s.lastModified }))
  },
  async record(s) {
    for await (const path of new Bun.Glob(`*/${s.id}.jsonl`).scan({ cwd: `${HOME}/projects`, absolute: true })) return path
    return null
  },
  load: async (s) => history(await getSessionMessages(s.id, { dir: s.cwd })),
  rename: (s, title) => renameSession(s.id, title, { dir: s.cwd }),
  archive: async (s) => void (await archiveSession(s.id, { dir: s.cwd })),
}
