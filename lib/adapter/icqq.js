import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { createClient, core, genDmMessageId, genGroupMessageId } from "@icqqjs/icqq"
import cfg from "../config/config.js"
import {
  cancelVerification,
  completeVerification,
  configureLoginLog,
  notifyLoginError,
  notifyVerification,
  startVerification,
} from "./verification.js"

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
  passwords = new Map()

  login(uin) {
    const client = this.clients.get(uin)
    if (!client) return
    return client.login(uin, this.passwords.get(uin))
  }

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
        const pwd = password ? String(password) : undefined
        const client = createClient({
          log_level: cfg.bot.log_level,
          cache_group_member: cfg.bot.cache_group_member,
          ...options,
          data_dir: path.join(data_dir || "data/icqq", String(uin)),
        })
        cleanup.push(this.bind(client, uin, pwd))
        this.clients.set(uin, client)
        if (pwd) this.passwords.set(uin, pwd)
        client.login(uin, pwd).catch(err => {
          Bot.makeLog("error", ["ICQQ 登录失败", err], uin)
        })
      } catch (err) {
        Bot.makeLog("error", ["ICQQ 初始化失败", err], uin)
      }
    }
    Bot.once("exit", async () => {
      this.clients.clear()
      this.passwords.clear()
      await Promise.allSettled(cleanup.map(close => close()))
    })
  }

  bind(client, uin, password) {
    Object.defineProperty(client, "adapter", { value: this })
    client.version = { id: this.id, name: this.name, version: client.pkg.version }
    client.avatar = client.pickFriend(uin).getAvatarUrl()
    configureLoginLog(client)
    const dispose = []
    const on = (name, fn) => dispose.push(client.on(name, fn))
    let qr
    const cancelLogin = () => {
      qr?.abort()
      qr = null
      cancelVerification(uin)
    }
    on("system.login.qrcode", data => {
      cancelLogin()
      Bot.em("system.login.qrcode", { ...data, self_id: uin })
      if (data?.image && global.segment?.image) {
        notifyVerification(uin, [`[${uin}] 扫码登录`, global.segment.image(data.image)])
      }
      qr = new AbortController()
      const { signal } = qr
      const session = client.sessionGeneration
      this.scan(client, uin, signal).catch(() => {
        if (signal.aborted || client.isOnline() || client.sessionGeneration !== session) return
        Bot.makeLog("warn", "扫码登录失败，请重新扫码", uin)
        notifyVerification(uin, `[${uin}] 扫码登录失败，发送 #Bot上线${uin} 重新登录`)
        startVerification(client, uin, "retry", {}, password)
      })
    })
    for (const type of ["slider", "device", "auth"])
      on(`system.login.${type}`, data => {
        qr?.abort()
        qr = null
        Bot.em(`system.login.${type}`, { ...data, self_id: uin })
        startVerification(client, uin, type, data, password)
      })
    on("system.login.error", data => {
      Bot.em("system.login.error", { ...data, self_id: uin })
      notifyLoginError(uin, data)
      qr?.abort()
      qr = null
      if (!client.isOnline()) Bot.disconnectBot(uin, client)
      Bot.makeLog("error", [`ICQQ 登录失败 (${data?.code})`, data?.message], uin)
    })
    on("system.online", data => {
      qr?.abort()
      qr = null
      if (client.uin !== uin) {
        cancelVerification(uin)
        client.terminate()
        return Bot.makeLog("error", "登录账号与配置不一致，已断开", uin)
      }
      if (Bot.bots[uin] === client) {
        cancelVerification(uin)
        return
      }
      Bot.bots[uin] = client
      if (!Bot.uin.includes(uin)) Bot.uin.push(uin)
      completeVerification(uin)
      Bot.makeLog("mark", "ICQQ 已上线", uin)
      Bot.em("system.online", { ...data, self_id: uin })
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
    Bot.makeLog("mark", "请在两分钟内使用对应的手机 QQ 扫码，确认后自动登录", uin)
    const { WaitingForScan, WaitingForConfirm, Timeout, Canceled } = core.QrcodeResult
    const session = client.sessionGeneration
    const current = () =>
      !signal.aborted && !client.isOnline() && session === client.sessionGeneration
    const deadline = Date.now() + 120000
    let scanned = false
    let reason = "扫码已超时"
    while (Date.now() < deadline) {
      await sleep(2000, undefined, { signal })
      if (!current()) return
      if (Date.now() >= deadline) break
      const result = await client.queryQrcodeResult()
      if (!current()) return
      if (Date.now() >= deadline) break
      // 临时网络错误返回 -1，仍受本次扫码截止时间限制。
      if (result.retcode === -1 || result.retcode === WaitingForScan) continue
      if (result.retcode === WaitingForConfirm) {
        if (!scanned) Bot.makeLog("mark", "已扫码，请在手机 QQ 上确认登录", uin)
        scanned = true
        continue
      }
      if (result.retcode === 0) {
        if (result.uin === uin) return client.qrcodeLogin()
        reason = "扫码账号与配置不一致，请使用配置的 QQ 重新扫码"
      } else if (result.retcode === Canceled) reason = "已在手机上取消扫码"
      else if (result.retcode !== Timeout) reason = `扫码失败（${result.retcode}）`
      break
    }
    Bot.makeLog("warn", reason, uin)
    notifyVerification(uin, `[${uin}] ${reason}，发送 #Bot上线${uin} 重新登录`)
    startVerification(client, uin, "retry")
  }
}

export default new IcqqAdapter()
