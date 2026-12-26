import { expect, test } from "bun:test"
import { toDevices } from "./devices"

test("devices take the user's names, and jobs lose a repeated one", () => {
  const job = (title: string) => ({ title, who: "me", until: null })
  const [first, second] = toDevices(
    {
      boxes: {
        a: { state: "ok", gpu_pct: 96, holders: [job("Tower 2：tower2: 训练")], queue: [job("towering")], active: [{ id: "run-1" }] },
        b: { state: "asleep", holders: [], queue: [] },
      },
    },
    { a: "Tower 2" }
  )
  expect(first).toMatchObject({ name: "Tower 2", state: "ok", gpu: 96 })
  expect(first!.running.map((r) => r.title)).toEqual(["训练", "run-1"])
  expect(first!.queued[0]!.title).toBe("towering")
  expect(second).toMatchObject({ name: "b", state: "asleep", gpu: null, running: [] })
})
