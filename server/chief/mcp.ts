import { errorText } from "../agent"

export type Tool = { name: string; description: string; inputSchema: Record<string, unknown>; run(input: any): Promise<string> }

const text = (type: string, description: string) => ({ type, description })
const NUMBERS = { type: "array", items: { type: "integer" }, description: "用户消息的编号。不填就是最新一条" }

const JOBS = {
  type: "object",
  required: ["tasks"],
  properties: {
    messages: NUMBERS,
    tasks: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["title", "project", "agent", "model", "why"],
        properties: {
          title: text("string", "十来个字的任务名"),
          project: text("string", "项目名或路径，从「项目」里选"),
          agent: text("string", "claude、codex、agy、grok、kimi、opencode、devin"),
          model: text("string", "模型 id，从人手表里选"),
          effort: text("string", "这个模型支持的 effort"),
          part: text("string", "原话里属于这件事的那一段，逐字照抄。整条都属于它就不填"),
          why: text("string", "一句话说明为什么推荐它"),
        },
      },
    },
  },
}
const TASK = text("string", "任务编号，比如 T3")

export const SCHEMAS = {
  propose: { description: "向用户推荐派谁干。用户会看到卡片，可以换人，点了才派出去。", inputSchema: JOBS },
  dispatch: { description: "直接派活，只在当项目经理时能用。", inputSchema: { ...JOBS, properties: { ...JOBS.properties, note: text("string", "你自己的安排，会标明不是用户原话") } } },
  tell: {
    description: "把用户的原话送给一个已有的任务。",
    inputSchema: { type: "object", required: ["task"], properties: { task: TASK, messages: NUMBERS, note: text("string", "只在当项目经理时能用：你自己的安排") } },
  },
  tasks: { description: "所有任务现在的状态。", inputSchema: { type: "object", properties: {} } },
  read: { description: "读一个任务最近说的话。", inputSchema: { type: "object", required: ["task"], properties: { task: TASK } } },
  devices: { description: "各台设备正在跑什么、在排什么。", inputSchema: { type: "object", properties: {} } },
  arrange: {
    description: "把任务归到主页面的一个标签页里并排显示。",
    inputSchema: { type: "object", required: ["tab", "tasks"], properties: { tab: text("string", "标签页的名字"), tasks: { type: "array", items: TASK } } },
  },
} as const

/** Just enough of MCP's streamable HTTP transport for tools that answer at once. */
export async function serveMcp(request: Request, token: string, tools: Tool[]): Promise<Response> {
  // Browsers always send an origin, and none of them has business here.
  if (request.headers.get("authorization") !== `Bearer ${token}` || request.headers.has("origin")) return new Response("Forbidden", { status: 403 })
  if (request.method !== "POST") return new Response(null, { status: 405 })
  const { id, method, params } = (await request.json()) as { id?: number | string; method: string; params?: any }
  if (id === undefined) return new Response(null, { status: 202 })
  const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result })
  if (method === "initialize")
    return reply({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "chief", version: "1.0.0" } })
  if (method === "ping") return reply({})
  if (method === "tools/list") return reply({ tools: tools.map(({ run: _, ...tool }) => tool) })
  if (method === "tools/call") {
    const tool = tools.find((t) => t.name === params.name)
    try {
      if (!tool) throw new Error(`没有 ${params.name} 这个工具`)
      return reply({ content: [{ type: "text", text: await tool.run(params.arguments ?? {}) }] })
    } catch (error) {
      return reply({ content: [{ type: "text", text: errorText(error) }], isError: true })
    }
  }
  return Response.json({ jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown method ${method}` } })
}
