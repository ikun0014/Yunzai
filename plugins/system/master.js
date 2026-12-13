import fs from "node:fs/promises"
import { ulid } from "ulid"
import YAML from "yaml"
const codes = new Map()
const file = "config/config/other.yaml"
export class master extends plugin {
  constructor() {
    super({
      name: "设置主人",
      dsc: "设置主人",
      event: "message",
      priority: -Infinity,
      rule: [
        {
          reg: "^#设置主人验证码$",
          fnc: "code",
          permission: "master",
        },
        {
          reg: "^#设置主人$",
          fnc: "master",
        },
      ],
    })
  }

  code() {
    let msg = ""
    for (const [id, code] of codes) msg += `[${id}] ${code}\n`
    return this.reply(msg.trim() || "暂无验证码", true)
  }

  async edit(file, key, value) {
    const doc = YAML.parseDocument(await fs.readFile(file, "utf8"))
    const values = doc.get(key)
    if (values) {
      if (values.items.some(item => item.value == value)) return
      values.add(value)
    } else doc.set(key, [value])
    return fs.writeFile(file, doc.toString(), "utf8")
  }

  async master() {
    if (this.e.isMaster) return this.reply(`[${this.e.user_id}] 已经为主人`, true)

    const key = `${this.e.self_id}:${this.e.user_id}`
    const code = ulid()
    codes.set(key, code)
    logger.mark(`${logger.cyan(`[${this.e.user_id}]`)} 设置主人验证码 ${logger.green(code)}`)
    const pending = this.awaitContext()
    this.reply(`[${this.e.user_id}] 请输入验证码`, true)
    const response = await pending
    if (codes.get(key) !== code) return
    codes.delete(key)
    if (!response) return this.reply("操作超时已取消", true)
    if (response.msg?.trim().toUpperCase() !== code) return response.reply("验证码错误", true)
    await this.edit(file, "masterQQ", this.e.user_id)
    await this.edit(file, "master", key)
    return response.reply(`[${this.e.user_id}] 设置主人完成`, true)
  }
}
