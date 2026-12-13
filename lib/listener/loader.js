import fs from "node:fs/promises"
import icqq from "../adapter/icqq.js"

/**
 * 加载监听事件
 */
class ListenerLoader {
  /**
   * 监听事件加载
   */
  async load() {
    Bot.makeLog("info", "-----------", "Listener")
    Bot.makeLog("info", "加载监听事件中...", "Listener")
    const eventPromise = (await fs.readdir("./lib/events"))
      .filter(file => file.endsWith(".js"))
      .map(this.loadEvent)
    await Promise.allSettled(eventPromise)
    Bot.makeLog("info", `加载监听事件[${eventPromise.length}个]`, "Listener")

    icqq.load()
  }

  async loadEvent(file) {
    Bot.makeLog("debug", [`加载监听事件 ${file}`], "Listener")
    try {
      let listener = await import(`../events/${file}`)
      if (!listener.default) return
      listener = new listener.default()
      const on = listener.once ? "once" : "on"

      for (const type of Array.isArray(listener.event) ? listener.event : [listener.event]) {
        const e = listener[type] ? type : "execute"
        Bot[on](listener.prefix + type, listener[e].bind(listener))
      }
    } catch (err) {
      Bot.makeLog("error", [`监听事件加载错误 ${file}`, err], "Listener")
    }
  }
}

export default new ListenerLoader()
