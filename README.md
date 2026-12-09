# @hyxf/xbin

一个轻量级 TypeScript 静态文件服务器，用于从本地目录提供构建好的网站。

## 工作区开发

本仓库使用 pnpm workspace 管理多个包：`packages/xbin` 是 `@hyxf/xbin`，
`packages/vs-update` 是可复用的 VS Code 扩展升级组件，接入方式见其 [README](packages/vs-update/README.md)。

```bash
pnpm install
pnpm run build
pnpm --filter @hyxf/vs-update run dev
```

根目录的构建命令会构建所有工作区包。

## 发布 xbin

先提交并推送现有改动，再运行以下命令之一：

```bash
pnpm release:xbin        # 补丁版本
pnpm release:xbin minor  # 次版本
pnpm release:xbin major  # 主版本
```

脚本要求工作区干净，当前分支与本地记录的 `origin` 上游一致，且包版本为稳定版本。请先获取远端最新状态。脚本会更新版本、创建提交和 `xbin-v<版本>` 标签，再原子推送分支与标签；失败时检查本地工作区、提交和标签后再重试。

标签触发 `.github/workflows/release-xbin.yml`，工作流验证版本、构建包并检查打包内容后发布到 npm。需为 `@hyxf/xbin` 配置对应仓库和工作流的 npm Trusted Publisher，确认账号权限和版本可用。`vs-update` 使用独立的发布脚本和标签。

## 环境要求

- Node.js 22 或更高版本
- 待提供的目录中包含入口文件，默认文件名为 `index.html`

## 安装

```bash
npm install @hyxf/xbin
```

## 以代码方式启动

```typescript
import { startServer } from '@hyxf/xbin'

const server = startServer({
    name: 'My Site',
    distDir: './dist',
    port: 3000,
    host: '127.0.0.1',
    openBrowser: false,
})

// 在需要关闭服务器时调用
server.close()
```

`startServer()` 返回 Node.js 的 `http.Server`。服务器默认监听 `127.0.0.1:3000`，并尝试打开浏览器。它只使用传入的配置，不会解析命令行参数，也不会注册进程信号处理器。

### 配置项

| 配置项        | 类型      | 默认值             | 说明                                           |
| ------------- | --------- | ------------------ | ---------------------------------------------- |
| `name`        | `string`  | 必填               | 启动日志中显示的服务器名称                     |
| `distDir`     | `string`  | 包内的 `dist` 目录 | 要提供的目录                                   |
| `port`        | `number`  | `3000`             | 监听端口；设为 `0` 时由操作系统分配可用端口    |
| `host`        | `string`  | `127.0.0.1`        | 绑定的主机或网络接口                           |
| `openBrowser` | `boolean` | `true`             | 服务启动后是否打开浏览器                       |
| `indexFile`   | `string`  | `index.html`       | 访问 `/` 时返回的文件，必须位于 `distDir` 内   |
| `cacheMaxAge` | `number`  | `3600`             | `Cache-Control` 的缓存秒数，必须是非负安全整数 |

使用随机端口时，实际端口会显示在启动 URL 中，也可以在 `listening` 事件后从 `server.address()` 读取：

```typescript
const server = startServer({
    name: 'My Site',
    distDir: './dist',
    port: 0,
    openBrowser: false,
})

server.once('listening', () => {
    console.log(server.address())
})
```

## 使用 Commander 参数

如需由 Commander 读取当前进程的命令行参数，并在收到 `SIGINT` 或 `SIGTERM` 时优雅关闭服务器，请从 CLI 子路径导入 `startServerFromCLI()`：

```typescript
import { startServerFromCLI } from '@hyxf/xbin/cli'

startServerFromCLI({
    name: 'My Site',
    description: '本地静态网站服务器',
    distDir: './dist',
})
```

支持的参数：

- `-p, --port <number>`：监听端口，默认依次使用配置中的 `port`、旧字段 `defaultPort`，最后为 `3000`；`0` 表示随机端口。
- `-H, --host <string>`：绑定主机，默认依次使用配置中的 `host`、旧字段 `defaultHost`，最后为 `127.0.0.1`。
- `--no-open`：不自动打开浏览器。
- `-h, --help`：显示帮助。

例如，将适配器放在应用入口中后，可这样启动：

```bash
node app.js --port 0 --no-open
```

`startServerFromCLI()` 返回 `http.Server`。如果调用方自行调用 `server.close()`，CLI 适配器会清理它注册的进程信号监听器。

`defaultPort` 和 `defaultHost` 是为旧 CLI 配置保留的字段，新代码请使用 `port` 和 `host`。

## 请求行为

- 只处理 `GET` 和 `HEAD` 请求；其他方法返回 `405`。
- `/` 返回配置的 `indexFile`。
- 目录列表不会公开；目录请求返回 `403`。
- 解析后的文件必须位于服务目录中，目录外的路径和符号链接目标会被拒绝。

## 许可证

MIT
