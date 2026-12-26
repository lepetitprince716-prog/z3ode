import { mkdirSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Image } from "../shared/protocol"

const FOLDER = join(homedir(), "Library/Application Support/Herdr Desktop/attachments")

/** Agents inside Herdr are reached through a terminal, so they get the paths of pictures. */
export function saveImages(images: Image[]): string[] {
  return images.map((image) => {
    mkdirSync(FOLDER, { recursive: true })
    const path = join(FOLDER, `${crypto.randomUUID()}.${image.mediaType.split("/")[1] ?? "png"}`)
    writeFileSync(path, Buffer.from(image.data, "base64"))
    return path
  })
}
