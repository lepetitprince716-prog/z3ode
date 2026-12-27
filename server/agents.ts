import type { AgentId } from "../shared/protocol"
import { createAcpAgent } from "./acp"
import type { Agent } from "./agent"
import { claude } from "./claude"
import { codex } from "./codex"

export const AGENTS: Record<AgentId, Agent> = {
  claude,
  codex,
  agy: createAcpAgent({ id: "agy", name: "Antigravity", command: ["agy", "acp"], modes: { ask: "default", auto: "auto" }, permission: "auto", records: [".gemini/antigravity-cli/conversations"] }),
  grok: createAcpAgent({ id: "grok", name: "Grok", command: ["grok", "agent", "stdio"], modes: {}, permission: "ask", records: [".grok/sessions"] }),
  kimi: createAcpAgent({ id: "kimi", name: "Kimi", command: ["kimi", "acp"], modes: { ask: "default", auto: "auto", full: "yolo" }, permission: "auto", records: [".kimi/sessions", ".kimi-code/sessions"] }),
  opencode: createAcpAgent({ id: "opencode", name: "OpenCode", command: ["opencode", "acp"], modes: {}, permission: "ask", records: [".local/share/opencode/opencode.db", ".local/share/opencode/opencode.db-wal"] }),
  devin: createAcpAgent({ id: "devin", name: "Devin", command: ["devin", "acp"], modes: { ask: "ask", auto: "smart", full: "bypass" }, permission: "auto", records: [".local/share/devin/cli"] }),
}
