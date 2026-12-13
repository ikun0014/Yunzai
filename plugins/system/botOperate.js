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
          reg: /^#(Bot|机器人)(上|下)线\s*\d+$/,
          fnc: "Operate",
          permission: "master",
        },
      ],
    })
  }

  async Operate() {
    const uin = Number(this.e.msg.match(/\d+$/)[0])
    const bot = icqq.clients.get(uin)
    if (!bot) return this.reply("Bot 不存在", true)
    if (this.e.msg.includes("上线")) {
      await this.reply("已发送上线操作", true)
      await bot.login(uin)
    } else {
      await this.reply("已发送下线操作", true)
      await bot.logout()
    }
  }
}
