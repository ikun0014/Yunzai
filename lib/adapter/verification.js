import { openTerminal } from "../tools/terminal.js"

const labels = {
  device: "设备验证",
  auth: "身份验证",
  slider: "滑块验证",
  sms: "短信验证",
  retry: "重新扫码",
}

// ICQQ 在触发事件前会把验证链接和手机号写到自己的日志。只在对应账号轮到输入时展示链接。
export function configureLoginLog(client) {
  const mark = client.logger.mark.bind(client.logger)
  const loginHint =
    /:\/\/|^(密保手机号|收到滑动验证码|收到登录保护|登录保护验证URL|发短信验证|访问URL完成验证)/
  client.logger.mark = (...args) => {
    if (
      !client.isOnline() &&
      args.some(value => typeof value === "string" && loginHint.test(value))
    )
      return
    return mark(...args)
  }
}

// 只在读输入时持有终端。验证码不回显、不入历史，也不交给日志或聊天消息处理。
async function readStep(step) {
  const { client, uin, type, url, canSms } = step
  console.log(`\n[ICQQ ${uin}] ${labels[type]} · 两分钟内完成，输入 q 取消`)
  if (url) console.log(url.replace(/[\x00-\x1f\x7f-\x9f]/g, ""))
  const ask = async (label, secret = false) =>
    (await step.terminal.ask(`[${uin}] ${label} > `, secret)).trim()
  if (type === "slider") {
    const nt = !!client.sig.nt_captcha
    const format = nt ? "ticket,randstr" : "ticket"
    console.log("请打开上方链接，手动完成 QQ 滑块验证。")
    while (true) {
      const value = await ask(`输入验证结果 ${format}（隐藏输入）`, true)
      if (/^q$/i.test(value)) return
      const parts = value.split(/[,，]/).map(part => part.trim())
      if (parts.every(Boolean) && (nt ? [2, 3].includes(parts.length) : parts.length === 1))
        return () => client.submitSlider(...parts)
      console.log(`请按 ${format} 格式填写完整的验证结果。`)
    }
  }
  if (type === "sms") {
    while (true) {
      const code = await ask("输入收到的 6 位短信验证码（隐藏输入）", true)
      if (/^q$/i.test(code)) return
      if (/^\d{6}$/.test(code)) return () => client.submitSmsCode(code)
      console.log("短信验证码应为 6 位数字。")
    }
  }
  if (type === "retry") {
    const value = await ask("回车获取新二维码，其他输入取消")
    if (!value) return () => client.fetchQrcode()
    return
  }
  if (url) console.log("请在手机 QQ 中打开上方链接，完成验证后回到这里。")
  const choices = []
  if (url) choices.push("验证完成后按回车继续登录")
  if (canSms) choices.push("输入 1 或「短信」申请验证码")
  while (true) {
    const value = await ask(choices.join("，或"))
    if (/^q$/i.test(value)) return
    if (url && (!value || value === "继续登录")) return () => client.login(uin)
    if (canSms && (value === "1" || value === "短信")) {
      step.sendingSms = true
      return () => client.sendSmsCode()
    }
  }
}

// 每个账号最多保留一个待验证步骤，多个账号按顺序使用同一个终端。
const pending = new Map()
let active

function release(step) {
  if (active !== step) return
  active = undefined
  clearTimeout(step.timer)
  step.terminal?.close()
}

export function cancelVerification(uin) {
  const step = pending.get(uin)
  if (!step) return
  pending.delete(uin)
  release(step)
  if (!active && pending.size) queueMicrotask(next)
}

async function next() {
  if (active || !pending.size) return
  const step = pending.values().next().value
  active = step
  const { client, uin, session } = step
  const current = () =>
    pending.get(uin) === step && client.sessionGeneration === session && !client.isOnline()
  try {
    if (!current()) return
    step.timer = setTimeout(() => {
      const expired = current()
      cancelVerification(uin)
      if (expired) Bot.makeLog("warn", `${labels[step.type]}已超时，请重新登录`, uin)
    }, 120000)
    step.terminal = openTerminal(() => process.emit("SIGINT"))
    const submit = await readStep(step)
    step.terminal.close()
    step.terminal = undefined
    if (!current()) return
    if (!submit) return Bot.makeLog("info", "已取消本次验证，可重新登录", uin)
    // 提交也有独立的等待上限，避免网络请求挂起时阻塞其他账号。
    step.timer.refresh()
    await submit()
    // 申请短信时可能先触发滑块。新事件会替换本步骤，只有最后一次提交才询问短信码。
    if (step.sendingSms && current()) promptVerification(client, uin, "sms")
  } catch (err) {
    if (pending.get(uin) === step && err?.name !== "AbortError")
      Bot.makeLog("warn", `${labels[step.type]}失败，请重新登录`, uin)
  } finally {
    if (pending.get(uin) === step) cancelVerification(uin)
  }
}

export function promptVerification(client, uin, type, { url, phone } = {}) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || global.start_type === "pm2") {
    cancelVerification(uin)
    return Bot.makeLog("warn", `请在本机前台运行 node . 完成${labels[type]}`, uin)
  }
  const canSms = type === "device" && !!(phone || client.sig.nt_challenge)
  if (!url && !canSms && type !== "sms" && type !== "retry") {
    cancelVerification(uin)
    return Bot.makeLog("warn", `${labels[type]}缺少验证链接，请重新登录`, uin)
  }
  // 直接替换原条目，保持排队顺序，让同一账号连续完成滑块和短信验证。
  const previous = pending.get(uin)
  if (previous) release(previous)
  const session = client.sessionGeneration
  const sendingSms = type === "slider" && previous?.session === session && previous?.sendingSms
  pending.set(uin, { client, uin, session, type, url, canSms, sendingSms })
  if (active) Bot.makeLog("info", `${labels[type]}等待前一个账号完成`, uin)
  else queueMicrotask(next)
}
