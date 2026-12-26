import type { Item } from "./protocol"

export type Step = Extract<Item, { kind: "thinking" | "tool" }>

type Kind = { verb: string; unit: string }
const COMMAND = { verb: "运行", unit: "条命令" }
const READ = { verb: "读", unit: "个文件" }
const EDIT = { verb: "改", unit: "处" }
const SEARCH = { verb: "搜索", unit: "次" }
const WEB = { verb: "查网页", unit: "次" }
const AGENT = { verb: "派出", unit: "个助手" }
const KINDS: Record<string, Kind> = {
  Bash: COMMAND, Shell: COMMAND, execute: COMMAND, BashOutput: COMMAND,
  Read: READ, read: READ,
  Edit: EDIT, edit: EDIT, Write: EDIT, NotebookEdit: EDIT,
  Grep: SEARCH, Glob: SEARCH, search: SEARCH, ToolSearch: SEARCH,
  WebSearch: WEB, WebFetch: WEB, fetch: WEB,
  Agent: AGENT, Task: AGENT,
}

const CHIEF: Record<string, string> = {
  propose: "挑人手", dispatch: "派活", tell: "转告", tasks: "查任务", read: "看任务进展", devices: "看设备", arrange: "排标签页",
}

/** Codex wraps every command in a login shell. */
const unshelled = (text: string) => /^\/bin\/(?:ba|z)?sh -l?c (['"]?)([\s\S]+)\1$/.exec(text)?.[2] ?? text
const short = (text: string) => (/^\/\S+$/.test(text) ? text.split("/").slice(-2).join("/") : unshelled(text))
const chiefTool = (name: string) => CHIEF[/^(?:mcp__chief__|chief[.:_/]+)(\w+)$/.exec(name)?.[1] ?? ""]

export const describe = (s: Step): string =>
  s.kind === "thinking" ? "想" : chiefTool(s.name) ? chiefTool(s.name)! : KINDS[s.name] ? `${KINDS[s.name]!.verb} ${short(s.title)}`.trim() : `用 ${s.name} ${short(s.title)}`.trim()

export function summarize(steps: Step[]): string {
  const counts = new Map<string, { kind: Kind; count: number }>()
  for (const s of steps) {
    if (s.kind !== "tool") continue
    const kind = KINDS[s.name] ?? { verb: "用工具", unit: "次" }
    counts.set(kind.verb, { kind, count: (counts.get(kind.verb)?.count ?? 0) + 1 })
  }
  return [...counts.values()].map(({ kind, count }) => `${kind.verb} ${count} ${kind.unit}`).join("，") || "想了想"
}

/** What an agent is doing now, or the last thing it said. */
export function activity(items: Item[]): string {
  for (const i of items.toReversed()) {
    if (i.kind === "user") return ""
    if (i.kind === "tool" && chiefTool(i.name)) return describe(i)
    if (i.kind === "tool") return i.status === "running" ? describe(i) : `${describe(i)}，看结果`
    if (i.kind === "thinking") return "在想"
    if (i.kind === "text" && i.text.trim()) return i.text.trim().split("\n").at(-1)!.replace(/[#*`>|]/g, "").trim().slice(0, 120)
    if (i.kind === "error") return i.text.split("\n")[0]!.slice(0, 120)
  }
  return ""
}
