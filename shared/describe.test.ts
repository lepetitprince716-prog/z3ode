import { expect, test } from "bun:test"
import { describe } from "./describe"

const tool = (name: string, title: string) => describe({ id: "1", kind: "tool", name, title, input: "", output: "", status: "running" })

test("commands show without the shell that wraps them", () => {
  expect(tool("Bash", `/bin/zsh -lc 'cat b.txt'`)).toBe("运行 cat b.txt")
  expect(tool("Bash", "ls -la")).toBe("运行 ls -la")
})

test("the chief's own tools read as what they do", () => {
  expect(tool("mcp__chief__propose", "")).toBe("挑人手")
  expect(tool("mcp__github__search", "x")).toBe("用 mcp__github__search x")
})
