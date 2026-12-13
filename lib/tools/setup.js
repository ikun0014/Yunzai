import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import { createInterface } from "node:readline/promises"
import { Writable } from "node:stream"
import YAML from "yaml"

class SetupError extends Error {}

async function readLocal(file) {
  try {
    return await fs.readFile(file, "utf8")
  } catch (err) {
    if (err.code !== "ENOENT") throw err
  }
}

async function loadConfig(name) {
  const file = `config/config/${name}.yaml`
  const original = await readLocal(file)
  const source = original ?? (await fs.readFile(`config/default_config/${name}.yaml`, "utf8"))
  const doc = YAML.parseDocument(source)
  if (doc.errors.length || (doc.contents && !YAML.isMap(doc.contents)))
    throw new SetupError(`请先修复 ${file} 的 YAML 格式，向导不会覆盖异常配置。`)
  doc.contents ??= doc.createNode({})
  return { file, original, doc }
}

// 先准备好所有临时文件，确认配置未被其他进程修改后再逐个原子替换。
async function saveConfigs(configs) {
  await fs.mkdir("config/config", { recursive: true })
  const pending = new Map()
  try {
    for (const { file, doc } of configs) {
      const temp = `${file}.${randomUUID()}.tmp`
      pending.set(file, temp)
      await fs.writeFile(temp, doc.toString(), { flag: "wx", mode: 0o600 })
    }
    for (const { file, original } of configs)
      if ((await readLocal(file)) !== original)
        throw new SetupError(`${file} 已被修改，请重新运行 node . setup。`)
    for (const [file, temp] of pending) {
      try {
        await fs.rename(temp, file)
      } catch {
        throw new SetupError(`无法更新 ${file}，请检查文件占用和目录权限后重试。`)
      }
      pending.delete(file)
      console.log(`已保存 ${file}`)
    }
  } finally {
    await Promise.allSettled(Array.from(pending.values(), temp => fs.unlink(temp)))
  }
}

function openTerminal() {
  let hidden = false
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) process.stdout.write(chunk)
      done()
    },
  })
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  const controller = new AbortController()
  rl.once("SIGINT", () => rl.close())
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

async function askQQ(ask, label, optional = false) {
  while (true) {
    const value = await ask(label)
    if (!value && optional) return
    if (/^[1-9]\d{0,9}$/.test(value) && Number(value) <= 0xffffffff) return Number(value)
    console.log("请输入有效的数字 QQ 号。")
  }
}

async function askLogin(ask, account, doc, isNew) {
  const current = Number(account.get("platform") ?? doc.get("platform")) || 3
  const hasPassword = !!(account.get("password") ?? doc.get("password"))
  while (true) {
    const choice = await ask(`登录方式  3 手表扫码，1 安卓手机，回车使用 ${current} > `)
    if (choice && choice !== "3" && choice !== "1") {
      console.log("请输入 3 或 1，也可直接回车。")
      continue
    }
    const platform = choice ? Number(choice) : current
    if (platform === 1) {
      const required = isNew || (current !== 1 && !hasPassword)
      let hint = hasPassword ? "回车保留原密码" : "已有登录记录可留空"
      if (required) hint = "首次登录请填写，回车重选登录方式"
      const password = await ask(`QQ 密码（隐藏输入，${hint}）> `, true)
      if (!password && required) continue
      if (password) account.set("password", doc.createNode(password))
    } else if (platform === 3 && (current !== 3 || isNew) && hasPassword) {
      console.log("手表扫码不使用密码，保存时将清除此账号的密码设置。")
      if (doc.get("password")) account.set("password", "")
      else account.delete("password")
    }
    if (choice) account.set("platform", platform)
    return platform
  }
}

async function askSignServer(ask, account, configured) {
  const hint = configured ? "回车保留，输入 - 清除" : "可选，回车跳过"
  while (true) {
    const value = (await ask(`签名服务地址（隐藏输入，${hint}）> `, true)).trim()
    if (!value) return
    if (value === "-") return account.set("sign_api_addr", "")
    try {
      const url = new URL(value.includes("://") ? value : `http://${value}`)
      if (["http:", "https:", "ws:", "wss:"].includes(url.protocol))
        return account.set("sign_api_addr", value)
    } catch {}
    console.log("地址无效，请使用 HTTP、HTTPS、WS 或 WSS 地址。")
  }
}

function addOwner(doc, uin, owner) {
  for (const [key, value] of [
    ["masterQQ", owner],
    ["master", `${uin}:${owner}`],
  ]) {
    let list = doc.get(key)
    if (!YAML.isSeq(list)) {
      if (list != null && typeof list === "object")
        throw new SetupError(`请检查 config/config/other.yaml 中的 ${key} 配置。`)
      list = doc.createNode(list == null ? [] : [list])
      doc.set(key, list)
    }
    if (!list.items.some(item => String(item.value) === String(value)))
      list.add(doc.createNode(value))
  }
}

async function configure(ask, doc, accounts) {
  const ids = accounts.items.map(item => Number(YAML.isMap(item) ? item.get("uin") : item?.value))
  if (ids.length)
    console.log(`已登记的机器人 QQ 号  ${ids.filter(Number.isSafeInteger).join("、")}`)
  const uin = await askQQ(ask, "机器人 QQ 号（输入已有账号可修改）> ")
  const index = ids.indexOf(uin)
  if (index !== ids.lastIndexOf(uin))
    throw new SetupError("账号重复，请先检查 config/config/icqq.yaml 中的 accounts。")
  let account = accounts.items[index]
  if (!YAML.isMap(account)) {
    account = doc.createNode({ uin })
    if (index < 0) accounts.add(account)
    else accounts.set(index, account)
  }
  const option = key => account.get(key) ?? doc.get(key)
  const platform = await askLogin(ask, account, doc, index < 0)
  await askSignServer(ask, account, option("sign_api_addr"))
  const owner = await askQQ(ask, "新增主人 QQ 号（用于发送管理指令，回车跳过）> ", true)
  const login = { 1: "安卓手机", 3: "手表扫码" }[platform] || `平台 ${platform}`
  console.log(
    `\n${index < 0 ? "添加" : "修改"}机器人 ${uin}  ·  ${login}  ·  签名地址${option("sign_api_addr") ? "已设置" : "未设置"}`,
  )
  if (owner) console.log(`授予 QQ ${owner} 主人权限，保留原有主人。`)
  return { uin, owner }
}

export async function setup(manual) {
  let terminal
  try {
    if (!process.stdin.isTTY || !process.stdout.isTTY)
      throw new SetupError("请在交互式终端运行 node . setup，或编辑 config/config/icqq.yaml。")
    const icqq = await loadConfig("icqq")
    const { doc } = icqq
    let accounts = doc.get("accounts")
    if (accounts == null) {
      accounts = doc.createNode([])
      doc.set("accounts", accounts)
    }
    if (!YAML.isSeq(accounts))
      throw new SetupError("请将 config/config/icqq.yaml 中的 accounts 设置为列表。")
    if (!manual && accounts.items.length) return true
    if (!accounts.items.length) accounts.flow = false

    console.log("\nYunzai · ICQQ 设置向导")
    console.log("密码和签名地址会以明文写入本机配置。按 Ctrl+C 可取消。\n")
    terminal = openTerminal()
    const { uin, owner } = await configure(terminal.ask, doc, accounts)
    const configs = [icqq]
    if (owner) {
      const other = await loadConfig("other")
      addOwner(other.doc, uin, owner)
      configs.push(other)
    }

    while (true) {
      const answer = await terminal.ask(manual ? "保存设置？[y/N] " : "保存并启动机器人？[y/N] ")
      if (/^(y|yes|是)$/i.test(answer)) break
      if (!answer || /^(n|no|否)$/i.test(answer)) {
        console.log("已取消，未写入配置。")
        return false
      }
      console.log("请输入 y 保存，或输入 n 取消。")
    }
    terminal.close()
    await saveConfigs(configs)
    if (manual) console.log("运行 node . 或重启现有进程使配置生效。")
    return true
  } catch (err) {
    if (err.name === "AbortError") console.log("\n已取消，未写入配置。")
    else {
      process.exitCode = 1
      console.error(
        err instanceof SetupError
          ? err.message
          : `设置失败（${err.code || "配置错误"}），请检查配置文件和目录权限。`,
      )
    }
    return false
  } finally {
    terminal?.close()
  }
}
