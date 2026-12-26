import { expect, test } from "bun:test"
import { readPrompt } from "./dictation"

const rule = "─".repeat(40)

test("reads the prompt between two rules and joins wrapped lines", () => {
  expect(readPrompt(["> old", rule, "❯ use the new", "  token helper", rule, "  footer"], "❯")).toBe("use the new token helper")
  expect(readPrompt([rule, "❯ 把这个改", "  成中文", rule], "❯")).toBe("把这个改成中文")
})

test("reads the prompt inside a box", () => {
  expect(readPrompt(["╭─────╮", "│ ❯ hello 你好     │", "╰───── Grok ─╯"], "❯")).toBe("hello 你好")
})

test("a selection mark in a dialog is not a prompt", () => {
  expect(readPrompt(["Do you trust this folder?", "> Yes", "  No"], ">")).toBeNull()
})
