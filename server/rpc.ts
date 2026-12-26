type Message = { id?: number | string; method?: string; params?: any; result?: any; error?: { message: string } }

export class Rpc {
  private next = 0
  private waiting = new Map<number | string, { resolve(v: any): void; reject(e: Error): void }>()
  private process

  constructor(
    command: string[],
    private handlers: {
      notify(method: string, params: any): void
      request(method: string, params: any): Promise<unknown>
      exit(): void
    },
    cwd?: string,
  ) {
    this.process = Bun.spawn(command, { stdin: "pipe", stdout: "pipe", stderr: "ignore", cwd })
    void this.read()
  }

  private async read() {
    const decoder = new TextDecoder()
    let buffer = ""
    for await (const chunk of this.process.stdout) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop()!
      for (const line of lines) if (line.trim()) this.receive(JSON.parse(line))
    }
    for (const { reject } of this.waiting.values()) reject(new Error("The agent process ended."))
    this.waiting.clear()
    this.handlers.exit()
  }

  private receive(m: Message) {
    if (m.method && m.id !== undefined) {
      const { id } = m
      this.handlers.request(m.method, m.params).then(
        (result) => this.write({ id, result }),
        (error) => this.write({ id, error: { code: -32601, message: String(error?.message ?? error) } }),
      )
    } else if (m.method) this.handlers.notify(m.method, m.params)
    else if (m.id !== undefined) {
      const pending = this.waiting.get(m.id)
      this.waiting.delete(m.id)
      if (m.error) pending?.reject(new Error(m.error.message))
      else pending?.resolve(m.result)
    }
  }

  private write(message: object) {
    this.process.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)
    this.process.stdin.flush()
  }

  call(method: string, params: object = {}): Promise<any> {
    const id = ++this.next
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      this.write({ id, method, params })
    })
  }

  notify(method: string, params: object = {}) {
    this.write({ method, params })
  }

  kill() {
    this.process.kill()
  }
}
