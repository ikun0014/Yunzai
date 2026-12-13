<div align="center">

# TRSS-Yunzai

仅通过内置 ICQQ 接入 QQ，支持多账号。

[![Stars](https://img.shields.io/github/stars/TimeRainStarSky/Yunzai?color=yellow&label=收藏)](../../stargazers)
[![Downloads](https://img.shields.io/github/downloads/TimeRainStarSky/Yunzai/total?color=blue&label=下载)](../../archive/main.tar.gz)
[![Releases](https://img.shields.io/github/v/release/TimeRainStarSky/Yunzai?color=green&label=发行版)](../../releases/latest)

</div>

- 基于 [Miao-Yunzai](../../../../yoimiya-kokomi/Miao-Yunzai)
- 开发文档：[docs 分支](../../tree/docs)

项目仅供学习交流使用，严禁用于任何商业用途和非法行为。

## 安装与启动

准备 Node.js 23.11 或更高版本、pnpm 和 Redis 或 Valkey。在本仓库根目录安装依赖。项目已将 `@icqqjs` 指向 GitHub Packages。若安装时报访问权限错误，先用有包读取权限的账号完成本机 npm 登录，凭据保存在用户配置中。

```sh
npm login --scope=@icqqjs --auth-type=legacy --registry=https://npm.pkg.github.com
```

```sh
pnpm install
node .
```

## ICQQ 设置向导

首次在交互式终端运行 `node .` 或 `pnpm dev`，如果还没有登记账号，设置向导会自动打开。

1. 输入机器人的 QQ 号。回车使用默认的手表扫码登录，或输入 `1` 选择安卓手机并填写密码。
2. 根据需要填写签名服务地址。暂时不用可以直接回车。
3. 输入你平时发送指令的 QQ 号，将它设为主人。跳过此步也可以在上线后私聊机器人发送 `#设置主人`，从本机日志获取验证码并在两分钟内回复。
4. 核对账号和主人权限，输入 `y` 保存并继续启动。选择扫码登录时，按终端提示使用对应的 QQ 扫码。确认前按 Ctrl+C 取消，配置不会写入。

以后添加账号或修改已有账号，运行以下命令，也可以用 `pnpm run setup`。

```sh
node . setup
```

单独打开向导时无需启动 Redis。每次可设置一个账号，输入已登记的 QQ 号可修改该账号。留空保留原签名地址，输入 `-` 清除该账号的签名地址。新增主人会保留已有主人。单独运行向导只保存配置，之后需启动或重启机器人。

密码和签名地址在输入时隐藏，保存后以明文存放在本机 `config/config/icqq.yaml`。主人设置保存在 `config/config/other.yaml`。PM2、守护进程和非交互式终端跳过向导，可先在本机运行向导或手动准备配置。

## 登录验证

在本机前台运行 `node .`。多个账号需要输入时，终端会依次显示 QQ 号和当前步骤。每一步有两分钟输入时间，无需再输入账号前缀。输入 `q` 可取消当前验证。

- **扫码登录**　用配置的 QQ 扫码后在手机上确认。二维码过期、取消或扫错账号时，按提示回车获取新二维码。
- **设备或身份验证**　在手机 QQ 中打开终端显示的链接，按页面提示完成验证，再回到终端按回车继续登录。
- **短信验证**　如果设备验证提示支持短信，输入 `1` 或 `短信` 申请，再输入收到的 6 位验证码。如果申请时出现滑块，请先完成滑块验证。
- **滑块验证**　打开终端里的 QQ 验证链接，手动完成滑块，按当前提示输入验证结果。滑块结果和短信验证码均隐藏输入，仅交给本机 ICQQ 客户端提交。

不要把验证链接、二维码、验证码或设备信息发到聊天窗口或第三方验证服务。后台进程需要交互验证时，先停止后台实例，在同一目录前台完成登录，再切回后台。取消或超时后可重启，或由主人通过其他在线账号发送 `#Bot上线 账号` 重新登录。

## 手动配置与迁移

也可直接编辑 `config/config/icqq.yaml`，将 `accounts: []` 替换为自己的账号列表。只用一个 QQ 时保留一项即可。

```yaml
accounts:
  - uin: 123456789
  - uin: 987654321
platform: 3
data_dir: data/icqq
ignore_self: true
reconn_interval: 5
```

用 `node .` 在前台重新启动，按终端提示登录。每个账号的设备文件和二维码默认存放在 `data/icqq/<QQ号>/`。

主人可用 `#状态`、`#日志` 和 `#错误日志` 查看运行情况，可从已在线的账号发送 `#Bot上线 账号` 或 `#Bot下线 账号`。

公共选项可以在单个账号下覆盖。默认的 `platform: 3` 为手表协议，部分群事件不可用。安卓手机协议使用 `platform: 1`，需要密码时在相应账号下填写字符串类型的 `password`。若 ICQQ 提示需要签名服务，按所用协议配置 `sign_api_addr`。请妥善保管本地配置和账号数据，不要提交或转发密码、扫码图片和登录凭据。

从旧版迁移时，请在上述配置中重新登记 QQ 号。内置 ICQQ 直接处理消息、通知和请求，原有协议插件、反向 WebSocket 接入和控制台聊天入口已停用。无需另装 ICQQ 插件。HTTP 文件服务保留，跨主机访问时请在 `config/config/server.yaml` 设置鉴权并启用 HTTPS。

| 操作 | 命令 |
| ---- | ---- |
| 前台运行 | `node .` |
| 停止前台进程 | `node . stop` |
| 守护运行 | `node . daemon` |
| PM2 启动 | `pnpm start` |
| PM2 停止 | `pnpm stop` |
| 查看 PM2 日志 | `pnpm log` |

## 内存与掉线排查

- `#状态` 显示 Node 进程内存、JS 堆、外部内存和截图队列。HTTP 健康检查 `/status` 返回运行秒数 `uptime`、在线账号数 `online` 和进程内存字节数 `memory`。
- 新安装默认关闭常驻群成员缓存。已有配置保持原值，群较多时可以在 `config/config/bot.yaml` 设置 `cache_group_member: false`。依赖完整群成员缓存的插件可按需开启。
- `config/config/renderer.yaml` 默认允许同时截图 2 次、等待 32 次，缓存 128 个模板。分别修改 `concurrency`、`queue_size` 和 `template_cache_size` 后重启生效。超过等待上限的截图会被跳过。
- 日志命令每次最多返回最近 1000 条、合计约 1 MiB，单行最多 64 KiB。Redis 不可用期间会跳过消息统计。
- 词条插件会保留全局词条和最近使用的 128 个空闲群，淘汰后按需重新读取。等待账号重连的消息每个账号最多暂存 32 条，从第一条开始最多等待 5 分钟。
- 意外离线时可对照同一时刻的 ICQQ 下线原因、进程退出信号和 PM2 日志。`config/pm2.yaml` 中的 `max_memory_restart: 512M` 会让 PM2 在进程内存超过阈值时自动重启。仅凭一次掉线无法判断账号状态。

## 开发文档

- [类型库](https://github.com/KaguyaJs/TRSS-Yunzai-Types)
- 本项目所用 ICQQ 的接口定义见 `node_modules/@icqqjs/icqq/lib/client.d.ts` 和 `events.d.ts`。

## 班级群(¿

1. [用户(897643592)](https://qm.qq.com/q/7NxbviGbj)
2. [开发者(833565573)](https://qm.qq.com/q/oFJR8VVECA)
3. [机器人(907431599)](https://qm.qq.com/q/oCBOrfE29U)

## 致谢

| Nickname | Contribution |
| -------- | ------------ |
| [Yunzai-Bot](../../../../Le-niao/Yunzai-Bot) | 乐神的 Yunzai-Bot |
| [Miao-Yunzai](../../../../yoimiya-kokomi/Miao-Yunzai) | 喵喵的 Miao-Yunzai |
