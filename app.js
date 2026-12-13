const mode = process.env.app_type || process.argv[2]
switch (mode) {
  case "stop": {
    const cfg = (await import("./lib/config/config.js")).default
    await fetch(`http://localhost:${cfg.server.port}/exit`, {
      headers: cfg.server.auth || undefined,
    }).catch(() => {})
    process.exit()
  }
  case "daemon": {
    console.log("守护进程正在启动主进程")
    const { spawnSync } = await import("node:child_process")
    while (
      spawnSync(process.argv[0], [process.argv[1], "start", ...process.argv.slice(2)], {
        stdio: "inherit",
      }).status !== 255
    )
      console.log("守护进程正在重启主进程")
    console.log("守护进程已停止")
    process.exit()
  }
  case "systemd":
    global.start_type = "systemd"
    break
  case "start":
    global.start_type = "external"
    break
  default:
    global.start_type = "internal"
}

// 在配置缓存、文件监听和 Redis 启动之前完成设置，后台运行时不等待终端输入。
const interactive = (!mode || mode === "dev") && process.stdin.isTTY && process.stdout.isTTY
let start = true
if (mode === "setup" || interactive) {
  const { setup } = await import("./lib/tools/setup.js")
  const ready = await setup(mode === "setup")
  start = ready && mode !== "setup"
}
if (start) {
  global.Bot = new (await import("./lib/bot.js")).default()
  Bot.run()
}
