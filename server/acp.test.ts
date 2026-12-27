import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createAcpAgent } from "./acp"
import type { Sink } from "./agent"

const log = join(mkdtempSync(join(tmpdir(), "acp-")), "log")
const CLI = `
  const { appendFileSync } = require("node:fs")
  appendFileSync(${JSON.stringify(log)}, process.pid + "\\n")
  const results = { "session/list": { sessions: [{ sessionId: "a", title: "A", cwd: "/", updatedAt: "2026-01-01" }] }, "session/new": { sessionId: "b" } }
  for await (const line of console) {
    const { id, method } = JSON.parse(line)
    if (id) console.log(JSON.stringify({ id, result: results[method] ?? {} }))
  }
`
const agent = createAcpAgent({ id: "grok", name: "Fake", command: [process.execPath, "-e", CLI], modes: {}, permission: "ask", records: [] })

const started = () => readFileSync(log, "utf8").trim().split("\n").map(Number)
const runs = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
const leaves = async (pid: number) => {
  for (let i = 0; i < 40 && runs(pid); i++) await Bun.sleep(100)
  return !runs(pid)
}
const sink: Sink = { item() {}, delta() {}, ask: async () => ({ option: "deny" }), turnStarted() {}, turnEnded() {}, background() {}, context() {}, closed() {} }

test("a CLI that was only asked for its list leaves, and starts again when needed", async () => {
  expect(await agent.list()).toHaveLength(1)
  expect(await leaves(started()[0]!)).toBe(true)
  expect(await agent.list()).toHaveLength(1)
  expect(started()).toHaveLength(2)
  expect(await leaves(started()[1]!)).toBe(true)
}, 15_000)

test("a CLI stays while a conversation is open in it, however often the list is read", async () => {
  const live = await agent.open("/", { model: "", effort: "", permission: "ask" }, sink)
  await agent.list()
  await Bun.sleep(1500)
  const pid = started().at(-1)!
  expect(started()).toHaveLength(3)
  expect(runs(pid)).toBe(true)
  live.close()
  process.kill(pid)
}, 15_000)

test("a CLI that never answers is given up and ended", async () => {
  const silent = join(mkdtempSync(join(tmpdir(), "acp-")), "log")
  const mute = createAcpAgent(
    { id: "grok", name: "Mute", command: [process.execPath, "-e", `require("node:fs").writeFileSync(${JSON.stringify(silent)}, String(process.pid)); setInterval(() => {}, 1000)`], modes: {}, permission: "ask", records: [] },
    1200,
  )
  await expect(mute.list()).rejects.toThrow()
  expect(await leaves(Number(readFileSync(silent, "utf8")))).toBe(true)
  expect(await mute.worthListing!()).toBe(false)
  await expect(mute.list()).rejects.toThrow()
}, 15_000)
