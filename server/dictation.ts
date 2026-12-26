import { mkdirSync } from "node:fs"
import { Terminal } from "@xterm/headless"
import type { DictatingAgent, DictationEvent } from "../shared/protocol"

const COLS = 400
const ROWS = 60
const READY_MS = 25_000
const CONNECT_MS = 12_000
const SETTLE_MS = 700
const FINISH_MS = 8_000
const IDLE_MS = 10 * 60_000
const HOLD_REPEAT_MS = 40

type Keys = { hold: string } | { start: string; stop: string }
type Spec = { command: string[]; trust: string; prompt: string; keys: Keys; listening: RegExp; working: RegExp }

/** These CLIs offer dictation only in their terminal interface, so one runs out of sight and its prompt line is read back. */
const SPECS: Record<DictatingAgent, Spec> = {
  claude: {
    command: ["claude", "--setting-sources", "", "--strict-mcp-config", "--settings", JSON.stringify({ language: "english", voice: { enabled: true, mode: "hold" }, tui: "default" })],
    trust: "\r",
    prompt: "❯",
    keys: { hold: " " },
    listening: /listening/i,
    working: /keep holding|transcribing|processing/i,
  },
  agy: {
    command: ["agy"],
    trust: "\r",
    prompt: ">",
    keys: { start: "\x1b[15~", stop: "\x1b[15~" },
    listening: /recording/i,
    working: /connecting|transcribing|finaliz/i,
  },
  grok: {
    command: ["grok", "--no-memory"],
    trust: "y",
    prompt: "❯",
    keys: { start: "\x1b[19~", stop: "\x1b[19~" },
    listening: /listening|recording/i,
    working: /connecting|transcribing/i,
  },
}

const isBorder = (line: string) => /^\s*[─━╭╰╮╯][─━╭╰╮╯]{3}/.test(line)

/** The text typed into the last prompt box on the screen, or null when there is none. */
export function readPrompt(lines: string[], mark: string): string | null {
  const at = lines.findLastIndex((l, i) => i > 0 && l.replace(/^\s*│?\s*/, "").startsWith(mark) && isBorder(lines[i - 1]!))
  if (at < 0) return null
  const end = lines.findIndex((l, i) => i > at && isBorder(l))
  if (end < 0) return null
  const rows = lines.slice(at, end).map((l) => l.replace(/^\s*│/, "").replace(/│\s*$/, "").trim())
  rows[0] = rows[0]!.slice(mark.length).trim()
  return rows.filter(Boolean).reduce((a, b) => (/[\x21-\x7e]$/.test(a) && /^[\x21-\x7e]/.test(b) ? `${a} ${b}` : a + b), "")
}

class Hidden {
  private vt = new Terminal({ cols: COLS, rows: ROWS, allowProposedApi: true })
  private process: Bun.Subprocess
  readonly ready: Promise<string>
  exited = false

  constructor(
    private spec: Spec,
    cwd: string,
    env: Record<string, string>,
  ) {
    this.process = Bun.spawn(spec.command, {
      cwd,
      env: { ...process.env, ...env, TERM: "xterm-256color" },
      terminal: { cols: COLS, rows: ROWS, data: (_terminal, data) => this.vt.write(data) },
    })
    this.vt.onData((data) => this.write(data))
    void this.process.exited.then(() => (this.exited = true))
    this.ready = this.becomeReady()
  }

  write(keys: string) {
    if (!this.exited) this.process.terminal!.write(keys)
  }

  lines() {
    const buffer = this.vt.buffer.active
    return Array.from({ length: ROWS }, (_, i) => buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? "")
  }

  status() {
    const lines = this.lines()
    const box = lines.findLastIndex(isBorder)
    return lines.slice(Math.max(0, box)).join("\n")
  }

  prompt = () => readPrompt(this.lines(), this.spec.prompt)

  /** Resolves with what the empty prompt shows, which is a hint and not typed text. */
  private async becomeReady() {
    let trusted = false
    let before: string | null = null
    for (const end = Date.now() + READY_MS; Date.now() < end && !this.exited; await Bun.sleep(150)) {
      // The folder is this app's own and holds nothing.
      if (!trusted && /do you trust|trust this folder/i.test(this.lines().join("\n"))) {
        trusted = true
        this.write(this.spec.trust)
        continue
      }
      const now = this.prompt()
      if (now !== null && now === before) return now
      before = now
    }
    throw new Error("它的命令行没有打开")
  }

  close() {
    this.process.kill()
    this.vt.dispose()
  }
}

type Session = { agent: DictatingAgent; stopping: boolean; cancelled: boolean }

export class Dictation {
  private warm = new Map<DictatingAgent, Hidden>()
  private session: Session | null = null
  private usedAt = 0

  constructor(
    private folder: string,
    private emit: (event: DictationEvent) => void,
    private env: Record<string, string> = {},
  ) {
    setInterval(() => {
      if (!this.session && Date.now() - this.usedAt > IDLE_MS) this.close()
    }, 60_000).unref()
  }

  get active() {
    return this.session !== null
  }

  private hidden(agent: DictatingAgent) {
    const known = this.warm.get(agent)
    if (known && !known.exited) return known
    mkdirSync(this.folder, { recursive: true })
    const next = new Hidden(SPECS[agent], this.folder, this.env)
    next.ready.catch(() => {})
    this.warm.set(agent, next)
    return next
  }

  async start(agent: DictatingAgent) {
    if (this.session) this.session.cancelled = true
    const session: Session = { agent, stopping: false, cancelled: false }
    this.session = session
    this.usedAt = Date.now()
    try {
      await this.run(session)
    } catch (error) {
      if (!session.cancelled) this.emit({ state: "failed", text: "", error: error instanceof Error ? error.message : String(error) })
    } finally {
      // A fresh prompt is ready for the next time, with nothing left over from this one.
      this.warm.get(agent)?.close()
      this.warm.delete(agent)
      if (this.session === session) this.session = null
      this.usedAt = Date.now()
      this.hidden(agent)
    }
  }

  private async run(session: Session) {
    const { keys, listening, working } = SPECS[session.agent]
    this.emit({ state: "starting", text: "" })
    const hidden = this.hidden(session.agent)
    const hint = await hidden.ready
    if (session.cancelled) return
    const text = () => {
      const now = hidden.prompt()?.trim() ?? ""
      return now === hint.trim() ? "" : now
    }
    const hold = "hold" in keys ? setInterval(() => !session.stopping && !session.cancelled && hidden.write(keys.hold), HOLD_REPEAT_MS) : undefined
    try {
      if ("start" in keys) hidden.write(keys.start)
      let heard = false
      let sent = ""
      for (const begun = Date.now(); !session.stopping; await Bun.sleep(80)) {
        if (session.cancelled) return
        if (hidden.exited) throw new Error("它的命令行退出了")
        const status = hidden.status()
        if (!heard && listening.test(status)) {
          heard = true
          this.emit({ state: "listening", text: "" })
        }
        if (!heard && Date.now() - begun > CONNECT_MS) throw new Error("没有开始录音")
        if (heard && !listening.test(status) && !working.test(status)) break
        const now = text()
        if (heard && now !== sent) this.emit({ state: "listening", text: (sent = now) })
      }
    } finally {
      clearInterval(hold)
    }
    if (session.cancelled) return
    this.emit({ state: "finishing", text: text() })
    if ("stop" in keys && listening.test(hidden.status())) hidden.write(keys.stop)
    let last = text()
    let steady = Date.now()
    for (const end = Date.now() + FINISH_MS; Date.now() < end && Date.now() - steady < SETTLE_MS; await Bun.sleep(80)) {
      const now = text()
      const status = hidden.status()
      if (now !== last || listening.test(status) || working.test(status)) steady = Date.now()
      last = now
    }
    if (!session.cancelled) this.emit({ state: "done", text: last })
  }

  stop() {
    if (this.session) this.session.stopping = true
  }

  cancel() {
    if (this.session) this.session.cancelled = true
  }

  close() {
    for (const hidden of this.warm.values()) hidden.close()
    this.warm.clear()
  }
}
