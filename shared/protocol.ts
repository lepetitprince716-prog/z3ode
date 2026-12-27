export const AGENT_IDS = ["claude", "codex", "agy", "grok", "kimi", "opencode", "devin"] as const
export type AgentId = (typeof AGENT_IDS)[number]
export type Permission = "ask" | "auto" | "full"
export type Status = "idle" | "running" | "waiting"

export type PlanStep = { text: string; status: "pending" | "running" | "done" }

export type Item =
  | { id: string; kind: "user"; text: string; images?: string[] }
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "thinking"; text: string }
  | { id: string; kind: "tool"; name: string; title: string; input: string; output: string; status: "running" | "ok" | "error" }
  | { id: string; kind: "plan"; steps: PlanStep[] }
  /** What the app told the chief, not something the user said. */
  | { id: string; kind: "note"; text: string }
  | { id: string; kind: "error"; text: string }

export type Question = { id: string; text: string; options: { label: string; description?: string }[]; multiple: boolean }
export type Ask =
  | { id: string; kind: "approval"; title: string; detail: string; options: { id: string; label: string; tone: "allow" | "deny" }[] }
  | { id: string; kind: "question"; questions: Question[] }

export type Answer = { option: string } | { answers: Record<string, string[]> }

export type RunConfig = { model: string; effort: string; permission: Permission }

/** Tokens in the context window. `size` stays null until the CLI reports it. */
export type Context = { used: number; size: number | null }

export type SessionMeta = {
  key: string
  agent: AgentId
  id: string
  title: string
  cwd: string
  updatedAt: number
  status: Status
  host: "herdr" | "app" | null
  config?: RunConfig
  context?: Context
  /** What it is doing now, what it waits for, or the last thing it said. */
  activity?: string
  /** The chief's own conversation, which the session list leaves out. */
  chief?: true
}

export type Tier = "cheap" | "middle" | "top"
export type Model = { id: string; name: string; efforts: string[]; defaultEffort: string; tier?: Tier }
export type AgentInfo = {
  id: AgentId
  name: string
  models: Model[]
  permissions: Permission[]
  defaults: RunConfig
  commands: { name: string; description: string }[]
  canRename: boolean
  canArchive: boolean
  error?: string
}

/** The agents that can be held to their own tools. The others edit files without asking anyone. */
export const CHIEF_AGENTS: readonly AgentId[] = ["claude", "codex"]
export type ChiefMode = "secretary" | "forward" | "manager"
export type Persona = { id: string; name: string; style: string; own: boolean }
export type Worker = { agent: AgentId; config: RunConfig }
export type Job = { id: string; title: string; cwd: string; worker: Worker; why: string; part?: string }
export type Proposal = { id: string; messages?: number[]; jobs: Job[] }
export type Task = {
  id: string
  title: string
  cwd: string
  worker: Worker
  /** The session doing it, once the agent has opened one. */
  key: string | null
  pane: string | null
  createdAt: number
  /** A question the agent asks before it can take any work. */
  ask?: Ask
  problem?: string
}
export type Chief = {
  key: string | null
  mode: ChiefMode
  /** One choice for each way of working, because a relay needs a cheap model and a manager a strong one. */
  workers: { secretary: Worker; manager: Worker } | null
  persona: string
  personas: Persona[]
  proposals: Proposal[]
  tasks: Task[]
}
type Booking = { title: string; who: string; until: string | null }
export type Device = { name: string; state: "ok" | "asleep" | "down"; gpu: number | null; running: Booking[]; queued: Booking[] }

export type Image = { mediaType: string; data: string }

/** Agents whose own CLI can take dictation. Claude's does not know Chinese. */
export const DICTATING = ["claude", "agy", "grok"] as const
export type DictatingAgent = (typeof DICTATING)[number]
export type DictationEvent = { state: "starting" | "listening" | "finishing" | "done"; text: string } | { state: "failed"; text: string; error: string }

/** Items before the ones shown: how many, or "some" when nobody has counted them. */
export type Earlier = number | "some"

export type ServerEvent =
  | { t: "chief"; chief: Chief }
  /** Show these sessions side by side, in the named tab or the one in front. */
  | { t: "arrange"; tab: string | null; keys: string[] }
  | { t: "dictation"; event: DictationEvent }
  | { t: "agents"; agents: AgentInfo[] }
  | { t: "sessions"; sessions: SessionMeta[] }
  | { t: "session"; session: SessionMeta }
  | { t: "items"; key: string; items: Item[]; earlier: Earlier; asks: Ask[]; startedAt: number | null }
  | { t: "item"; key: string; item: Item }
  | { t: "delta"; key: string; id: string; text: string }
  | { t: "asks"; key: string; asks: Ask[] }
  | { t: "turn"; key: string; startedAt: number | null }
  | { t: "reply"; id: number; result?: unknown; error?: string }

export type Requests = {
  /** The conversations this window keeps on hand. Only these are held in memory and followed. */
  watch: { params: { keys: string[] }; result: null }
  open: { params: { key: string; all?: boolean }; result: null }
  create: { params: { agent: AgentId; cwd: string; config: RunConfig; text: string; images: Image[] }; result: { key: string } }
  send: { params: { key: string; config: RunConfig; text: string; images: Image[] }; result: null }
  stop: { params: { key: string }; result: null }
  answer: { params: { key: string; ask: string; answer: Answer }; result: null }
  rename: { params: { key: string; title: string }; result: null }
  archive: { params: { key: string }; result: null }
  handoff: { params: { key: string }; result: { path: string } }
  chiefSay: { params: { text: string; images: Image[] }; result: null }
  chiefSet: { params: { mode?: ChiefMode; persona?: string; personas?: Persona[]; worker?: Worker }; result: null }
  chiefDispatch: { params: { proposal: string; jobs: Job[] }; result: null }
  chiefDecline: { params: { proposal: string }; result: null }
  /** Hands the words straight to a worker and only keeps the books. */
  chiefStart: { params: { cwd: string; worker: Worker; text: string; images: Image[] }; result: null }
  chiefAnswer: { params: { task: string; option: string }; result: null }
  chiefForget: { params: { task: string }; result: null }
  chiefRestart: { params: Record<string, never>; result: null }
  devices: { params: Record<string, never>; result: Device[] }
  dictate: { params: { action: "start"; agent: DictatingAgent } | { action: "stop" | "cancel" }; result: null }
  refresh: { params: Record<string, never>; result: null }
}
