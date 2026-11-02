# 仓库指南

## 项目结构与模块组织

本仓库是一个小型 TypeScript ES 模块库。实现代码位于 `src/index.ts`；TypeScript 会将 JavaScript 文件和类型声明输出到 `dist/`。`package.json` 定义了公开的包入口，`.github/workflows/release.yml` 包含发布自动化配置。目前没有测试目录，也没有单独的资源目录。新增实现代码请放在 `src/` 下，生成文件放在 `dist/` 下（除非发布变更明确要求，否则不要提交生成文件）。

## 构建、测试与开发命令

- `pnpm install` 根据工作区锁文件安装依赖。
- `pnpm run build` 运行 `tsc`，在 `dist/` 中生成可分发文件。
- `pnpm run dev` 使用 `tsc --watch` 持续编译源码。
- `pnpm run check` 检查格式并构建项目。
- `pnpm run deploy` 发布软件包；发布前会通过 `prepublishOnly` 自动构建。发布和版本升级属于正式发布操作，不是日常验证步骤。

本软件包要求 Node.js 22 或更高版本。目前没有配置测试或 lint 脚本，因此不要假设仓库中已有测试套件；可运行构建来检查 TypeScript 正确性。

## 代码风格与命名约定

使用 Prettier 格式化代码：缩进四个空格，字符串使用单引号，不加分号，并使用尾随逗号。运行 `pnpm run format` 自动格式化，运行 `pnpm run format:check` 检查格式。保持 TypeScript 严格检查和兼容 ESM 的导入方式；Node 内置模块使用 `node:` 前缀。变量和函数使用 `camelCase`，类型使用 `PascalCase`，模块常量使用 `UPPER_SNAKE_CASE`。优先编写小型、类型明确的函数，并保持库的公开导出和包入口行为稳定。

## 测试指南

仓库目前没有配置测试框架、测试脚本或覆盖率要求。修改后请运行 `pnpm run build`。如需添加测试，请放在命名清晰的 `test/` 或 `tests/` 目录中，为测试取能够说明行为的名称，并添加可重复执行的软件包脚本及框架配置。

## 提交与拉取请求指南

近期提交使用简短、直接的主题，包括 `chore:` 这类 Conventional Commits 前缀，以及 `Refactor tsconfig.json...` 这类祈使式描述。请保持提交范围明确，并在主题中说明改动（例如：`fix: validate static file paths`）。拉取请求应说明面向用户的改动及其原因，列出相关验证命令和结果，并关联相关 issue。仅当改动涉及视觉产物时才附截图；本软件包目前没有 UI。

## 安全与配置

不要提交凭据、本地环境文件或生成的依赖文件。修改静态服务器时，请仔细检查文件系统路径处理、主机绑定和默认配置，因为这些设置会影响可访问的文件范围和服务暴露位置。
