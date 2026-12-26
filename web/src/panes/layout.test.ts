import { expect, test } from "bun:test"
import { close, divide, fit, type Layout, panesOf, place, show, step } from "./layout"

const start: Layout = { columns: [{ id: "c", panes: [{ id: "a", session: "one", cwd: "/x" }] }], focused: "a" }

test("a split keeps the folder and takes the focus", () => {
  const next = divide(start, "right")
  expect(next.columns).toHaveLength(2)
  expect(panesOf(next)[1]).toMatchObject({ session: null, cwd: "/x" })
  expect(next.focused).toBe(panesOf(next)[1]!.id)
  expect(divide(start, "down").columns).toHaveLength(1)
})

test("opening a session that is already visible moves the focus to it", () => {
  const next = show(divide(start, "right"), "one")
  expect(next.focused).toBe("a")
  expect(panesOf(next)).toHaveLength(2)
})

test("closing returns to the neighbour and never removes the last pane", () => {
  const next = close(divide(start, "right"))
  expect(next).toEqual(start)
  expect(close(next)).toBe(next)
  expect(step(divide(start, "right"), 1).focused).toBe("a")
})

test("dropping beside a pane inserts on that side, and a visible session moves", () => {
  const left = place(start, "a", "left", "two")
  expect(panesOf(left).map((p) => p.session)).toEqual(["two", "one"])
  const moved = place(left, panesOf(left)[0]!.id, "down", "one")
  expect(moved.columns.map((c) => c.panes.map((p) => p.session))).toEqual([["two", "one"]])
  expect(panesOf(place(start, "a", "center", "two")).map((p) => p.session)).toEqual(["two"])
})

test("columns that do not fit are stacked and none is lost", () => {
  const five = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, panes: [{ id: `p${i}`, session: null, cwd: null }] }))
  const fitted = fit(five, 2)
  expect(fitted.map((c) => c.panes.length).sort()).toEqual([2, 3])
  expect(fit(five, 9)).toHaveLength(5)
})
