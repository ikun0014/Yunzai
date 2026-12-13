// 向导与 ICQQ 登录共用同一套账号判断，兼容纯 QQ 号和带 uin 的配置项。
export function accountUin(account) {
  const value = typeof account === "object" ? account?.uin : account
  const uin = typeof value === "string" && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : value
  if (Number.isSafeInteger(uin) && uin > 0 && uin <= 0xffffffff) return uin
}
