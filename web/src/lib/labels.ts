import type { AgentId, Permission, Tier } from "../../../shared/protocol"

export const TINT: Record<AgentId, string> = {
  claude: "var(--claude)",
  codex: "var(--codex)",
  agy: "var(--agy)",
  grok: "var(--grok)",
  kimi: "var(--kimi)",
  opencode: "var(--opencode)",
  devin: "var(--devin)",
}

const EFFORT: Record<string, string> = { low: "低", medium: "中", high: "高", xhigh: "很高", max: "最高", ultra: "极限", persistent: "持续" }
export const effortLabel = (id: string) => EFFORT[id] ?? id

export const TIER: Record<Tier, string> = { cheap: "便宜", middle: "中档", top: "高档" }

export const PERMISSION: Record<Permission, string> = { ask: "每次问我", auto: "自动判断", full: "全部放行" }

export const folderName = (path: string) => {
  const name = path.replace(/\/+$/, "").split("/").pop() ?? path
  return /^\/Users\/[^/]+\/?$/.test(path) ? "主目录" : name || path
}

export const isTemporary = (path: string) => /\/tmp\/|\/var\/folders\//.test(path)

export function ago(at: number, now = Date.now()) {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return "刚刚"
  if (minutes < 60) return `${minutes} 分钟`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} 小时`
  if (minutes < 60 * 24 * 30) return `${Math.floor(minutes / 60 / 24)} 天`
  return new Date(at).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })
}

export function elapsed(ms: number) {
  const s = Math.floor(ms / 1000)
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`
}
