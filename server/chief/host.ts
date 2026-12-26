import type { AgentId, RunConfig } from "../../shared/protocol"
import { herdr } from "../herdr"

type Flags = (c: RunConfig) => string[]
const effort = (flag: string, c: RunConfig) => (c.effort ? [flag, c.effort] : [])

/** The command lines that take a model at launch. The others run inside this app. */
const FLAGS: Partial<Record<AgentId, Flags>> = {
  claude: (c) => ["--model", c.model, ...effort("--effort", c), "--permission-mode", { ask: "default", auto: "auto", full: "bypassPermissions" }[c.permission]],
  codex: (c) => [
    "-m", c.model,
    ...(c.effort ? ["-c", `model_reasoning_effort="${c.effort}"`] : []),
    ...(c.permission === "full" ? ["--dangerously-bypass-approvals-and-sandbox"] : ["-a", "on-request", "-s", "workspace-write"]),
  ],
  agy: (c) => ["--model", c.model, ...effort("--effort", c), ...{ ask: [], auto: ["--mode", "auto"], full: ["--dangerously-skip-permissions"] }[c.permission]],
  grok: (c) => ["-m", c.model, ...effort("--reasoning-effort", c), ...(c.permission === "full" ? ["--always-approve"] : [])],
}

export const canHost = (agent: AgentId) => agent in FLAGS

const START_MS = 60_000

type Place = { title: string; project: string; cwd: string }

async function openTab(p: Place): Promise<string> {
  const { workspaces } = await herdr("workspace", "list")
  const existing = workspaces.find((w: any) => w.label === p.project)
  if (existing) {
    const made = await herdr("tab", "create", "--workspace", existing.workspace_id, "--cwd", p.cwd, "--label", p.title, "--no-focus")
    return made.root_pane.pane_id
  }
  const made = await herdr("workspace", "create", "--cwd", p.cwd, "--label", p.project, "--no-focus")
  await herdr("tab", "rename", made.tab.tab_id, p.title)
  return made.root_pane.pane_id
}

let opening: Promise<unknown> = Promise.resolve()

/** Opens a tab in the project's Herdr workspace and starts the agent there. Returns its pane. */
export async function host(p: Place & { name: string; agent: AgentId; config: RunConfig }): Promise<string> {
  // One at a time, or two tasks for a new project would each make a workspace for it.
  const opened = opening.then(() => openTab(p))
  opening = opened.catch(() => {})
  const pane = await opened
  // A question at startup, such as whether to trust the folder, is the user's to answer.
  await herdr("agent", "start", p.name, "--kind", p.agent, "--pane", pane, "--timeout", String(START_MS), "--", ...FLAGS[p.agent]!(p.config)).catch((error: Error) => {
    if (!error.message.includes("agent_not_ready")) throw error
  })
  return pane
}
