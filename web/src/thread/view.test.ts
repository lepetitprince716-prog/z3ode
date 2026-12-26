import { beforeAll, expect, test } from "bun:test"
import type { Item } from "../../../shared/protocol"

const items: Item[] = [
  { id: "u", kind: "user", text: "do it" },
  { id: "a", kind: "text", text: "looking first" },
  { id: "t", kind: "tool", name: "Bash", title: "ls", input: "ls", output: "", status: "ok" },
  { id: "p", kind: "plan", steps: [{ text: "one", status: "done" }] },
  { id: "e", kind: "thinking", text: " " },
  { id: "z", kind: "text", text: "done" },
]
let toRows: typeof import("./view").toRows
beforeAll(async () => {
  globalThis.localStorage ??= { getItem: () => null } as unknown as Storage
  ;({ toRows } = await import("./view"))
})
const ids = (view: "brief" | "focus" | "full") => toRows(items, view).map((r) => r.id)

test("brief shows only what was said", () => expect(ids("brief")).toEqual(["u", "a", "z"]))
test("full shows everything that has content", () => expect(ids("full")).toEqual(["u", "a", "t", "p", "z"]))
test("focus folds the work into progress and keeps the plan and the answer", () => {
  expect(ids("focus")).toEqual(["u", "progress:t", "p", "z"])
  const row = toRows(items, "focus")[1]!
  expect("progress" in row && row.progress.said.map((s) => s.id)).toEqual(["a"])
})
