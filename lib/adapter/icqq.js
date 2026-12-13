import path from "node:path"
import { createInterface } from "node:readline"
import { setTimeout as sleep } from "node:timers/promises"
import { createClient, core, genDmMessageId, genGroupMessageId } from "@icqqjs/icqq"
import cfg from "../config/config.js"

// ICQQ 已按层级触发事件。这里只订阅顶层事件，由 Bot.em 分发给各级插件。
function dispatch(client, event) {
  if (Bot.bots[client.uin] !== client) return
  const type = event.post_type
  if (event.detail_type === "guild") {
    event.message_type = "guild"
    event.user_id = event.sender.tiny_id
  }
  if (type === "message") {
    if (event.atme) event.atBot = true
    const source = event.source
    if (source && (event.message_type === "group" || event.message_type === "private")) {
      const { user_id, seq, rand, time } = source
      event.reply_id = event.group_id
        ? genGroupMessageId(event.group_id, user_id, Number(seq), rand, time)
        : genDmMessageId(event.user_id, Number(seq), rand, time, Number(user_id === client.uin))
      event.getReply = () => client.getMsg(event.reply_id)
    }
  }
  const name = [type, event[`${type}_type`], event.sub_type].filter(Boolean).join(".")
  Bot.em(name, event)
}

class IcqqAdapter {
  id = "QQ"
  name = "ICQQ"
  clients = new Map()
  prompts = new Map()

  load() {
    if (this.clients.size) return
    const { accounts, ...defaults } = cfg.icqq
    if (!Array.isArray(accounts) || !accounts.length) {
      logger.warn("请在交互式终端运行 node . setup，或编辑 config/config/icqq.yaml 添加账号后重启")
      return
    }
    const cleanup = []
    for (const account of accounts) {
      const uin = Number(typeof account === "object" ? account?.uin : account)
      if (!Number.isSafeInteger(uin) || uin <= 0 || uin > 0xffffffff || this.clients.has(uin)) {
        logger.warn("跳过无效或重复的 ICQQ 账号，请检查 config/config/icqq.yaml")
        continue
      }
      try {
        const { password, data_dir, ...options } = {
          ...defaults,
          ...(typeof account === "object" ? account : {}),
        }
        delete options.uin
        const client = createClient({
          log_level: cfg.bot.log_level,
          cache_group_member: cfg.bot.cache_group_member,
          ...options,
          data_dir: path.join(data_dir || "data/icqq", String(uin)),
        })
        cleanup.push(this.bind(client, uin))
        this.clients.set(uin, client)
        client.login(uin, password ? String(password) : undefined).catch(err => {
          Bot.makeLog("error", ["ICQQ 登录失败", err], uin)
        })
      } catch (err) {
        Bot.makeLog("error", ["ICQQ 初始化失败", err], uin)
      }
    }
    Bot.once("exit", async () => {
      this.clients.clear()
      await Promise.allSettled(cleanup.map(close => close()))
    })
  }

  bind(client, uin) {
    Object.defineProperty(client, "adapter", { value: this })
    client.version = { id: this.id, name: this.name, version: client.pkg.version }
    client.avatar = client.pickFriend(uin).getAvatarUrl()
    const dispose = []
    const on = (name, fn) => dispose.push(client.on(name, fn))
    let qr
    const cancelLogin = () => {
      qr?.abort()
      qr = null
      this.clearPrompt(uin)
    }
    on("system.login.qrcode", () => {
      cancelLogin()
      qr = new AbortController()
      this.scan(client, uin, qr.signal).catch(err => {
        if (err.name !== "AbortError") Bot.makeLog("error", err, uin)
      })
    })
    for (const type of ["slider", "device", "auth"])
      on(`system.login.${type}`, () => {
        cancelLogin()
        this.prompt(client, uin, type)
      })
    on("system.login.error", ({ code, message }) => {
      cancelLogin()
      if (!client.isOnline()) Bot.disconnectBot(uin, client)
      Bot.makeLog("error", [`ICQQ 登录失败 (${code})`, message], uin)
    })
    on("system.online", () => {
      cancelLogin()
      if (client.uin !== uin) {
        client.terminate()
        return Bot.makeLog("error", "登录账号与配置不一致，已断开", uin)
      }
      if (Bot.bots[uin] === client) return
      Bot.bots[uin] = client
      if (!Bot.uin.includes(uin)) Bot.uin.push(uin)
      Bot.makeLog("mark", "ICQQ 已上线", uin)
      Bot.em(`connect.${uin}`, { self_id: uin })
    })
    // ICQQ 会将同一事件依次传给子级和父级，保留原因并只清理、分发一次。
    const reasons = new WeakMap()
    on("system.offline.network", event => reasons.set(event, "network"))
    on("system.offline.kickoff", event => reasons.set(event, "kickoff"))
    on("system.offline", event => {
      cancelLogin()
      Bot.disconnectBot(uin, client)
      const reason = reasons.get(event)
      const label = { network: "网络断开", kickoff: "被动下线" }[reason] || "已下线"
      Bot.makeLog("warn", [`ICQQ ${label}`, event.message], uin)
      const name = reason ? `system.offline.${reason}` : "system.offline"
      Bot.em(name, { ...event, self_id: uin, bot: client })
    })
    for (const name of ["message", "notice", "request"])
      on(name, event => {
        try {
          dispatch(client, event)
        } catch (err) {
          Bot.makeLog("error", [`ICQQ 处理 ${name} 事件失败`, err], uin)
        }
      })

    return async () => {
      cancelLogin()
      for (const off of dispose) off()
      Bot.disconnectBot(uin, client)
      try {
        await client.logout()
      } catch (err) {
        client.terminate()
        Bot.makeLog("warn", ["ICQQ 下线失败", err], uin)
      }
    }
  }

  async scan(client, uin, signal) {
    Bot.makeLog("mark", "请使用对应 QQ 扫码，确认后自动登录", uin)
    const { WaitingForScan, WaitingForConfirm } = core.QrcodeResult
    const deadline = Date.now() + 120000
    while (Date.now() < deadline) {
      await sleep(2000, undefined, { signal })
      const result = await client.queryQrcodeResult()
      if (signal.aborted || client.isOnline()) return
      // 查询遇到临时网络错误时 ICQQ 返回 -1，仍受本次扫码截止时间限制。
      if (
        result.retcode === -1 ||
        result.retcode === WaitingForScan ||
        result.retcode === WaitingForConfirm
      )
        continue
      if (result.retcode !== 0) break
      if (result.uin !== uin) throw Error("扫码账号与配置不一致，请使用配置的 QQ 重新登录")
      return client.qrcodeLogin()
    }
    Bot.makeLog("warn", "扫码已取消或超时，请重新登录", uin)
  }

  // 所有账号共用一个临时控制台，避免多个客户端同时消费同一次输入。
  prompt(client, uin, type) {
    if (!process.stdin.isTTY)
      return Bot.makeLog("warn", "请在交互式终端前台启动以完成登录验证", uin)
    if (!this.input) {
      this.input = createInterface({ input: process.stdin, output: process.stdout })
      this.input.on("line", line => {
        const [id, answer] = line.trim().split(/\s+/, 2)
        const uin = Number(id)
        const prompt = this.prompts.get(uin)
        if (!prompt || !answer) return
        this.clearPrompt(uin)
        prompt.submit(answer).catch(err => Bot.makeLog("error", err, uin))
      })
    }
    const submit = answer =>
      type === "slider" ? client.submitSlider(...answer.split(",")) : client.login(uin)
    const timer = setTimeout(() => this.clearPrompt(uin), 120000)
    this.prompts.set(uin, { submit, timer })
    const hint = type === "slider" ? "滑动验证结果" : "确认"
    Bot.makeLog("mark", `完成验证后请在本机控制台输入「${uin} ${hint}」`, uin)
  }

  clearPrompt(uin) {
    clearTimeout(this.prompts.get(uin)?.timer)
    this.prompts.delete(uin)
    if (!this.prompts.size && this.input) {
      this.input.close()
      this.input = null
    }
  }
}

export default new IcqqAdapter()
