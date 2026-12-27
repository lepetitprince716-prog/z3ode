import { expect, test } from "bun:test"
import { linesOf } from "./lines"

const bytes = new TextEncoder().encode('{"a":"你好"}\n\n{"b":2}\nunfinished')

async function* chunks(size: number) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.slice(i, i + size)
}

test("lines survive any way of cutting the stream, inside a character too", async () => {
  for (const size of [1, 2, 3, 7, 1000]) expect(await Array.fromAsync(linesOf(chunks(size)))).toEqual(['{"a":"你好"}', "", '{"b":2}'])
})

test("one very long line is read in time that grows with its length only", async () => {
  const chunk = new Uint8Array(64 * 1024).fill(97)
  async function* long() {
    for (let i = 0; i < 1600; i++) yield chunk
    yield new TextEncoder().encode("\n")
  }
  const started = Date.now()
  const [line] = await Array.fromAsync(linesOf(long()))
  expect(line!.length).toBe(1600 * chunk.length)
  expect(Date.now() - started).toBeLessThan(3000)
})
