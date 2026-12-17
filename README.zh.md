# dsh-projects

[English](README.md) | 中文

为 [DeepSeek Harness](https://www.deepseek.com/harness/)（DSH）带来类似 Claude 的 **项目（Projects）** 功能。一个项目把多个讨论串组织在一起，共享同一份指令、文件和记忆；项目里的每个讨论串都会自动看到它们。

- **项目列表**：搜索；按最近活动（含讨论串活动）、名称或创建时间排序；星标；归档。
- **项目页**：顶部"今天想做点什么？"输入框，回车即新建讨论串并发送；下方是项目的讨论串（"最后消息 …"）；右侧依次是记忆、指令、文件，与 Claude 一致。
- **指令**：项目里每个讨论串都遵循的自定义指令。
- **文件**（项目知识）：上传、拖放或添加文本内容。内容不多时完整放进上下文；变多后切换为 agent 按需读取文件（"检索模式"）。容量条显示用量。
- **记忆**：本项目所有讨论串共享的简短记忆。讨论中确定的决定、偏好和背景由 agent 自动维护；你可以查看、编辑或清空。
- **编辑详情 / 归档 / 删除项目**，与 Claude 一致。归档只是把项目从列表里隐藏。

## 工作方式

一个项目就是一个文件夹。插件在 `~/.dsh/projects/index.json` 里维护一份小索引，项目的设置和知识放在项目文件夹里：

```
<项目文件夹>/
  .dsh-project/
    project.json      # 名称、描述、指令、星标、归档
    memory.md         # 项目记忆
    knowledge/        # 项目文件，原样保存
```

每个项目文件夹同时也是一个 DSH **工作区**，项目的讨论串就是这个工作区里的会话，和其他会话一样显示在侧边栏。

插件的宿主端注册了一段**系统提示词**：当会话的工作目录位于某个项目文件夹内（嵌套时取最深的一个），agent 会拿到该项目的描述、指令、文件和记忆。内容一有变化就会重建，所以修改从运行中讨论串的下一轮起生效。

文件文本总量不超过 `inlineTokens`（默认估算 32000 tokens）时整份内联；超过时只给出文件列表和目录路径，并提示 agent 用文件工具读取相关文件。图片、PDF 等二进制文件只列出、不内联。

记忆就是 `memory.md`。提示词里给出它的内容和路径，并要求 agent 在讨论串确定了后续需要知道的事情时，用文件工具悄悄更新它。写入需要允许在工作区内修改的权限模式。

## 安装

需要 DSH 0.3.x。目前还没有发布到 npm，请从源码安装：

```bash
git clone https://github.com/ABK3528/dsh-projects.git
```

```bash
dsh plugin --profile desktop add ./dsh-projects
```

然后重启 DeepSeek Harness，左侧边栏会出现 **项目** 入口。Web 界面请改用 `--profile web`。profile 链接到你克隆的目录，之后 `git pull` 再重启即可更新。

## 使用

1. **项目 → 新建项目**：填写名称和描述，选择新建文件夹（默认放在 `~/Documents/DSH Projects` 下，可用 `projectsDir` 修改）或使用已有文件夹（比如一个代码仓库）。
2. **指令 → 设置项目指令**：告诉 agent 在这个项目里应该怎么工作。
3. **文件 → 添加文件**（也可以拖放）或 **添加文本内容**。单个文件上限 10 MB。
4. 在项目页顶部的输入框里写下内容并回车：会在项目工作区里打开新讨论串，并用会话的默认模型发送。如果发送失败（比如还没配置模型），内容会留在新讨论串的输入框里。

用其他方式在项目文件夹里启动的会话（侧边栏、TUI、`dsh headless`）同样会带上项目上下文。

## 配置

在 profile 的 `cordis.patch.yml` 里：

```yaml
- id: dsh-projects
  config:
    projectsDir: ~/code/dsh-workspaces   # 「新建文件夹」类项目的上级目录（默认 ~/Documents/DSH Projects）
    inlineTokens: 32000   # 估算 token 数不超过该值时内联文件
    memory: true          # 项目记忆；设为 false 时提示词和界面都不再包含记忆
```

## 与 Claude Projects 的区别

- 没有分享和团队可见性，项目就是本地文件夹。
- 不能把已有对话移进项目：DSH 的会话属于创建时所在的工作区。在项目文件夹里启动的任何会话都属于该项目。
- 没有 GitHub、Google Drive 等文件来源，请上传文件或添加文本。
- 超出内联预算后由 agent 用自己的工具读文件，没有向量检索。
- 记忆由 agent 在讨论中写入，而不是后台汇总，只覆盖安装插件之后的讨论串。
- 项目页输入框只支持纯文本，不能加附件、选模型；需要时请在讨论串自己的输入框里操作。

## 开发

```bash
npm install
```

```bash
npm test
```

```bash
npm run build
```

- `src/`：宿主端插件（Node）。`store.js` 是文件存储，`prompt.js` 生成系统提示词段落，`index.js` 负责注册，并为界面提供 `/api/dsh-projects/v1/*` 接口。
- `client/`：浏览器端界面（React，纯 JSX）。`npm run build` 用 esbuild 打包成 `lib/client.js`；打包产物随仓库提交，安装时无需构建。

想在不动真实 DSH 数据的情况下试改动，可以用一个临时 home：

```bash
DSH_HOME=/tmp/dsh-dev dsh plugin --profile web add "$PWD" && DSH_HOME=/tmp/dsh-dev dsh web
```

## 许可

MIT
