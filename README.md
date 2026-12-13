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

首次启动直接运行 `node .`。没有有效的机器人 QQ 号时，终端会自动打开向导，保存后继续启动。已有账号时直接登录。

`pnpm dev`、`node . start` 和 `node . daemon` 也会在交互式终端自动检查账号。安装好 systemd 用户服务后，直接运行 `pnpm start` 或 `pnpm restart` 即可。向导在当前终端完成，取消后不会启动或重启服务。

1. 输入机器人的 QQ 号。回车使用默认的手表扫码登录，或输入 `1` 选择安卓手机、`2` 选择安卓平板并填写密码。
2. 根据需要填写签名服务地址。暂时不用可以直接回车。
3. 输入你平时发送指令的 QQ 号，将它设为主人。跳过此步也可以在上线后私聊机器人发送 `#设置主人`，从本机日志获取验证码并在两分钟内回复。
4. 核对账号和主人权限，输入 `y` 保存并继续启动。选择扫码登录时，按提示使用对应的 QQ 扫码。确认前按 Ctrl+C 取消，配置不会写入。

以后需要单独添加或修改账号时，可以用以下命令或 `pnpm run setup` 打开向导。

```sh
node . setup
```

单独打开向导时无需启动 Redis。每次可设置一个账号，输入已登记的 QQ 号可修改该账号。留空保留原签名地址，输入 `-` 清除该账号的签名地址。新增主人会保留已有主人。单独运行向导只保存配置，之后需启动或重启机器人。

密码和签名地址在输入时隐藏，保存后以明文存放在本机 `config/config/icqq.yaml`。主人设置保存在 `config/config/other.yaml`。直接使用 `systemctl`、开机自启或在非交互式环境中运行时，需提前准备账号配置。

## 登录验证

支持在本机前台终端输入，或由主人通过其他已在线账号发送 `#Bot验证<账号>:<内容>` 远程交互，并在本机日志与在线主人消息同步提示。

- **扫码登录**　使用对应的手机 QQ 扫码确认；二维码过期或取消时，在终端回车重新获取，或发送 `#Bot上线<账号>` 重新登录。
- **滑块验证**　NT 登录会自动轮询并给出验证链接；非 NT 登录可选择 `网页反代`、`网页`、`请求码` 或直接回复 `ticket`。
- **设备验证**　在手机 QQ 中打开验证链接后回复 `继续登录`，非 NT 登录或支持短信时也可回复 `短信` 并提交收到的验证码。
- **身份验证**　打开终端或消息中的 Auth 链接完成校验，自动轮询并继续登录。

取消或超时后可通过其他在线账号发送 `#Bot上线<账号>` 重新登录。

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

## 用 systemd 后台运行

在 Linux 上用运行机器人的账号登录，以下命令使用该账号的 systemd 用户服务。迁移前请先停止原来的 `TRSS-Yunzai` 进程并取消旧的自启设置，避免重复登录或抢占端口。

在项目根目录执行以下命令。

```sh
pnpm run systemd:install
pnpm start
pnpm log
```

用 `pnpm log` 查看登录提示。若首次登录需要在终端输入验证码，可先用 `pnpm stop` 停止服务，运行 `node .` 完成验证，按 Ctrl+C 退出后再运行 `pnpm start`。

安装命令将当前项目目录和 Node.js 等命令的搜索路径写入 `${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/trss-yunzai.service`，然后重新加载用户服务。移动项目或切换 Node.js 安装目录后，重新运行 `pnpm run systemd:install` 和 `pnpm restart`。安装会覆盖同名文件，自定义设置请用 `systemctl --user edit trss-yunzai.service`。

如需开机自启并在退出登录后保持运行，执行以下命令。开启 linger 会影响当前账号的所有用户服务。

```sh
loginctl enable-linger "$(id -un)"
systemctl --user enable --now trss-yunzai.service
```

服务异常退出或收到 `#重启` 后，systemd 会在 5 秒后重新启动。用 `pnpm stop` 或 `#停止` 可让服务保持停止，已设置的开机自启仍然有效。

| 操作 | 命令 |
| ---- | ---- |
| 前台运行 | `node .` |
| 停止前台进程 | `node . stop` |
| 守护运行 | `node . daemon` |
| 启动服务 | `pnpm start` |
| 停止服务 | `pnpm stop` |
| 重启服务 | `pnpm restart` |
| 查看服务状态 | `pnpm run status` |
| 查看最近 100 行并跟踪服务日志 | `pnpm log` |
| 停止服务并取消自启 | `systemctl --user disable --now trss-yunzai.service` |

## 内存与掉线排查

- `#状态` 显示 Node 进程内存、JS 堆、外部内存和截图队列。HTTP 健康检查 `/status` 返回运行秒数 `uptime`、在线账号数 `online` 和进程内存字节数 `memory`。
- 新安装默认关闭常驻群成员缓存。已有配置保持原值，群较多时可以在 `config/config/bot.yaml` 设置 `cache_group_member: false`。依赖完整群成员缓存的插件可按需开启。
- `config/config/renderer.yaml` 默认允许同时截图 2 次、等待 32 次，缓存 128 个模板。分别修改 `concurrency`、`queue_size` 和 `template_cache_size` 后重启生效。超过等待上限的截图会被跳过。
- 日志命令每次最多返回最近 1000 条、合计约 1 MiB，单行最多 64 KiB。Redis 不可用期间会跳过消息统计。
- 词条插件会保留全局词条和最近使用的 128 个空闲群，淘汰后按需重新读取。等待账号重连的消息每个账号最多暂存 32 条，从第一条开始最多等待 5 分钟。
- 意外离线时可用 `pnpm log` 对照同一时刻的 ICQQ 下线原因和进程退出信号。默认服务已取消原先的 512 MiB 自动重启阈值。若自行设置 systemd 的 `MemoryMax`，请为服务拉起的浏览器和 Redis 子进程也预留内存。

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
