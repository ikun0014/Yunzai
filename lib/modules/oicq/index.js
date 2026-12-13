import { segment as native } from "@icqqjs/icqq"

export * from "@icqqjs/icqq"

// 保留旧插件使用的辅助方法，原生消息段的参数及格式由 ICQQ 决定。
export const segment = {
  ...native,
  custom(type, data) {
    return { ...data, type }
  },
  raw(data) {
    return data
  },
  file(file, name) {
    return { type: "file", file, name }
  },
  reply(id, text) {
    return { type: "reply", id, text }
  },
}
