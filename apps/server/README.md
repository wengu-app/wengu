# 自部署温故

同一个服务提供 Web、手机 PWA 和同步 API。默认密钥模式供一个人使用。多人账号模式见[官方服务](../official/README.md)。服务器持有卡片、复习记录和媒体的明文，部署在你信任的环境中。访问密钥可读写整个资料库，仅在自己的设备上保存。

## 在 Render 上部署

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/wengu-app/wengu)

使用仓库根目录的 [Render Blueprint](../../render.yaml)。确认费用后部署一个 Starter 实例和 5 GB 持久盘。服务使用平台的 HTTPS 地址。首次部署会自动生成随机的 `WENGU_TOKEN`，从服务的 Environment 页面复制。更换仓库时将按钮链接的 repo 参数换成自己的仓库地址。模板关闭自动部署，升级前先备份。

## 在自己的服务器部署

安装 Docker Compose、OpenSSL 和 curl。在仓库根目录执行以下命令，一次构建并启动前后端，检查服务是否可用。

```sh
./apps/server/deploy.sh
```

首次运行生成访问密钥，默认保存在当前用户的 `~/.config/wengu/sync.key`，脚本会显示实际路径。升级前先备份，使用同一用户重新运行脚本，会复用密钥和数据卷。Compose 在宿主机上只绑定回环地址。已有自定义密钥的用户也可以直接设置环境变量 `WENGU_TOKEN` 后运行 `docker compose -p wengu up -d --build`。

在已有的反向代理中将一个独立的 HTTPS 域名转发到该服务的根路径。以 Caddy 为例，将示例域名换成你自己的，并将域名解析到服务器。

```caddyfile
cards.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

代理需传递 Authorization、COOP 和 COEP 响应头，允许上传卡组及附件，并禁用 API 缓存。外部 HTTP 地址无法启用离线存储。

## 连接与验证

1. 先在有卡组的桌面端导出备份。打开「设置 → 多端同步」，填写服务器的 HTTPS 根地址与访问密钥。等待显示上次同步时间。
2. 手机访问同一网址，添加到主屏幕。**从主屏幕打开后再连接**，避免浏览器和独立应用使用不同的本地存储。在首页的「同步已有卡组」下输入访问密钥，点「连接并同步」。首次保持联网，等到卡组与媒体都同步完成。Web 端同样操作。
3. 断网打开卡组、评分，再次打开确认进度。联网后返回卡组页，电脑上点「立即同步」，核对当日统计。更新时不要清空浏览器网站数据，离线期间尚未上传的记录只在本机。
4. 启动、回到前台、恢复联网、评分和编辑会触发同步，前台通过 SSE 实时接收更新通知，约每 5 分钟额外检查一次。推送不可用时每 20 秒检查一次，并自动重连。反向代理需允许 `/api/v1/events` 流式传输，关闭响应缓冲，读取超时应超过 25 秒的心跳间隔。在编辑或复习时，其他设备的新变更延至退出后载入。断开连接只移除本机保存的连接信息，保留卡组和同步历史。

首次连接时若两端已有不同的资料，先导出次设备的卡组，在主设备导入合并后同步，再用空白浏览器配置或新设备连接。已绑定的资料库拒绝更换为其他库或倒退的服务器历史。遇到冲突先分别导出备份，保留原资料库和服务端数据目录。详见[协议与一致性规则](../../docs/sync.md)。

## 允许远程 Agent 只读查询（可选）

默认关闭。设置 `WENGU_MCP_ORIGIN=https://cards.example.com` 后重新部署，改成自己的 HTTPS 根地址，不带尾斜杠。Compose 已传递该变量。反向代理须保留原始 Host、查询串、Authorization、MCP 请求头和 OAuth 回调。禁止缓存、记录请求体或认证头。

```sh
WENGU_MCP_ORIGIN=https://cards.example.com ./apps/server/deploy.sh
curl -fsS https://cards.example.com/.well-known/oauth-protected-resource
```

在 Agent 中选择 OAuth，填写 `https://cards.example.com/mcp`。只在自己的温故授权页输入同步密钥。打开本站 `/oauth/connections` 可查看和撤销连接。授权覆盖资料库内全部卡组，可分别勾选卡片内容与学习记录。授权记录单独保存于 `WENGU_DATA/oauth.sqlite`，在线备份不包含这些授权。恢复备份后重新连接。关闭入口会阻止请求，如需永久取消已有授权，请先撤销。

内置 ChatGPT 客户端配置。其他支持 PKCE 的公开客户端可通过环境变量 `WENGU_MCP_CLIENTS` 预注册，例如 `{"study-client":{"name":"Study Client","redirect_uri":"https://client.example.com/callback"}}`。回调必须为精确 HTTPS 地址，不接收通配符、查询串和片段。详见[工具、权限、接入和测试](../../docs/remote-mcp.md)。

## 单文件运行与测试

从仓库根目录用 Node 24、pnpm 12.21.0 和 Go 1.25 或更高版本构建。编译完成后只需分发一个二进制文件。运行时默认绑定 127.0.0.1:8080，使用当前目录下的 wengu-data。可通过 WENGU_HOST、PORT 和 WENGU_DATA 改写。访问密钥由环境提供，至少 24 个字符，推荐 32 字节随机值。

```sh
pnpm install --frozen-lockfile
./apps/server/build.sh
export WENGU_TOKEN="$(openssl rand -hex 32)"
./apps/server/wengu-server
```

单个附件和单个同步批次各限 128 MiB。大库首次同步会传完整基线。仅运行一个写入进程。同步记录存入 SQLite，每批无损压缩，历史包含被删除的旧内容。未提供端到端加密。

## Artifact v2 同步

`GET /api/v1/head` 返回能力、必需特性和字节上限。账号模式下，单个文件上限为 32 MiB，附件总额为 100 MB。同一资料库当前媒体、视觉包及卡面预览图引用的同一 SHA-256 只计一次。提交事务按新快照验算配额，覆盖旧文件时可立即释放其额度。账号已超额时允许维持或降低用量的提交。账号的待提交与待回收文件合计达到 200 MB 后暂停新增上传。上传未绑定或最后一次解除引用后，文件保留 30 天。期间重新引用会取消清理。自部署单库模式也执行延迟清理。

`POST /api/v1/blobs/batch` 接收最多 512 个 SHA-256 小写十六进制字符串组成的 JSON 数组。响应为以哈希为键、Base64 内容为值的 JSON 对象，编码后不超过 4 MiB。缺失或无法放入本次响应的文件会省略。大文件可单独请求 `GET /api/v1/blobs/{hash}`。

## 附件存储与备份

默认使用本地磁盘。选用腾讯云 COS 时，在服务端同时设置以下四个环境变量。Docker Compose 会转交这些变量。密钥用部署平台的密钥管理功能或权限为 600 的配置文件保存，放在仓库外。

- `WENGU_COS_BUCKET` 填含 APPID 后缀的完整桶名。
- `WENGU_COS_REGION` 填桶的地域，例如 `ap-guangzhou`。
- `WENGU_COS_SECRET_ID` 和 `WENGU_COS_SECRET_KEY` 使用专用子账号的 API 密钥，只授予私有桶内 `wengu/*` 的 `GetObject`、`PutObject` 和延迟清理所需的 `DeleteObject` 权限。无需公开读写或配置跨域。

从逐文件存储首次升级前，先停服并复制整个 `WENGU_DATA` 目录，包括隐藏文件和本地附件。首次启动会导入原有批次并保留原文件。启用 COS 时，逐个上传本地附件并读回校验，成功后才切换索引。中断后使用相同配置重启即可继续。新附件仅保存在桶内，旧程序无法读取新数据库。

## 在线备份与恢复

SQLite 版可以在运行中生成完整备份。以运行服务的系统用户执行，使用相同的 `WENGU_DATA` 和 COS 环境变量。目标目录需尚不存在，建议放在独立的受保护磁盘上。命令只在服务器本机提供，不开放 HTTP 入口。

```sh
WENGU_DATA=/srv/wengu/data ./wengu-server backup "/mnt/backups/wengu-$(date +%Y%m%d-%H%M%S)"
```

Docker Compose 可以先在数据卷内生成，再复制到宿主机。运行前确保卷和目标磁盘能容纳完整副本。

```sh
name="backup-$(date +%Y%m%d-%H%M%S)"
docker compose -p wengu exec -T wengu /wengu-server backup "/data/$name" &&
  docker compose -p wengu cp "wengu:/data/$name" "/mnt/backups/$name"
```

- 命令创建一致的数据库快照，逐批重放历史并与最新行双向比对。按快照中的索引复制本地和 COS 附件，校验大小与 SHA-256。全部通过后才发布目标目录。大库全量备份会占用额外空间，并产生 COS 读取请求。Docker 示例会在卷内留下一份副本。
- 备份包含卡片、历史、附件和账号密码摘要，不含登录会话、访问密钥或 COS 凭据。妥善保护备份，密钥另存。只放在同一台服务器上的备份无法防止整机丢失。
- 恢复时先复制备份到新的数据目录，保留原始备份。使用与原服务相同的账号模式和独立端口试启动，暂时清除四个 COS 变量即可离线读取全部附件。托管版需要重新登录。接回 COS 后，服务会将副本中的本地附件上传并校验。
- 正式切换前停止旧进程，指向已验证的新数据目录。若某设备的进度比备份更新，先从该设备导出资料。客户端会拒绝版本回退，避免丢失备份之后的学习记录。

## 同步测试

下面的测试自动启动独立服务和临时资料库。WebKit 测试需额外安装 Playwright WebKit。

```sh
(cd apps/server && go test -race ./...)
pnpm --filter @wengu/core exec vitest run test/sync.test.ts
export WENGU_SYNC_BINARY="$PWD/apps/server/wengu-server"
(cd apps/desktop && pnpm test tests/sync.spec.ts --workers=1)
(cd apps/desktop && WENGU_SYNC_WEBKIT=1 pnpm test tests/sync.spec.ts --workers=1)
```
