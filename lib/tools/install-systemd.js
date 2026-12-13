import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"

const name = "trss-yunzai.service"
const config = process.env.XDG_CONFIG_HOME || join(homedir(), ".config")
const target = join(config, "systemd/user", name)
const root = resolve(import.meta.dirname, "../..")
if (/[\r\n]|[\\\s]$/.test(root)) throw Error("项目路径包含 systemd 无法识别的字符")

// 用户服务不读取交互式 shell 配置，保留 Node.js、pnpm 和 Redis 的搜索路径。
const bins = new Set([dirname(process.execPath)])
for (const dir of process.env.PATH.split(":"))
  if (isAbsolute(dir) && !dir.endsWith("/node_modules/.bin")) bins.add(dir)

const values = {
  WORKDIR: root,
  PATH: JSON.stringify(`PATH=${[...bins].join(":")}`),
}
const template = await fs.readFile(join(import.meta.dirname, name), "utf8")
const unit = template.replace(/@(WORKDIR|PATH)@/g, (_, key) => values[key].replaceAll("%", "%%"))

await fs.mkdir(dirname(target), { recursive: true })
// 原子替换服务文件，避免安装中断时写坏旧配置或跟随已有的符号链接。
const temp = `${target}.${randomUUID()}.tmp`
try {
  await fs.writeFile(temp, unit, { flag: "wx" })
  await fs.rename(temp, target)
} finally {
  await fs.rm(temp, { force: true })
}
console.log(`已写入 ${target}`)
