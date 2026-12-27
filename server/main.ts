import { rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, normalize } from "node:path"
import type { Requests } from "../shared/protocol"
import { errorText } from "./agent"
import { serveMcp } from "./chief/mcp"
import { Hub, type Viewer } from "./hub"
import { Store } from "./store"

const token = process.env.Z3ODE_TOKEN
const web = process.env.Z3ODE_WEB
if (!token || !web) throw new Error("Z3ODE_TOKEN and Z3ODE_WEB are required")

const state = process.env.Z3ODE_STATE ?? join(homedir(), "Library/Application Support/z3ode")
const hub = new Hub(new Store(join(state, "state.json")), join(state, "dictation"), join(state, "chief"))
const chiefToken = crypto.randomUUID()

// The page keeps its layout per origin, so the port stays the same between launches when it is free.
const PORT = 47_831
const serve = (port: number) =>
  Bun.serve<{ viewer?: Viewer }>({
    hostname: "127.0.0.1",
    port,
    async fetch(request, server) {
      const url = new URL(request.url)
      if (url.pathname === "/ws") {
        const allowed = url.searchParams.get("token") === token && request.headers.get("origin") === url.origin
        if (allowed && server.upgrade(request, { data: {} })) return
        return new Response("Forbidden", { status: 403 })
      }
      if (url.pathname === "/mcp") return serveMcp(request, chiefToken, hub.chief.tools)
      if (url.pathname === "/alive") return new Response(null, { status: url.searchParams.get("token") === token ? 204 : 403 })
      const path = normalize(url.pathname)
      const file = Bun.file(join(web, path === "/" ? "index.html" : path))
      return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 })
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      // A window that stops reading is cut off and catches up when it connects again.
      backpressureLimit: 64 * 1024 * 1024,
      closeOnBackpressureLimit: true,
      open(ws) {
        ws.data.viewer = hub.join((event) => void ws.send(JSON.stringify(event)))
      },
      close(ws) {
        if (ws.data.viewer) hub.leave(ws.data.viewer)
      },
      async message(ws, raw) {
        const { id, method, params } = JSON.parse(String(raw)) as { id: number; method: keyof Requests; params: never }
        try {
          ws.send(JSON.stringify({ t: "reply", id, result: await hub.handlers[method](params, ws.data.viewer!) }))
        } catch (error) {
          ws.send(JSON.stringify({ t: "reply", id, error: errorText(error) }))
        }
      },
    },
  })

const listen = () => {
  try {
    return serve(PORT)
  } catch {
    return serve(0)
  }
}
const server = process.env.Z3ODE_STATE ? serve(0) : listen()

hub.chief.role = { url: `http://127.0.0.1:${server.port}/mcp`, token: chiefToken }

const endpoint = join(state, "endpoint.json")
writeFileSync(endpoint, JSON.stringify({ port: server.port, token }), { mode: 0o600 })
console.log(`READY ${server.port}`)
void hub.start()

// Quitting the window must not end an agent's turn, so this process leaves only when nobody watches and nothing runs.
let quiet = 0
setInterval(() => {
  quiet = hub.unattended ? quiet + 1 : 0
  if (quiet < 6) return
  hub.close()
  rmSync(endpoint, { force: true })
  process.exit(0)
}, 10_000)
