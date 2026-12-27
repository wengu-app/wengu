# 温故官方服务

[注册](https://app.wengu.dev/#/register)后直接进入网页版。注册和登录只需邮箱和密码。桌面浏览器和手机 PWA 使用同一账号时，自动同步卡组、媒体和复习进度。网页和主屏幕应用可能各需登录一次。

## 服务边界

- Pages 项目 `wengu` 提供官网，`wengu-official` 提供 Web 静态资源。后者只接受生产域名的 API 请求，按固定路径转发到腾讯云广州的 Go 服务。Pages 不保存卡组。
- 自部署程序默认仍是单人密钥模式。托管版启用 `WENGU_ACCOUNTS_ORIGIN` 后只接受账号会话。两种模式使用不同进程、不同目录，不导入私人服务的卡组。单机只运行一个写入进程。
- 邮箱忽略大小写，未验证所有权。暂不提供找回密码。每台设备的会话有效期 30 天，最多同时保留 20 个会话。密码使用独立随机盐和 PBKDF2-HMAC-SHA256，600000 次迭代。会话使用 Secure、HttpOnly、SameSite=Strict 的主机 Cookie，服务端只保存摘要。注册和登录有频率限制。
- 每个账号有 100 MB 附件空间，同一账号的相同文件只计一次，已上传的历史附件仍计入。单个附件最多 32 MiB，每账号最多 10 万个不同附件。超过 100 MB 的附件暂不支持同步，卡组保留在本机。卡片文字和学习记录不占附件额度。
- 单个提交请求和单行变更各限 8 MiB，大批次自动分段，合并后最多 128 MiB。中断后从已确认的分段继续，全部提交后其他设备才能看到。超过 24 小时未继续的分段、上传后 30 天仍未被任何版本引用的新附件会定期清理。
- 每个账号的历史记录预算为 200 MB，按原始批次、压缩副本和每批 256 字节开销合计。每日上传 500 MB、下载 1 GB，按 UTC 零点重置，重传也计流量。短时允许突发，持续请求按每账号每秒 60 次排队，积压超过 1 秒返回 429。实例另设 24 GiB 的本地写入预算，按批次、索引和本地附件估算。超限后新修改保留在本机。同步数据没有端到端加密。退出登录会撤销当前会话，保留分账号的离线数据库；共用设备上请使用独立浏览器配置。
- 账号进程独立配置广州私有 COS 桶。使用账号进程的 `WENGU_DATA` 和 COS 环境变量运行 `wengu-official backup <新目录>`，可同时备份账号、同步历史和附件，恢复后用户需重新登录。详见[存储配置](../server/README.md#附件存储与备份)和[在线备份与恢复](../server/README.md#在线备份与恢复)。

## 构建和部署

在仓库根目录构建官方版，构建变量只对本次命令生效。自部署构建不设置它。

```sh
VITE_WENGU_OFFICIAL=1 apps/server/build.sh
(cd apps/server && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o dist/wengu-official .)
```

在腾讯云以非特权用户运行，设置 `WENGU_ACCOUNTS_ORIGIN=https://app.wengu.dev`、独立的 `WENGU_DATA`、回环地址端口和随机生成的 `WENGU_RELAY_SECRET`。通过同一隧道转发时，在入口服务设置 `WENGU_RELAY_PORT` 为账号进程的端口，仅将 `/_official/api/` 转到该进程。在 Pages 设置生产环境密钥 `RELAY_ORIGIN`（隧道 HTTPS 源站，无尾斜杠）、`RELAY_SECRET`（与账号进程相同）。密钥不放入前端构建目录。

```sh
edge=$(mktemp -d)
cp -R apps/web/dist/. "$edge/"
cp apps/official/_headers apps/official/_worker.js "$edge/"
wrangler pages deploy "$edge" --project-name wengu-official --branch main
```

## 远程 MCP（可选）

只在账号进程设置 `WENGU_MCP_ORIGIN=https://app.wengu.dev`，必须与 `WENGU_ACCOUNTS_ORIGIN` 相同。先升级账号进程，再更新 Pages Worker。共享隧道沿用 `/_official/api/` 入口，Worker 在内部使用 `/_official/api/agent/` 转发授权与工具请求。入口进程无需升级或启用自己的 MCP。Worker 转发固定的发现、授权、令牌、撤销、连接管理和 MCP 路由，仍由账号进程验证中转密钥。仅授权表单 POST 可以通过已校验的 303 跳转。

启用后核验发现地址 `/.well-known/oauth-protected-resource` 和 `/.well-known/oauth-authorization-server`。在 `/oauth/connections` 管理当前账号的授权。接入地址和测试见[远程 MCP](../../docs/remote-mcp.md)。

## 验证

```sh
(cd apps/server && go test -race ./...)
export WENGU_OFFICIAL_BINARY="$PWD/apps/server/wengu-server"
(cd apps/web && pnpm exec playwright test tests/e2e/official.spec.ts --workers=1)
```
