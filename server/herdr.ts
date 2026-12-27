import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { AGENT_IDS, type AgentId, type Ask, type Status } from "../shared/protocol"

const SOCKET = process.env.HERDR_SOCKET_PATH ?? `${homedir()}/.config/herdr/herdr.sock`

export type HerdrAgent = { pane: string; agent: AgentId; session: string; status: Status; title: string; cwd: string }

const REPLY_MS = 5000

const STATUS: Record<string, Status> = { working: "running", blocked: "waiting" }

function call(method: string): Promise<any> {
  return new Promise((resolve, reject) => {
    let reply = ""
    setTimeout(() => reject(new Error("Herdr did not answer")), REPLY_MS).unref()
    Bun.connect({
      unix: SOCKET,
      socket: {
        open: (s) => void s.write(`${JSON.stringify({ id: "z3ode", method, params: {} })}\n`),
        data(s, chunk) {
          reply += chunk.toString("utf8")
          if (reply.includes("\n")) s.end()
        },
        close() {
          try {
            const { result, error } = JSON.parse(reply)
            if (error) reject(new Error(error.message))
            else resolve(result)
          } catch (error) {
            reject(error)
          }
        },
        error: (_, error) => reject(error),
      },
    }).catch(reject)
  })
}

async function command(...args: string[]): Promise<string> {
  const process = Bun.spawn(["herdr", ...args], { stdout: "pipe", stderr: "pipe" })
  const [output, problem, code] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited])
  if (code !== 0) throw new Error(problem.trim() || output.trim())
  return output
}

/** Runs a Herdr command and returns its result. */
export const herdr = async (...args: string[]): Promise<any> => JSON.parse(await command(...args)).result

const known = (name: string): name is AgentId => (AGENT_IDS as readonly string[]).includes(name)

const FRESH_MS = 15_000
const RETRY_MS = 5000
const claudePids = new Map<string, number>()
const missed = new Map<string, number>()

/** Herdr may not know a Claude pane's session, and Claude records it under its own process id. */
async function claudeSession(pane: string): Promise<string | null> {
  const read = async (pid: number) => {
    const file = Bun.file(`${homedir()}/.claude/sessions/${pid}.json`)
    return (await file.exists()) ? ((await file.json()).sessionId as string) : null
  }
  const known = claudePids.get(pane)
  const session = known && (await read(known))
  if (session) return session
  if (Date.now() - (missed.get(pane) ?? 0) < RETRY_MS) return null
  missed.set(pane, Date.now())
  const { result } = JSON.parse(await command("pane", "process-info", "--pane", pane))
  const pid: number = result.process_info.foreground_process_group_id
  claudePids.set(pane, pid)
  return read(pid)
}

const codexSessions = new Map<string, { at: number; session: string | null }>()

/** Codex tells Herdr its session through a hook the user may not have approved. Its open record says it too. */
async function codexSession(pane: string): Promise<string | null> {
  const known = codexSessions.get(pane)
  if (known && Date.now() - known.at < (known.session ? FRESH_MS : RETRY_MS)) return known.session
  codexSessions.set(pane, { at: Date.now(), session: null })
  const { process_info } = await herdr("pane", "process-info", "--pane", pane)
  const files = await new Response(Bun.spawn(["lsof", "-Fn", "-p", String(process_info.foreground_process_group_id)], { stdout: "pipe", stderr: "ignore" }).stdout).text()
  const session = /rollout-[\dT-]+?-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl/.exec(files)?.[1] ?? null
  codexSessions.set(pane, { at: Date.now(), session })
  return session
}

const FIND: Partial<Record<AgentId, (pane: string) => Promise<string | null>>> = { claude: claudeSession, codex: codexSession }

export async function herdrAgents(): Promise<HerdrAgent[]> {
  if (!existsSync(SOCKET)) return []
  const { agents } = await call("agent.list")
  for (const seen of [claudePids, missed, codexSessions]) for (const pane of seen.keys()) if (!agents.some((a: any) => a.pane_id === pane)) seen.delete(pane)
  const found = await Promise.all(
    agents
      .filter((a: any) => known(a.agent))
      .map(async (a: any) => ({
        ...a,
        session: a.agent_session?.kind === "id" ? a.agent_session.value : ((await FIND[a.agent as AgentId]?.(a.pane_id).catch(() => null)) ?? null),
      })),
  )
  return found
    .filter((a) => a.session)
    .map((a) => ({
      pane: a.pane_id,
      agent: a.agent,
      session: a.session,
      status: STATUS[a.agent_status] ?? "idle",
      title: a.terminal_title_stripped ?? "",
      cwd: a.foreground_cwd ?? a.cwd,
    }))
}

export const herdrPrompt = (pane: string, text: string) => command("agent", "prompt", pane, text)
export const herdrKey = (pane: string, keys: string) => command("agent", "send-keys", pane, ...keys.split(" "))
export const herdrStatus = async (pane: string): Promise<string> => (await call("agent.list")).agents.find((a: any) => a.pane_id === pane)?.agent_status ?? "gone"

const CHOICE = /^[\s│❯›>*]*(\d)[.)]\s+(.+?)[\s│]*$/

const toneOf = (label: string) => (/^(no|reject|deny|cancel|exit|拒绝|否)/i.test(label) ? ("deny" as const) : ("allow" as const))

/** A menu without numbers is answered by walking from its pointer to the choice. */
function parseMenu(lines: string[]) {
  const at = lines.findLastIndex((l) => /^\s*[❯›>]\s+\S/.test(l))
  if (at < 0 || !lines.slice(at).some((l) => /enter/i.test(l))) return null
  const column = lines[at]!.search(/[❯›>]/) + 2
  const isChoice = (l?: string) => l !== undefined && l.search(/\S/) === column && !/[↑↓]|\benter\b/i.test(l)
  let first = at
  while (isChoice(lines[first - 1])) first--
  let last = at
  while (isChoice(lines[last + 1])) last++
  const options = lines.slice(first, last + 1).map((l, i) => {
    const label = l.replace(/^\s*[❯›>]?\s*/, "")
    const steps = first + i - at
    return { id: [...Array<string>(Math.abs(steps)).fill(steps > 0 ? "down" : "up"), "enter"].join(" "), label, tone: toneOf(label) }
  })
  const before = lines.slice(0, first).filter((l) => l.trim())
  return { detail: before.slice(-4).map((l) => l.trim()).join("\n"), options }
}

/** Herdr reports that an agent is blocked, and the choices themselves are only on its screen. */
export function parseChoices(screen: string): Pick<Extract<Ask, { kind: "approval" }>, "detail" | "options"> {
  const lines = screen.split("\n").map((l) => l.replace(/[│╭╮╰╯─━]/g, " ").trimEnd())
  const last = lines.findLastIndex((l) => CHOICE.test(l))
  let first = last
  while (first > 0 && !/^[\s❯›>*]*1[.)]/.test(lines[first]!)) first--
  const options = lines.slice(Math.max(first, 0), last + 1).flatMap((l) => {
    const match = CHOICE.exec(l)
    return match ? [{ id: match[1]!, label: match[2]!, tone: toneOf(match[2]!) }] : []
  })
  const menu = options.length ? null : parseMenu(lines)
  if (menu) return menu
  const before = lines.slice(0, options.length ? first : lines.length).filter((l) => l.trim())
  return { detail: before.slice(-6).map((l) => l.trim()).join("\n"), options: options.length ? options : [{ id: "esc", label: "取消", tone: "deny" }] }
}

/** Pages that some agents open with before they take any words. Herdr reports those agents as ready. */
export function parseOpening(screen: string): ReturnType<typeof parseChoices> | null {
  const lines = screen.split("\n").map((l) => l.trim()).filter(Boolean)
  const hooks = lines.find((l) => /hooks? needs? review/.test(l))
  if (hooks && lines.some((l) => /\bt trust all\b/.test(l)))
    return {
      detail: `${hooks}\n这些是 Codex 里装的 hooks，改过之后要你重新认可。`,
      options: [
        { id: "esc", label: "先不启用，继续", tone: "allow" },
        { id: "t esc", label: "全部认可", tone: "allow" },
      ],
    }
  const asked = lines.findIndex((l) => /^Do you trust/.test(l))
  if (asked < 0) return null
  const options = lines.slice(asked).flatMap((l) => {
    const match = /^(.+?)\s{3,}([a-z])$/.exec(l)
    return match ? [{ id: match[2]!, label: match[1]!, tone: toneOf(match[1]!) }] : []
  })
  const last = lines.findIndex((l, i) => i > asked && /\s{3,}[a-z]$/.test(l))
  return options.length ? { detail: lines.slice(asked, last).join("\n"), options } : null
}

const readScreen = (pane: string) => command("agent", "read", pane, "--source", "detection", "--format", "text")
const asAsk = (pane: string, found: ReturnType<typeof parseChoices>): Ask => ({ id: `herdr:${pane}:${Bun.hash(JSON.stringify(found))}`, kind: "approval", title: "", ...found })

export const herdrAsk = async (pane: string): Promise<Ask> => asAsk(pane, parseChoices(await readScreen(pane)))

export async function herdrOpening(pane: string): Promise<Ask | null> {
  const found = parseOpening(await readScreen(pane))
  return found && asAsk(pane, found)
}
