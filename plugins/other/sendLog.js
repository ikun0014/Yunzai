import fs from "node:fs/promises"
import moment from "moment"

export class sendLog extends plugin {
  constructor() {
    super({
      name: "发送日志",
      dsc: "发送最近100条运行日志",
      event: "message",
      priority: -Infinity,
      rule: [
        {
          reg: "^#(运行|错误)*日志[0-9]*(.*)",
          fnc: "sendLog",
          permission: "master",
        },
      ],
    })

    this.lineNum = 100
    this.maxNum = 1000

    this.logFile = `logs/command.${moment().format("YYYY-MM-DD")}.log`
    this.errFile = "logs/error.log"
  }

  async sendLog() {
    let lineNum = this.e.msg.match(/\d+/g)
    if (lineNum) {
      this.lineNum = lineNum[0]
    } else {
      this.keyWord = this.e.msg.replace(/#|运行|错误|日志|\d/g, "")
    }

    let logFile = this.logFile
    let type = "运行"
    if (this.e.msg.includes("错误")) {
      logFile = this.errFile
      type = "错误"
    }

    if (this.keyWord) type = this.keyWord

    const log = await this.getLog(logFile)

    if (!log.length) return this.reply(`暂无相关日志：${type}`)

    return this.reply(
      await Bot.makeForwardArray([`最近${log.length}条${type}日志`, log.join("\n")]),
    )
  }

  /** 从文件尾部按块读取，先按换行字节切分再解码，避免截断跨块的中文。 */
  async getLog(logFile) {
    const limit = this.keyWord ? this.maxNum : Math.min(Number(this.lineNum), this.maxNum)
    const lines = []
    let remaining = 1024 * 1024
    const add = bytes => {
      const length = Math.min(bytes.length, 64 * 1024, remaining - 1)
      const line = bytes.toString("utf8", 0, length).replace(/[\r\uFFFD]$/, "")
      if (!line || (this.keyWord && !line.includes(this.keyWord))) return
      lines.push(line.replace(/\x1b\[[0-9;]*m/g, ""))
      remaining -= length + 1
    }
    let file
    try {
      file = await fs.open(logFile, "r")
      let end = (await file.stat()).size
      const block = Buffer.allocUnsafe(64 * 1024)
      let tail = Buffer.alloc(0)
      while (end > 0 && lines.length < limit && remaining > 1) {
        const length = Math.min(end, block.length)
        end -= length
        let offset = 0
        while (offset < length) {
          const { bytesRead } = await file.read(block, offset, length - offset, end + offset)
          if (!bytesRead) return lines
          offset += bytesRead
        }
        const chunk = Buffer.concat([block.subarray(0, length), tail])
        let right = chunk.length
        while (right > 0 && lines.length < limit && remaining > 1) {
          const newline = chunk.lastIndexOf(10, right - 1)
          if (newline < 0) break
          add(chunk.subarray(newline + 1, right))
          right = newline
        }
        // 超长单行只保留开头，避免没有换行的日志占满内存。
        tail = chunk.subarray(0, Math.min(right, block.length))
      }
      if (lines.length < limit && remaining > 1) add(tail)
      return lines
    } catch (err) {
      if (err.code === "ENOENT") return []
      throw err
    } finally {
      await file?.close()
    }
  }
}
