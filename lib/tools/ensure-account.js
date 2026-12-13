import { setup } from "./setup.js"

// 在调用 systemctl 的终端完成首次配置。取消或失败时阻止后续启动、重启命令。
if (!(await setup())) process.exitCode = 1
