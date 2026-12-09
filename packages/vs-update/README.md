# @hyxf/vs-update

为 VS Code 扩展注册更新命令，并在启动后自动检查更新。组件处理版本比较、提示、下载、SHA-256 校验和 VSIX 安装。

## 集成步骤

### 1. 添加依赖

发布到 npm 后，在扩展项目中运行 `pnpm add @hyxf/vs-update`。同一 pnpm 工作区内开发时也可使用 `"@hyxf/vs-update": "workspace:*"`，并先执行 `pnpm --filter @hyxf/vs-update build`。确保扩展打包时包含本包及其运行时依赖。

本包输出 ESM，要求 Node.js 22 或更高版本；扩展的构建工具需支持 ESM 依赖，打包时将 `vscode` 设为外部模块。CommonJS 扩展可通过支持 ESM 的打包工具接入，或在支持 ESM 的扩展宿主中使用动态 `import()`；实际发布前需验证 VSIX 包含依赖且能在目标 VS Code 中加载。

### 2. 声明命令和配置

在扩展的 `package.json` 中合并以下内容，名称须与下一步的配置一致：

```json
{
    "activationEvents": ["onStartupFinished"],
    "contributes": {
        "commands": [
            {
                "command": "myExtension.checkForUpdates",
                "title": "Check for Updates"
            }
        ],
        "configuration": {
            "properties": {
                "myExtension.update.enabled": {
                    "type": "boolean",
                    "default": true,
                    "description": "Enable automatic update checks."
                },
                "myExtension.update.autoCheck": {
                    "type": "boolean",
                    "default": true,
                    "description": "Check for updates after startup."
                }
            }
        }
    }
}
```

### 3. 激活更新功能

在扩展的 `activate` 函数中调用一次；SDK 会注册命令并将其清理操作放入 `context.subscriptions`。

```typescript
import * as vscode from 'vscode'
import { activateUpdateFeature } from '@hyxf/vs-update'

export function activate(context: vscode.ExtensionContext): void {
    activateUpdateFeature(context, {
        metadataUrl:
            'https://hyxf.github.io/project-atlas-vs/update/stable.json',
        repository: 'hyxf/project-atlas-vs',
        assetName: 'project-atlas-vs',
        displayName: 'Project Atlas',
        command: 'myExtension.checkForUpdates',
        configurationSection: 'myExtension.update',
        statePrefix: 'myExtension.update',
    })
}
```

`metadataUrl` 是 HTTPS 清单地址；`repository` 为 GitHub 的 `owner/repository`；`assetName` 是 VSIX 文件名前缀；`displayName` 用于提示。`command` 为注册的命令 ID，`configurationSection` 用于读取 `enabled` 和 `autoCheck`，`statePrefix` 用于保存上次检查时间及忽略的版本。迁移已有状态时使用原有前缀，例如 Project Atlas 使用 `projectAtlas.update`，命令使用 `project-atlas.checkForUpdates`。

两个配置均为 true 时，启动后延迟 15 秒检查，成功检查后 24 小时内不再自动检查。自动检查没有更新或失败时保持静默；手动命令显示进度和结果，且不受自动检查配置影响。普通更新可选择立即更新、查看发行说明、稍后处理或忽略该版本；低于清单中的最低支持版本时显示模态提示。被忽略的版本在自动检查时跳过，手动检查仍会显示。检查进行时重复调用会被忽略。

## API 契约

包根入口只提供一个运行时 API：

```typescript
function activateUpdateFeature(
    context: vscode.ExtensionContext,
    options: UpdateOptions,
): void
```

该函数同步注册命令并按条件安排一次启动检查，不返回检查结果或控制器。所有选项均为必填字符串：

| 参数                   | 契约                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| `context`              | 当前扩展的 `ExtensionContext`；版本取自 `context.extension.packageJSON.version`，状态保存到 `globalState`。 |
| `metadataUrl`          | 不含用户名和密码的 HTTPS 清单 URL；请求时保留已有查询参数，添加或覆盖 `t`。                                 |
| `repository`           | GitHub 的 `owner/repository`；两段均只允许字母、数字、下划线、点和连字符。                                  |
| `assetName`            | VSIX 文件名前缀，只允许字母、数字、下划线、点和连字符。                                                     |
| `displayName`          | 更新提示中显示的扩展名称。                                                                                  |
| `command`              | SDK 要注册的 VS Code 命令 ID，须与扩展声明的命令一致。                                                      |
| `configurationSection` | 配置节前缀；SDK 读取该节的 `enabled` 和 `autoCheck`，缺省均为 `true`。                                      |
| `statePrefix`          | 状态键前缀；不同更新功能应使用各自的前缀，迁移时沿用旧前缀。                                                |

初始化时无效的 URL 或发布配置会同步抛错。一次扩展激活中只调用一次，并移除同一命令的旧注册；SDK 自行注册命令，调用方无需再次注册。要启用启动检查，扩展必须在启动时激活；仅在命令触发时激活会延迟 SDK 的初始化。

## 行为与状态契约

| 场景             | 行为                                                                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 初始化           | 若 `enabled`、`autoCheck` 均为 true 且上次成功检查距今至少 24 小时，安排一次 15 秒后的检查；销毁订阅会取消尚未触发的计时器。配置只在初始化时读取。 |
| 手动执行命令     | 不受上述两个配置和 24 小时间隔限制；显示检查进度，无更新时显示当前版本，检查失败时显示错误。                                                       |
| 自动检查         | 无更新、检查失败或最新版本已被忽略时不显示提示；它是启动时的一次检查，不是持续的周期定时器。                                                       |
| 有新版本         | 当前 VS Code 不满足清单中的兼容范围时视为检查失败；满足时显示更新提示。                                                                            |
| 普通更新         | 可选择 `Upgrade Now`、`View Release Notes`、`Later` 或 `Ignore This Version`；关闭提示相当于不执行操作。                                           |
| 低于最低支持版本 | 提示为模态，提供 `Upgrade Now` 和 `View Release Notes`；仍可关闭提示。自动检查对已忽略版本仍会跳过。                                               |
| 选择安装         | 下载并校验 SHA-256，再通过 VS Code 的 VSIX 安装命令安装；失败时显示错误，临时文件在安装结束后尽力清理。                                            |
| 检查正在进行     | 重复触发的手动或自动检查直接返回，不排队；提示和安装期间也视为检查进行中。                                                                         |

成功获得检查结果后，无论是否发现更新、是否忽略该版本，都会更新检查时间；请求、解析或兼容性检查失败时不更新时间。状态键为：

- `<statePrefix>.lastCheckAt`：最近一次成功检查的毫秒时间戳。
- `<statePrefix>.ignoredVersion`：用户选择忽略的版本字符串；仅自动检查使用，手动检查仍会提示。

默认网络限制：清单最大 1 MiB，VSIX 最大 100 MiB，请求超时 5 秒，下载最多跟随 5 次 HTTPS 重定向；默认 User-Agent 为 `vs-update`。这些值目前没有通过公开 API 配置，清单请求不跟随重定向。

## 迁移和验收

从已有更新模块迁移时，先确认目标扩展具备相同的 GitHub Release 和清单格式，再按以下步骤操作：

1. 替换激活入口中的旧更新模块调用为 `activateUpdateFeature`，传入现有命令、配置节和状态前缀；删除旧命令注册，避免重复注册。
2. 保留扩展已有的命令、配置声明和启动激活事件。Project Atlas 分别使用 `project-atlas.checkForUpdates`、`projectAtlas.update` 和 `projectAtlas.update`。
3. 完成包依赖和 ESM 加载配置，确认构建产物及打包后的 VSIX 含有 SDK 与运行时依赖；在目标 VS Code 的扩展宿主中验证加载。
4. 验证手动检查、启动检查及关闭自动检查；分别验证无更新、错误、可用更新、忽略版本、最低支持版本提示、发行说明和取消操作。
5. 使用受控发布验证下载、SHA-256 错误、安装及临时文件清理；验证迁移后旧的检查时间和忽略版本仍生效。

SDK 的自动化测试只覆盖部分核心逻辑；接入方应完成上述扩展宿主及打包验证，再认定迁移完成。

## 更新清单和 VSIX 发布契约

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

## 发布维护

先提交并推送现有改动，再在仓库根目录运行：

```bash
pnpm release:vs-update        # 补丁版本，例如 0.0.1 → 0.0.2
pnpm release:vs-update minor  # 次版本，例如 0.0.1 → 0.1.0
pnpm release:vs-update major  # 主版本，例如 0.0.1 → 1.0.0
```

脚本要求工作区干净、当前分支与本地记录的 `origin` 上游一致，且当前包版本为稳定版本。它更新版本、创建提交和 `vs-update-v<版本>` 标签，再以原子推送方式同时推送分支和标签。请先获取远端最新状态；如果脚本失败，检查本地工作区、提交和标签后再重试。标签触发 `.github/workflows/release-vs-update.yml`，该流程构建并测试本包、检查打包内容后发布到 npm。发布前须在 npm 为 `@hyxf/vs-update` 配置该仓库和工作流的 Trusted Publisher，并确认发布权限和版本可用。此流程不发布仓库中的其他包。
