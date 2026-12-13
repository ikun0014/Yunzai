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

// 在配置缓存、文件监听和 Redis 启动之前完成设置。systemd 由 pnpm 在调用端检查账号。
const interactive = mode !== "systemd" && process.stdin.isTTY && process.stdout.isTTY
let start = true
if (mode === "setup" || interactive) {
  const { setup } = await import("./lib/tools/setup.js")
  const ready = await setup(mode === "setup")
  // 守护进程用 start 启动子进程，取消向导后应停止守护，避免重复询问。
  if (!ready && mode === "start") process.exitCode = 255
  start = ready && mode !== "setup"
}
if (start) {
  global.Bot = new (await import("./lib/bot.js")).default()
  Bot.run()
}
