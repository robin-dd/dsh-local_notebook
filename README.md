# dsh-local_notebook

DeepSeek Harness（DSH）的本地记事本插件：用「标题 + Markdown 正文」记录关键信息，支持粘贴图片、编辑与阅览两种模式、实时预览，以及任意层级的文件夹整理。

## 功能

- **标题 + Markdown 正文**：编辑时看到的是 Markdown 源文本，阅览时是排版后的页面。
- **实时预览**：编辑时右侧同步显示排版效果，可以随时关掉，滚动位置保持同步。
- **一行工具栏**：标题级别、加粗、斜体、行内代码、链接、列表、引用等即点即用，另附语法速查。
- **粘贴图片**：在编辑区直接粘贴剪贴板里的图片，自动上传并插入引用。
- **文件夹与子文件夹**：层级不限，点击文件夹整行即可折叠，折叠状态会被记住。
- **拖动归属**：把笔记拖到文件夹里（或拖回「未分类」），把文件夹拖到别的文件夹下；悬停片刻自动展开折叠的文件夹。
- **阅读目录**：阅览模式右侧列出标题，点击跳转、随滚动高亮，整栏可收起、多级可折叠。
- **阅读字体**：黑体 / 宋体 / 楷体一键切换，也可填本机字体名；全部使用系统字体，插件不携带字体文件。
- **目录上的操作**：文件夹行上可在此新建笔记、新建子文件夹、重命名、删除；笔记行上可创建副本、删除。
- **列表续写与 Tab 缩进**：无序 / 有序列表项上回车会保留缩进并自动续写，有序列表递增序号；空列表项回车退出列表。`Tab` / `Shift+Tab` 可增加 / 减少一层缩进，多行列表选择同样适用；普通文本中 Tab 在光标处输入两个空格，选中文本时则增加行首缩进。
- **搜索与自动保存**：按标题或正文实时过滤；停止输入约 1 秒后自动保存，保存前后光标与选区保持不变。
- **AI 工具**：对话中的 AI 可以直接写入、查询和修改笔记。

## 界面预览

![编辑模式：左栏是文件夹与笔记，中间是 Markdown 源文本，右侧是实时预览](assets/screenshot.png)

## 安装

要求 DeepSeek Harness `>=0.2.2-rc.3` 且 `<0.3.0`（目前在 0.2.2-rc.5 上验证）和 Node.js 20 或更高版本。插件本身没有依赖，不需要构建。

在 DSH 中打开「插件」，点击「添加插件」，然后二选一：

1. **用 Git 地址安装**：输入本仓库的地址 `https://github.com/robin-dd/dsh-local_notebook.git`。
2. **用本地目录安装**：先把本仓库克隆或下载到本机，再输入该目录的绝对路径。

点击「安装」，完成后选择「立即启用」。

## 使用

安装后，左侧导航栏底部会出现「本地记事本」图标，点击即可在主区域打开。页面左栏是文件夹和笔记，右栏是当前笔记。

## AI 工具

插件向 DSH 注册了一个名为 `local_notebook` 的工具，对话中的 AI 可以直接调用，不需要浏览器或登录凭证：

| action | 作用 |
|---|---|
| `list` | 列出笔记的标题、所在文件夹、修改时间和字数，以及文件夹结构；不返回正文 |
| `read` | 按 id 读取一篇笔记的完整内容 |
| `write` | 新建一篇笔记，标题和 Markdown 正文必填，可指定文件夹 |
| `update` | 按 id 修改标题、正文或所属文件夹，只改传入的字段 |

工具和界面共用同一份存储，写入的笔记会立刻出现在面板里。工具不提供删除笔记和管理文件夹的操作，这些只能在界面里进行。

## 数据存放位置

所有内容只保存在本机的 DSH 数据目录下，默认是 `~/.dsh/local_notebook/`：

```
local_notebook.json   # 笔记与文件夹结构
media/                # 粘贴的图片
```

备份时复制这个目录即可。

## 限制

- Markdown 支持标题、列表、引用、表格、代码块、链接和图片等常用语法；不支持数学公式和内嵌 HTML。
- 单张图片上限 12 MB，正文上限 2 MB。
- 删除文件夹会连带删除其中的笔记，没有回收站。
- 读写接口只接受通过 DSH 认证的浏览器连接。

更多细节见 [docs/DETAIL.md](docs/DETAIL.md)。

## 许可证

[Apache-2.0](LICENSE)

## English

dsh-local_notebook is a note-taking plugin for DeepSeek Harness (DSH). Each note has a title and a Markdown body; you can paste images, switch between editing and reading, preview the rendered note side by side while typing, and organize notes in nested folders.

Install it from **Plugins › Add plugin** with this repository's Git address or a local path. Notes are stored only on your machine under `$DSH_HOME/local_notebook/`. The plugin also registers a `local_notebook` tool so the agent can list, read, write, and update notes. Licensed under Apache-2.0.
