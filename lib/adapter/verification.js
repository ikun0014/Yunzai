import { setTimeout as sleep } from "node:timers/promises"
import { openTerminal } from "../tools/terminal.js"

const labels = {
  device: "设备验证",
  auth: "身份验证",
  slider: "滑块验证",
  retry: "重新扫码",
}

const sessions = new Map()
const terminalQueue = new Map()
let activeTerminal

function isInteractiveTerminal() {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY && global.start_type !== "systemd")
}

function getLogText(msg) {
  if (!Array.isArray(msg)) return String(msg)
  return msg
    .filter(item => typeof item === "string" || typeof item === "number")
    .join(" ")
    .trim()
}

async function sendToMaster(uin, msg, reply) {
  const text = getLogText(msg)
  if (text) Bot.makeLog("mark", text, uin)
  if (typeof reply === "function") {
    try {
      await reply(msg)
    } catch (err) {
      Bot.makeLog("error", ["发送验证回复失败", err], uin)
    }
    return
  }
  const onlineBots = Bot.uin?.filter?.(id => id != uin) || []
  if (!onlineBots.length) return
  try {
    await Bot.sendMasterMsg(msg, onlineBots)
  } catch (err) {
    Bot.makeLog("error", ["通知主人验证信息失败", err], uin)
  }
}

function notifySession(state, msg) {
  return sendToMaster(state.uin, msg, state.reply)
}

function releaseTerminal(entry) {
  if (activeTerminal !== entry) return
  activeTerminal = undefined
  entry.terminal?.close()
  entry.terminal = undefined
  if (terminalQueue.size) queueMicrotask(runTerminalQueue)
}

async function runTerminalQueue() {
  if (activeTerminal || !terminalQueue.size) return
  const entry = terminalQueue.values().next().value
  terminalQueue.delete(entry.uin)
  activeTerminal = entry
  try {
    entry.terminal = openTerminal(() => process.emit("SIGINT"))
    while (!entry.signal.aborted) {
      const answer = await entry.terminal.ask(entry.prompt)
      if (!answer && !entry.allowEmpty) continue
      if (/^q$/i.test(answer)) entry.onCancel()
      else entry.onValue(answer)
      break
    }
  } catch (err) {
    if (err?.name !== "AbortError" && !entry.signal.aborted) {
      Bot.makeLog("debug", ["终端读取验证输入结束", err], entry.uin)
    }
  } finally {
    releaseTerminal(entry)
  }
}

function waitTerminalInput(uin, prompt, signal, onValue, onCancel, allowEmpty = false) {
  if (!isInteractiveTerminal() || signal.aborted) return () => {}
  const prev = terminalQueue.get(uin)
  if (prev) terminalQueue.delete(uin)
  if (activeTerminal?.uin === uin) releaseTerminal(activeTerminal)

  const entry = { uin, prompt, signal, onValue, onCancel, allowEmpty, terminal: undefined }
  terminalQueue.set(uin, entry)
  if (!activeTerminal) queueMicrotask(runTerminalQueue)

  return () => {
    if (terminalQueue.get(uin) === entry) terminalQueue.delete(uin)
    if (activeTerminal === entry) releaseTerminal(entry)
  }
}

function waitSessionInput(state, promptLabel) {
  const { uin, controller } = state
  const { signal } = controller
  if (signal.aborted) return Promise.resolve(undefined)

  return new Promise(resolve => {
    let settled = false
    let cleanupTerminal = () => {}

    const finish = value => {
      if (settled) return
      settled = true
      Bot.off(`verify.${uin}`, onVerify)
      signal.removeEventListener("abort", onAbort)
      cleanupTerminal()
      resolve(value)
    }

    const onVerify = data => {
      if (!data) return
      const text = String(data.msg ?? "").trim()
      if (!text) return
      if (typeof data.reply === "function") state.reply = data.reply
      state.usedChat = true
      finish(text)
    }

    const onAbort = () => finish(undefined)

    Bot.on(`verify.${uin}`, onVerify)
    signal.addEventListener("abort", onAbort, { once: true })
    cleanupTerminal = waitTerminalInput(
      uin,
      `[${uin}] ${promptLabel}（输入 q 取消）> `,
      signal,
      value => finish(value),
      () => {
        Bot.makeLog("info", "已取消本次验证，可重新登录", uin)
        cancelVerification(uin)
        finish(undefined)
      },
    )
  })
}

async function handleRetry(state) {
  if (!isInteractiveTerminal()) return
  const { client, uin, controller } = state
  const { signal } = controller
  const answer = await new Promise(resolve => {
    let settled = false
    let cleanupTerminal = () => {}
    const finish = value => {
      if (settled) return
      settled = true
      signal.removeEventListener("abort", onAbort)
      cleanupTerminal()
      resolve(value)
    }
    const onAbort = () => finish(undefined)
    signal.addEventListener("abort", onAbort, { once: true })
    cleanupTerminal = waitTerminalInput(
      uin,
      `[${uin}] 回车获取新二维码，其他输入取消 > `,
      signal,
      value => finish(value),
      () => finish("q"),
      true,
    )
  })
  if (answer === "" && !signal.aborted && sessions.get(uin) === state) {
    await client.fetchQrcode()
  }
}

async function handleSlider(state, data, isCurrent, send, get, getTips) {
  const { client, uin, controller } = state
  const { signal } = controller
  if (!data?.url) return Bot.makeLog("warn", `${labels.slider}缺少验证链接，请重新登录`, uin)

  const fnc = {}
  const onAbort = () => fnc.close?.()
  signal.addEventListener("abort", onAbort, { once: true })

  try {
    if (client.useNTLogin || client.sig?.nt_captcha) {
      const url = `https://captcha-nt-api.928100.xyz/?key=${uin}`
      for (;;) {
        if (!isCurrent()) return
        const res = await (await fetch(url, { signal })).json()
        Bot.makeLog("debug", ["Ticket", res], uin)
        if (res.status == "0") break
        await sleep(3000, undefined, { signal })
      }
      if (!isCurrent()) return
      await send(
        `[${uin}] 请打开下方链接完成滑动验证\n` +
          `https://CapNT.928100.xyz?${new URL(data.url).searchParams.toString()}`,
      )
      fnc.ticket = async () => {
        const res = await (await fetch(url, { signal })).json()
        Bot.makeLog("debug", ["Ticket", res], uin)
        if (res.status != "0" && res.ticket && res.randstr) return `${res.ticket},${res.randstr}`
      }
    } else {
      await send(
        `[${uin}] 请选择滑动验证方式\n` +
          `Bot 与浏览器处于同一网络下推荐网页，否则网页反代\n\n` +
          `网页反代验证：${getTips}网页反代\n` +
          `网页验证：${getTips}网页\n` +
          `请求码验证：${getTips}请求码\n` +
          `手动验证：${getTips}ticket\n` +
          data.url,
      )
      const msg = await get("请输入滑动验证方式（网页反代/网页/请求码/ticket）")
      if (!msg || !isCurrent()) return
      switch (msg) {
        case "网页反代": {
          const url = `https://GT.928100.xyz/captcha/slider?key=${uin}`
          const ws = new WebSocket(url.replace(/^http/, "ws"))
          const wsSend = payload => {
            Bot.makeLog("debug", [`发送 ${url}`, payload], uin)
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload))
          }
          let ticket
          fnc.ticket = () => {
            if (ticket instanceof Error) throw ticket
            return ticket
          }
          fnc.close = () => {
            if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
              ws.close()
            }
          }
          ws.onclose = () => {
            Bot.makeLog("debug", `连接关闭 ${url}`, uin)
            ticket ??= Error(`连接关闭 ${url}`)
          }
          ws.onerror = event => {
            const error = event?.error ?? event?.message ?? event
            Bot.makeLog("debug", [`连接错误 ${url}`, error], uin)
            ticket ??= Error(`连接错误 ${url}`, { cause: error })
            fnc.close()
          }
          ws.onopen = () => {
            wsSend({ type: "register", payload: { url: data.url } })
            send(url)
          }
          ws.onmessage = async event => {
            try {
              const parsed = JSON.parse(event.data)
              Bot.makeLog("debug", [`收到 ${url}`, parsed], uin)
              switch (parsed.type) {
                case "ticket":
                  ticket = parsed.payload?.ticket
                  fnc.close()
                  break
                case "handle": {
                  const { url: reqUrl, ...opts } = parsed.payload || {}
                  const req = await fetch(reqUrl, { ...opts, signal })
                  parsed.payload = {
                    result: Buffer.from(await req.arrayBuffer()).toString("base64"),
                    headers: Object.fromEntries(req.headers.entries()),
                  }
                  wsSend(parsed)
                  break
                }
                default:
                  Bot.makeLog("info", parsed, uin)
              }
            } catch (err) {
              if (err?.name !== "AbortError") Bot.makeLog("error", err, uin)
            }
          }
          break
        }
        case "网页": {
          const url = `https://GT.928100.xyz/captcha/slider?key=${uin}`
          await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: data.url }),
            signal,
          })
          await send(url)

          fnc.ticket = async () => {
            const res = await (
              await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ submit: uin }),
                signal,
              })
            ).json()
            return res.data?.ticket
          }
          break
        }
        case "请求码": {
          const url = data.url.replace("ssl.captcha.qq.com", "txhelper.glitch.me")
          const code = await (await fetch(url, { signal })).text()
          await send(code)

          fnc.ticket = async () => {
            const res = await (await fetch(url, { signal })).text()
            if (res !== code) return res
          }
          break
        }
        default:
          return await client.submitSlider(msg)
      }
    }

    for (let i = 0; i < 60; i++) {
      await sleep(3000, undefined, { signal })
      if (!isCurrent()) return
      const ticket = await fnc.ticket()
      if (ticket) return await client.submitSlider(ticket)
    }
    if (isCurrent()) await send(`[${uin}] 滑动验证超时，发送 #Bot上线${uin} 重新登录`)
  } catch (err) {
    if (err?.name === "AbortError" || !isCurrent()) return
    Bot.makeLog("error", err, uin)
    await send(`[${uin}] 滑动验证错误，发送 #Bot上线${uin} 重新登录`)
  } finally {
    signal.removeEventListener("abort", onAbort)
    fnc.close?.()
  }
}

async function submitDeviceSms(client, isCurrent, send, get, getTips) {
  await client.sendSmsCode()
  if (!isCurrent()) return
  await send(`[${client.uin}] 短信已发送，${getTips}验证码`)
  const code = await get("请输入短信验证码")
  if (!code || !isCurrent()) return
  return client.submitSmsCode(code)
}

async function handleDevice(state, data, password, isCurrent, send, get, getTips) {
  const { client, uin } = state
  const canSms = Boolean(data?.phone || client.sig?.nt_challenge)
  if (!data?.url && !canSms) {
    return Bot.makeLog("warn", `${labels.device}缺少验证链接，请重新登录`, uin)
  }

  if (client.useNTLogin) {
    await send(
      `[${uin}] 触发设备验证\n` +
        `请在QQ内点击下方链接完成验证, 复制到浏览器无效\n` +
        (canSms ? `短信验证：${getTips}短信\n` : "") +
        `通过验证后${getTips}继续登录\n\n` +
        (data?.url || ""),
    )
    while (isCurrent()) {
      const msg = await get(canSms ? "输入 短信 或 继续登录" : "验证完成后输入 继续登录")
      if (!msg || !isCurrent()) return
      if (canSms && msg === "短信") {
        return submitDeviceSms(client, isCurrent, send, get, getTips)
      }
      if (msg === "继续登录") {
        return client.login(uin, password)
      }
    }
    return
  }

  await send(
    `[${uin}] 请选择设备锁验证方式\n` +
      `短信验证：${getTips}短信\n` +
      `扫码验证：扫码完成后，${getTips}继续登录\n` +
      (data?.url || ""),
  )
  while (isCurrent()) {
    const msg = await get("输入 短信 或 继续登录")
    if (!msg || !isCurrent()) return
    if (msg === "短信") {
      return submitDeviceSms(client, isCurrent, send, get, getTips)
    }
    if (msg === "继续登录") {
      return client.login(uin, password)
    }
  }
}

async function handleAuth(state, data, password, isCurrent, send) {
  const { client, uin, controller } = state
  const { signal } = controller
  if (!data?.url || !data?.device) {
    return Bot.makeLog("warn", `${labels.auth}缺少验证信息，请重新登录`, uin)
  }

  const url = path => `https://captcha-api.928100.xyz/${path}?uin=${uin}`
  await send(`[${uin}] 请打开下方链接完成登录验证\nhttps://Auth.928100.xyz?uin=${uin}`)

  const checkStatus = async () => {
    for (let i = 0; i < 60; i++) {
      if (!isCurrent()) return
      try {
        const res = await (await fetch(url("get-verify-status"), { signal })).json()
        if (res.status === 1) return await client.login(uin, password)
        if (res.status !== 0) Bot.makeLog("warn", ["验证错误", res], uin)
      } catch (err) {
        if (err?.name === "AbortError" || !isCurrent()) return
        Bot.makeLog("error", ["验证请求错误", err], uin)
      }
      await sleep(5000, undefined, { signal })
    }
    if (isCurrent()) await send(`[${uin}] 登录验证超时，发送 #Bot上线${uin} 重新登录`)
  }

  try {
    try {
      const res = await (await fetch(url("query-bound-phone"), { signal })).json()
      if (res?.retcode === 0) {
        Bot.makeLog("info", "存在设备信息缓存，开始登录验证", uin)
        return await checkStatus()
      }
    } catch (err) {
      if (err?.name === "AbortError" || !isCurrent()) return
      Bot.makeLog("warn", ["查询设备信息缓存失败", err], uin)
    }

    let ticket
    for (let i = 0; i < 60; i++) {
      if (!isCurrent()) return
      try {
        const res = await (await fetch(url("get-ticket"), { signal })).json()
        if (res.status === 0 && res.data?.ticket && res.data?.randstr) {
          ticket = res.data
          break
        }
        if (res.status !== 1) Bot.makeLog("warn", ["ticket 错误", res], uin)
      } catch (err) {
        if (err?.name === "AbortError" || !isCurrent()) return
        Bot.makeLog("error", ["ticket 请求错误", err], uin)
      }
      await sleep(5000, undefined, { signal })
    }
    if (!isCurrent()) return
    if (!ticket) return await send(`[${uin}] ticket 验证超时，发送 #Bot上线${uin} 重新登录`)

    const sig = decodeURIComponent(data.url).match(/sig=([^&]+)/)?.[1]
    if (!sig) Bot.makeLog("warn", ["sig 提取失败", data], uin)

    const payload = {
      version: client.apk.ver,
      sig,
      ticket: ticket.ticket,
      randstr: ticket.randstr,
      guid: data.device.guid,
      qimei: data.device.qimei,
      appid: data.device.subappid,
    }
    Bot.makeLog("info", ["上传设备信息", payload], uin)

    for (let i = 0; i < 5; i++) {
      if (!isCurrent()) return
      try {
        const res = await (
          await fetch(url("upload-qqInfo"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal,
          })
        ).json()

        if (res.status === 0) {
          Bot.makeLog("info", "设备信息上传成功，开始登录验证", uin)
          return await checkStatus()
        }
        Bot.makeLog("warn", ["设备信息错误", res], uin)
      } catch (err) {
        if (err?.name === "AbortError" || !isCurrent()) return
        Bot.makeLog("error", ["设备信息上传错误", err], uin)
      }
      await sleep(5000, undefined, { signal })
    }
    if (isCurrent()) await send(`[${uin}] 设备信息上传超时，发送 #Bot上线${uin} 重新登录`)
  } catch (err) {
    if (err?.name !== "AbortError" && isCurrent()) {
      Bot.makeLog("error", ["身份验证异常", err], uin)
    }
  }
}

// ICQQ 在触发事件前会把验证链接和手机号写到自己的日志。只在对应账号轮到处理时展示。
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

export function cancelVerification(uin) {
  const state = sessions.get(uin)
  if (state) {
    sessions.delete(uin)
    state.controller.abort()
  }
  terminalQueue.delete(uin)
  if (activeTerminal?.uin === uin) releaseTerminal(activeTerminal)
}

export function notifyVerification(uin, msg) {
  const state = sessions.get(uin)
  if (state) return notifySession(state, msg)
  return sendToMaster(uin, msg)
}

export async function completeVerification(uin) {
  const state = sessions.get(uin)
  if (state?.usedChat && typeof state.reply === "function") {
    await notifySession(state, `[${uin}] 登录完成`)
  }
  cancelVerification(uin)
}

export async function notifyLoginError(uin, data) {
  const msg = `[${uin}] 登录错误：${data?.message}(${data?.code})\n发送 #Bot上线${uin} 重新登录`
  await notifyVerification(uin, msg)
  cancelVerification(uin)
}

export function startVerification(client, uin, type, data = {}, password) {
  cancelVerification(uin)
  const state = {
    client,
    uin,
    session: client.sessionGeneration,
    controller: new AbortController(),
    reply: null,
    usedChat: false,
  }
  sessions.set(uin, state)

  const isCurrent = () =>
    sessions.get(uin) === state &&
    !state.controller.signal.aborted &&
    client.sessionGeneration === state.session &&
    !client.isOnline()

  const send = msg => notifySession(state, msg)
  const get = promptLabel => waitSessionInput(state, promptLabel)
  const getTips = `发送 #Bot验证${uin}:`

  let task
  switch (type) {
    case "retry":
      task = handleRetry(state)
      break
    case "slider":
      task = handleSlider(state, data, isCurrent, send, get, getTips)
      break
    case "device":
      task = handleDevice(state, data, password, isCurrent, send, get, getTips)
      break
    case "auth":
      task = handleAuth(state, data, password, isCurrent, send)
      break
    default:
      cancelVerification(uin)
      return Promise.resolve()
  }

  return Promise.resolve(task)
    .catch(err => {
      if (err?.name !== "AbortError" && isCurrent()) {
        Bot.makeLog("error", [`${labels[type] || type}处理失败`, err], uin)
      }
    })
    .finally(() => {
      if (sessions.get(uin) === state && (state.controller.signal.aborted || client.isOnline())) {
        sessions.delete(uin)
      }
    })
}
