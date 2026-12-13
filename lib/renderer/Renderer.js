import template from "art-template"
import chokidar from "chokidar"
import path from "node:path"
import fs from "node:fs"
import cfg from "../config/config.js"

function limit(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

export default class Renderer {
  /**
   * 渲染器
   * @param data.id 渲染器ID
   * @param data.type 渲染器类型
   * @param data.render 渲染器入口
   */
  constructor(data) {
    /** 渲染器ID */
    this.id = data.id || "renderer"
    /** 渲染器类型 */
    this.type = data.type || "image"
    /** 渲染器入口 */
    this.render = this[data.render || "render"]
    /** 支持 <script> */
    this.support_script = data.support_script ?? true
    this.dealTpl = Renderer.dealTpl.bind(Renderer)
  }

  static dir = "./temp/html"
  static templates = new Map()
  static active = new Set()
  static waiting = []
  static concurrency = limit(cfg.renderer.concurrency, 2)
  static queueSize = limit(cfg.renderer.queue_size, 32)
  static cacheSize = limit(cfg.renderer.template_cache_size, 128)
  static stopped = false
  static draining = false

  /** 获取生成的 HTML 路径，未指定保存名时使用模板名称的最后一段 */
  static getTplPath(name, data) {
    return `./temp/html/${name}/${data.saveId ?? path.basename(String(name))}.html`
  }

  /** 两个后端共享并发额度，同一个 HTML 路径同一时间只允许一个任务写入。 */
  static async withTpl(name, data, render) {
    if (this.stopped) return false
    const key = path.resolve(this.getTplPath(name, data))
    if (this.draining || this.active.has(key) || this.active.size >= this.concurrency) {
      if (this.waiting.length >= this.queueSize) {
        logger.warn(`[图片生成][${name}] 等待队列已满，跳过本次截图`)
        return false
      }
      const { promise, resolve } = Promise.withResolvers()
      this.waiting.push({ key, resolve })
      if (!(await promise)) return false
    } else this.active.add(key)

    try {
      if (this.stopped) return false
      return await render()
    } finally {
      this.active.delete(key)
      this.schedule()
    }
  }

  /** 达到回收阈值时，让正在执行的截图全部结束，再分配下一批。 */
  static schedule() {
    if (this.stopped || (this.draining && this.active.size)) return
    this.draining = false
    while (this.active.size < this.concurrency && this.waiting.length) {
      const index = this.waiting.findIndex(task => !this.active.has(task.key))
      if (index === -1) break
      const [next] = this.waiting.splice(index, 1)
      this.active.add(next.key)
      next.resolve(true)
    }
  }

  static createDir(dirname) {
    fs.mkdirSync(dirname, { recursive: true })
    return true
  }

  /** 模板源码、编译结果和文件监听共用一个缓存项，按最近使用顺序淘汰。 */
  static readTpl(tplFile) {
    if (!tplFile || this.stopped) return false
    const key = path.resolve(tplFile)
    let entry = this.templates.get(key)
    if (entry) {
      this.templates.delete(key)
    } else {
      try {
        entry = { html: fs.readFileSync(key, "utf8") }
      } catch (error) {
        logger.error(`加载html错误：${tplFile}`)
        return false
      }
      if (this.templates.size >= this.cacheSize) this.evict(this.templates.keys().next().value)
      if (cfg.bot.file_watch !== false) {
        const watcher = (entry.watcher = chokidar.watch(key))
        const invalidate = () => {
          if (this.templates.get(key) === entry) this.evict(key)
        }
        watcher.on("change", invalidate).on("unlink", invalidate)
        watcher.on("error", err => {
          logger.warn(`监听模板失败：${tplFile}`, err)
          invalidate()
        })
      }
    }
    this.templates.set(key, entry)
    return entry.html
  }

  static evict(key) {
    const entry = this.templates.get(key)
    this.templates.delete(key)
    return entry?.watcher?.close().catch(err => logger.warn("关闭模板监听失败", err))
  }

  static async stop() {
    this.stopped = true
    for (const task of this.waiting.splice(0)) task.resolve(false)
    await Promise.all(Array.from(this.templates.keys(), key => this.evict(key)))
  }

  /** 模板 */
  static dealTpl(name, data) {
    const html = this.readTpl(data.tplFile)
    if (!html) return false

    /** 替换模板 */
    data.resPath = `./resources/`
    const entry = this.templates.get(path.resolve(data.tplFile))
    entry.render ??= template.compile(html)
    const tmpHtml = entry.render(data)
    /** 保存模板 */
    const savePath = this.getTplPath(name, data)
    this.createDir(path.dirname(savePath))
    fs.writeFileSync(savePath, tmpHtml)

    logger.debug(`[图片生成][使用模板] ${savePath}`)
    return savePath
  }
}
