/** Splits a byte stream into lines. A line may arrive in thousands of chunks, so only the new chunk is searched. */
export async function* linesOf(stream: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let parts: string[] = []
  for await (const chunk of stream) {
    const text = decoder.decode(chunk, { stream: true })
    let from = 0
    for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", from)) {
      yield parts.join("") + text.slice(from, at)
      parts = []
      from = at + 1
    }
    if (from < text.length) parts.push(text.slice(from))
  }
}
