import { expect, test } from "bun:test"
import { board, noteIn, withoutBoard } from "./prompt"
import { relay } from "./words"

const said = [
  { number: 1, text: "把侧边栏改宽，\n再把测试跑一遍", images: [] },
  { number: 2, text: "是网站那个", images: [{ mediaType: "image/png", data: "AA" }] },
]

test("the latest words travel unchanged when no message is named", () => {
  expect(relay(said, undefined)).toEqual({ text: "是网站那个", images: said[1]!.images })
})

test("several messages keep their order and their pictures", () => {
  expect(relay(said, [2, 1])).toEqual({ text: "把侧边栏改宽，\n再把测试跑一遍\n\n是网站那个", images: said[1]!.images })
})

test("a part is a quotation, and the whole message still goes along", () => {
  expect(relay(said, [1], "再把测试跑一遍").text).toBe("把侧边栏改宽，\n再把测试跑一遍\n\n这次只做这一件：再把测试跑一遍")
  expect(() => relay(said, [1], "运行单元测试")).toThrow("照抄")
  expect(() => relay(said, [9])).toThrow("9")
})

test("the chief's own plan is marked as its own", () => {
  expect(relay(said, [2], undefined, "先看 README").text).toContain("不是用户原话）\n先看 README")
})

test("the board never shows up as something the user said", () => {
  const sent = `${board({ number: 3, tasks: [], projects: [], standing: "duty" })}你好`
  expect(withoutBoard(sent)).toBe("你好")
  expect(noteIn("<herdr-note>任务动态</herdr-note>")).toBe("任务动态")
  expect(noteIn("你好")).toBeUndefined()
})
