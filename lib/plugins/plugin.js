let Common
try {
  Common = (await import("#miao")).Common
} catch {}

const states = new Map()
/** 显式登记的初始化资源回收配置，仅供插件加载器识别。 */
export const PluginCleanup = Symbol("PluginCleanup")

/** 仅在同步查找上下文时绑定事件，兼容自定义 getContext 和 conKey。 */
export function getEventContext(instance, e) {
  if (!instance.getContext || (!states.size && instance.getContext === plugin.prototype.getContext))
    return
  const previous = instance.e
  instance.e = e
  try {
    const user = instance.getContext()
    const group = instance.getContext(false, true)
    if (user || group) return { ...user, ...group }
  } finally {
    instance.e = previous
  }
}

function removeContext(key, type, result = false) {
  const state = states.get(key)
  if (!state) return
  clearTimeout(state.timers[type])
  delete state.timers[type]
  delete state.contexts[type]
  const resolve = state.resolvers[type]
  delete state.resolvers[type]
  if (!Object.keys(state.contexts).length) states.delete(key)
  resolve?.(result)
  return !!resolve
}

export default class plugin {
  /**
   * @param name 插件名称
   * @param dsc 插件描述
   * @param handler handler配置
   * @param handler.key handler支持的事件key
   * @param handler.fn handler的处理func
   * @param namespace namespace，设置handler时建议设置
   * @param event 执行事件，默认message
   * @param priority 优先级，数字越小优先级越高
   * @param rule
   * @param rule.reg 命令正则
   * @param rule.fnc 命令执行方法
   * @param rule.event 执行事件，默认message
   * @param rule.log  false时不显示执行日志
   * @param rule.permission 权限 master,owner,admin,all
   * @param task
   * @param task.name 定时任务名称
   * @param task.cron 定时任务cron表达式
   * @param task.fnc 定时任务方法名
   * @param task.log  false时不显示执行日志
   */
  constructor({
    name = "your-plugin",
    dsc = "无",
    handler,
    namespace,
    event = "message",
    priority = 5000,
    task = { name: "", fnc: "", cron: "" },
    rule = [],
  }) {
    /** 插件名称 */
    this.name = name
    /** 插件描述 */
    this.dsc = dsc
    /** 监听事件，默认message https://oicqjs.github.io/oicq/#events */
    this.event = event
    /** 优先级 */
    this.priority = priority
    /** 定时任务，可以是数组 */
    this.task = task
    /** 命令规则 */
    this.rule = rule

    if (handler) {
      this.handler = handler
      this.namespace = namespace || ""
    }
  }

  /**
   * @param msg 发送的消息
   * @param quote 是否引用回复
   * @param data.recallMsg 群聊是否撤回消息，0-120秒，0不撤回
   * @param data.at 是否at用户
   */
  reply(msg = "", quote = false, data = {}) {
    if (!this.e?.reply || !msg) return false
    return this.e.reply(msg, quote, data)
  }

  /**
   * 在 init 中登记资源回收，热更新失败时可恢复已停止的资源。
   * 初始化完成后，加载器仅管理此处显式登记的资源。
   * @param {function(): (void|Promise<void>)} dispose 卸载时停止资源并等待正在执行的操作结束
   * @param {function(): (void|Promise<void>)} [restore] 热更新失败时恢复资源
   */
  addCleanup(dispose, restore) {
    if (typeof dispose !== "function" || (restore !== undefined && typeof restore !== "function"))
      throw new TypeError("插件资源回收与恢复必须为函数")
    ;(this[PluginCleanup] ??= []).push({ dispose, restore, active: true })
  }

  conKey(isGroup = false) {
    const id = isGroup ? this.group_id || this.e.group_id : this.user_id || this.e.user_id
    return `${this.name}.${this.self_id || this.e.self_id}.${isGroup ? "group" : "user"}.${id}`
  }

  /**
   * @param type 执行方法
   * @param isGroup 是否群聊
   * @param time 操作时间
   * @param timeout 操作超时回复
   */
  setContext(type, isGroup, time = 120, timeout = "操作超时已取消") {
    const key = this.conKey(isGroup)
    let state = states.get(key)
    if (!state) {
      state = {
        contexts: Object.create(null),
        timers: Object.create(null),
        resolvers: Object.create(null),
      }
      states.set(key, state)
    }
    clearTimeout(state.timers[type])
    delete state.timers[type]
    state.resolvers[type]?.(false)
    delete state.resolvers[type]

    const context = this.e
    state.contexts[type] = context
    if (time)
      state.timers[type] = setTimeout(() => {
        if (states.get(key)?.contexts[type] !== context) return
        if (!removeContext(key, type)) this.reply(timeout, true)
      }, time * 1000)
    return context
  }

  getContext(type, isGroup) {
    const contexts = states.get(this.conKey(isGroup))?.contexts
    return type ? contexts?.[type] : contexts
  }

  finish(type, isGroup) {
    removeContext(this.conKey(isGroup), type)
  }

  awaitContext(isGroup, time, timeout) {
    const { promise, resolve } = Promise.withResolvers()
    this.setContext("resolveContext", isGroup, time, timeout)
    states.get(this.conKey(isGroup)).resolvers.resolveContext = resolve
    return promise
  }

  resolveContext(context) {
    if (!context) return
    for (const isGroup of [true, false]) {
      const key = this.conKey(isGroup)
      if (states.get(key)?.contexts.resolveContext === context) {
        removeContext(key, "resolveContext", this.e)
        return
      }
    }
  }

  async renderImg(plugin, tpl, data, cfg) {
    return Common.render(plugin, tpl, data, { ...cfg, e: this.e })
  }
}
