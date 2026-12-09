# @hyxf/vs-update

为 VS Code 扩展提供手动更新检查。调用 `checkForUpdates` 后，组件会检查扩展版本，提示用户更新或取消，并在用户同意后下载、校验和安装 VSIX。没有更新或发生错误时会显示消息。

## 集成步骤

### 1. 添加依赖

本包是私有工作区包，尚未发布。将扩展放在能够访问本包的 pnpm 工作区内，并在扩展的 `package.json` 中添加：

```json
{
    "dependencies": {
        "@hyxf/vs-update": "workspace:*"
    }
}
```

在工作区根目录执行 `pnpm install`，并在打包扩展前构建此包：`pnpm --filter @hyxf/vs-update build`。本包输出 ESM；扩展的构建工具必须支持 ESM 依赖，并将 `vscode` 作为外部模块。运行环境要求 Node.js 22 或更高版本。

### 2. 声明命令

在扩展的 `package.json` 中合并以下配置。命令 ID 要与下一步的注册代码一致：

```json
{
    "contributes": {
        "commands": [
            {
                "command": "myExtension.checkForUpdates",
                "title": "My Extension: Check for Updates"
            }
        ]
    },
    "activationEvents": ["onCommand:myExtension.checkForUpdates"]
}
```

### 3. 注册命令

在扩展入口的 `activate` 函数中注册命令。保留项目已有的激活逻辑，并将以下配置值替换为实际发布信息：

```typescript
import * as vscode from 'vscode'
import { checkForUpdates } from '@hyxf/vs-update'

export function activate(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.commands.registerCommand('myExtension.checkForUpdates', () =>
            checkForUpdates(context, {
                metadataUrl: 'https://example.com/stable.json',
                repository: 'hyxf/project-atlas-vs',
                assetName: 'project-atlas-vs',
                displayName: 'Project Atlas',
            }),
        ),
    )
}
```

- `metadataUrl`：通过 HTTPS 提供更新清单的地址。
- `repository`：GitHub 仓库，格式为 `owner/repository`。
- `assetName`：GitHub Release 中 VSIX 文件名的前缀，不含版本号和扩展名。
- `displayName`：提示消息中显示的扩展名称。

组件从 `context.extension.packageJSON.version` 读取已安装的扩展版本，从 `vscode.version` 检查兼容性。它不会自行注册命令或定时检查；用户从命令面板运行上述命令时才会检查。取消或关闭提示不会安装更新。

### 4. 发布更新清单和 VSIX

先将 VSIX 上传到对应 GitHub Release，再在 `metadataUrl` 提供以下 JSON 响应。示例来自 Project Atlas，集成其他扩展时应根据实际发布信息替换对应值。

```json
{
    "schemaVersion": 1,
    "channel": "stable",
    "latestVersion": "1.6.4",
    "minimumSupportedVersion": "0.0.0",
    "publishedAt": "2026-11-26T16:36:40Z",
    "releaseNotes": "https://github.com/hyxf/project-atlas-vs/releases/tag/v1.6.4",
    "download": {
        "url": "https://github.com/hyxf/project-atlas-vs/releases/download/v1.6.4/project-atlas-vs-1.6.4.vsix",
        "fileName": "project-atlas-vs-1.6.4.vsix",
        "sha256": "77fa2fb15675695d16c08595c02cfbc440c0feb6b2cb8334ec6b5a57e93214ea"
    },
    "compatibility": {
        "vscode": ">=1.134.0"
    }
}
```

接口必须返回 HTTP 200 和上述结构的 JSON。`schemaVersion` 固定为 `1`，`channel` 固定为 `stable`；`latestVersion` 和可选的 `minimumSupportedVersion` 使用语义化版本，`publishedAt` 使用日期字符串，`compatibility.vscode` 使用有效的 semver 版本范围。`download.sha256` 是 VSIX 内容的 64 位十六进制 SHA-256。除 `minimumSupportedVersion` 外，上例字段均为必需。

`releaseNotes`、`download.url` 和 `download.fileName` 必须与配置和 `latestVersion` 完全匹配：标签使用 `v<版本>`，资源文件名使用 `<assetName>-<版本>.vsix`。组件会在清单 URL 添加或覆盖 `t` 查询参数以避免缓存，服务端需要允许该参数。下载后会核对清单中的 SHA-256；校验和来自清单，调用方须确保清单来源可信。
