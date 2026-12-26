import { expect, test } from "bun:test"
import { toMessage } from "./attachments"

const image = { mediaType: "image/png", data: "AA" }
const shot = { name: "a.png", path: "/x/a.png", image }

test("images travel as images and other files as paths", () => {
  expect(toMessage(" look ", [shot, { name: "b.pdf", path: "/x/b.pdf" }], false)).toEqual({ text: "look\n\n/x/b.pdf", images: [image] })
})

test("a session that takes only text gets the path of the image", () => {
  expect(toMessage("", [shot], true)).toEqual({ text: "/x/a.png", images: [] })
})
