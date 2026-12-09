# @hyxf/vs-update

VS Code 扩展更新组件，支持读取 stable 更新清单、检查版本与 VS Code 兼容性、校验并安装 VSIX，以及注册更新检查命令和启动时检查。

## VS Code 接入

在扩展的激活函数中调用，配置与发布流程一致的清单地址、GitHub 仓库和 VSIX 文件名前缀：

```typescript
import { activateUpdateFeature } from '@hyxf/vs-update/vscode'

activateUpdateFeature(context, {
    metadataUrl: 'https://hyxf.github.io/project-atlas-vs/update/stable.json',
    repository: 'hyxf/project-atlas-vs',
    assetName: 'project-atlas-vs',
    displayName: 'Project Atlas',
    command: 'project-atlas.checkForUpdates',
    configurationSection: 'projectAtlas.update',
    statePrefix: 'projectAtlas.update',
})
```

扩展需自行在 `package.json` 中声明命令和 `<configurationSection>.enabled`、`<configurationSection>.autoCheck` 设置。`statePrefix` 用于保存上次检查时间和忽略的版本，使用上例可沿用 Project Atlas 的已有状态。默认启动延迟为 15 秒、检查间隔为 24 小时，可分别通过 `startupDelayMs`、`checkIntervalMs` 配置。

使用其他发布服务时，可以将 `repository` 和 `assetName` 替换为 `releaseLocations`：

```typescript
releaseLocations: (version) => ({
    fileName: `extension-${version}.vsix`,
    downloadUrl: `https://downloads.example.com/releases/${version}/extension-${version}.vsix`,
    releaseNotesUrl: `https://docs.example.com/releases/${version}`,
}),
```

返回的地址和文件名是可信的预期值，清单中的对应字段必须完全匹配；文件名必须是 `.vsix` 文件名，两个地址必须为不含凭据的 HTTPS URL。不要直接将清单内的地址作为可信预期值。

可选配置如下：

| 选项               | 默认值          | 说明                                         |
| ------------------ | --------------- | -------------------------------------------- |
| `requestTimeoutMs` | `5000`          | 清单和下载请求的超时时间，单位毫秒           |
| `maxManifestBytes` | `1048576`       | 清单响应的最大字节数                         |
| `maxDownloadBytes` | `104857600`     | VSIX 下载的最大字节数                        |
| `maxRedirects`     | `5`             | 下载时允许的最大重定向次数                   |
| `userAgent`        | `vs-update`     | HTTP 请求的 User-Agent                       |
| `cacheBust`        | `true`          | 是否在清单 URL 添加或覆盖 `t` 查询参数       |
| `request`          | 内置 HTTPS 请求 | 注入自定义清单请求，负责自身的超时和大小限制 |
| `startupDelayMs`   | `15000`         | VS Code 启动后延迟检查的毫秒数               |
| `checkIntervalMs`  | `86400000`      | 自动检查的最短间隔，单位毫秒                 |

此包输出 ESM；CommonJS 扩展需要使用支持 ESM 依赖的打包工具或兼容的运行方式，并将 VS Code 的 `vscode` 模块作为外部依赖。`@hyxf/vs-update/vscode` 只能在 VS Code 扩展宿主中加载。当前包为私有工作区包，尚未发布。

## 清单格式与信任边界

```json
{
    "schemaVersion": 1,
    "channel": "stable",
    "latestVersion": "0.6.0",
    "minimumSupportedVersion": "0.4.0",
    "publishedAt": "2026-09-20T10:00:00.000Z",
    "releaseNotes": "https://github.com/hyxf/project-atlas-vs/releases/tag/v0.6.0",
    "download": {
        "url": "https://github.com/hyxf/project-atlas-vs/releases/download/v0.6.0/project-atlas-vs-0.6.0.vsix",
        "fileName": "project-atlas-vs-0.6.0.vsix",
        "sha256": "<64 位十六进制 SHA-256>"
    },
    "compatibility": { "vscode": ">=1.90.0" }
}
```

更新清单必须使用 HTTPS；下载地址、文件名和发行说明地址必须与配置的发布规则严格匹配。下载后会核对清单中的 SHA-256，再通过 VS Code 安装。校验和来自清单本身，清单没有独立签名，调用方必须确保清单来源可信。

无需 VS Code UI 时，可从包根入口使用 `UpdateService`、`parseUpdateManifest`、`downloadUpdate` 和 `downloadAndInstallUpdate`。`UpdateService` 的 `request` 配置可注入清单请求，安装函数也支持注入下载和安装回调。
直接调用 `downloadUpdate` 时，可通过第三个参数传入上述网络选项。

```bash
pnpm --filter @hyxf/vs-update test
```
