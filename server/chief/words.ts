import type { Image } from "../../shared/protocol"

export type Said = { number: number; text: string; images: Image[] }

const plain = (text: string) => text.replace(/\s+/g, "")

/** The user's own words for a worker. The chief may point at a part of them, and may not change them. */
export function relay(said: Said[], numbers: number[] | undefined, part?: string, note?: string): { text: string; images: Image[] } {
  const chosen = numbers?.length ? said.filter((s) => numbers.includes(s.number)) : said.slice(-1)
  if (!chosen.length) throw new Error(`没有编号 ${numbers?.join("、")} 的用户消息`)
  const words = chosen.map((s) => s.text).filter(Boolean).join("\n\n")
  if (part && !plain(words).includes(plain(part))) throw new Error("part 必须照抄用户原话里连续的一段，不能改写")
  const single = !part || plain(part) === plain(words)
  return {
    text: [words, single ? "" : `这次只做这一件：${part!.trim()}`, note ? `（下面是 chief 的安排，不是用户原话）\n${note.trim()}` : ""].filter(Boolean).join("\n\n"),
    images: chosen.flatMap((s) => s.images),
  }
}
