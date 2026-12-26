import type { AgentInfo, Answer, Ask, Context, Image, Item, RunConfig } from "../shared/protocol"

export type Stored = { id: string; title: string; cwd: string; updatedAt: number }

export type Sink = {
  item(item: Item): void
  delta(id: string, text: string): void
  ask(ask: Ask): Promise<Answer>
  turnStarted(): void
  context(context: Context): void
  turnEnded(error?: string): void
  closed(error?: string): void
}

export type Live = {
  id: string
  send(text: string, images: Image[], config: RunConfig): Promise<void>
  stop(): Promise<void>
  close(): void
}

/** The chief gets its own tools and web search, and nothing that could change a file. */
export type Role = { url: string; token: string }

export type Agent = {
  /** False while listing would have to start the CLI again. */
  awake?(): boolean
  info(): Promise<AgentInfo>
  list(): Promise<Stored[]>
  load(session: Stored): Promise<{ items: Item[]; context?: Context; used?: { model: string; effort?: string } }>
  open(cwd: string, config: RunConfig, sink: Sink, resume?: string, role?: Role): Promise<Live>
  rename?(session: Stored, title: string): Promise<void>
  archive?(session: Stored): Promise<void>
}

export const planStatus = (status: string) =>
  /^(completed|done)$/.test(status) ? ("done" as const) : /^in_?progress$/i.test(status) ? ("running" as const) : ("pending" as const)

const LIMIT = 40_000
export const clip = (text: string) =>
  text.length > LIMIT ? `${text.slice(0, LIMIT)}\n… 还有 ${text.length - LIMIT} 个字符` : text

export const pretty = (value: unknown): string =>
  typeof value === "string" ? value : value == null ? "" : JSON.stringify(value, null, 2)

export const dataUrl = (image: Image) => `data:${image.mediaType};base64,${image.data}`

export const errorText = (error: unknown) => (error instanceof Error ? error.message : pretty(error))
