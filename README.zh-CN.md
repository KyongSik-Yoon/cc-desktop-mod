# cc-desktop-mod：让 Claude Code 终端像桌面应用一样

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | **简体中文** · [主页](https://kyongsik-yoon.github.io/cc-desktop-mod/) · [参考手册（英文）](docs/reference.md)

[![Release](https://img.shields.io/github/v/release/KyongSik-Yoon/cc-desktop-mod?label=desk-look)](https://github.com/KyongSik-Yoon/cc-desktop-mod/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**desk-look** 让 Claude Code 终端的外观和操作都像 Claude 桌面应用的 Code 标签页：提示词气泡、卡片、状态横条，以及点击即可打开的侧边面板。它是一个插件，引擎保持不变，只改变屏幕上的绘制方式。

<img src="docs/demo.gif" alt="desk-look 总览：与默认终端的前后对比，带表格、Mermaid 图和提示框的对话记录，带可点击标签的实时进度栏和一键作答的提问卡片，带自动预览和 diff 行评论的全屏分栏，全部八个内置面板，四个配套插件，以及一行命令安装" width="900">

<details>
<summary>观看高清视频（带播放控件，1280×720，32 秒）</summary>

https://github.com/user-attachments/assets/13349736-952e-41b4-a5b7-60dd80438e28

</details>

```
/plugin install desk-look --marketplace KyongSik-Yoon/cc-desktop-mod
```

在 Claude Code 终端会话的输入框中运行，询问是否添加插件市场时回答 `y`，作用范围选择 user。安装到此完成。

## 有哪些变化

### 读起来像桌面应用的对话记录

<img src="docs/screenshot.png" alt="提示词横条、折叠的工具调用、Markdown 表格、mermaid 流程图、Note 提示框和已编辑文件卡片" width="720">

终端默认 → desk-look：

- **你的提示词**：以 `>` 开头的一行 → 带主题强调色浅底的横条，粘贴的图片显示为缩略图
- **工具调用**：每次调用一行 → 合并成一行 `Ran 2 commands, edited a file +3 −1 ›`，点击展开
- **Markdown**：网格表格、以代码显示的 mermaid、普通引用块 → 占满宽度的表格、方框流程图、彩色提示框
- **代码块**：无法复制 → 与代码同宽的方框，旁边带 `⧉ copy` 按钮
- **子代理**：一行 `Ran an agent` → 每个代理一张卡片，显示 token 数、用时和改动行数
- **一轮结束时**：一行用时 → 本轮所改文件的卡片，点击任意一行即可打开该文件的 diff

### 显示正在运行内容的横条

<img src="docs/band.png" alt="输入框上方的进度栏：当前步骤、正在运行的命令及其用时和 CPU，以及显示仓库、分支和改动行数的灰色横条" width="1280">

Claude 工作时，你能看到当前步骤和正在运行的命令，以及它的用时和 CPU 占用。下方的灰色横条显示仓库、分支和 `+N −M`，并附有小标签：拉取请求的检查（`#12 ✓ 5/5`）、上下文用量（`◑ 62%`）和后台任务（`⋯ 2`）。每个标签都是按钮，点击即可打开对应面板。

### 提问变成卡片，一个按键就能回答

<img src="docs/ask.png" alt="输入框上方的提问卡片：带编号的选项、Other 和默认对话框" width="720">

### 查看 diff 并添加行评论

<img src="docs/comments.png" alt="diff 面板中的行评论：第 19–20 行保留的评论，以及第 12 行打开的评论输入框" width="900">

`/desk-diff` 以桌面版 diff 面板的样式显示未提交的改动、整个分支或单个提交。点击行号即可对一行或一个范围写评论，评论会随你的下一条提示词发送给 Claude。

### 文档自动打开

<img src="docs/preview.png" alt="Markdown 预览面板：front matter 方框、警告框、表格和 mermaid 流程图" width="900">

Claude 在一轮中写的 Markdown 文档，会在这一轮结束时自动在预览面板中打开，表格、mermaid 图和提示框的画法与对话记录相同。

点击段落、列表项、表格或代码块左侧的 `✎`，输入内容后按 Enter 即可评论。要评论某一行或某个范围，按 `c` 切换到带行号的源文本，像在 diff 面板中一样点击行号。评论会随你的下一条提示词发送给 Claude；如果是 desk-plan 卡片正在询问的计划，按卡片上的 `3` 就会作为修改意见发送。点击回合末尾的 `✎ comment`，Claude 的回答也会以同样方式打开，你可以对回答中的行写评论。

### 后台任务和上下文一目了然

<img src="docs/tasks.png" alt="后台任务面板：正在运行的代理、监视器和 shell，以及 Done 下已结束的 shell" width="600">

<img src="docs/context.png" alt="上下文面板：按类别着色的用量条、已加载的内容、本会话的曲线图、缓存、费用和用量上限" width="540">

`/desk-tasks` 列出本会话的代理、后台 shell 和监视器，可以阅读代理的记录或停止任务。`/desk-context` 取代 `/context` 的网格，显示上下文被什么占用、在本会话中如何增长，以及缓存、费用和用量上限。

## 命令

面板命令会立即执行，即使 Claude 正在工作也一样：不用排队，也不会中断当前这一轮。

- `/desk-diff [文件|branch|commits]`：diff，可添加行评论
- `/desk-activity`：这一轮运行了什么，以时间条以及 Claude 的说明和调用流程显示
- `/desk-tasks`：后台代理、shell、监视器、工作流和定时任务
- `/desk-pr`：当前分支的拉取请求（GitHub，`gh`）或合并请求（GitLab，`glab`），带合并按钮
- `/desk-preview [文件]`：Markdown 预览
- `/desk-context`：上下文明细、缓存、费用和用量上限
- `/desk-sessions`：按项目分组的最近会话，可搜索和切换。在其他窗口打开的会话会显示它在等待什么，例如权限确认
- `/desk-monitor`：每个正在运行的 Claude 会话的 CPU 和内存曲线，以及等待中的会话在等什么（Linux）
- `/desk-fold`：收起面板，再次执行则恢复
- `/desk-quote`：把选中的文字作为 `>` 引用放入输入框
- `/desk-update`：更新 desk-look 及其配套插件

所有面板、按键和选项见[参考手册（英文）](docs/reference.md)。

## 同一市场中的其他插件

只安装你用得上的即可。desk-look 自身不发起任何网络请求，也不调用 MCP 服务器。以下链接的说明为英文。

- [desk-asana](desk-asana/README.md)：在面板中查看你的 Asana 任务，支持搜索、评论和状态
- [desk-slack](desk-slack/README.md)：以对话形式显示 Slack 私信，可以回复，横条上有未读数标签
- [desk-plan](desk-plan/README.md)：用输入框上方的卡片批准计划，取代全屏对话框
- [desk-review](desk-review/README.md)：先运行 `/simplify` 再运行 `/code-review`，报告显示在侧边面板

```
/plugin install desk-asana@cc-desktop-mod
/plugin install desk-slack@cc-desktop-mod
/plugin install desk-plan@cc-desktop-mod
/plugin install desk-review@cc-desktop-mod
```

## 须知

- **仅支持最新的 Claude Code**：desk-look 紧跟最新版，也只在最新版上测试。每个插件都在 `plugin.json` 的 `engines` 中注明可运行的最旧 Claude Code 版本。从 Claude Code 2.1.323 起，较旧的 Claude Code 不会安装或加载为更新版本制作的插件，`/desk-update` 会选择适用的最新版本。在 2.1.323 之前，引擎还无法绘制的部分会显示为默认外观
- **终端**：浅色和深色主题都支持。图片缩略图和气泡圆角可在 kitty、Ghostty 和 iTerm2 3.5 及以上版本中显示；灰色底色跟随 [omarchy](https://omarchy.org) 主题，其他环境下气泡显示为圆角边框。详见[各环境下的表现（英文）](docs/reference.md#behavior-by-environment)
- **界面语言**：desk-look 自身的界面文字只有英语和韩语。Claude Code 的语言设为中文时，显示为英语
- **设置**：在 `/config` 中搜索 `desk-look`，可以选择语言、气泡位置、小标签等。完整列表见[设置（英文）](docs/reference.md#settings)
- **不影响桌面应用**：桌面应用的 Code 标签页没有任何变化

## 更新

在输入框中运行 `/desk-update`。它会一并更新你安装的配套插件，并替你执行 `/reload-plugins`。如果从 shell 更新，请先运行 `claude plugin update desk-look`，再在会话中运行 `/reload-plugins`。

## 开发

```bash
cd desk-look
claude plugin validate .   # 检查清单文件和钩子模块
claude plugin test .       # 运行 tests/*.test.tsx
```

把本地文件夹直接添加为插件市场，之后修改仓库只需运行 `/reload-plugins` 即可生效。

```bash
claude plugin marketplace add ~/dev/git-repo/cc-desktop-mod
```

`.claude/skills/desk-release-check` 会收集自上次检查以来的 Claude Code 发行说明和插件 API 差异，找出 desk-look 可以采用或去掉的内容。仓库约定（仅支持最新 Claude Code、每个版本对应一个 GitHub 发行版）写在 `CLAUDE.md` 中。

同样的命令也适用于 `desk-asana`、`desk-slack`、`desk-plan` 和 `desk-review`。插件只会安装自己的文件夹，因此共享代码由 `scripts/sync-shared.sh` 负责复制：

- desk-look 的 Markdown 渲染器（`hooks/markdown.tsx`、`diagram.ts`，以及 `hooks/vendor/` 中的 lovely-mermaid 和 marked 文件）→ `desk-asana/hooks/shared/` 和 `desk-slack/hooks/shared/`
- desk-look 的 `hooks/jumps.tsx` → desk-asana、desk-slack 和 desk-review 的 `hooks/shared/`
- `desk-slack/hooks/util.tsx` → `desk-asana/hooks/util.tsx`

修改任何原始文件后，请运行该脚本，并将副本一起提交。只要副本不一致，发布工作流就会失败（`scripts/sync-shared.sh --check`）。这项检查还要求 `cellWidth` 和 `scrollPane` 与 desk-look 中的一致，这两处需要手动同步。

`desk-look/.claude-plugin/types/` 存放引擎每次加载 mod 时重新生成的类型定义，因此不提交。

## 第三方

- `desk-look/hooks/vendor/lovely-mermaid.js`：[lovely-mermaid](https://github.com/xl0/lovely-mermaid) 的打包文件，Apache-2.0（`LICENSE.lovely-mermaid`），同时复制到 `desk-asana/hooks/shared/vendor/` 和 `desk-slack/hooks/shared/vendor/`
- `desk-look/hooks/vendor/marked.js`：[marked](https://github.com/markedjs/marked) 18.2.0 的块级词法分析器，由 TypeScript 源码不经压缩打包而成，采用 MIT 许可并附原版 Markdown 的 BSD 声明（`LICENSE.marked`），用于把 Markdown 拆分为块，同时复制到 `desk-asana/hooks/shared/vendor/` 和 `desk-slack/hooks/shared/vendor/`

## 许可证

MIT（`LICENSE`）
