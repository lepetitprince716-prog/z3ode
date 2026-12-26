import type { Image } from "../../../shared/protocol"

/** A file from outside the app. Only the Mac window knows its path. */
export type Attachment = { name: string; path?: string; image?: Image }

const readImage = (file: File) =>
  new Promise<Attachment>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve({ name: file.name, image: { mediaType: file.type, data: String(reader.result).split(",")[1]! } })
    reader.readAsDataURL(file)
  })

export const readImages = (files: Iterable<File>) => Promise.all([...files].filter((f) => f.type.startsWith("image/")).map(readImage))

export function toMessage(text: string, attachments: Attachment[], textOnly: boolean): { text: string; images: Image[] } {
  const asImage = (a: Attachment) => a.image && !(textOnly && a.path)
  const paths = attachments.flatMap((a) => (!asImage(a) && a.path ? [a.path] : []))
  return {
    text: [text.trim(), paths.join("\n")].filter(Boolean).join("\n\n"),
    images: attachments.flatMap((a) => (asImage(a) ? [a.image!] : [])),
  }
}
