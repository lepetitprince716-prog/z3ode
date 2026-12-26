import { expect, test } from "bun:test"
import { parseChoices, parseOpening } from "./herdr"

test("reads the last numbered choices off a blocked screen", () => {
  const screen = ["1. an old list", "│ Bash command │", "│ rm build.log │", "│ Do you want to proceed? │", "│ ❯ 1. Yes │", "│   2. Yes, and don't ask again │", "│   3. No, tell Claude what to do │", " Esc to cancel"].join("\n")
  const { detail, options } = parseChoices(screen)
  expect(options).toEqual([
    { id: "1", label: "Yes", tone: "allow" },
    { id: "2", label: "Yes, and don't ask again", tone: "allow" },
    { id: "3", label: "No, tell Claude what to do", tone: "deny" },
  ])
  expect(detail).toContain("rm build.log")
})

test("offers only a way out when the screen has no choices", () => {
  expect(parseChoices("Something is waiting").options).toEqual([{ id: "esc", label: "取消", tone: "deny" }])
})

test("answers a menu without numbers by moving the pointer", () => {
  const screen = ["❯ claude --model x", "────", " Trust this folder?", " /work/play", " ❯ No, exit", "   Yes, I trust this folder", " enter to confirm · esc to cancel"].join("\n")
  const { detail, options } = parseChoices(screen)
  expect(options).toEqual([
    { id: "enter", label: "No, exit", tone: "deny" },
    { id: "down enter", label: "Yes, I trust this folder", tone: "allow" },
  ])
  expect(detail).toContain("Trust this folder?")
})

test("the key hints under a menu are not choices", () => {
  const screen = ["Do you trust the contents of this project?", "> Yes, I trust this folder", "  No, exit", "  ↑/↓ Navigate · enter Confirm"].join("\n")
  expect(parseChoices(screen).options.map((o) => [o.id, o.label])).toEqual([
    ["enter", "Yes, I trust this folder"],
    ["down enter", "No, exit"],
  ])
})

test("opening pages that Herdr calls ready are questions too", () => {
  const codex = ["  ⚠ 7 hooks need review before they can run.", "  Event   Installed", "› PreToolUse   1", "  t trust all · enter review · esc close"].join("\n")
  expect(parseOpening(codex)?.options.map((o) => o.id)).toEqual(["esc", "t esc"])
  const grok = ["   Do you trust the contents of this directory?", "   /work/play", "   Yes, proceed                 y", "   No, quit                     n", "   "].join("\n")
  expect(parseOpening(grok)).toEqual({
    detail: "Do you trust the contents of this directory?\n/work/play",
    options: [
      { id: "y", label: "Yes, proceed", tone: "allow" },
      { id: "n", label: "No, quit", tone: "deny" },
    ],
  })
  expect(parseOpening("› Ask Codex to do anything")).toBeNull()
})
