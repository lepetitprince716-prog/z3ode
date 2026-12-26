import { expect, test } from "bun:test"
import { grid, panesOf } from "./layout"
import { arrange, close, move, reveal, send, type Tabs } from "./tabs"

const start = (...tabs: string[][]): Tabs => ({ list: tabs.map((s, i) => ({ id: `t${i}`, name: null, layout: grid(s) })), active: "t0" })
const shown = (t: Tabs) => t.list.map((x) => panesOf(x.layout).map((p) => p.session))

test("sessions tile into a near-square grid", () => {
  expect(grid(["a", "b"]).columns).toHaveLength(2)
  expect(grid(["a", "b", "c", "d"]).columns.map((c) => c.panes.length)).toEqual([2, 2])
  expect(grid(["a", "b", "c", "d", "e"]).columns).toHaveLength(3)
})

test("a new task takes the unused pane, then joins, then opens a tab once the tab is full", () => {
  expect(shown(arrange(start([]), null, ["a"]))).toEqual([["a"]])
  expect(shown(arrange(start(["a"]), null, ["b"]))).toEqual([["a", "b"]])
  expect(shown(arrange(start(["a", "b", "c", "d", "e", "f"]), null, ["g"]))[1]).toEqual(["g"])
})

test("a pane with an unfinished draft is not taken", () => {
  expect(shown(arrange(start([]), null, ["a"], () => false))).toEqual([[null, "a"]])
})

test("a named tab gathers its sessions from the others", () => {
  const next = arrange(start(["a", "b"], ["c"]), "网站", ["b", "c"])
  expect(shown(next)).toEqual([["a"], [null], ["b", "c"]])
  expect(shown(arrange(next, "网站", ["b"]))).toEqual([["a"], [null], ["b"]])
})

test("a session lives in one tab", () => {
  expect(shown(send(start(["a"], ["b"]), "t1", "a"))).toEqual([[null], ["b", "a"]])
  const seen = reveal(start(["a"], ["b"]), "b")
  expect(seen.active).toBe("t1")
})

test("tabs reorder and the last one stays", () => {
  expect(move(start(["a"], ["b"], ["c"]), "t0", 2).list.map((x) => x.id)).toEqual(["t1", "t2", "t0"])
  expect(close(start(["a"], ["b"]), "t0").active).toBe("t1")
  expect(close(start(["a"]), "t0").list).toHaveLength(1)
})
