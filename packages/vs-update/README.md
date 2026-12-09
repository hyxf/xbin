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

两个配置均为 true 时，启动后延迟 15 秒检查，成功检查后 24 小时内不再自动检查。自动检查没有更新或失败时保持静默；手动命令显示进度和结果，且不受自动检查配置影响。普通更新可选择立即更新、查看发行说明、稍后处理或忽略该版本；低于清单中的最低支持版本时显示模态提示。被忽略的普通更新在自动检查时跳过，手动检查和低于最低支持版本的提示仍会显示。检查进行时重复调用会被忽略。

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
| 自动检查         | 无更新、检查失败或普通更新的最新版本已被忽略时不显示提示；它是启动时的一次检查，不是持续的周期定时器。                                             |
| 有新版本         | 当前 VS Code 不满足清单中的兼容范围时视为检查失败；满足时显示更新提示。                                                                            |
| 普通更新         | 可选择 `Upgrade Now`、`View Release Notes`、`Later` 或 `Ignore This Version`；关闭提示相当于不执行操作。                                           |
| 低于最低支持版本 | 提示为模态，提供 `Upgrade Now` 和 `View Release Notes`；仍可关闭提示。即使最新版本已被忽略，自动检查仍会显示提示。                                 |
| 选择安装         | 下载并校验 SHA-256，再通过 VS Code 的 VSIX 安装命令安装；失败时显示错误，临时文件在安装结束后尽力清理。                                            |
| 检查正在进行     | 重复触发的手动或自动检查直接返回，不排队；提示和安装期间也视为检查进行中。                                                                         |

成功获得检查结果后，无论是否发现更新、是否忽略该版本，都会更新检查时间；请求、解析或兼容性检查失败时不更新时间。状态键为：

- `<statePrefix>.lastCheckAt`：最近一次成功检查的毫秒时间戳。
- `<statePrefix>.ignoredVersion`：用户选择忽略的版本字符串；仅用于跳过自动检查中的普通更新，手动检查和最低支持版本提示不受影响。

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

## 为扩展配置 GitHub Actions 发布

以下流程将扩展的 VSIX 发布到 GitHub Release，再将更新清单部署到 GitHub Pages。模板参考 Project Atlas 的发布工作流，适用于**公开的 GitHub 仓库**、仓库根目录是扩展项目、使用 pnpm 和稳定版本的情况。SDK 本身的 npm 发布见下一节。

### 首次配置

1. 扩展项目的 `package.json` 需要包含准确的 `version`、`engines.vscode` 和 `packageManager`（例如 `"pnpm@12.15.0"`），并提供可在 Linux CI 中运行的 `test` 脚本。安装并提交 VSIX 打包工具及锁文件：

    ```bash
    pnpm add -D @vscode/vsce
    ```

    提交 `package.json`、`pnpm-lock.yaml` 等源码改动；不要提交生成的 VSIX。模板使用 `PNPM_CONFIG_NODE_LINKER=hoisted` 安装依赖，避免 `vsce` 用 npm 枚举 pnpm 默认符号链接布局时出错，并通过 `--no-yarn` 指定 npm 依赖发现。在全新的检出目录中模拟 CI（不要在现有 `node_modules` 布局上切换）：

    ```bash
    PNPM_CONFIG_NODE_LINKER=hoisted pnpm install --frozen-lockfile
    pnpm test
    pnpm exec vsce package --no-yarn --out release-check.vsix
    unzip -l release-check.vsix
    ```

    检查 VSIX 包含扩展入口及运行时依赖（如 `extension/node_modules/@hyxf/vs-update/` 和其依赖）；若项目通过打包工具将依赖合并进扩展入口，检查构建产物并在扩展宿主实际验证。不要忽略依赖来绕过打包错误。项目的 `.vscodeignore` 或 `files` 配置也不能排除必要文件。如果项目已有打包或测试命令，请修改模板中的对应步骤，确保输出路径仍为 `$VSIX_FILE`，且 VSIX 内版本与标签一致。模板从 `engines.vscode` 写入兼容范围，因此该值须同时是 SDK 支持的有效 semver 范围。

2. 将本包的 [`templates/release-vsix.yml`](https://github.com/hyxf/xbin/blob/main/packages/vs-update/templates/release-vsix.yml) 复制到扩展仓库的 `.github/workflows/release-vsix.yml`，提交并推送到默认分支。安装 npm 包后也可从 `node_modules/@hyxf/vs-update/templates/` 复制。如果之前使用两个模板，删除旧的 `.github/workflows/deploy-update-pages.yml`，避免重复部署。
3. 在 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables** 中添加 `VS_UPDATE_ASSET_NAME`，例如 `my-extension`；它必须与 `activateUpdateFeature` 的 `assetName` 完全相同，只能包含字母、数字、下划线、点和连字符。可选设置 `VS_UPDATE_MINIMUM_SUPPORTED_VERSION`，例如 `1.2.0`；未设置时为 `0.0.0`，须为不高于发布版本的稳定三段版本。低于该版本的用户会看到最低支持版本提示。
4. 在 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。如果仓库使用环境保护规则，请允许 `github-pages` 环境从 `v*` 标签部署并在需要时批准：部署 job 使用触发工作流的标签，而不是默认分支。模板会部署整个 Pages 站点，仅包含 `update/stable.json`；如果仓库已有 Pages 站点，需先将清单合并到现有站点的构建和部署流程，避免覆盖原有内容。
5. 在 SDK 配置中使用实际值：`repository` 为当前仓库的 `owner/repository`，其大小写必须与 Actions 的 `GITHUB_REPOSITORY` 完全一致；`assetName` 为上述变量，`metadataUrl` 为 `https://<owner>.github.io/<repository>/update/stable.json`（用户或组织站点、自定义域名请使用 Pages 实际地址）。清单接口必须公开、返回 HTTP 200，且不重定向；Release 和 VSIX 也必须允许用户无需认证下载。模板使用 GitHub 默认的 `GITHUB_TOKEN`，无须配置个人令牌；仓库策略须允许工作流创建 Release 和部署 Pages。

### 发布新版本

在默认分支完成审核并推送全部改动后，按顺序执行；将示例版本替换成**高于当前发布版本**的稳定版本：

```bash
git switch main                     # 如果默认分支不是 main，请替换
git pull --ff-only
npm version 1.2.3 --no-git-tag-version
git add package.json
git commit -m "chore: release v1.2.3"
git push origin HEAD
git tag v1.2.3
git push origin v1.2.3
```

若版本变更还修改了锁文件或其他版本文件，提交时一并包含。标签必须严格等于 `v` 加 `package.json` 中的版本，且指向包含该版本的提交。工作流安装锁定依赖、执行测试、打包、检查 VSIX 不超过 SDK 的 100 MiB 下载上限、生成 SHA-256 和清单，再创建 Release；发布 job 成功后，部署 job 才会部署清单。不要并发发布多个版本，也不要在新版本部署后重跑旧版本的部署：Pages 会采用最后完成的部署。等待整个工作流完成后再发布下一版本。

### 验证与恢复

1. 在 **Actions** 确认 `Release VSIX` 工作流中的 `build`、`release` 和 `deploy` 三个 job 均成功；在 **Releases** 确认 `v1.2.3` 有 `<assetName>-1.2.3.vsix` 和 `checksums.txt`。
2. 打开实际清单地址，确认 `latestVersion`、下载地址和 `compatibility.vscode` 符合预期；对照 SDK 配置，检查 `releaseNotes` 和 `download.url` 的仓库名称大小写完全一致。下载 VSIX 后执行 `sha256sum <assetName>-1.2.3.vsix`（macOS 可用 `shasum -a 256 <assetName>-1.2.3.vsix`），对比清单的 `download.sha256`。
3. 在装有旧版扩展的目标 VS Code 中运行更新命令，检查提示、下载和安装；重新加载后确认扩展版本。Pages 部署可能稍有延迟，首次上线前清单不存在属于正常情况。

失败时先在 Actions 打开失败步骤的日志。测试、打包或配置需要修改源码时，修复后发布新的版本和标签。临时故障可在该次运行中选择 **Re-run failed jobs**：构建已成功时会复用构建产物；已创建 Release 时，工作流会核对已有资源，补传缺失资源并发布尚未完成的草稿。如果已有同名资源与构建产物不同，工作流会停止，需人工核对，不会覆盖资源。部署失败时修复 Pages 设置或环境审批后重跑失败的 job；确保它仍是最新版本，以免回退清单，且原 Pages artifact 尚未过期。构建 job 中上传 artifact 的步骤失败时，先检查该次运行是否已存在同名 artifact；如存在，删除该运行的对应 artifact 后再重跑失败的 job。不要仅修改 Release 资源而保留旧清单中的校验和。

## SDK 的 npm 发布维护

首先在 npmjs.com 的 `@hyxf/vs-update` 包设置中配置 Trusted Publisher，选择 GitHub Actions，填写用户或组织 `hyxf`、仓库 `xbin`、工作流文件名 `release-vs-update.yml`（只填文件名，不填路径），环境名留空，并允许直接执行 `npm publish`。保存前确认当前账号具有该包的发布管理权限；工作流必须已存在于仓库。如果包尚未建立，先按 [npm 官方首次发布说明](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages)创建并发布包，再配置 Trusted Publisher。新建的 Trusted Publisher 须在两天内完成首次成功发布，否则需删除并重新配置。发布无需配置 npm 写入令牌。

先提交并推送现有改动，再在仓库根目录运行：

```bash
pnpm release:vs-update        # 补丁版本，例如 0.0.1 → 0.0.2
pnpm release:vs-update minor  # 次版本，例如 0.0.1 → 0.1.0
pnpm release:vs-update major  # 主版本，例如 0.0.1 → 1.0.0
```

脚本要求工作区干净、当前分支与本地记录的 `origin` 上游一致，且当前包版本为稳定版本。它更新版本、创建提交和 `vs-update-v<版本>` 标签，再以原子推送方式同时推送分支和标签。请先获取远端最新状态；如果脚本失败，检查本地工作区、提交和标签后再重试。标签触发 `.github/workflows/release-vs-update.yml`，该流程构建并测试本包、检查打包内容后发布到 npm。此流程不发布仓库中的其他包。推送后检查 GitHub Actions 的 `Publish vs-update to npm` 是否成功，并在 npm 包页面确认新版本和 README、`templates/` 均已发布；发布失败时查看日志并先确认该版本是否已经存在，避免重复发布同一版本。
