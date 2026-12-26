import { expect, test } from "bun:test"
import { unwrapped } from "./pasted"

test("pasted words lose only the tag around them", () => {
  expect(unwrapped('<pasted_content id="d349">\n第一行\n\n第二行\n</pasted_content id="d349">')).toBe("第一行\n\n第二行")
  expect(unwrapped('看 <pasted_content id="a">\nx\n</pasted_content id="a">')).toContain("看 <pasted")
})
