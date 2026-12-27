import type { Item, Permission, RunConfig } from "../shared/protocol"
import { type Agent, clip, dataUrl, planStatus, pretty, type Role, type Sink } from "./agent"
import { Rpc } from "./rpc"

const POLICY: Record<Permission, { approvalPolicy: string; sandbox: string; sandboxPolicy: object }> = {
  ask: { approvalPolicy: "untrusted", sandbox: "workspace-write", sandboxPolicy: workspace() },
  auto: { approvalPolicy: "on-request", sandbox: "workspace-write", sandboxPolicy: workspace() },
  full: { approvalPolicy: "never", sandbox: "danger-full-access", sandboxPolicy: { type: "dangerFullAccess" } },
}
function workspace() {
  return { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }
}

type Thread = { sink: Sink; turn?: string }
const threads = new Map<string, Thread>()
let connection: Promise<Rpc> | undefined

function connect(): Promise<Rpc> {
  connection ??= (async () => {
    const rpc = new Rpc([Bun.which("codex") ?? "codex", "app-server"], {
      notify,
      request,
      exit() {
        connection = undefined
        for (const { sink } of threads.values()) sink.closed("Codex 进程退出了，再发一条会重新连接。")
        threads.clear()
      },
    })
    await rpc.call("initialize", { clientInfo: { name: "z3ode", title: "z3ode", version: "0.1.0" }, capabilities: { experimentalApi: true } })
    rpc.notify("initialized")
    return rpc
  })()
  return connection
}

const status = (value: string) => (value === "inProgress" ? "running" : value === "completed" ? "ok" : "error")

function toItem(i: any): Item[] {
  switch (i.type) {
    case "userMessage": {
      const text = i.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim()
      const images = i.content.filter((c: any) => c.type === "image" && c.url?.startsWith("data:")).map((c: any) => c.url)
      return text || images.length ? [{ id: i.id, kind: "user", text, images }] : []
    }
    case "agentMessage":
      return [{ id: i.id, kind: "text", text: i.text }]
    case "plan":
      return [{ id: i.id, kind: "text", text: i.text }]
    case "reasoning": {
      const text = (i.summary.length ? i.summary : i.content).join("\n\n")
      return [{ id: i.id, kind: "thinking", text }]
    }
    case "commandExecution":
      return [{ id: i.id, kind: "tool", name: "Shell", title: i.command.split("\n")[0], input: clip(i.command), output: clip(i.aggregatedOutput ?? ""), status: status(i.status) }]
    case "fileChange":
      return [{
        id: i.id, kind: "tool", name: "Edit", title: i.changes.map((c: any) => c.path).join("、"),
        input: clip(i.changes.map((c: any) => `${c.path}\n${c.diff}`).join("\n\n")), output: "", status: status(i.status),
      }]
    case "mcpToolCall":
      return [{
        id: i.id, kind: "tool", name: i.tool, title: i.server, input: clip(pretty(i.arguments)),
        output: clip(i.error?.message ?? pretty(i.result?.content?.map((c: any) => c.text ?? "[内容]").join("\n"))), status: status(i.status),
      }]
    case "webSearch":
      return [{ id: i.id, kind: "tool", name: "WebSearch", title: i.query ?? "", input: i.query ?? "", output: "", status: "ok" }]
    case "contextCompaction":
      return [{ id: i.id, kind: "tool", name: "Compact", title: "整理了上下文", input: "", output: "", status: "ok" }]
    default:
      return []
  }
}

function notify(method: string, p: any) {
  const thread = p?.threadId ? threads.get(p.threadId) : undefined
  if (!thread) return
  const { sink } = thread
  switch (method) {
    case "turn/started":
      thread.turn = p.turn.id
      return sink.turnStarted()
    case "turn/completed":
      thread.turn = undefined
      return sink.turnEnded(p.turn.status === "failed" ? (p.turn.error?.message ?? "这一轮失败了") : undefined)
    case "turn/plan/updated":
      return sink.item({ id: `plan:${p.turnId}`, kind: "plan", steps: p.plan.map((s: any) => ({ text: s.step, status: planStatus(s.status) })) })
    case "thread/tokenUsage/updated":
      return sink.context({ used: p.tokenUsage.last.totalTokens, size: p.tokenUsage.modelContextWindow })
    case "item/started":
    case "item/completed":
      if (p.item.type !== "userMessage") for (const item of toItem(p.item)) sink.item(item)
      return
    case "item/agentMessage/delta":
    case "item/plan/delta":
    case "item/reasoning/summaryTextDelta":
      return sink.delta(p.itemId, p.delta)
    case "item/reasoning/summaryPartAdded":
      return p.summaryIndex > 0 ? sink.delta(p.itemId, "\n\n") : undefined
  }
}

async function request(method: string, p: any): Promise<unknown> {
  const sink = threads.get(p?.threadId)?.sink
  if (!sink) throw new Error("Unknown thread")
  if (method === "item/tool/requestUserInput") {
    const answer = await sink.ask({
      id: p.itemId,
      kind: "question",
      questions: p.questions.map((q: any) => ({ id: q.id, text: q.question, options: q.options ?? [], multiple: false })),
    })
    const answers = "answers" in answer ? answer.answers : {}
    return { answers: Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, { answers: v }])) }
  }
  if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
    const command = method.includes("command")
    const answer = await sink.ask({
      id: p.approvalId ?? p.itemId,
      kind: "approval",
      title: command ? "Shell" : "Edit",
      detail: [p.command, p.reason].filter(Boolean).join("\n\n"),
      options: [
        { id: "accept", label: "允许", tone: "allow" },
        { id: "acceptForSession", label: "这个会话都允许", tone: "allow" },
        { id: "decline", label: "拒绝", tone: "deny" },
      ],
    })
    return { decision: "option" in answer ? answer.option : "decline" }
  }
  throw new Error(`${method} is not supported by this client`)
}

const settings = (config: RunConfig) => ({ model: config.model, approvalPolicy: POLICY[config.permission].approvalPolicy })

const ITEMS_PER_CALL = 100
const RECENT = 300
const MOST = 3000

/** Newest first in the calls, oldest first in the answer. Long threads hold more than is worth reading at once. */
async function items(threadId: string, wanted: number) {
  const rpc = await connect()
  const found: any[] = []
  let cursor: string | null = null
  do {
    const page: any = await rpc.call("thread/items/list", { threadId, limit: ITEMS_PER_CALL, sortDirection: "desc", cursor })
    found.push(...page.data)
    cursor = page.nextCursor
  } while (cursor && found.length < wanted)
  return { items: found.reverse().map((e) => e.item), more: cursor !== null }
}

const RECORD_TAIL = 4 * 1024 * 1024

const recordOf = async (id: string): Promise<string | null> => (await (await connect()).call("thread/read", { threadId: id })).thread.path

/** The app server lists turns without their model, but the thread's record has it. */
async function lastUsed(id: string) {
  const record = Bun.file((await recordOf(id))!)
  const line = (await record.slice(Math.max(0, record.size - RECORD_TAIL)).text()).split("\n").findLast((l) => l.includes('"type":"turn_context"') && l.startsWith("{"))
  if (!line) return
  const { model, effort } = JSON.parse(line).payload
  return { model, effort } as { model: string; effort?: string }
}

/** Servers from the user's own configuration could act on their behalf, so the chief goes without them. */
const chiefConfig = ({ url, token }: Role, others: string[]) => ({
  mcp_servers: { ...Object.fromEntries(others.map((name) => [name, { enabled: false }])), chief: { url, http_headers: { Authorization: `Bearer ${token}` }, default_tools_approval_mode: "approve" } },
})

export const codex: Agent = {
  async info() {
    const rpc = await connect()
    const [{ data }, { config }] = await Promise.all([rpc.call("model/list"), rpc.call("config/read")])
    const models = data.filter((m: any) => !m.hidden).map((m: any) => ({
      id: m.id,
      name: m.displayName,
      efforts: m.supportedReasoningEfforts.map((e: any) => e.reasoningEffort),
      defaultEffort: m.defaultReasoningEffort,
    }))
    const model = config.model ?? data.find((m: any) => m.isDefault)?.id ?? models[0].id
    return {
      id: "codex",
      name: "Codex",
      models,
      permissions: ["ask", "auto", "full"],
      defaults: {
        model,
        effort: config.model_reasoning_effort ?? models.find((m: any) => m.id === model)?.defaultEffort ?? "medium",
        permission: config.approval_policy === "never" && config.sandbox_mode === "danger-full-access" ? "full" : "auto",
      },
      commands: [],
      canRename: true,
      canArchive: true,
    }
  },
  async list() {
    const { data } = await (await connect()).call("thread/list", { limit: 100 })
    return data.map((t: any) => ({ id: t.id, title: t.name ?? t.preview.split("\n")[0], cwd: t.cwd, updatedAt: (t.recencyAt ?? t.updatedAt) * 1000 }))
  },
  record: (s) => recordOf(s.id),
  async load(session, all) {
    const [found, used] = await Promise.all([items(session.id, all ? MOST : RECENT), lastUsed(session.id).catch(() => undefined)])
    return { used, more: found.more && !all, items: found.items.flatMap(toItem).filter((i) => i.kind !== "thinking" || i.text) }
  },
  async open(cwd, config, sink, resume, role) {
    const rpc = await connect()
    const others = role ? Object.keys((await rpc.call("config/read")).config.mcp_servers ?? {}) : []
    const params = role
      ? { model: config.model, approvalPolicy: "never", cwd, sandbox: "read-only", config: chiefConfig(role, others) }
      : { ...settings(config), cwd, sandbox: POLICY[config.permission].sandbox }
    const { thread } = resume
      ? await rpc.call("thread/resume", { ...params, threadId: resume, excludeTurns: true })
      : await rpc.call("thread/start", params)
    const state: Thread = { sink }
    threads.set(thread.id, state)
    return {
      id: thread.id,
      async send(text, images, next) {
        await (await connect()).call("turn/start", {
          ...(role ? { model: next.model } : { ...settings(next), sandboxPolicy: POLICY[next.permission].sandboxPolicy }),
          threadId: thread.id,
          effort: next.effort,
          input: [...(text ? [{ type: "text", text, text_elements: [] }] : []), ...images.map((i) => ({ type: "image", url: dataUrl(i) }))],
        })
      },
      async stop() {
        if (state.turn) await rpc.call("turn/interrupt", { threadId: thread.id, turnId: state.turn })
      },
      close() {
        threads.delete(thread.id)
        void rpc.call("thread/unsubscribe", { threadId: thread.id }).catch(() => {})
      },
    }
  },
  rename: async (s, title) => void (await (await connect()).call("thread/name/set", { threadId: s.id, name: title })),
  archive: async (s) => void (await (await connect()).call("thread/archive", { threadId: s.id })),
}

