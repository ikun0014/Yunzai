import { createInterface } from "node:readline/promises"
import { Writable } from "node:stream"

export function openTerminal(onInterrupt) {
  let hidden = false
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) process.stdout.write(chunk)
      done()
    },
  })
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  const controller = new AbortController()
  rl.once("SIGINT", () => {
    rl.close()
    onInterrupt?.()
  })
  rl.once("close", () => controller.abort())

  async function ask(label, secret = false) {
    const { signal } = controller
    signal.throwIfAborted()
    if (secret) process.stdout.write(label)
    hidden = secret
    try {
      const value = await rl.question(secret ? "" : label, { signal })
      return secret ? value : value.trim()
    } finally {
      hidden = false
      if (secret) process.stdout.write("\n")
    }
  }
  return { ask, close: () => rl.close() }
}
