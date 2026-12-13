import icqq from "../../lib/adapter/icqq.js"

export class botOperate extends plugin {
  constructor() {
    super({
      name: "botOperate",
      dsc: "管理 ICQQ 账号在线状态",
      event: "message",
      priority: -Infinity,
      rule: [
        {
          reg: /^#(Bot|机器人)验证\s*(\d+)\s*[:：]\s*(.+)$/s,
          fnc: "Verify",
          permission: "master",
        },
        {
          reg: /^#(Bot|机器人)(上|下)线\s*\d+$/,
          fnc: "Operate",
          permission: "master",
        },
      ],
    })
  }

  Verify() {
    const match = this.e.msg.match(/^#(Bot|机器人)验证\s*(\d+)\s*[:：]\s*(.+)$/s)
    if (!match) return false
    const self_id = Number(match[2])
    const msg = match[3].trim()
    Bot.em(`verify.${self_id}`, {
      self_id,
      msg,
      reply: text => this.reply(text, true),
    })
  }

  async Operate() {
    const uin = Number(this.e.msg.match(/\d+$/)[0])
    const bot = icqq.clients.get(uin)
    if (!bot) return this.reply("Bot 不存在", true)
    if (this.e.msg.includes("上线")) {
      await this.reply("已发送上线操作", true)
      await icqq.login(uin)
    } else {
      await this.reply("已发送下线操作", true)
      await bot.logout()
    }
  }
}
