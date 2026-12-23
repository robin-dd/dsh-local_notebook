/**
 * Client half of the local_notebook bundle.
 *
 * Contributes one global panel (the `main` keyed slot) plus its sidebar row,
 * and renders the whole local_notebook inside it: a folder tree with nested
 * subdirectories, a Markdown editor with image paste, and a rendered read view.
 *
 * Nothing here imports a harness client package: React arrives through the
 * browser module table and everything else is plain DOM and same-origin fetch.
 *
 * @module dsh-local_notebook/client
 */

/** True when the line starting at `lineStart` belongs to a fenced code block. */
function isFencedCode(value, lineStart) {
  let fence = null
  const preceding = value.slice(0, lineStart).split('\n').slice(0, -1)
  for (const line of preceding) {
    if (fence === null) {
      const opening = /^(```|~~~)\s*[\w+#.-]*\s*$/.exec(line)
      if (opening !== null) fence = opening[1]
    } else if (line.startsWith(fence)) {
      fence = null
    }
  }
  return fence !== null
}

/**
 * Compute the Markdown list edit for one unmodified Enter keypress.
 *
 * Returning null leaves the key to the textarea's native behavior. A real edit
 * carries both the next value and the collapsed caret so the controlled input
 * never has to infer where continued item text belongs.
 */
function continueListItem(value, selectionStart, selectionEnd) {
  if (selectionStart !== selectionEnd) return null
  const lineStart = value.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1
  const breakAt = value.indexOf('\n', selectionStart)
  const lineEnd = breakAt === -1 ? value.length : breakAt
  // List-looking text inside a fenced code block is code, not Markdown syntax.
  if (isFencedCode(value, lineStart)) return null

  const match = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(.*)$/.exec(value.slice(lineStart, lineEnd))
  if (match === null || selectionStart - lineStart < match[0].length - match[6].length) return null

  // Pressing Enter on an empty item removes that item rather than manufacturing
  // an endless run of empty bullets. The newline after the line is retained.
  if (match[6].trim() === '') {
    const next = value.slice(0, lineStart) + value.slice(lineEnd)
    return { value: next, selectionStart: lineStart, selectionEnd: lineStart }
  }

  const marker = match[3] === undefined ? match[2] : `${Number(match[3]) + 1}${match[4]}`
  const insertion = `\n${match[1]}${marker}${match[5]}`
  const caret = selectionStart + insertion.length
  return {
    value: value.slice(0, selectionStart) + insertion + value.slice(selectionEnd),
    selectionStart: caret,
    selectionEnd: caret,
  }
}

/**
 * Serialize saves per note while allowing different notes to save independently.
 *
 * Every caller receives its own result, a failed save does not poison the
 * queue, and the map entry is released after the last queued request settles.
 */
function createSaveCoordinator(transport) {
  const tails = new Map()
  return (id, payload) => {
    const previous = tails.get(id) ?? Promise.resolve()
    const run = previous.catch(() => undefined).then(() => transport(id, payload))
    tails.set(id, run)
    return run.finally(() => {
      if (tails.get(id) === run) tails.delete(id)
    })
  }
}

window.__ModuleLoader__.load({
  id: 'dsh-local_notebook',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    /** The `main` key and `sidebar.panellist` id this package registers. */
    const PANEL_ID = 'dsh-local_notebook'
    /** Locale namespace for every visible string. */
    const NS = 'dsh-local_notebook'

    const zh = {
      nav: '本地记事本',
      title: '本地记事本',
      search: '搜索标题或内容',
      newNote: '新建笔记',
      newNoteHere: '在此文件夹中新建笔记',
      newFolder: '新建文件夹',
      newSubfolder: '新建子文件夹',
      duplicate: '创建副本',
      duplicated: '已创建副本',
      copySuffix: ' 副本',
      rename: '重命名',
      remove: '删除',
      confirmRemove: '确认删除',
      cancel: '取消',
      save: '保存',
      saved: '已保存',
      saving: '保存中…',
      savingDirty: '保存中，有更改待保存…',
      unsaved: '未保存',
      edit: '编辑',
      read: '阅览',
      untitled: '无标题',
      emptyNotes: '还没有笔记',
      emptyNotesHint: '点击「新建笔记」开始记录。',
      pickNote: '从左侧选择一篇笔记',
      pickNoteHint: '或者新建一篇。',
      contentPlaceholder: '在此输入 Markdown…\n\n可直接粘贴图片。',
      titlePlaceholder: '标题',
      folderNamePlaceholder: '文件夹名称',
      folderName: '文件夹',
      rootFolder: '全部笔记',
      unfiled: '未分类',
      noteCount: '篇',
      deleteFolderHint: '会同时删除其中的子文件夹和笔记',
      deleteNoteHint: '删除这篇笔记？',
      pasteUploading: '正在上传图片…',
      pasteFailed: '图片粘贴失败',
      saveFailed: '保存失败',
      loadFailed: '加载失败',
      retry: '重试',
      moveTo: '移动到',
      noFolder: '（不放入文件夹）',
      mdSyntax: '语法',
      preview: '预览',
      previewHint: '这里会随输入显示排版后的效果。',
      mdSyntaxTitle: 'Markdown 语法速查',
      mdSyntaxHint: '点任意一条语法可直接插入；选中文字后用工具栏按钮可以套用或取消。列表项 Enter 续写，空项 Enter 退出，Shift+Enter 仅换行；Tab 缩进一级，Shift+Tab 减少一级；普通文本 Tab 输入两个空格。',
      mdHeading: '标题',
      mdHeadingLevel: '标题级别',
      mdParagraph: '正文',
      mdIndent: '增加层级',
      mdOutdent: '减少层级',
      mdBold: '加粗',
      mdItalic: '斜体',
      mdCode: '行内代码',
      mdCodeBlock: '代码块',
      mdList: '无序列表',
      mdOrdered: '有序列表',
      mdQuote: '引用',
      mdLink: '链接',
      mdImage: '图片',
      mdTable: '表格',
      mdDivider: '分隔线',
      mdLinkText: '链接文字',
      mdNestedList: '嵌套列表',
      mdNestedQuote: '嵌套引用',
      mdSampleHeading: '# 标题',
      mdSampleBold: '**加粗**',
      mdSampleItalic: '*斜体*',
      mdSampleCode: '`行内代码`',
      mdSampleCodeBlock: '```',
      mdSampleList: '- 列表项',
      mdSampleOrdered: '1. 列表项',
      mdSampleQuote: '> 引用',
      mdSampleLink: '[文字](https://…)',
      mdSampleImage: '![说明](图片地址)',
      mdSampleTable: '| A | B |',
      mdSampleDivider: '---',
      mdSampleTableBlock: '| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |',
      mdSampleHeading2: '## 二级标题',
      mdSampleNestedList: '  - 子列表',
      mdSampleNestedQuote: '> > 嵌套引用',
      expand: '展开',
      collapse: '收起',
      emptyNote: '这篇笔记还是空的',
      emptyNoteHint: '切到「编辑」开始写。',
      startWriting: '开始写',
      recent: '最近编辑',
      showTree: '显示文件夹栏',
      hideTree: '隐藏文件夹栏',
      clearSearch: '清除搜索',
      toc: '目录',
      showToc: '显示目录',
      hideToc: '收起目录',
      tocEmpty: '这篇笔记还没有标题',
      tocEmptyHint: '用 # 写一个标题，这里就会列出目录。',
      font: '阅读字体',
      fontSans: '黑体',
      fontSerif: '宋体',
      fontKai: '楷体',
      fontCustom: '自定义字体…',
      fontCustomPlaceholder: '本机已安装的字体名',
      movedTo: '已移动到「{name}」',
      movedToUnfiled: '已移出文件夹',
      movedToRoot: '已移到顶层',
      dropToUnfile: '松开即移出文件夹',
      footnote: '内容保存在本机的 DeepSeek Harness 数据目录中。',
    }

    const en = {
      nav: 'local_local_notebook',
      title: 'local_local_notebook',
      search: 'Search titles and content',
      newNote: 'New note',
      newNoteHere: 'New note in this folder',
      newFolder: 'New folder',
      newSubfolder: 'New subfolder',
      duplicate: 'Duplicate',
      duplicated: 'Duplicate created',
      copySuffix: ' copy',
      rename: 'Rename',
      remove: 'Delete',
      confirmRemove: 'Confirm',
      cancel: 'Cancel',
      save: 'Save',
      saved: 'Saved',
      saving: 'Saving…',
      savingDirty: 'Saving; newer edits are pending…',
      unsaved: 'Unsaved',
      edit: 'Edit',
      read: 'Read',
      untitled: 'Untitled',
      emptyNotes: 'No notes yet',
      emptyNotesHint: 'Pick “New note” to start writing.',
      pickNote: 'Choose a note on the left',
      pickNoteHint: 'Or create one.',
      contentPlaceholder: 'Write Markdown here…\n\nYou can paste images directly.',
      titlePlaceholder: 'Title',
      folderNamePlaceholder: 'Folder name',
      folderName: 'Folder',
      rootFolder: 'All notes',
      unfiled: 'Unfiled',
      noteCount: '',
      deleteFolderHint: 'Subfolders and notes inside are deleted too',
      deleteNoteHint: 'Delete this note?',
      pasteUploading: 'Uploading image…',
      pasteFailed: 'Image paste failed',
      saveFailed: 'Could not save',
      loadFailed: 'Could not load',
      retry: 'Retry',
      moveTo: 'Move to',
      noFolder: '(no folder)',
      mdSyntax: 'Syntax',
      preview: 'Preview',
      previewHint: 'The typeset result appears here as you type.',
      mdSyntaxTitle: 'Markdown cheat sheet',
      mdSyntaxHint: 'Click any syntax to insert it; select text, then use the toolbar to mark or unmark it. Enter continues a list, Enter on an empty item exits, and Shift+Enter only adds a line break. Tab indents a list item and Shift+Tab outdents it. In plain text, Tab inserts two spaces.',
      mdHeading: 'Heading',
      mdHeadingLevel: 'Heading level',
      mdParagraph: 'Paragraph',
      mdIndent: 'Increase level',
      mdOutdent: 'Decrease level',
      mdBold: 'Bold',
      mdItalic: 'Italic',
      mdCode: 'Code',
      mdCodeBlock: 'Code block',
      mdList: 'Bulleted list',
      mdOrdered: 'Numbered list',
      mdQuote: 'Quote',
      mdLink: 'Link',
      mdImage: 'Image',
      mdTable: 'Table',
      mdDivider: 'Divider',
      mdLinkText: 'link text',
      mdNestedList: 'Nested list',
      mdNestedQuote: 'Nested quote',
      mdSampleHeading: '# Heading',
      mdSampleBold: '**bold**',
      mdSampleItalic: '*italic*',
      mdSampleCode: '`code`',
      mdSampleCodeBlock: '```',
      mdSampleList: '- item',
      mdSampleOrdered: '1. item',
      mdSampleQuote: '> quote',
      mdSampleLink: '[text](https://…)',
      mdSampleImage: '![alt](url)',
      mdSampleTable: '| A | B |',
      mdSampleDivider: '---',
      mdSampleTableBlock: '| Col 1 | Col 2 |\n| --- | --- |\n| cell | cell |',
      mdSampleHeading2: '## Subheading',
      mdSampleNestedList: '  - nested item',
      mdSampleNestedQuote: '> > nested quote',
      expand: 'Expand',
      collapse: 'Collapse',
      emptyNote: 'This note is empty',
      emptyNoteHint: 'Switch to Edit to start writing.',
      startWriting: 'Start writing',
      recent: 'Recently edited',
      showTree: 'Show folders',
      hideTree: 'Hide folders',
      clearSearch: 'Clear search',
      toc: 'Outline',
      showToc: 'Show outline',
      hideToc: 'Hide outline',
      tocEmpty: 'No headings yet',
      tocEmptyHint: 'Write a # heading and it appears here.',
      font: 'Reading font',
      fontSans: 'Sans',
      fontSerif: 'Serif',
      fontKai: 'Kai',
      fontCustom: 'Custom font…',
      fontCustomPlaceholder: 'Name of a font installed here',
      movedTo: 'Moved to “{name}”',
      movedToUnfiled: 'Moved out of its folder',
      movedToRoot: 'Moved to the top level',
      dropToUnfile: 'Release to take it out of its folder',
      footnote: 'Notes are stored in this machine’s DeepSeek Harness data directory.',
    }

    /* ── styles ─────────────────────────────────────────────────────────── */

    const CSS = `.nb-host{
  /* Paper, ink and signal, all derived from the host theme so the page follows
     light and dark without a second palette to maintain. */
  --nb-paper:var(--dsw-alias-bg-base);
  --nb-tray:var(--dsw-alias-bg-layer-1);
  --nb-raised:var(--dsw-alias-bg-layer-2);
  --nb-ink:var(--dsw-alias-label-primary);
  --nb-ink-soft:var(--dsw-alias-label-secondary);
  --nb-ink-faint:var(--dsw-alias-label-tertiary);
  --nb-ink-ghost:var(--dsw-alias-label-dimmed);
  --nb-hair:var(--dsw-alias-border-l3);
  --nb-edge:var(--dsw-alias-border-l2);
  --nb-hover:var(--dsw-alias-interactive-bg-hover);
  --nb-signal:var(--dsw-alias-brand-primary);
  --nb-signal-wash:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,transparent);
  --nb-signal-line:color-mix(in srgb,var(--dsw-alias-brand-primary) 50%,transparent);
  --nb-sans:var(--dsw-font-family,-apple-system,'PingFang SC',sans-serif);
  --nb-mono:var(--ds-font-family-code);
  box-sizing:border-box;display:flex;flex-direction:column;height:100%;min-height:0;
  padding-top:calc(20px + var(--dsh-frame-top-clearance,0px));color:var(--nb-ink)}
.nb-host *{box-sizing:border-box}
.nb-host button{font-family:inherit}
.nb-host button:focus-visible,.nb-host input:focus-visible{outline:2px solid var(--nb-signal);outline-offset:1px}
.nb-host .nb-textarea:focus-visible,.nb-host .nb-note-title:focus-visible{outline:none}
.nb-spacer{flex:1}

/* ── header ─────────────────────────────────────────────────────────── */
.nb-head{display:flex;align-items:center;gap:10px;padding:0 20px 12px;flex:none}
.nb-h1{margin:0;font-size:16px;font-weight:600;letter-spacing:.01em;white-space:nowrap}
.nb-search{position:relative;display:flex;align-items:center;width:220px;flex:none}
.nb-search input{width:100%;height:30px;padding:0 26px 0 10px;border-radius:var(--dsw-radius-sm,8px);
  font-size:13px;border:.5px solid var(--nb-edge);background:var(--nb-tray);color:var(--nb-ink);outline:none}
.nb-search input::placeholder{color:var(--nb-ink-ghost)}
.nb-search input:focus{border-color:var(--nb-signal)}
.nb-search-clear{position:absolute;right:5px;width:20px;height:20px;padding:0;border:0;border-radius:5px;
  background:transparent;color:var(--nb-ink-faint);cursor:pointer;display:flex;align-items:center;justify-content:center}
.nb-search-clear:hover{background:var(--nb-hover);color:var(--nb-ink)}

.nb-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:30px;padding:0 11px;
  border-radius:var(--dsw-radius-sm,8px);font-size:13px;cursor:pointer;user-select:none;white-space:nowrap;
  border:.5px solid transparent;background:transparent;color:var(--nb-ink-soft);
  transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out),color var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
.nb-btn:hover{background:var(--nb-hover);color:var(--nb-ink)}
.nb-btn:disabled{opacity:.45;cursor:default;background:transparent}
.nb-btn-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground,#fff)}
.nb-btn-primary:hover{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground,#fff);filter:brightness(1.08)}
.nb-btn-ghost{border-color:var(--nb-edge)}
.nb-btn-danger{color:var(--dsw-alias-state-error-primary)}
.nb-btn-icon{width:30px;padding:0}

/* ── the box: folders and notes ─────────────────────────────────────── */
.nb-body{flex:1;min-height:0;display:flex;position:relative;border-top:.5px solid var(--nb-hair)}
.nb-tree{width:272px;flex:none;display:flex;flex-direction:column;min-height:0;
  border-right:.5px solid var(--nb-hair);background:var(--nb-tray)}
.nb-tree[data-hidden]{display:none}
.nb-tree-head{display:flex;align-items:center;gap:6px;padding:14px 16px 8px;flex:none}
.nb-tree-title{font-size:13px;font-weight:600;color:var(--nb-ink);letter-spacing:.01em}
.nb-tree-scroll{flex:1;min-height:0;overflow:auto;padding:2px 10px 16px;border-radius:8px}
.nb-tree-scroll[data-drop]{background:var(--nb-signal-wash);box-shadow:inset 0 0 0 1.5px var(--nb-signal-line)}

/* Every label sits in the primary ink. Hierarchy comes from weight, glyph
   and the thread rail, never from making text fainter. */
.nb-row{position:relative;display:flex;align-items:center;gap:6px;border-radius:6px;min-height:32px;
  padding:0 6px 0 4px;cursor:pointer;color:var(--nb-ink);font-size:14px;line-height:1.3;user-select:none}
.nb-row:hover{background:var(--nb-hover)}
.nb-row:focus-visible{outline:2px solid var(--nb-signal);outline-offset:-2px}
.nb-row[data-active]{background:var(--nb-signal-wash)}
.nb-row[data-active]::before{content:'';position:absolute;left:0;top:7px;bottom:7px;width:2px;
  border-radius:1px;background:var(--nb-signal)}
.nb-row[data-kind=folder] .nb-row-label,.nb-row[data-kind=section] .nb-row-label,
.nb-row[data-active] .nb-row-label{font-weight:600}

/* One thread per depth level: a continuous rail hangs from the folder above,
   so depth is read as a line rather than counted in spaces. */
.nb-children{margin-left:17px;padding-left:7px;border-left:1px solid var(--nb-hair)}

.nb-row-caret{width:20px;height:20px;flex:none;display:flex;align-items:center;justify-content:center;
  border:0;border-radius:5px;background:transparent;color:var(--nb-ink-soft);cursor:pointer;padding:0}
.nb-row-caret:hover{background:var(--nb-raised);color:var(--nb-ink)}
.nb-row-caret[data-empty]{visibility:hidden}
.nb-row-caret svg{transition:transform .16s var(--ds-ease-in-out,ease)}
.nb-row-caret[data-open] svg{transform:rotate(90deg)}
.nb-row-icon{width:18px;height:18px;flex:none;display:flex;align-items:center;justify-content:center;color:var(--nb-ink-soft)}
.nb-row[data-kind=folder] .nb-row-icon{color:var(--nb-ink)}
.nb-row-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:5px 0}
.nb-row-count{flex:none;min-width:16px;text-align:right;font-size:12px;color:var(--nb-ink-soft);
  font-variant-numeric:tabular-nums}

/* Row actions float over the count instead of replacing it, so the label
   does not shift under the pointer when the row is hovered. */
.nb-row-actions{display:none;align-items:center;gap:1px;flex:none;position:absolute;right:4px;top:50%;
  transform:translateY(-50%);padding:2px 2px 2px 16px;
  background:linear-gradient(to right,transparent,var(--nb-tray) 16px)}
.nb-row:hover .nb-row-actions,.nb-row:focus-within .nb-row-actions{display:flex}
.nb-row-actions button{width:22px;height:22px;border:0;border-radius:5px;background:transparent;
  color:var(--nb-ink-soft);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.nb-row-actions button:hover{background:var(--nb-raised);color:var(--nb-ink)}
.nb-row-actions button[data-danger]:hover{color:var(--dsw-alias-state-error-primary)}

/* Dragging: the moving row fades, and the target takes the active row's wash
   plus a signal ring, so where the item will land reads at a glance. */
.nb-row[data-dragging]{opacity:.45}
.nb-row[data-drop]{background:var(--nb-signal-wash);box-shadow:inset 0 0 0 1.5px var(--nb-signal-line)}
.nb-drop-hint{padding:2px 10px 6px 31px;font-size:12px;color:var(--nb-signal)}
.nb-tree-group{margin-top:8px;padding-top:8px;border-top:.5px solid var(--nb-hair)}
.nb-tree-group-label{padding:4px 10px;font-size:12.5px;color:var(--nb-ink-soft)}
.nb-inline-input{width:100%;height:28px;padding:0 8px;margin:2px 0;border-radius:6px;
  border:.5px solid var(--nb-signal);background:var(--nb-paper);outline:none;
  font-size:13px;color:var(--nb-ink)}

/* ── the page ───────────────────────────────────────────────────────── */
.nb-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--nb-paper)}
.nb-note{display:flex;flex-direction:column;height:100%;min-height:0}

/* One row of tools: view, format, actions. */
.nb-bar{display:flex;flex-wrap:wrap;align-items:center;gap:4px;padding:8px 16px;flex:none;
  border-bottom:.5px solid var(--nb-hair)}
.nb-seg{display:inline-flex;padding:2px;border-radius:var(--dsw-radius-sm,8px);background:var(--nb-raised);gap:2px;margin-right:2px}
.nb-seg button{height:24px;padding:0 10px;border:0;border-radius:6px;background:transparent;cursor:pointer;
  font-size:13px;color:var(--nb-ink-soft)}
.nb-seg button[data-active]{background:var(--nb-paper);color:var(--nb-ink);box-shadow:0 1px 2px rgba(0,0,0,.06)}
.nb-mdbtn{display:inline-flex;align-items:center;justify-content:center;height:26px;min-width:26px;padding:0 6px;
  border-radius:6px;cursor:pointer;user-select:none;border:.5px solid transparent;background:transparent;
  color:var(--nb-ink-soft);font-size:12px;line-height:1;
  transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out),color var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
.nb-mdbtn:hover{background:var(--nb-hover);color:var(--nb-ink)}
.nb-mdbtn[data-active]{background:var(--nb-signal-wash);color:var(--nb-signal)}
.nb-mdbtn b{font-weight:700}
.nb-mdbtn i{font-style:italic;font-family:Georgia,serif}
.nb-mdbtn-menu{gap:3px;padding:0 5px 0 7px}
.nb-mdsep{width:.5px;height:16px;background:var(--nb-hair);margin:0 3px;flex:none}
.nb-confirm{display:flex;align-items:center;gap:6px}

/* Popovers: heading levels, folder picker, syntax sheet. */
.nb-anchor{position:relative;display:inline-flex}
.nb-pop{position:absolute;z-index:20;min-width:132px;max-width:min(320px,calc(100vw - 48px));padding:4px;
  border-radius:10px;border:.5px solid var(--nb-edge);background:var(--nb-paper);box-shadow:0 8px 28px rgba(0,0,0,.16)}
.nb-pop-below{top:calc(100% + 5px);left:0}
.nb-pop-below-right{top:calc(100% + 5px);right:0}
.nb-pop-item{display:flex;align-items:center;gap:8px;width:100%;height:28px;padding:0 8px;white-space:nowrap;
  border:0;border-radius:6px;background:transparent;cursor:pointer;text-align:left;
  font-size:13px;color:var(--nb-ink)}
.nb-pop-item:hover{background:var(--nb-hover);color:var(--nb-ink)}
.nb-pop-item[data-active]{color:var(--nb-signal)}
.nb-pop-mark{flex:none;width:26px;font-weight:600;color:var(--nb-ink-faint)}
.nb-pop-item[data-active] .nb-pop-mark{color:var(--nb-signal)}
.nb-pop-check{flex:none;width:14px;display:flex;align-items:center;justify-content:center;opacity:0}
.nb-pop-item[data-active] .nb-pop-check{opacity:1}
.nb-pop-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nb-pop-custom{width:220px;padding:3px 2px}
.nb-cheat-pop{width:min(580px,calc(100vw - 56px));max-height:min(62vh,440px);overflow:auto;padding:12px 14px 10px}
.nb-cheat-title{font-size:12px;font-weight:600;color:var(--nb-ink-soft);margin-bottom:8px}
.nb-cheat{display:grid;grid-template-columns:repeat(auto-fill,minmax(236px,1fr));gap:6px 18px}
.nb-cheat-row{display:flex;align-items:baseline;gap:8px;font-size:12px;min-width:0}
.nb-cheat-label{flex:none;min-width:4.5em;color:var(--nb-ink-faint)}
.nb-cheat-code{font-family:var(--nb-mono);font-size:11.5px;cursor:pointer;color:var(--nb-ink);
  background:var(--dsw-alias-markdown-inline-code);border-radius:4px;padding:1px 5px;white-space:pre;
  overflow:hidden;text-overflow:ellipsis}
.nb-cheat-code:hover{color:var(--nb-signal)}
.nb-cheat-hint{margin-top:10px;font-size:11.5px;color:var(--nb-ink-faint)}

/* The title sits on the page's header rule, the way a slip sits on its line. */
.nb-note-head{flex:none;padding:18px 28px 0}
.nb-note-title{width:100%;border:0;outline:none;background:transparent;padding:0;
  font-size:24px;font-weight:600;line-height:1.3;letter-spacing:.01em;color:var(--nb-ink)}
.nb-note-title::placeholder{color:var(--nb-ink-ghost)}
.nb-note-meta{display:flex;align-items:center;gap:10px;padding:8px 0 12px;font-size:12.5px;color:var(--nb-ink-soft)}
.nb-note-head::after{content:'';display:block;height:1.5px;background:var(--nb-ink)}
.nb-status{font-size:12.5px;color:var(--nb-ink-soft)}
.nb-status[data-dirty]{color:var(--dsw-alias-state-warn-primary)}
.nb-status[data-notice]{color:var(--nb-signal)}
.nb-chip{position:relative;display:inline-flex}
.nb-chip-btn{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 7px;border-radius:6px;
  border:.5px solid var(--nb-hair);background:transparent;color:var(--nb-ink-soft);font-size:12.5px;cursor:pointer}
.nb-chip-btn:hover{background:var(--nb-hover);color:var(--nb-ink)}
.nb-chip-btn svg{opacity:.6}

/* Editing is a ruled page: the margin line runs down the writing area. With the
   preview on, the page is split and the typeset result sits beside the source. */
.nb-editor{flex:1;min-height:0;display:flex}
.nb-editor-body{position:relative;flex:1;min-width:0;min-height:0;display:flex}
.nb-editor-body::before{content:'';position:absolute;left:10px;top:14px;bottom:14px;width:1px;
  background:color-mix(in srgb,var(--nb-ink) 30%,transparent);pointer-events:none}
.nb-textarea{flex:1;resize:none;border:0;outline:none;background:transparent;padding:14px 28px 40px;
  font-family:var(--nb-mono);font-size:14.5px;line-height:1.75;color:var(--nb-ink);tab-size:2}
.nb-textarea::placeholder{color:var(--nb-ink-ghost)}
.nb-preview{flex:1;min-width:0;min-height:0;overflow:auto;border-left:.5px solid var(--nb-hair)}
.nb-preview-hint{padding:18px 28px;font-size:13px;color:var(--nb-ink-faint)}

/* Reading is set in the interface face: the notes here are working notes
   (accounts, links, commands), and a serif's thin strokes read as faint at
   this size. Structure and data share the same face; weight carries the
   hierarchy. The outline on the right uses the folder tree's vocabulary:
   same size, same caret, same active bar, so both directories read as one
   system. */
.nb-reader{flex:1;min-height:0;min-width:0;display:flex;position:relative}
.nb-scroll{flex:1;min-width:0;min-height:0;overflow:auto}
.nb-read{padding:18px 28px 64px;max-width:52rem;font-family:var(--nb-reading,var(--nb-sans));font-size:15.5px;line-height:1.85;color:var(--nb-ink)}
.nb-read>:first-child{margin-top:0}
.nb-read h1,.nb-read h2,.nb-read h3,.nb-read h4,.nb-read h5,.nb-read h6{
  font-family:inherit;margin:1.6em 0 .5em;line-height:1.35;font-weight:600;letter-spacing:.01em;
  scroll-margin-top:14px}
.nb-read h1{font-size:1.55em;margin-top:.3em}
.nb-read h2{font-size:1.3em;padding-bottom:.3em;border-bottom:.5px solid var(--nb-hair)}
.nb-read h3{font-size:1.14em}
.nb-read h4,.nb-read h5,.nb-read h6{font-size:1em}
.nb-read p{margin:.75em 0}
.nb-read ul,.nb-read ol{margin:.75em 0;padding-left:1.6em}
.nb-read li{margin:.3em 0}
.nb-read li>ul,.nb-read li>ol{margin:.3em 0}
.nb-read a{color:var(--nb-signal);text-decoration:underline;text-underline-offset:2px;text-decoration-thickness:.5px}
.nb-read a:hover{text-decoration-thickness:1.5px}
.nb-read code{font-family:var(--nb-mono);font-size:.86em;padding:.12em .35em;border-radius:4px;
  background:var(--dsw-alias-markdown-inline-code)}
.nb-read pre{margin:1em 0;padding:12px 14px;border-radius:6px;overflow:auto;
  background:var(--dsw-alias-markdown-code-block)}
.nb-read pre code{padding:0;background:transparent;font-size:12.5px;line-height:1.7;display:block}
.nb-read blockquote{margin:1em 0;padding:.1em 0 .1em 14px;border-left:2px solid var(--nb-signal-line);
  color:var(--nb-ink-soft)}
.nb-read hr{border:0;border-top:.5px solid var(--nb-hair);margin:1.8em 0}
.nb-read img{max-width:100%;display:block;margin:1em 0;border:.5px solid var(--nb-hair)}
.nb-table-wrap{overflow-x:auto;margin:1em 0}
.nb-read table{border-collapse:collapse;min-width:100%;font-family:var(--nb-sans);font-size:13px;line-height:1.6}
.nb-read th,.nb-read td{border:.5px solid var(--nb-edge);padding:6px 10px;text-align:left;vertical-align:top}
.nb-read th{background:var(--nb-raised);font-weight:600}

/* The outline: a narrow rail beside the reading page. */
.nb-toc{width:216px;flex:none;display:flex;flex-direction:column;min-height:0;
  border-left:.5px solid var(--nb-hair);background:var(--nb-tray)}
.nb-toc-head{display:flex;align-items:center;gap:6px;padding:12px 8px 6px 16px;flex:none}
.nb-toc-title{flex:1;font-size:13px;font-weight:600;color:var(--nb-ink);letter-spacing:.01em}
.nb-toc-list{flex:1;min-height:0;overflow:auto;padding:0 10px 16px}
.nb-toc-row{position:relative;display:flex;align-items:center;gap:4px;min-height:30px;border-radius:6px;
  padding:0 6px 0 calc(2px + var(--nb-depth,0) * 14px);cursor:pointer;color:var(--nb-ink);font-size:13.5px;line-height:1.3;user-select:none}
.nb-toc-row:hover{background:var(--nb-hover)}
.nb-toc-row:focus-visible{outline:2px solid var(--nb-signal);outline-offset:-2px}
.nb-toc-row[data-active]{background:var(--nb-signal-wash)}
.nb-toc-row[data-active]::before{content:'';position:absolute;left:0;top:6px;bottom:6px;width:2px;
  border-radius:1px;background:var(--nb-signal)}
.nb-toc-row[data-depth="0"] .nb-toc-label{font-weight:600}
.nb-toc-row[data-active] .nb-toc-label{font-weight:600}
.nb-toc-caret{width:18px;height:18px;flex:none;display:flex;align-items:center;justify-content:center;
  border:0;border-radius:4px;background:transparent;color:var(--nb-ink-soft);cursor:pointer;padding:0}
.nb-toc-caret:hover{background:var(--nb-raised);color:var(--nb-ink)}
.nb-toc-caret[data-empty]{visibility:hidden}
.nb-toc-caret svg{transition:transform .16s var(--ds-ease-in-out,ease)}
.nb-toc-caret[data-open] svg{transform:rotate(90deg)}
.nb-toc-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:5px 0}
.nb-toc-empty{padding:6px 14px;font-size:12.5px;line-height:1.6;color:var(--nb-ink-soft)}
.nb-toc-empty b{display:block;font-weight:600;color:var(--nb-ink)}

/* Nothing selected, or nothing written yet: say what to do next. */
.nb-blank{display:flex;flex-direction:column;justify-content:center;gap:8px;height:100%;padding:32px 48px;max-width:32rem}
.nb-blank h2{margin:0;font-family:var(--nb-sans);font-size:17px;font-weight:600;color:var(--nb-ink)}
.nb-blank p{margin:0;font-size:13px;line-height:1.6;color:var(--nb-ink-faint)}
.nb-blank-actions{display:flex;gap:8px;margin-top:6px}
.nb-recent{margin-top:22px;display:flex;flex-direction:column;gap:1px}
.nb-recent-title{font-size:12px;font-weight:600;color:var(--nb-ink-faint);margin-bottom:4px}
.nb-recent-row{display:flex;align-items:baseline;gap:10px;width:100%;padding:6px 8px;border:0;border-radius:6px;
  background:transparent;cursor:pointer;text-align:left;font-size:13px;color:var(--nb-ink-soft)}
.nb-recent-row:hover{background:var(--nb-hover);color:var(--nb-ink)}
.nb-recent-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nb-recent-time{flex:none;font-size:11.5px;color:var(--nb-ink-faint)}

.nb-error{font-size:12px;color:var(--dsw-alias-state-error-primary)}
.nb-errbar{display:flex;align-items:center;gap:8px;padding:8px 20px;flex:none;
  background:var(--dsw-alias-state-error-secondary);border-bottom:.5px solid var(--nb-hair)}
.nb-errbar .nb-error{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

@media (max-width:860px){.nb-search{width:150px}.nb-tree{width:240px}}
@media (max-width:720px){
  .nb-tree{position:absolute;left:0;top:0;bottom:0;z-index:6;box-shadow:0 8px 28px rgba(0,0,0,.18)}
  .nb-toc{position:absolute;right:0;top:0;bottom:0;z-index:6;width:200px;background:var(--nb-paper);
    box-shadow:0 8px 28px rgba(0,0,0,.18)}
  .nb-note-head{padding:14px 20px 0}
  .nb-textarea,.nb-read{padding-left:20px;padding-right:20px}
  .nb-editor-body::before{left:4px}
  .nb-editor{flex-direction:column}
  .nb-preview{border-left:0;border-top:.5px solid var(--nb-hair)}
  .nb-blank{padding:24px 20px}
}
@media (prefers-reduced-motion:reduce){.nb-host *{transition:none!important}}
`

    /** Install the panel stylesheet once per document. */
    function installStyles() {
      const id = 'dsh-local_notebook-styles'
      if (document.getElementById(id) !== null) return
      const style = document.createElement('style')
      style.id = id
      style.textContent = CSS
      document.head.appendChild(style)
    }

    /* ── tiny markdown renderer ─────────────────────────────────────────── */

    /**
     * Matches one inline construct at a time, in priority order.
     *
     * A fresh instance is created per `inlineNodes` call because that function
     * recurses for bold/italic/link labels; sharing one global regex would let a
     * nested call rewind `lastIndex` under its caller and loop forever.
     */
    const INLINE_SOURCE = /(`[^`\n]+`)|(!\[[^\]\n]*\]\([^)\s]+\))|(\[[^\]\n]*\]\([^)\s]+\))|(\*\*\*(?!\s)[^*\n]+\*\*\*)|(___(?!\s)[^_\n]+___)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(~~[^~\n]+~~)|(\*[^*\s][^*\n]*\*)|(_[^_\s][^_\n]*_)|(<https?:\/\/[^>\s]+>)/.source

    /** Render `**bold**`, `code`, links, images and strikethrough inside a line. */
    function inlineNodes(source, keyBase) {
      const nodes = []
      const pattern = new RegExp(INLINE_SOURCE, 'g')
      let last = 0
      let index = 0
      let match = pattern.exec(source)
      while (match !== null) {
        if (match.index > last) nodes.push(source.slice(last, match.index))
        const token = match[0]
        const key = `${keyBase}-i${index++}`
        if (token.startsWith('`')) {
          nodes.push(h('code', { key }, token.slice(1, -1)))
        } else if (token.startsWith('![')) {
          const close = token.indexOf('](')
          const alt = token.slice(2, close)
          const url = token.slice(close + 2, -1)
          nodes.push(h('img', { key, src: url, alt, loading: 'lazy' }))
        } else if (token.startsWith('[')) {
          const close = token.indexOf('](')
          const label = token.slice(1, close)
          const url = token.slice(close + 2, -1)
          nodes.push(
            h(
              'a',
              { key, href: url, target: '_blank', rel: 'noreferrer noopener' },
              ...inlineNodes(label, `${key}-l`),
            ),
          )
        } else if (token.startsWith('***') || token.startsWith('___')) {
          // One run of three markers is bold and italic together.
          nodes.push(
            h('strong', { key }, h('em', { key: `${key}-t` }, ...inlineNodes(token.slice(3, -3), `${key}-i`))),
          )
        } else if (token.startsWith('**') || token.startsWith('__')) {
          nodes.push(h('strong', { key }, ...inlineNodes(token.slice(2, -2), `${key}-b`)))
        } else if (token.startsWith('~~')) {
          nodes.push(h('del', { key }, ...inlineNodes(token.slice(2, -2), `${key}-s`)))
        } else if (token.startsWith('<')) {
          const url = token.slice(1, -1)
          nodes.push(h('a', { key, href: url, target: '_blank', rel: 'noreferrer noopener' }, url))
        } else {
          nodes.push(h('em', { key }, ...inlineNodes(token.slice(1, -1), `${key}-e`)))
        }
        last = match.index + token.length
        pattern.lastIndex = last
        match = pattern.exec(source)
      }
      if (last < source.length) nodes.push(source.slice(last))
      return nodes
    }

    /** True when a line opens a block that ends a paragraph. */
    function startsBlock(line) {
      return (
        /^(#{1,6})\s/.test(line) ||
        /^(```|~~~)/.test(line) ||
        /^>\s?/.test(line) ||
        /^\s*([-*+]|\d+[.)])\s+/.test(line) ||
        /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
        /^\|.*\|\s*$/.test(line)
      )
    }

    /** Strip the leading list marker from one list item line. */
    function listItem(line) {
      const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line)
      if (match === null) return null
      return {
        indent: match[1].length,
        ordered: /\d/.test(match[2]),
        text: match[3],
      }
    }

    /**
     * Every inline mark on one line, with offsets into that line.
     *
     * Uses the renderer's own pattern and priority and descends into link
     * labels and emphasis the way the renderer does, so the toolbar acts on
     * exactly the spans the reader will show. `openLen`/`closeLen` are the
     * marker lengths at each end: they differ for a link, and for one level of
     * a `***` run they are shorter than the run itself.
     */
    function markSpans(line, offset = 0, found = []) {
      const pattern = new RegExp(INLINE_SOURCE, 'g')
      let match = pattern.exec(line)
      while (match !== null) {
        const token = match[0]
        const outerFrom = offset + match.index
        const outerTo = outerFrom + token.length
        const push = (type, openLen, closeLen) => {
          found.push({ type, outerFrom, outerTo, from: outerFrom + openLen, to: outerTo - closeLen, openLen, closeLen })
        }
        if (token.startsWith('`')) {
          push('code', 1, 1)
        } else if (token.startsWith('![') || token.startsWith('<')) {
          // Images and autolinks carry no mark the toolbar can toggle.
        } else if (token.startsWith('[')) {
          const close = token.indexOf('](')
          push('link', 1, token.length - close)
          markSpans(token.slice(1, close), outerFrom + 1, found)
        } else if (token.startsWith('***') || token.startsWith('___')) {
          // One run of three markers is bold and italic at once.
          push('bold', 2, 2)
          push('italic', 1, 1)
          markSpans(token.slice(3, -3), outerFrom + 3, found)
        } else {
          const wide = token.startsWith('**') || token.startsWith('__') || token.startsWith('~~')
          const marker = wide ? 2 : 1
          push(token.startsWith('~~') ? 'strike' : wide ? 'bold' : 'italic', marker, marker)
          markSpans(token.slice(marker, token.length - marker), outerFrom + marker, found)
        }
        pattern.lastIndex = match.index + token.length
        match = pattern.exec(line)
      }
      return found
    }

    /**
     * True when a selection touches a span, markers included.
     *
     * Touching, not containing: after a multi-line wrap the selection runs from
     * the first line's text to the last line's text and crosses the markers in
     * between, and the next click must still recognise the mark. A caret counts
     * only when it sits strictly inside, so one right before or after a span
     * still inserts instead of removing.
     */
    function spanTouches(span, from, to) {
      if (from === to) return span.outerFrom < from && from < span.outerTo
      return from < span.outerTo && span.outerFrom < to
    }

    /**
     * The lines a selection touches, each with absolute offsets.
     *
     * Every line from the first to the last is returned so the block can be
     * rebuilt whole; `touched` marks the ones the selection actually reaches
     * into, which are the only ones an edit may change.
     */
    function selectionLines(text, start, end) {
      const isCaret = start === end
      const lines = []
      let lineStart = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1
      for (;;) {
        const breakAt = text.indexOf('\n', lineStart)
        const lineEnd = breakAt === -1 ? text.length : breakAt
        const from = Math.max(start, lineStart)
        const to = Math.min(end, lineEnd)
        lines.push({ lineStart, lineEnd, from, to, touched: isCaret || to > from })
        // A selection that stops on the newline does not reach into the next line.
        if (breakAt === -1 || breakAt >= end) break
        lineStart = breakAt + 1
      }
      while (lines.length > 1 && !lines[lines.length - 1].touched) lines.pop()
      return lines
    }

    /**
     * Remove the indentation an item's content lines share.
     *
     * The nested render has to see the lines relative to each other: cutting a
     * fixed amount off every line would flatten a third level into the second.
     * Blank lines carry no indentation and are ignored when measuring.
     */
    function dedent(lines) {
      let common = Infinity
      for (const line of lines) {
        if (line.trim() === '') continue
        common = Math.min(common, /^\s*/.exec(line)[0].length)
      }
      const strip = Number.isFinite(common) ? common : 0
      return lines.map((line) => line.slice(strip)).join('\n')
    }

    /** Render one markdown document into React nodes. */
    function renderMarkdown(source) {
      const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      let i = 0
      let key = 0

      while (i < lines.length) {
        const line = lines[i]
        if (line.trim() === '') {
          i += 1
          continue
        }

        const fence = /^(```|~~~)\s*([\w+#.-]*)\s*$/.exec(line)
        if (fence !== null) {
          const marker = fence[1]
          const language = fence[2]
          const body = []
          i += 1
          while (i < lines.length && lines[i].trimEnd() !== marker && !lines[i].startsWith(marker)) {
            body.push(lines[i])
            i += 1
          }
          i += 1
          blocks.push(
            h(
              'pre',
              { key: key++ },
              h('code', { className: language === '' ? undefined : `language-${language}` }, body.join('\n')),
            ),
          )
          continue
        }

        const heading = /^(#{1,6})\s+(.*)$/.exec(line)
        if (heading !== null) {
          const level = heading[1].length
          blocks.push(h(`h${level}`, { key: key++ }, ...inlineNodes(heading[2].replace(/\s+#+\s*$/, ''), `h${key}`)))
          i += 1
          continue
        }

        if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
          blocks.push(h('hr', { key: key++ }))
          i += 1
          continue
        }

        if (/^>\s?/.test(line)) {
          const quoted = []
          while (i < lines.length && /^>\s?/.test(lines[i])) {
            quoted.push(lines[i].replace(/^>\s?/, ''))
            i += 1
          }
          blocks.push(h('blockquote', { key: key++ }, ...renderMarkdown(quoted.join('\n')).map((node, n) =>
            React.isValidElement(node) ? React.cloneElement(node, { key: `q${key}-${n}` }) : node,
          )))
          continue
        }

        if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
          const cells = (row) =>
            row
              .trim()
              .replace(/^\|/, '')
              .replace(/\|$/, '')
              .split('|')
              .map((cell) => cell.trim())
          const header = cells(line)
          i += 2
          const rows = []
          while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) {
            rows.push(cells(lines[i]))
            i += 1
          }
          blocks.push(
            h(
              'div',
              { key: key++, className: 'nb-table-wrap' },
              h(
                'table',
                null,
                h('thead', null, h('tr', null, ...header.map((cell, c) => h('th', { key: `th${c}` }, ...inlineNodes(cell, `th${c}`))))),
                h(
                  'tbody',
                  null,
                  ...rows.map((row, r) =>
                    h('tr', { key: `tr${r}` }, ...row.map((cell, c) => h('td', { key: `td${r}-${c}` }, ...inlineNodes(cell, `td${r}-${c}`)))),
                  ),
                ),
              ),
            ),
          )
          continue
        }

        if (listItem(line) !== null) {
          const baseIndent = listItem(line).indent
          const ordered = listItem(line).ordered
          const items = []
          while (i < lines.length) {
            const current = lines[i]
            if (current.trim() === '') {
              const next = lines[i + 1]
              if (next === undefined || listItem(next) === null) break
              i += 1
              continue
            }
            const parsed = listItem(current)
            if (parsed !== null && parsed.indent <= baseIndent) {
              if (parsed.indent < baseIndent) break
              // A different marker kind at the same depth starts a new list.
              if (parsed.ordered !== ordered) break
              items.push({ head: parsed.text, rest: [] })
              i += 1
              continue
            }
            const indent = /^\s*/.exec(current)[0].length
            if (indent > baseIndent && items.length > 0) {
              // Kept verbatim: the item's content is dedented as a block later.
              items[items.length - 1].rest.push(current)
              i += 1
              continue
            }
            break
          }
          blocks.push(
            h(
              ordered ? 'ol' : 'ul',
              { key: key++ },
              ...items.map((item, n) => {
                const nested = item.rest.length > 0 ? renderMarkdown(dedent(item.rest)) : []
                const isNested = nested.length > 0 && nested.every((node) => node !== null)
                return h(
                  'li',
                  { key: `li${n}` },
                  ...inlineNodes(item.head, `li${n}`),
                  ...(isNested
                    ? nested.map((node, m) => (React.isValidElement(node) ? React.cloneElement(node, { key: `n${n}-${m}` }) : node))
                    : []),
                )
              }),
            ),
          )
          continue
        }

        const paragraph = [line]
        i += 1
        while (i < lines.length && lines[i].trim() !== '' && !startsBlock(lines[i])) {
          paragraph.push(lines[i])
          i += 1
        }
        blocks.push(h('p', { key: key++ }, ...paragraph.flatMap((text, n) => {
          const hardBreak = / {2,}$/.test(text)
          const nodes = inlineNodes(hardBreak ? text.replace(/ +$/, '') : text, `p${key}-${n}`)
          return n === paragraph.length - 1 ? nodes : hardBreak ? [...nodes, h('br', { key: `br${n}` })] : [...nodes, ' ']
        })))
      }

      return blocks
    }

    /* ── host transport ─────────────────────────────────────────────────── */

    /** One local_notebook API call; rejects with a readable message. */
    async function call(method, payload = {}, t) {
      const response = await fetch('/local_notebook/api/call', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, ...payload }),
      })
      let parsed = null
      try {
        parsed = await response.json()
      } catch {
        parsed = null
      }
      if (!response.ok || parsed === null || parsed.ok !== true) {
        const message = parsed?.error?.message ?? `HTTP ${response.status}`
        throw new Error(message)
      }
      return parsed.result
    }

    /** Shared across note remounts so an old editor cannot overtake a newer save. */
    const saveNote = createSaveCoordinator((id, payload) => call('note.save', { id, ...payload }))

    /** Read one clipboard `File` as a base64 data URL. */
    function readAsDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error ?? new Error('unreadable file'))
        reader.readAsDataURL(file)
      })
    }

    /* ── icons ──────────────────────────────────────────────────────────── */

    /** A 16px stroke icon from a small inline set. */
    function Icon({ name, size = 14, weight = 1.4 }) {
      const paths = {
        chevron: 'M6 4l4 4-4 4',
        folder: 'M2.5 4.5h4l1.2 1.5h5.8v6h-11z',
        folderOpen: 'M2.5 12.5V4h3.6l1.2 1.5h5.7v1.6 M2.5 12.5h8.9l2.3-5.4H5.2l-2.7 5.4z',
        inbox: 'M2.5 9.5h3.2l.9 1.5h2.8l.9-1.5h3.2 M2.5 9.5l1.4-5h8.2l1.4 5v3.5h-11z',
        note: 'M4 2.5h5l3 3v8h-8z M9 2.5v3h3',
        notePlus: 'M8 13.5H4V2.5h5l3 3v3.5 M9 2.5v3h3 M10.5 10.5h4 M12.5 8.5v4',
        copy: 'M5.5 5.5h4l2 2v6h-6z M9.5 5.5v2h2 M3.5 10.5v-7h4.5l2 2',
        folderPlus: 'M2.5 4.5h4l1.2 1.5h5.8v6h-11z M8 7.5v3 M6.5 9h3',
        plus: 'M8 3.5v9 M3.5 8h9',
        pencil: 'M3.5 12.5l.5-2.5 6-6 2 2-6 6z',
        trash: 'M3.5 5h9 M6 5V3.5h4V5 M5 5l.6 7.5h4.8L11 5',
        check: 'M3.5 8.5l3 3 6-7',
        search: 'M7 11.5a4.5 4.5 0 100-9 4.5 4.5 0 000 9z M10.5 10.5l3 3',
        book: 'M3 3.5h4a2 2 0 012 2v7a2 2 0 00-2-1.6H3z M13 3.5H9a2 2 0 00-2 2v7a2 2 0 012-1.6h4z',
        close: 'M4.5 4.5l7 7 M11.5 4.5l-7 7',
        list: 'M6 4.5h7.5 M6 8h7.5 M6 11.5h7.5 M2.6 4.5h.8 M2.6 8h.8 M2.6 11.5h.8',
        ordered: 'M6 4.5h7.5 M6 8h7.5 M6 11.5h7.5 M2.4 3.6h1v3 M2.4 11.4h1.9 M2.4 12.4h1.9',
        quote: 'M6.6 6.2a1.4 1.4 0 11-2.8 0c0 1.5.9 2.6 1.8 2.9 M12 6.2a1.4 1.4 0 11-2.8 0c0 1.5.9 2.6 1.8 2.9',
        link: 'M6.6 9.4l2.8-2.8 M7.4 5.6l1-1a2 2 0 012.9 2.9l-1 1 M8.6 10.4l-1 1a2 2 0 01-2.9-2.9l1-1',
        image: 'M2.5 3.5h11v9h-11z M2.5 10.5l3-3 2.5 2.5 2-2 3.5 3.5 M10.6 6.2a1 1 0 100-2 1 1 0 000 2z',
        table: 'M2.5 3.5h11v9h-11z M2.5 6.5h11 M2.5 9.5h11 M6.5 3.5v9',
        divider: 'M3 8h10',
        codeBlock: 'M2.5 3.5h11v9h-11z M6.6 6.3L5.1 8l1.5 1.7 M9.4 6.3L10.9 8 9.4 9.7',
        caretDown: 'M4.5 6.5l3.5 3.5 3.5-3.5',
        panel: 'M2.5 3.5h11v9h-11z M6.2 3.5v9',
        toc: 'M3 4h10 M3 7.5h7 M3 11h4.5',
        collapseRight: 'M9.5 4.5L6 8l3.5 3.5 M13 4.5L9.5 8l3.5 3.5',
        indent: 'M7 4.5h6.5 M7 8h6.5 M7 11.5h6.5 M2.8 6l2.4 2-2.4 2',
        outdent: 'M7 4.5h6.5 M7 8h6.5 M7 11.5h6.5 M5.2 6L2.8 8l2.4 2',
      }
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: weight,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('path', { d: paths[name] ?? paths.note }),
      )
    }

    /* ── tree ───────────────────────────────────────────────────────────── */

    /** Notes inside a folder, counting its subfolders too. */
    function notesInside(folderId, folders, notes, seen = new Set()) {
      if (seen.has(folderId)) return 0
      seen.add(folderId)
      let total = notes.filter((note) => note.folderId === folderId).length
      for (const child of folders) {
        if (child.parentId === folderId) total += notesInside(child.id, folders, notes, seen)
      }
      return total
    }

    /** True when `candidate` is `folderId` itself or lies somewhere inside it. */
    function withinSubtree(candidateId, folderId, folders) {
      const seen = new Set()
      let cursor = candidateId
      while (cursor !== null && !seen.has(cursor)) {
        if (cursor === folderId) return true
        seen.add(cursor)
        const entry = folders.find((candidate) => candidate.id === cursor)
        cursor = entry === undefined ? null : entry.parentId
      }
      return false
    }

    /**
     * Whether the dragged item may land on a folder.
     *
     * A note may go anywhere except the folder it is already in. A folder may
     * go anywhere except itself and its own subtree, which is the same rule
     * the host enforces.
     */
    function canDropOnFolder(dragging, folder, folders) {
      if (dragging === null) return false
      if (dragging.kind === 'note') return dragging.folderId !== folder.id
      return folder.id !== dragging.id && !withinSubtree(folder.id, dragging.id, folders)
    }

    /** Focus the tree row `delta` places above or below the one the key was pressed on. */
    function focusSibling(event, delta) {
      const row = event.currentTarget
      const rows = Array.from(row.closest('[role=tree]')?.querySelectorAll('[role=treeitem]') ?? [])
      const next = rows[rows.indexOf(row) + delta]
      if (next !== undefined) next.focus()
    }

    /** Arrow and activation keys shared by every tree row. */
    function rowKeys(event, { onEnter, expand, collapse }) {
      switch (event.key) {
        case 'Enter':
        case ' ':
          event.preventDefault()
          onEnter()
          return
        case 'ArrowRight':
          if (expand !== undefined) {
            event.preventDefault()
            expand()
          }
          return
        case 'ArrowLeft':
          if (collapse !== undefined) {
            event.preventDefault()
            collapse()
          }
          return
        case 'ArrowDown':
          event.preventDefault()
          focusSibling(event, 1)
          return
        case 'ArrowUp':
          event.preventDefault()
          focusSibling(event, -1)
      }
    }

    /** Attributes that make a row a drag source for `item`. */
    function dragSource(dnd, item) {
      return {
        draggable: true,
        'data-dragging': dnd.dragging !== null && dnd.dragging.id === item.id ? '' : undefined,
        onDragStart: (event) => dnd.start(event, item),
        onDragEnd: dnd.end,
      }
    }

    /** Attributes that make a row a drop target under `key`, when `accepts` says so. */
    function dropTarget(dnd, key, accepts, folderId) {
      return {
        'data-drop': dnd.target === key ? '' : undefined,
        onDragOver: (event) => {
          if (!accepts()) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          dnd.enter(key, folderId)
        },
        onDragLeave: (event) => {
          // Moving between a row's own children also fires dragleave; only a
          // real exit clears the target.
          if (!event.currentTarget.contains(event.relatedTarget)) dnd.leave(key)
        },
        onDrop: (event) => {
          if (!accepts()) return
          event.preventDefault()
          dnd.drop(key)
        },
      }
    }

    /** The disclosure button in front of a folder or section row. */
    function Caret({ open, empty, onClick, t }) {
      return h(
        'button',
        {
          className: 'nb-row-caret',
          type: 'button',
          tabIndex: -1,
          'data-open': open ? '' : undefined,
          'data-empty': empty ? '' : undefined,
          'aria-label': open ? t('collapse') : t('expand'),
          onClick: (event) => {
            event.stopPropagation()
            onClick()
          },
        },
        h(Icon, { name: 'chevron', size: 12, weight: 1.7 }),
      )
    }

    /**
     * One folder row plus, recursively, its subfolders and notes.
     *
     * Clicking anywhere on the row folds it, the way file trees do, and also
     * selects it so "new note" lands inside; the caret remains for a precise
     * click and the arrow keys do the same from the keyboard.
     */
    function FolderNode({ folder, depth, folders, notes, collapsed, onToggle, selection, onSelect, actions, noteActions, forceOpen, renaming, onRename, onCancelRename, dnd, t }) {
      const children = folders.filter((entry) => entry.parentId === folder.id)
      const own = notes.filter((note) => note.folderId === folder.id)
      const open = forceOpen || !collapsed.has(folder.id)
      const editing = renaming !== null && renaming !== undefined && renaming.id === folder.id
      const leaf = children.length === 0 && own.length === 0
      const key = `folder:${folder.id}`
      const activate = () => {
        if (leaf) onSelect({ kind: 'folder', id: folder.id })
        else {
          onToggle(folder.id)
          onSelect({ kind: 'folder', id: folder.id })
        }
      }
      return h(
        'div',
        null,
        h(
          'div',
          {
            className: 'nb-row',
            'data-kind': 'folder',
            role: 'treeitem',
            'aria-level': depth + 1,
            'aria-expanded': leaf ? undefined : open,
            'aria-selected': selection.kind === 'folder' && selection.id === folder.id,
            tabIndex: 0,
            'data-active': selection.kind === 'folder' && selection.id === folder.id ? '' : undefined,
            onClick: activate,
            onKeyDown: (event) =>
              rowKeys(event, {
                onEnter: activate,
                expand: () => {
                  if (!open) onToggle(folder.id)
                },
                collapse: () => {
                  if (open) onToggle(folder.id)
                },
              }),
            title: folder.name,
            ...(editing ? {} : dragSource(dnd, { kind: 'folder', id: folder.id })),
            ...dropTarget(dnd, key, () => canDropOnFolder(dnd.dragging, folder, folders), folder.id),
          },
          h(Caret, { open, empty: leaf, onClick: () => onToggle(folder.id), t }),
          h('span', { className: 'nb-row-icon' }, h(Icon, { name: open ? 'folderOpen' : 'folder', size: 16 })),
          editing
            ? h('span', { style: { flex: 1, minWidth: 0 }, onClick: (event) => event.stopPropagation() },
                h(NameInput, {
                  value: renaming.value,
                  placeholder: t('folderNamePlaceholder'),
                  onSubmit: (name) => onRename(folder.id, name),
                  onCancel: onCancelRename,
                }),
              )
            : h('span', { className: 'nb-row-label' }, folder.name),
          editing ? null : h('span', { className: 'nb-row-count' }, String(notesInside(folder.id, folders, notes))),
          editing ? null : h('span', { className: 'nb-row-actions' }, ...actions(folder)),
        ),
        open
          ? h(
              'div',
              { className: 'nb-children', role: 'group' },
              ...children
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((child) =>
                  h(FolderNode, {
                    key: child.id,
                    folder: child,
                    depth: depth + 1,
                    folders,
                    notes,
                    collapsed,
                    onToggle,
                    selection,
                    onSelect,
                    actions,
                    noteActions,
                    forceOpen,
                    renaming,
                    onRename,
                    onCancelRename,
                    dnd,
                    t,
                  }),
                ),
              ...own.map((note) =>
                h(NoteRow, {
                  key: note.id,
                  note,
                  active: selection.kind === 'note' && selection.id === note.id,
                  onSelect,
                  actions: noteActions,
                  dnd,
                  t,
                }),
              ),
            )
          : null,
      )
    }

    /** One note row inside the tree; draggable into any folder, with duplicate and delete on hover. */
    function NoteRow({ note, active, onSelect, actions, dnd, t }) {
      const label = note.title.trim() === '' ? t('untitled') : note.title.trim()
      const activate = () => onSelect({ kind: 'note', id: note.id })
      return h(
        'div',
        {
          className: 'nb-row',
          'data-kind': 'note',
          role: 'treeitem',
          'aria-selected': active,
          tabIndex: 0,
          'data-active': active ? '' : undefined,
          onClick: activate,
          onKeyDown: (event) => rowKeys(event, { onEnter: activate }),
          title: label,
          ...dragSource(dnd, { kind: 'note', id: note.id, folderId: note.folderId }),
        },
        h('span', { className: 'nb-row-caret', 'data-empty': '' }),
        h('span', { className: 'nb-row-icon' }, h(Icon, { name: 'note', size: 15 })),
        h('span', { className: 'nb-row-label' }, label),
        actions !== undefined ? h('span', { className: 'nb-row-actions' }, ...actions(note)) : null,
      )
    }

    /** Inline "type a name" field used for create and rename. */
    function NameInput({ value, placeholder, onSubmit, onCancel }) {
      const [text, setText] = useState(value ?? '')
      const ref = useRef(null)
      const settled = useRef(false)
      useEffect(() => {
        ref.current?.focus()
        ref.current?.select()
      }, [])
      /** Settle exactly once: Enter and the following blur must not both submit. */
      const settle = (commit) => {
        if (settled.current) return
        settled.current = true
        if (commit && text.trim() !== '') onSubmit(text.trim())
        else onCancel()
      }
      return h('input', {
        ref,
        className: 'nb-inline-input',
        value: text,
        placeholder,
        onChange: (event) => setText(event.target.value),
        onBlur: () => settle(true),
        onKeyDown: (event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            settle(true)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            settle(false)
          }
        },
      })
    }

    /* ── outline ───────────────────────────────────────────────────────── */

    /**
     * Nest a flat, document-order list of headings.
     *
     * Each heading's parent is the nearest heading before it with a lower
     * level, so a skipped level (`#` then `###`) still nests under the one
     * above it. `depth` counts nesting rather than headline levels, which is
     * what the indentation should show.
     */
    function outlineOf(headings) {
      const nodes = headings.map((heading, index) => ({ ...heading, id: index, depth: 0, children: [] }))
      const roots = []
      for (let i = 0; i < nodes.length; i++) {
        let j = i - 1
        while (j >= 0 && nodes[j].level >= nodes[i].level) j--
        if (j >= 0) {
          nodes[j].children.push(nodes[i])
          nodes[i].depth = nodes[j].depth + 1
        } else {
          roots.push(nodes[i])
        }
      }
      return roots
    }

    /** One outline entry plus the entries nested under it. */
    function OutlineNode({ node, activeId, folded, onToggle, onJump, t }) {
      const open = !folded.has(node.id)
      return h(
        'div',
        null,
        h(
          'div',
          {
            className: 'nb-toc-row',
            'data-depth': String(node.depth),
            'data-active': activeId === node.id ? '' : undefined,
            role: 'button',
            tabIndex: 0,
            title: node.text,
            onClick: () => onJump(node.id),
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onJump(node.id)
              }
            },
          },
          h(
            'button',
            {
              className: 'nb-toc-caret',
              type: 'button',
              tabIndex: -1,
              'data-open': open ? '' : undefined,
              'data-empty': node.children.length === 0 ? '' : undefined,
              'aria-label': open ? t('collapse') : t('expand'),
              onClick: (event) => {
                event.stopPropagation()
                onToggle(node.id)
              },
            },
            h(Icon, { name: 'chevron', size: 12, weight: 1.7 }),
          ),
          h('span', { className: 'nb-toc-label' }, node.text === '' ? t('untitled') : node.text),
        ),
        open
          ? node.children.map((child) =>
              h(OutlineNode, { key: child.id, node: child, activeId, folded, onToggle, onJump, t }),
            )
          : null,
      )
    }

    /** The typeset headings inside `root`, leaving out the blank-state placeholder. */
    function headingsIn(root) {
      if (root === null) return []
      return Array.from(root.querySelectorAll('.nb-read h1,.nb-read h2,.nb-read h3,.nb-read h4,.nb-read h5,.nb-read h6')).filter(
        (element) => element.closest('.nb-blank') === null,
      )
    }

    /* ── note surface ───────────────────────────────────────────────────── */

    /** A full date and time for the note's own meta line. */
    function stamp(value) {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    }

    /** A compact date for lists, where the time of day rarely matters. */
    function shortStamp(value) {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    }

    /** Close an open popover on Escape or on a click outside `ref`. */
    function useDismiss(ref, open, setOpen) {
      useEffect(() => {
        if (!open) return
        const onPointerDown = (event) => {
          if (ref.current !== null && !ref.current.contains(event.target)) setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('mousedown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('mousedown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [ref, open, setOpen])
    }

    /**
     * Line markers the toolbar toggles; shared by the action and its active state.
     *
     * The list markers capture the indentation so removing a marker keeps the
     * item at the level it was nested at.
     */
    const HEADING_MARKER = /^#{1,6}\s/
    const LIST_MARKER = /^(\s*)[-*+]\s/
    const ORDERED_MARKER = /^(\s*)\d+[.)]\s/
    const QUOTE_MARKER = /^>\s?/

    /** How the modifier key is spelled in shortcut hints on this platform. */
    const MOD_KEY = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '')
      ? '⌘'
      : 'Ctrl+'

    /** Cheat sheet rows: [sample key, label key, toolbar action key or null]. */
    const CHEAT_ROWS = [
      ['mdSampleHeading', 'mdHeading', 'heading'],
      ['mdSampleHeading2', 'mdHeadingLevel', null],
      ['mdSampleBold', 'mdBold', 'bold'],
      ['mdSampleItalic', 'mdItalic', 'italic'],
      ['mdSampleCode', 'mdCode', 'code'],
      ['mdSampleCodeBlock', 'mdCodeBlock', 'codeBlock'],
      ['mdSampleList', 'mdList', 'list'],
      ['mdSampleOrdered', 'mdOrdered', 'ordered'],
      ['mdSampleNestedList', 'mdNestedList', null],
      ['mdSampleQuote', 'mdQuote', 'quote'],
      ['mdSampleNestedQuote', 'mdNestedQuote', null],
      ['mdSampleLink', 'mdLink', 'link'],
      ['mdSampleImage', 'mdImage', 'image'],
      ['mdSampleTable', 'mdTable', 'table'],
      ['mdSampleDivider', 'mdDivider', 'divider'],
    ]

    /** Where the cheat sheet's open/closed choice is remembered between notes. */
    const CHEAT_KEY = 'dsh-local_notebook:cheat-sheet'
    /** Where the folder tree's shown/hidden choice is remembered between sessions. */
    const TREE_KEY = 'dsh-local_notebook:tree-open'
    /** Where the set of folded folders is remembered between sessions. */
    const COLLAPSED_KEY = 'dsh-local_notebook:collapsed'
    /** The key the "unfiled" section uses in that set, so it folds like a folder. */
    const UNFILED = 'unfiled'
    /** How long a dragged item hovers over a folded folder before it opens. */
    const HOVER_OPEN_MS = 650
    /** Where the editor's side-by-side preview choice is remembered between notes. */
    const PREVIEW_KEY = 'dsh-local_notebook:preview-open'
    /** Where the reading outline's shown/hidden choice is remembered between notes. */
    const TOC_KEY = 'dsh-local_notebook:toc-open'
    /** Where the reading face is remembered. */
    const FONT_KEY = 'dsh-local_notebook:font'

    /**
     * Faces for reading, all shipped with the operating system so the plugin
     * carries no font files. Each stack falls through to the next name when
     * one is missing, and ends in the generic family.
     */
    const READING_FONTS = [
      { key: 'sans', labelKey: 'fontSans', stack: 'var(--dsw-font-family,-apple-system,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif)' },
      { key: 'serif', labelKey: 'fontSerif', stack: '"Songti SC","Noto Serif CJK SC","Source Han Serif SC","SimSun","STSong",Georgia,"Times New Roman",serif' },
      { key: 'kai', labelKey: 'fontKai', stack: '"Kaiti SC","STKaiti","KaiTi","楷体","Noto Serif CJK SC","Songti SC",serif' },
    ]

    /** The remembered face, or the default when nothing usable is stored. */
    function readFont() {
      try {
        const raw = window.localStorage.getItem(FONT_KEY)
        if (raw === null) return READING_FONTS[0]
        const parsed = JSON.parse(raw)
        if (parsed !== null && parsed.key === 'custom' && typeof parsed.stack === 'string' && parsed.stack.trim() !== '') {
          return { key: 'custom', stack: parsed.stack.trim() }
        }
        return READING_FONTS.find((font) => parsed !== null && parsed.key === font.key) ?? READING_FONTS[0]
      } catch {
        return READING_FONTS[0]
      }
    }

    /** What the font button and the custom entry call a face. */
    function fontLabel(font, t) {
      if (font.key === 'custom') return font.stack.split(',')[0].replace(/["']/g, '').trim()
      const preset = READING_FONTS.find((entry) => entry.key === font.key)
      return preset === undefined ? t('fontSans') : t(preset.labelKey)
    }

    /**
     * Offsets of the URL inside an image template, so the insert selects it.
     *
     * Derived from the template rather than hard-coded, because the placeholder
     * text is localized.
     */
    function imageMark(template) {
      const open = template.lastIndexOf('(')
      const close = template.lastIndexOf(')')
      return open === -1 || close <= open + 1 ? undefined : { from: open + 1, to: close }
    }

    /**
     * Read a remembered on/off choice.
     *
     * Storage can throw in private browsing, so a failure falls back to the
     * default rather than breaking the panel.
     */
    function readFlag(key, fallback) {
      try {
        const stored = window.localStorage.getItem(key)
        return stored === null ? fallback : stored === '1'
      } catch {
        return fallback
      }
    }

    /** Read a remembered set of ids; a corrupt value reads as empty. */
    function readSet(key) {
      try {
        const stored = window.localStorage.getItem(key)
        if (stored === null) return new Set()
        const list = JSON.parse(stored)
        return new Set(Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [])
      } catch {
        return new Set()
      }
    }

    /** Write a set of ids back, ignoring private browsing. */
    function writeSet(key, set) {
      try {
        window.localStorage.setItem(key, JSON.stringify([...set]))
      } catch {
        /* private browsing: the choice simply does not persist */
      }
    }

    /** The editor or reader for one note, with autosave and image paste. */
    function NoteSurface({ note, folders, t, readingFont, onReadingFont, onSaved, onError, onBusy, onRemove, saveNote }) {
      const [mode, setMode] = useState('read')
      const [removeAsk, setRemoveAsk] = useState(false)
      const [cheatOpen, setCheatOpen] = useState(() => readFlag(CHEAT_KEY, false))
      const [headingMenuOpen, setHeadingMenuOpen] = useState(false)
      const [folderMenuOpen, setFolderMenuOpen] = useState(false)
      const [fontMenuOpen, setFontMenuOpen] = useState(false)
      const [fontAsking, setFontAsking] = useState(false)
      const [activePrefixes, setActivePrefixes] = useState({
        heading: 0,
        list: false,
        ordered: false,
        quote: false,
        bold: false,
        italic: false,
        code: false,
        link: false,
      })
      const [title, setTitle] = useState(note.title)
      const [content, setContent] = useState(note.content)
      const [previewContent, setPreviewContent] = useState(note.content)
      const [previewOpen, setPreviewOpen] = useState(() => readFlag(PREVIEW_KEY, true))
      const [tocOpen, setTocOpen] = useState(() => readFlag(TOC_KEY, true))
      const [headings, setHeadings] = useState([])
      const [activeHeading, setActiveHeading] = useState(-1)
      const [folded, setFolded] = useState(() => new Set())
      const [dirty, setDirty] = useState(false)
      const [saving, setSaving] = useState(false)
      const areaRef = useRef(null)
      const previewRef = useRef(null)
      const scrollRef = useRef(null)
      /** Until when a jump's own scrolling must not override the active heading. */
      const jumpLockRef = useRef(0)
      const headingMenuRef = useRef(null)
      const folderMenuRef = useRef(null)
      const fontMenuRef = useRef(null)
      const cheatRef = useRef(null)
      const timerRef = useRef(null)
      const pendingTitleRef = useRef(note.title)
      const pendingContentRef = useRef(note.content)
      /** Distinguish edits made after a save started from the snapshot it sent. */
      const editVersionRef = useRef(0)
      /** Only the newest request may clear the shared saving indicator. */
      const saveRequestRef = useRef(0)

      /**
       * Feed the preview from a slightly delayed copy of the text.
       *
       * Typesetting a long note on every keystroke costs more than the typing
       * itself, and a preview that lags by a few frames is still a preview.
       */
      useEffect(() => {
        const timer = setTimeout(() => setPreviewContent(content), 120)
        return () => clearTimeout(timer)
      }, [content])

      /** Keep the preview at the same place in the note as the editor. */
      const syncScroll = useCallback(() => {
        const area = areaRef.current
        const preview = previewRef.current
        if (area === null || preview === null) return
        const areaRange = area.scrollHeight - area.clientHeight
        const previewRange = preview.scrollHeight - preview.clientHeight
        if (areaRange <= 0 || previewRange <= 0) return
        preview.scrollTop = (area.scrollTop / areaRange) * previewRange
      }, [])

      /** Show or hide the side-by-side preview, remembering the choice. */
      const togglePreview = useCallback(() => {
        setPreviewOpen((open) => {
          const next = !open
          try {
            window.localStorage.setItem(PREVIEW_KEY, next ? '1' : '0')
          } catch {
            /* private browsing: the choice simply does not persist */
          }
          return next
        })
      }, [])

      /** Show or hide the outline, remembering the choice. */
      const toggleToc = useCallback(() => {
        setTocOpen((open) => {
          const next = !open
          try {
            window.localStorage.setItem(TOC_KEY, next ? '1' : '0')
          } catch {
            /* private browsing: the choice simply does not persist */
          }
          return next
        })
      }, [])

      /** The headings of the typeset note, read from the DOM so they match what the reader sees. */
      useEffect(() => {
        const root = scrollRef.current
        if (mode !== 'read' || root === null) {
          setHeadings([])
          setActiveHeading(-1)
          return
        }
        const found = headingsIn(root)
        setHeadings(found.map((element) => ({ level: Number(element.tagName[1]), text: element.textContent.trim() })))
        setActiveHeading(found.length > 0 ? 0 : -1)
      }, [mode, content])

      /** Mark the last heading above the reading line as the current one. */
      const syncHeading = useCallback(() => {
        const root = scrollRef.current
        if (root === null) return
        // Right after a jump the page is still settling, and a short note
        // cannot bring the target to the top; keep what the reader clicked.
        if (Date.now() < jumpLockRef.current) return
        const top = root.getBoundingClientRect().top + 28
        let current = -1
        headingsIn(root).forEach((element, index) => {
          if (element.getBoundingClientRect().top <= top) current = index
        })
        setActiveHeading(current)
      }, [])

      /** Scroll the reading page to a heading and mark it current. */
      const jumpTo = useCallback((id) => {
        const root = scrollRef.current
        if (root === null) return
        const target = headingsIn(root)[id]
        if (target === undefined) return
        const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        jumpLockRef.current = Date.now() + 700
        target.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
        setActiveHeading(id)
      }, [])

      const outline = useMemo(() => outlineOf(headings), [headings])

      /**
       * NoteSurface is keyed by note id, so local text is initialized on mount.
       * Save responses must not be copied back into the controlled textarea:
       * doing so overwrites keystrokes made while the request was in flight and
       * makes the browser move the caret to the end of the replacement value.
       */

      /** Persist the pending values, collapsing bursts into one request. */
      const flush = useCallback(async () => {
        if (timerRef.current !== null) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
        const nextTitle = pendingTitleRef.current
        const nextContent = pendingContentRef.current
        const editVersion = editVersionRef.current
        const request = ++saveRequestRef.current
        setSaving(true)
        onBusy(t('saving'))
        try {
          const result = await saveNote(note.id, { title: nextTitle, content: nextContent })
          // A newer edit owns the editor and the dirty state. Its own scheduled
          // save will publish it; this older snapshot must not replace it.
          if (editVersion === editVersionRef.current) {
            setDirty(false)
            onSaved(result.note)
          }
        } catch (error) {
          onError(error)
        } finally {
          if (request === saveRequestRef.current) {
            setSaving(false)
            onBusy(null)
          }
        }
      }, [note.id, onSaved, onError, onBusy, t, saveNote])

      /** Mark dirty and schedule the debounced save. */
      const schedule = useCallback(() => {
        editVersionRef.current += 1
        setDirty(true)
        if (timerRef.current !== null) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          flush()
        }, 900)
      }, [flush])

      useEffect(
        () => () => {
          if (timerRef.current === null) return
          clearTimeout(timerRef.current)
          timerRef.current = null
          // A live debounce timer itself proves this snapshot was not flushed.
          // Save it even when it equals the mount-time props: the server may
          // already hold a different, more recently acknowledged value.
          saveNote(note.id, {
            title: pendingTitleRef.current,
            content: pendingContentRef.current,
          }).then((result) => onSaved(result.note)).catch(() => undefined)
        },
        [note.id, saveNote, onSaved],
      )

      useEffect(() => {
        const handler = (event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            event.preventDefault()
            flush()
          }
        }
        window.addEventListener('keydown', handler)
        return () => window.removeEventListener('keydown', handler)
      }, [flush])

      /**
       * Which markers the selection already carries.
       *
       * Read from the live textarea instead of derived from `content`, because
       * moving the caret changes the answer without changing the text. The
       * heading entry is the level (0 when the line is not a heading); the
       * inline entries say whether the selection sits inside that mark, which
       * is exactly when the next click will remove it.
       */
      const syncPrefixes = useCallback(() => {
        const area = areaRef.current
        if (area === null) return
        const current = area.value
        const caret = area.selectionStart
        const lineStart = current.lastIndexOf('\n', Math.max(0, caret - 1)) + 1
        const breakAt = current.indexOf('\n', caret)
        const lineEnd = breakAt === -1 ? current.length : breakAt
        const line = current.slice(lineStart, lineEnd)
        const heading = /^(#{1,6})\s/.exec(line)
        const spans = markSpans(line)
        const relFrom = caret - lineStart
        const relTo = Math.min(area.selectionEnd, lineEnd) - lineStart
        const marked = (type) => spans.some((span) => span.type === type && spanTouches(span, relFrom, relTo))
        const next = {
          heading: heading === null ? 0 : heading[1].length,
          list: LIST_MARKER.test(line),
          ordered: ORDERED_MARKER.test(line),
          quote: QUOTE_MARKER.test(line),
          bold: marked('bold'),
          italic: marked('italic'),
          code: marked('code'),
          link: marked('link'),
        }
        // Skip the write when nothing moved: caret events fire on every keystroke.
        setActivePrefixes((previous) =>
          previous.heading === next.heading &&
          previous.list === next.list &&
          previous.ordered === next.ordered &&
          previous.quote === next.quote &&
          previous.bold === next.bold &&
          previous.italic === next.italic &&
          previous.code === next.code &&
          previous.link === next.link
            ? previous
            : next,
        )
      }, [])

      /**
       * Insert `text` at the caret, then restore focus and selection.
       *
       * `markFrom`/`markTo` select a span inside the inserted text, so a template
       * can drop the caret exactly where the user still has to type — the URL of
       * an image, or the empty first line of a code block.
       */
      const insertAtCaret = useCallback(
        (text, markFrom, markTo) => {
          const area = areaRef.current
          const current = pendingContentRef.current
          const start = area === null ? current.length : area.selectionStart
          const end = area === null ? current.length : area.selectionEnd
          const next = `${current.slice(0, start)}${text}${current.slice(end)}`
          pendingContentRef.current = next
          setContent(next)
          schedule()
          if (area !== null) {
            requestAnimationFrame(() => {
              area.focus()
              const from = markFrom === undefined ? start + text.length : start + markFrom
              const to = markTo === undefined ? from : start + markTo
              area.setSelectionRange(from, to)
              syncPrefixes()
            })
          }
        },
        [schedule, syncPrefixes],
      )

      /**
       * Turn one inline mark on or off for the selection.
       *
       * This is a switch, not an insert: when the selection already touches a
       * span of this type, that span's markers come off instead of another pair
       * going on, which is what keeps repeated clicks from piling markers up. A
       * mixed selection gets the mark applied to the parts that lack it. With no
       * selection at all, a caret inside a span removes it, and a caret anywhere
       * else inserts a placeholder the next keystroke replaces.
       */
      const toggleMark = useCallback(
        (type, before, after, fallback) => {
          const area = areaRef.current
          const current = pendingContentRef.current
          const start = area === null ? current.length : area.selectionStart
          const end = area === null ? current.length : area.selectionEnd
          const isCaret = start === end
          const plans = selectionLines(current, start, end).map((line) => {
            const text = current.slice(line.lineStart, line.lineEnd)
            const relFrom = line.from - line.lineStart
            const relTo = line.to - line.lineStart
            const spans = line.touched
              ? markSpans(text).filter((candidate) => candidate.type === type && spanTouches(candidate, relFrom, relTo))
              : []
            return { ...line, text, relFrom, relTo, spans }
          })
          const touched = plans.filter((plan) => plan.touched)
          const allMarked = touched.length > 0 && touched.every((plan) => plan.spans.length > 0)

          const rebuilt = plans.map((plan) => {
            if (!plan.touched) return { text: plan.text, from: 0, to: 0, touched: false }
            if (allMarked) {
              // Strip the markers of every touched span, left to right; `removed`
              // keeps each later span's offsets in step with the shortened text.
              let text = plan.text
              let removed = 0
              let from = 0
              let to = 0
              let caret = null
              for (const span of plan.spans) {
                const open = span.outerFrom - removed
                const innerStart = open + span.openLen
                const body = text.slice(innerStart, span.outerTo - removed - span.closeLen)
                if (from === 0 && removed === 0) from = open
                if (isCaret && caret === null) {
                  caret = innerStart + Math.min(Math.max(plan.relFrom - span.from, 0), body.length)
                }
                text = text.slice(0, open) + body + text.slice(span.outerTo - removed)
                removed += span.openLen + span.closeLen
                to = open + body.length
              }
              return isCaret
                ? { text, from: caret ?? 0, to: caret ?? 0, touched: true }
                : { text, from, to, touched: true }
            }
            // A marked line in a mixed selection keeps its mark; the rest get one.
            if (plan.spans.length > 0) return { text: plan.text, from: plan.relFrom, to: plan.relTo, touched: true }
            const body = isCaret ? fallback : plan.text.slice(plan.relFrom, plan.relTo)
            const text = plan.text.slice(0, plan.relFrom) + before + body + after + plan.text.slice(plan.relTo)
            const from = plan.relFrom + before.length
            return { text, from, to: from + body.length, touched: true }
          })

          const blockStart = plans[0].lineStart
          const blockEnd = plans[plans.length - 1].lineEnd
          const next =
            current.slice(0, blockStart) + rebuilt.map((line) => line.text).join('\n') + current.slice(blockEnd)
          pendingContentRef.current = next
          setContent(next)
          schedule()
          if (area === null) return
          // The selection follows the text it marked, so the next click toggles again.
          let offset = blockStart
          let selStart = start
          let selEnd = end
          let seen = false
          for (const line of rebuilt) {
            if (line.touched) {
              if (!seen) {
                selStart = offset + line.from
                seen = true
              }
              selEnd = offset + line.to
            }
            offset += line.text.length + 1
          }
          requestAnimationFrame(() => {
            area.focus()
            area.setSelectionRange(selStart, selEnd)
            syncPrefixes()
          })
        },
        [schedule, syncPrefixes],
      )

      /**
       * Rewrite every line the selection touches.
       *
       * `transform(lines)` returns the replacement lines and, optionally, a span
       * inside the result to select — used for placeholders, so the next
       * keystroke replaces them. Without a span a collapsed caret goes to the
       * end of the block and a real selection is kept across the whole block, so
       * a second click acts on the same lines.
       */
      const editLines = useCallback(
        (transform, touchedOnly = false) => {
          const area = areaRef.current
          const current = pendingContentRef.current
          const start = area === null ? current.length : area.selectionStart
          const end = area === null ? current.length : area.selectionEnd
          const touched = touchedOnly ? selectionLines(current, start, end).filter((line) => line.touched) : null
          if (touched !== null && touched.length === 0) return
          const lineStart = touched?.[0]?.lineStart ?? current.lastIndexOf('\n', Math.max(0, start - 1)) + 1
          const lineEndIndex = current.indexOf('\n', end)
          const lineEnd = touched?.[touched.length - 1]?.lineEnd ?? (lineEndIndex === -1 ? current.length : lineEndIndex)
          const result = transform(current.slice(lineStart, lineEnd).split('\n'))
          const updated = result.lines.join('\n')
          const next = `${current.slice(0, lineStart)}${updated}${current.slice(lineEnd)}`
          pendingContentRef.current = next
          setContent(next)
          schedule()
          if (area === null) return
          requestAnimationFrame(() => {
            area.focus()
            if (result.span !== undefined) {
              area.setSelectionRange(lineStart + result.span[0], lineStart + result.span[1])
            } else if (start === end) {
              const caret = lineStart + updated.length
              area.setSelectionRange(caret, caret)
            } else {
              area.setSelectionRange(lineStart, lineStart + updated.length)
            }
            syncPrefixes()
          })
        },
        [schedule, syncPrefixes],
      )

      /**
       * Toggle one line marker (`# `, `- `, `> `, …) on every selected line.
       *
       * `detect` decides what counts as "already applied": a list keeps whatever
       * bullet style it already had. Applying it twice removes it, which is what
       * the toolbar's active state promises. `stripTo` is what a removed marker
       * leaves behind — the captured indentation for lists, nothing for the rest.
       */
      const toggleLinePrefix = useCallback(
        (prefix, detect, sample, stripTo = '') => {
          editLines((lines) => {
            const allMarked = lines.every((line) => detect.test(line))
            const placeholder = sample ?? ''
            const usesSample = !allMarked && lines.length === 1 && lines[0] === '' && placeholder !== ''
            return {
              lines: lines.map((line) => {
                if (allMarked) return line.replace(detect, stripTo)
                // The marker goes after the indentation, so a nested item stays nested.
                const indent = /^\s*/.exec(line)[0]
                const rest = line.slice(indent.length)
                // An empty line gets the sample, so the click produces visible syntax.
                return `${indent}${prefix}${rest === '' ? placeholder : rest}`
              }),
              span: usesSample ? [prefix.length, prefix.length + placeholder.length] : undefined,
            }
          })
        },
        [editLines],
      )

      /**
       * Give every selected line a heading level; level 0 removes the marker.
       *
       * This is the direct control the heading menu offers, where the toggle
       * buttons can only switch between "no heading" and one level.
       */
      const setHeadingLevel = useCallback(
        (level) => {
          const placeholder = t('mdHeading')
          editLines((lines) => {
            const usesSample = level > 0 && lines.length === 1 && lines[0] === ''
            return {
              lines: lines.map((line) => {
                const text = line.replace(HEADING_MARKER, '')
                if (level <= 0) return text
                return `${'#'.repeat(level)} ${text === '' ? placeholder : text}`
              }),
              span: usesSample ? [level + 1, level + 1 + placeholder.length] : undefined,
            }
          })
        },
        [editLines, t],
      )

      /**
       * Move every selected line one level deeper or shallower.
       *
       * Markdown spells each level differently, so the line's own syntax decides
       * what a level means: a heading gains or loses a `#`, a quote gains or
       * loses a `>`, and everything else — list items included — moves by two
       * spaces, which is what nests an item under the one above it. Dropping
       * below the first level turns a heading back into a paragraph.
       */
      const shiftLevel = useCallback(
        (delta, touchedOnly = false) => {
          editLines((lines) => ({
            lines: lines.map((line) => {
              const heading = /^(#{1,6})(\s+)(.*)$/.exec(line)
              if (heading !== null) {
                const level = heading[1].length + delta
                if (level <= 0) return heading[3]
                return `${'#'.repeat(Math.min(level, 6))}${heading[2]}${heading[3]}`
              }
              if (QUOTE_MARKER.test(line)) {
                return delta > 0 ? `> ${line}` : line.replace(QUOTE_MARKER, '')
              }
              return delta > 0 ? `  ${line}` : line.replace(/^ {1,2}/, '')
            }),
          }), touchedOnly)
        },
        [editLines],
      )

      /** Insert a block on its own lines, keeping it clear of the surrounding text. */
      const insertBlock = useCallback(
        (text) => {
          const area = areaRef.current
          const current = pendingContentRef.current
          const start = area === null ? current.length : area.selectionStart
          const end = area === null ? current.length : area.selectionEnd
          // A block must not share a line with its neighbours, or a table's last
          // row would swallow whatever followed the caret.
          const needsLeading = start > 0 && current[start - 1] !== '\n' ? '\n' : ''
          const needsTrailing = end < current.length && current[end] !== '\n' ? '\n' : ''
          const block = `${needsLeading}${text}\n${needsTrailing}`
          const next = `${current.slice(0, start)}${block}${current.slice(end)}`
          pendingContentRef.current = next
          setContent(next)
          schedule()
          if (area !== null) {
            const caret = start + block.length
            requestAnimationFrame(() => {
              area.focus()
              area.setSelectionRange(caret, caret)
              syncPrefixes()
            })
          }
        },
        [schedule, syncPrefixes],
      )

      const mdActions = useMemo(
        () => {
          // Every sample is written as its marker followed by the placeholder
          // text, so the placeholder alone is the sample minus that marker.
          const placeholder = (sampleKey, marker) => t(sampleKey).slice(marker.length)
          const imageSample = t('mdSampleImage')
          const imageSpan = imageMark(imageSample)
          return [
            { key: 'bold', label: t('mdBold'), glyph: h('b', null, 'B'), shortcut: 'b', run: () => toggleMark('bold', '**', '**', t('mdBold')) },
            { key: 'italic', label: t('mdItalic'), glyph: h('i', null, 'I'), shortcut: 'i', run: () => toggleMark('italic', '*', '*', t('mdItalic')) },
            { key: 'code', label: t('mdCode'), glyph: '</>', shortcut: 'e', run: () => toggleMark('code', '`', '`', t('mdCode')) },
            { key: 'codeBlock', label: t('mdCodeBlock'), icon: 'codeBlock', run: () => insertAtCaret('```\n\n```\n', 4, 4) },
            { sep: true },
            { key: 'list', label: t('mdList'), icon: 'list', run: () => toggleLinePrefix('- ', LIST_MARKER, placeholder('mdSampleList', '- '), '$1') },
            { key: 'ordered', label: t('mdOrdered'), icon: 'ordered', run: () => toggleLinePrefix('1. ', ORDERED_MARKER, placeholder('mdSampleOrdered', '1. '), '$1') },
            { key: 'quote', label: t('mdQuote'), icon: 'quote', run: () => toggleLinePrefix('> ', QUOTE_MARKER, placeholder('mdSampleQuote', '> ')) },
            { key: 'indent', label: t('mdIndent'), icon: 'indent', run: () => shiftLevel(1) },
            { key: 'outdent', label: t('mdOutdent'), icon: 'outdent', run: () => shiftLevel(-1) },
            { sep: true },
            { key: 'link', label: t('mdLink'), icon: 'link', shortcut: 'k', run: () => toggleMark('link', '[', '](https://)', t('mdLinkText')) },
            { key: 'image', label: t('mdImage'), icon: 'image', run: () => insertAtCaret(imageSample, imageSpan?.from, imageSpan?.to) },
            { key: 'table', label: t('mdTable'), icon: 'table', run: () => insertBlock(t('mdSampleTableBlock')) },
            { key: 'divider', label: t('mdDivider'), icon: 'divider', run: () => insertBlock('---') },
          ]
        },
        [t, toggleLinePrefix, shiftLevel, toggleMark, insertAtCaret, insertBlock],
      )

      /** What a cheat sheet row does when clicked. */
      const runCheat = useCallback(
        (actionKey, sampleKey) => {
          if (actionKey === 'heading') {
            setHeadingLevel(1)
            return
          }
          const action = mdActions.find((candidate) => candidate.key === actionKey)
          if (action !== undefined) action.run()
          else insertAtCaret(`${t(sampleKey)}\n`)
        },
        [mdActions, setHeadingLevel, insertAtCaret, t],
      )

      /** Insert spaces or indent lists on Tab, continue lists on Enter, or run a shortcut. */
      const onEditorKeyDown = useCallback(
        (event) => {
          const composing = event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229
          if (event.key === 'Tab' && !composing && !event.metaKey && !event.ctrlKey && !event.altKey) {
            const area = event.currentTarget
            const current = area.value
            // Keyboard edits are limited to lines the selection actually touches;
            // a trailing newline must not pull the next item into the operation.
            const lines = selectionLines(current, area.selectionStart, area.selectionEnd).filter((line) => line.touched)
            const listSelection =
              lines.length > 0 &&
              !isFencedCode(current, lines[0].lineStart) &&
              lines.every((line) => {
                const text = current.slice(line.lineStart, line.lineEnd)
                return LIST_MARKER.test(text) || ORDERED_MARKER.test(text)
              })
            // Tab is text input here, never a focus-navigation shortcut.
            event.preventDefault()
            const canOutdent = lines.some((line) => /^ {1,2}/.test(current.slice(line.lineStart, line.lineEnd)))
            if (listSelection) {
              if (!event.shiftKey || canOutdent) shiftLevel(event.shiftKey ? -1 : 1, true)
            } else if (event.shiftKey) {
              // Plain text only loses leading spaces; headings and quotes must
              // not be changed by the list-specific level transformation.
              if (canOutdent) {
                editLines((selected) => ({ lines: selected.map((line) => line.replace(/^ {1,2}/, '')) }), true)
              }
            } else if (area.selectionStart !== area.selectionEnd) {
              // A selection is indented, never replaced by whitespace.
              editLines((selected) => ({ lines: selected.map((line) => `  ${line}`) }), true)
            } else {
              insertAtCaret('  ')
            }
            return
          }

          if (
            event.key === 'Enter' &&
            !composing &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            !event.shiftKey
          ) {
            const area = event.currentTarget
            const result = continueListItem(area.value, area.selectionStart, area.selectionEnd)
            if (result !== null) {
              event.preventDefault()
              pendingContentRef.current = result.value
              setContent(result.value)
              schedule()
              requestAnimationFrame(() => {
                area.focus()
                area.setSelectionRange(result.selectionStart, result.selectionEnd)
                syncPrefixes()
              })
            }
            return
          }

          if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
          const key = event.key.toLowerCase()
          const action = mdActions.find((candidate) => candidate.shortcut === key)
          if (action === undefined) return
          event.preventDefault()
          action.run()
        },
        [mdActions, schedule, syncPrefixes, shiftLevel, insertAtCaret, editLines],
      )

      /** Show or hide the syntax sheet, remembering the choice for the next note. */
      const toggleCheat = useCallback(() => {
        setCheatOpen((open) => {
          const next = !open
          try {
            window.localStorage.setItem(CHEAT_KEY, next ? '1' : '0')
          } catch {
            /* private browsing: the choice simply does not persist */
          }
          return next
        })
      }, [])

      /** The textarea only exists in edit mode, so read its markers on entry. */
      useEffect(() => {
        if (mode === 'edit') syncPrefixes()
      }, [mode, syncPrefixes])

      useDismiss(headingMenuRef, headingMenuOpen, setHeadingMenuOpen)
      useDismiss(folderMenuRef, folderMenuOpen, setFolderMenuOpen)
      useDismiss(fontMenuRef, fontMenuOpen, setFontMenuOpen)
      useDismiss(cheatRef, cheatOpen, setCheatOpen)

      /** Leaving edit mode must not leave a menu hanging over the reader. */
      useEffect(() => {
        if (mode !== 'edit') {
          setHeadingMenuOpen(false)
          setCheatOpen(false)
        }
        if (mode !== 'read') {
          setFontMenuOpen(false)
          setFontAsking(false)
        }
      }, [mode])

      /** Upload pasted clipboard images and reference them from the note. */
      const uploadImages = useCallback(
        async (files) => {
          if (files.length === 0) return
          onBusy(t('pasteUploading'))
          try {
            for (const file of files) {
              const dataUrl = await readAsDataUrl(file)
              const comma = dataUrl.indexOf(',')
              const semi = dataUrl.indexOf(';')
              const mime = dataUrl.slice(5, semi === -1 ? comma : semi)
              const data = dataUrl.slice(comma + 1)
              const result = await call('image.upload', { mime, data })
              const name = file.name !== undefined && file.name !== '' ? file.name : 'image'
              insertAtCaret(`\n![${name}](${result.url})\n`)
            }
          } catch (error) {
            onError(error)
          } finally {
            onBusy(null)
          }
        },
        [insertAtCaret, onBusy, onError, t],
      )

      const onPaste = useCallback(
        (event) => {
          const items = Array.from(event.clipboardData?.items ?? [])
          const files = items
            .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
            .map((item) => item.getAsFile())
            .filter((file) => file !== null)
          if (files.length === 0) return
          event.preventDefault()
          uploadImages(files)
        },
        [uploadImages],
      )

      const onDrop = useCallback(
        (event) => {
          const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith('image/'))
          if (files.length === 0) return
          event.preventDefault()
          uploadImages(files)
        },
        [uploadImages],
      )

      const folder = folders.find((entry) => entry.id === note.folderId) ?? null

      /** Render one folder as `Outer / Inner`, following its parents. */
      const pathOf = (entry) => {
        const parts = [entry.name]
        let parentId = entry.parentId
        const seen = new Set([entry.id])
        while (parentId !== null && !seen.has(parentId)) {
          seen.add(parentId)
          const parent = folders.find((candidate) => candidate.id === parentId)
          if (parent === undefined) break
          parts.unshift(parent.name)
          parentId = parent.parentId
        }
        return parts.join(' / ')
      }

      /** Folder choices for the picker: ordered like the tree, each with its depth. */
      const folderChoices = useMemo(
        () =>
          folders
            .map((entry) => {
              let depth = 0
              let parentId = entry.parentId
              const seen = new Set([entry.id])
              while (parentId !== null && !seen.has(parentId)) {
                seen.add(parentId)
                const parent = folders.find((candidate) => candidate.id === parentId)
                if (parent === undefined) break
                depth += 1
                parentId = parent.parentId
              }
              return { entry, depth, path: pathOf(entry) }
            })
            .sort((a, b) => a.path.localeCompare(b.path)),
        [folders],
      )

      /** Move the note into another folder right away. */
      const move = useCallback(
        async (folderId) => {
          onBusy(t('saving'))
          try {
            if (timerRef.current !== null) {
              clearTimeout(timerRef.current)
              timerRef.current = null
            }
            const result = await saveNote(note.id, {
              folderId,
              title: pendingTitleRef.current,
              content: pendingContentRef.current,
            })
            setDirty(false)
            onSaved(result.note)
          } catch (error) {
            onError(error)
          } finally {
            onBusy(null)
          }
        },
        [note.id, onSaved, onError, onBusy, t, saveNote],
      )

      return h(
        'div',
        { className: 'nb-note' },
        // One row of tools: how to view the note, how to mark it, what to do with it.
        h('div', { className: 'nb-bar' },
          h('div', { className: 'nb-seg' },
            h('button', { type: 'button', 'data-active': mode === 'read' ? '' : undefined, onClick: () => setMode('read') }, t('read')),
            h('button', { type: 'button', 'data-active': mode === 'edit' ? '' : undefined, onClick: () => setMode('edit') }, t('edit')),
          ),
          // Reading has one tool of its own: the outline beside the page.
          mode === 'read'
            ? h('button', {
                type: 'button',
                className: 'nb-mdbtn',
                title: tocOpen ? t('hideToc') : t('showToc'),
                'aria-label': tocOpen ? t('hideToc') : t('showToc'),
                'aria-pressed': tocOpen,
                'data-active': tocOpen ? '' : undefined,
                onClick: toggleToc,
              }, h(Icon, { name: 'toc', size: 14 }), t('toc'))
            : null,
          // The reading face: the button names the current font and each
          // menu entry is set in its own font, so the choice can be seen.
          mode === 'read'
            ? h(
                'span',
                { className: 'nb-anchor', ref: fontMenuRef },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'nb-mdbtn nb-mdbtn-menu',
                    title: t('font'),
                    'aria-label': t('font'),
                    'aria-haspopup': 'menu',
                    'aria-expanded': fontMenuOpen,
                    'data-active': fontMenuOpen ? '' : undefined,
                    onClick: () => {
                      setFontAsking(false)
                      setFontMenuOpen((open) => !open)
                    },
                  },
                  h('span', { style: { fontFamily: readingFont.stack } }, fontLabel(readingFont, t)),
                  h(Icon, { name: 'caretDown', size: 10 }),
                ),
                fontMenuOpen
                  ? h(
                      'div',
                      { className: 'nb-pop nb-pop-below', role: 'menu' },
                      ...READING_FONTS.map((font) =>
                        h(
                          'button',
                          {
                            key: font.key,
                            type: 'button',
                            role: 'menuitem',
                            className: 'nb-pop-item',
                            'data-active': readingFont.key === font.key ? '' : undefined,
                            onClick: () => {
                              onReadingFont(font)
                              setFontMenuOpen(false)
                            },
                          },
                          h('span', { className: 'nb-pop-check' }, h(Icon, { name: 'check', size: 12 })),
                          h('span', { className: 'nb-pop-name', style: { fontFamily: font.stack } }, t(font.labelKey)),
                        ),
                      ),
                      fontAsking
                        ? h(
                            'div',
                            { className: 'nb-pop-custom' },
                            h(NameInput, {
                              value: readingFont.key === 'custom' ? readingFont.stack : '',
                              placeholder: t('fontCustomPlaceholder'),
                              onSubmit: (name) => {
                                onReadingFont({ key: 'custom', stack: name })
                                setFontMenuOpen(false)
                              },
                              onCancel: () => setFontAsking(false),
                            }),
                          )
                        : h(
                            'button',
                            {
                              type: 'button',
                              role: 'menuitem',
                              className: 'nb-pop-item',
                              'data-active': readingFont.key === 'custom' ? '' : undefined,
                              onClick: () => setFontAsking(true),
                            },
                            h('span', { className: 'nb-pop-check' }, h(Icon, { name: 'check', size: 12 })),
                            h('span', { className: 'nb-pop-name' }, t('fontCustom')),
                          ),
                      )
                  : null,
              )
            : null,
          mode === 'edit'
            ? h('span', { className: 'nb-anchor', ref: headingMenuRef },
                h('button', {
                  type: 'button',
                  className: 'nb-mdbtn nb-mdbtn-menu',
                  title: t('mdHeadingLevel'),
                  'aria-label': t('mdHeadingLevel'),
                  'aria-haspopup': 'menu',
                  'aria-expanded': headingMenuOpen,
                  'data-active': activePrefixes.heading > 0 || headingMenuOpen ? '' : undefined,
                  onMouseDown: (event) => event.preventDefault(),
                  onClick: () => setHeadingMenuOpen((open) => !open),
                }, activePrefixes.heading > 0 ? `H${activePrefixes.heading}` : 'H', h(Icon, { name: 'caretDown', size: 10 })),
                headingMenuOpen
                  ? h('div', { className: 'nb-pop nb-pop-below', role: 'menu' },
                      ...[0, 1, 2, 3, 4, 5, 6].map((level) =>
                        h('button', {
                          key: level,
                          type: 'button',
                          role: 'menuitem',
                          className: 'nb-pop-item',
                          'data-active': activePrefixes.heading === level ? '' : undefined,
                          onMouseDown: (event) => event.preventDefault(),
                          onClick: () => {
                            setHeadingLevel(level)
                            setHeadingMenuOpen(false)
                          },
                        }, h('span', { className: 'nb-pop-mark' }, level === 0 ? '' : `H${level}`), level === 0 ? t('mdParagraph') : `${t('mdHeading')} ${level}`),
                      ),
                    )
                  : null,
              )
            : null,
          ...(mode === 'edit'
            ? mdActions.map((action, index) =>
                action.sep === true
                  ? h('span', { key: `sep-${index}`, className: 'nb-mdsep' })
                  : h('button', {
                      key: action.key,
                      type: 'button',
                      className: 'nb-mdbtn',
                      title: action.shortcut === undefined ? action.label : `${action.label}  ${MOD_KEY}${action.shortcut.toUpperCase()}`,
                      'aria-label': action.label,
                      'data-active': activePrefixes[action.key] === true ? '' : undefined,
                      // Keep the textarea's selection: a plain click would blur it first.
                      onMouseDown: (event) => event.preventDefault(),
                      onClick: action.run,
                    }, action.glyph !== undefined ? action.glyph : h(Icon, { name: action.icon, size: 13 })))
            : []),
          h('span', { className: 'nb-spacer' }),
          mode === 'edit'
            ? h('button', {
                type: 'button',
                className: 'nb-mdbtn',
                title: t('preview'),
                'aria-label': t('preview'),
                'aria-pressed': previewOpen,
                'data-active': previewOpen ? '' : undefined,
                onMouseDown: (event) => event.preventDefault(),
                onClick: togglePreview,
              }, t('preview'))
            : null,
          mode === 'edit'
            ? h('span', { className: 'nb-anchor', ref: cheatRef },
                h('button', {
                  type: 'button',
                  className: 'nb-mdbtn',
                  title: t('mdSyntaxTitle'),
                  'aria-expanded': cheatOpen,
                  'data-active': cheatOpen ? '' : undefined,
                  onMouseDown: (event) => event.preventDefault(),
                  onClick: toggleCheat,
                }, t('mdSyntax')),
                cheatOpen
                  ? h('div', { className: 'nb-pop nb-pop-below-right nb-cheat-pop' },
                      h('div', { className: 'nb-cheat-title' }, t('mdSyntaxTitle')),
                      h('div', { className: 'nb-cheat' },
                        ...CHEAT_ROWS.map(([sampleKey, labelKey, actionKey]) =>
                          h('div', { key: sampleKey, className: 'nb-cheat-row' },
                            h('span', { className: 'nb-cheat-label' }, t(labelKey)),
                            h('code', {
                              className: 'nb-cheat-code',
                              title: t(labelKey),
                              onMouseDown: (event) => event.preventDefault(),
                              onClick: () => {
                                runCheat(actionKey, sampleKey)
                                setCheatOpen(false)
                              },
                            }, t(sampleKey)),
                          ),
                        ),
                      ),
                      h('div', { className: 'nb-cheat-hint' }, t('mdSyntaxHint')),
                    )
                  : null,
              )
            : null,
          dirty
            ? h('button', { type: 'button', className: 'nb-btn nb-btn-ghost', onClick: flush, disabled: saving },
                h(Icon, { name: 'check', size: 13 }), t('save'))
            : null,
          removeAsk
            ? h('span', { className: 'nb-confirm' },
                h('span', { className: 'nb-status' }, t('deleteNoteHint')),
                h('button', { type: 'button', className: 'nb-btn nb-btn-danger', onClick: () => onRemove(note.id) },
                  h(Icon, { name: 'check', size: 13 }), t('confirmRemove')),
                h('button', { type: 'button', className: 'nb-btn', onClick: () => setRemoveAsk(false) }, t('cancel')),
              )
            : h('button', {
                type: 'button',
                className: 'nb-btn nb-btn-icon',
                title: t('remove'),
                'aria-label': t('remove'),
                onClick: () => setRemoveAsk(true),
              }, h(Icon, { name: 'trash', size: 14 })),
        ),
        h('div', { className: 'nb-note-head' },
          h('input', {
            className: 'nb-note-title',
            value: title,
            placeholder: t('titlePlaceholder'),
            onChange: (event) => {
              setTitle(event.target.value)
              pendingTitleRef.current = event.target.value
              schedule()
            },
          }),
          h('div', { className: 'nb-note-meta' },
            h('span', { className: 'nb-chip', ref: folderMenuRef },
              h('button', {
                type: 'button',
                className: 'nb-chip-btn',
                'aria-haspopup': 'menu',
                'aria-expanded': folderMenuOpen,
                onClick: () => setFolderMenuOpen((open) => !open),
              }, h(Icon, { name: 'folder', size: 12 }), folder === null ? t('unfiled') : pathOf(folder), h(Icon, { name: 'caretDown', size: 10 })),
              folderMenuOpen
                ? h('div', { className: 'nb-pop nb-pop-below', role: 'menu' },
                    h('button', {
                      type: 'button',
                      role: 'menuitem',
                      className: 'nb-pop-item',
                      'data-active': note.folderId === null ? '' : undefined,
                      onClick: () => {
                        setFolderMenuOpen(false)
                        move(null)
                      },
                    }, h('span', { className: 'nb-pop-check' }, h(Icon, { name: 'check', size: 13 })), h('span', { className: 'nb-pop-name' }, t('noFolder'))),
                    ...folderChoices.map(({ entry, depth }) =>
                      h('button', {
                        key: entry.id,
                        type: 'button',
                        role: 'menuitem',
                        className: 'nb-pop-item',
                        style: { paddingLeft: `${8 + depth * 14}px` },
                        'data-active': note.folderId === entry.id ? '' : undefined,
                        onClick: () => {
                          setFolderMenuOpen(false)
                          move(entry.id)
                        },
                      }, h('span', { className: 'nb-pop-check' }, h(Icon, { name: 'check', size: 13 })), h('span', { className: 'nb-pop-name' }, entry.name)),
                    ),
                  )
                : null,
            ),
            h('span', null, stamp(note.updatedAt)),
            h('span', { className: 'nb-status', 'data-dirty': dirty ? '' : undefined }, saving ? (dirty ? t('savingDirty') : t('saving')) : dirty ? t('unsaved') : t('saved')),
          ),
        ),
        mode === 'edit'
          ? h('div', { className: 'nb-editor' },
              h('div', { className: 'nb-editor-body' },
                h('textarea', {
                  ref: areaRef,
                  className: 'nb-textarea',
                  value: content,
                  spellCheck: false,
                  placeholder: t('contentPlaceholder'),
                  onPaste,
                  onDrop,
                  onScroll: syncScroll,
                  onKeyDown: onEditorKeyDown,
                  onSelect: syncPrefixes,
                  onKeyUp: syncPrefixes,
                  onClick: syncPrefixes,
                  onFocus: syncPrefixes,
                  onChange: (event) => {
                    setContent(event.target.value)
                    pendingContentRef.current = event.target.value
                    schedule()
                  },
                }),
              ),
              previewOpen
                ? h('div', { className: 'nb-preview', ref: previewRef },
                    previewContent.trim() === ''
                      ? h('div', { className: 'nb-preview-hint' }, t('previewHint'))
                      : h('div', { className: 'nb-read' }, renderMarkdown(previewContent)),
                  )
                : null,
            )
          : h(
              'div',
              { className: 'nb-reader' },
              h(
                'div',
                { className: 'nb-scroll', ref: scrollRef, onScroll: syncHeading },
                h(
                  'div',
                  { className: 'nb-read' },
                  content.trim() === ''
                    ? h('div', { className: 'nb-blank' },
                        h('h2', null, t('emptyNote')),
                        h('p', null, t('emptyNoteHint')),
                        h('div', { className: 'nb-blank-actions' },
                          h('button', { type: 'button', className: 'nb-btn nb-btn-primary', onClick: () => setMode('edit') },
                            h(Icon, { name: 'pencil', size: 13 }), t('startWriting')),
                        ),
                      )
                    : renderMarkdown(content),
                ),
              ),
              tocOpen
                ? h(
                    'aside',
                    { className: 'nb-toc', 'aria-label': t('toc') },
                    h(
                      'div',
                      { className: 'nb-toc-head' },
                      h('span', { className: 'nb-toc-title' }, t('toc')),
                      h('button', {
                        type: 'button',
                        className: 'nb-btn nb-btn-icon',
                        title: t('hideToc'),
                        'aria-label': t('hideToc'),
                        onClick: toggleToc,
                      }, h(Icon, { name: 'collapseRight', size: 14 })),
                    ),
                    h(
                      'div',
                      { className: 'nb-toc-list' },
                      outline.length === 0
                        ? h('div', { className: 'nb-toc-empty' }, h('b', null, t('tocEmpty')), t('tocEmptyHint'))
                        : outline.map((node) =>
                            h(OutlineNode, {
                              key: node.id,
                              node,
                              activeId: activeHeading,
                              folded,
                              onToggle: (id) =>
                                setFolded((current) => {
                                  const next = new Set(current)
                                  if (next.has(id)) next.delete(id)
                                  else next.add(id)
                                  return next
                                }),
                              onJump: jumpTo,
                              t,
                            }),
                          ),
                    ),
                  )
                : null,
            ),
      )
    }

    /* ── panel ──────────────────────────────────────────────────────────── */

    /**
     * Insert or replace one record by id.
     *
     * React may replay a state updater against a newer base, so an updater that
     * blindly appends a captured value can duplicate it. Keying on id keeps the
     * updater idempotent no matter how many times it runs.
     */
    function upsert(list, item, prepend) {
      const index = list.findIndex((entry) => entry.id === item.id)
      if (index !== -1) return list.map((entry) => (entry.id === item.id ? item : entry))
      return prepend ? [item, ...list] : [...list, item]
    }

    /** The local_notebook panel: tree on the left, editor or reader on the right. */
    function LocalNotebookPanel({ t }) {
      const [state, setState] = useState({ status: 'loading', notes: [], folders: [] })
      const [selection, setSelection] = useState({ kind: 'none', id: null })
      // Folders are open unless folded, so a new folder shows its contents at once.
      const [collapsed, setCollapsed] = useState(() => readSet(COLLAPSED_KEY))
      const [query, setQuery] = useState('')
      const [treeOpen, setTreeOpen] = useState(() => readFlag(TREE_KEY, true))
      // The reading face is a panel-wide preference; the host root carries it
      // as a variable so both the reader and the live preview follow.
      const [readingFont, setReadingFont] = useState(readFont)
      const [pending, setPending] = useState(null)
      const [confirm, setConfirm] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      // The item being dragged and the row it is over; refs mirror them for the
      // dragover handlers, which fire faster than React re-renders.
      const [dragging, setDragging] = useState(null)
      const [target, setTarget] = useState(null)
      const dragRef = useRef(null)
      const targetRef = useRef(null)
      const hoverTimer = useRef(null)
      const noticeTimer = useRef(null)

      useEffect(() => writeSet(COLLAPSED_KEY, collapsed), [collapsed])

      useEffect(() => {
        try {
          window.localStorage.setItem(FONT_KEY, JSON.stringify(readingFont))
        } catch {
          /* private browsing: the choice simply does not persist */
        }
      }, [readingFont])

      useEffect(
        () => () => {
          if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
          if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        },
        [],
      )

      /** Show a line in the status slot for a few seconds, replacing the previous one. */
      const announce = useCallback((text) => {
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        setNotice(text)
        noticeTimer.current = setTimeout(() => {
          noticeTimer.current = null
          setNotice(null)
        }, 2600)
      }, [])

      /** Unfold one folder. */
      const openFolder = useCallback((id) => {
        if (id === null) return
        setCollapsed((current) => {
          if (!current.has(id)) return current
          const next = new Set(current)
          next.delete(id)
          return next
        })
      }, [])

      /** Show or hide the tree, remembering the choice for the next session. */
      const toggleTree = useCallback(() => {
        setTreeOpen((open) => {
          const next = !open
          try {
            window.localStorage.setItem(TREE_KEY, next ? '1' : '0')
          } catch {
            /* private browsing: the choice simply does not persist */
          }
          return next
        })
      }, [])

      /**
       * A narrow panel floats the tree over the page, so it starts closed there.
       *
       * Crossing the breakpoint later does the same: hide the tree when the page
       * gets narrow, and hand the width back when it is side by side again.
       */
      useEffect(() => {
        if (typeof window.matchMedia !== 'function') return
        const narrow = window.matchMedia('(max-width: 720px)')
        if (narrow.matches) setTreeOpen(false)
        if (typeof narrow.addEventListener !== 'function') return
        const onChange = (event) => setTreeOpen(!event.matches && readFlag(TREE_KEY, true))
        narrow.addEventListener('change', onChange)
        return () => narrow.removeEventListener('change', onChange)
      }, [])

      /** On a narrow panel the tree floats over the page, so picking closes it. */
      const select = useCallback((next) => {
        setSelection(next)
        if (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 720px)').matches) {
          setTreeOpen(false)
        }
      }, [])

      const reload = useCallback(async () => {
        try {
          const result = await call('state', {})
          setState({ status: 'ready', notes: result.notes, folders: result.folders })
        } catch (caught) {
          setState({ status: 'error', notes: [], folders: [] })
          setError(caught)
        }
      }, [])

      useEffect(() => {
        reload()
      }, [reload])

      const folders = state.folders
      const notes = state.notes
      const activeNote = selection.kind === 'note' ? notes.find((note) => note.id === selection.id) ?? null : null

      const filteredNotes = useMemo(() => {
        const needle = query.trim().toLowerCase()
        if (needle === '') return notes
        return notes.filter(
          (note) =>
            note.title.toLowerCase().includes(needle) ||
            note.content.toLowerCase().includes(needle),
        )
      }, [notes, query])

      const toggle = useCallback((id) => {
        setCollapsed((current) => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }, [])

      /** Create an empty note in `folderId` (or unfiled) and open it. */
      const createNoteIn = useCallback(
        async (folderId) => {
          try {
            const result = await call('note.create', { folderId, title: '', content: '' })
            setState((current) => ({ ...current, notes: upsert(current.notes, result.note, true) }))
            select({ kind: 'note', id: result.note.id })
            openFolder(result.note.folderId)
          } catch (caught) {
            setError(caught)
          }
        },
        [select, openFolder],
      )

      /** The header's button: into the selected folder, if a folder is selected. */
      const createNote = useCallback(
        () => createNoteIn(selection.kind === 'folder' ? selection.id : null),
        [createNoteIn, selection],
      )

      const createFolder = useCallback(
        async (parentId, name) => {
          try {
            const result = await call('folder.create', { parentId, name })
            setState((current) => ({ ...current, folders: upsert(current.folders, result.folder, false) }))
            openFolder(parentId)
            setPending(null)
            setSelection({ kind: 'folder', id: result.folder.id })
          } catch (caught) {
            setError(caught)
            setPending(null)
          }
        },
        [openFolder],
      )

      const rename = useCallback(async (id, name) => {
        try {
          const result = await call('folder.rename', { id, name })
          setState((current) => ({
            ...current,
            folders: current.folders.map((entry) => (entry.id === id ? result.folder : entry)),
          }))        } catch (caught) {
          setError(caught)
        } finally {
          setPending(null)
        }
      }, [])

      const removeFolder = useCallback(
        async (id) => {
          try {
            const result = await call('folder.delete', { id })
            const gone = new Set(result.folderIds)
            setState((current) => ({
              ...current,
              folders: current.folders.filter((entry) => !gone.has(entry.id)),
              notes: current.notes.filter((note) => note.folderId === null || !gone.has(note.folderId)),
            }))
            setSelection((current) => (current.kind === 'note' && gone.has(current.id) ? { kind: 'none', id: null } : current))
            setConfirm(null)
          } catch (caught) {
            setError(caught)
          }
        },
        [],
      )

      const removeNote = useCallback(async (id) => {
        try {
          await call('note.delete', { id })
          setState((current) => ({ ...current, notes: current.notes.filter((note) => note.id !== id) }))
          setConfirm(null)
          select({ kind: 'none', id: null })
        } catch (caught) {
          setError(caught)
        }
      }, [select])

      /** A copy in the same folder, opened at once so the result is visible. */
      const duplicateNote = useCallback(
        async (id) => {
          const source = notes.find((note) => note.id === id)
          if (source === undefined) return
          try {
            const result = await call('note.create', {
              folderId: source.folderId,
              title: source.title.trim() === '' ? '' : `${source.title.trim()}${t('copySuffix')}`,
              content: source.content,
            })
            setState((current) => ({ ...current, notes: upsert(current.notes, result.note, true) }))
            openFolder(source.folderId)
            select({ kind: 'note', id: result.note.id })
            announce(t('duplicated'))
          } catch (caught) {
            setError(caught)
          }
        },
        [notes, openFolder, select, announce, t],
      )

      const onSaved = useCallback((note) => {
        setState((current) => ({
          ...current,
          notes: current.notes.map((entry) => (entry.id === note.id ? note : entry)),
        }))
      }, [])

      const nameOf = (id) => folders.find((entry) => entry.id === id)?.name ?? ''

      /** File a note under another folder, or none, without touching its text. */
      const moveNote = useCallback(
        async (id, folderId) => {
          try {
            const result = await saveNote(id, { folderId })
            onSaved(result.note)
            openFolder(folderId)
            announce(folderId === null ? t('movedToUnfiled') : t('movedTo').replace('{name}', nameOf(folderId)))
          } catch (caught) {
            setError(caught)
          }
        },
        [folders, onSaved, openFolder, announce, t],
      )

      /** Move a folder under another one, or back to the top level. */
      const moveFolder = useCallback(
        async (id, parentId) => {
          try {
            const result = await call('folder.move', { id, parentId })
            setState((current) => ({
              ...current,
              folders: current.folders.map((entry) => (entry.id === id ? result.folder : entry)),
            }))
            openFolder(parentId)
            announce(parentId === null ? t('movedToRoot') : t('movedTo').replace('{name}', nameOf(parentId)))
          } catch (caught) {
            setError(caught)
          }
        },
        [folders, openFolder, announce, t],
      )

      /** Stop the timer that unfolds a folder the drag is hovering over. */
      const clearHover = () => {
        if (hoverTimer.current !== null) {
          clearTimeout(hoverTimer.current)
          hoverTimer.current = null
        }
      }

      /** End the drag whether it dropped or was cancelled. */
      const endDrag = useCallback(() => {
        clearHover()
        dragRef.current = null
        targetRef.current = null
        setDragging(null)
        setTarget(null)
      }, [])

      /** Put the dragged item down on `key`; the host does the move. */
      const dropOn = useCallback(
        (key) => {
          const item = dragRef.current
          endDrag()
          if (item === null) return
          if (key === 'root' || key === 'unfiled') {
            if (item.kind === 'folder') moveFolder(item.id, null)
            else moveNote(item.id, null)
            return
          }
          const folderId = key.slice('folder:'.length)
          if (item.kind === 'folder') moveFolder(item.id, folderId)
          else moveNote(item.id, folderId)
        },
        [endDrag, moveFolder, moveNote],
      )

      /** What every tree row needs to take part in a drag. */
      const dnd = useMemo(
        () => ({
          dragging,
          target,
          start(event, item) {
            dragRef.current = item
            setDragging(item)
            if (event.dataTransfer === undefined) return
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('application/x-dsh-notebook', JSON.stringify(item))
            // Some engines refuse to start a drag that carries no plain text.
            event.dataTransfer.setData('text/plain', item.id)
          },
          end: endDrag,
          enter(key, folderId) {
            if (targetRef.current !== key) {
              clearHover()
              targetRef.current = key
              setTarget(key)
            }
            // Resting on a folded folder opens it, so a nested target is reachable.
            if (folderId !== undefined && collapsed.has(folderId) && hoverTimer.current === null) {
              hoverTimer.current = setTimeout(() => {
                hoverTimer.current = null
                openFolder(folderId)
              }, HOVER_OPEN_MS)
            }
          },
          leave(key) {
            if (targetRef.current !== key) return
            targetRef.current = null
            setTarget(null)
            clearHover()
          },
          drop: dropOn,
        }),
        [dragging, target, collapsed, endDrag, dropOn, openFolder],
      )

      const folderActions = (folder) => {
        if (confirm !== null && confirm.kind === 'folder' && confirm.id === folder.id) {
          return [
            h('button', {
              key: 'ok',
              type: 'button',
              'data-danger': '',
              title: t('confirmRemove'),
              onClick: (event) => {
                event.stopPropagation()
                removeFolder(folder.id)
              },
            }, h(Icon, { name: 'check', size: 13 })),
            h('button', {
              key: 'no',
              type: 'button',
              title: t('cancel'),
              onClick: (event) => {
                event.stopPropagation()
                setConfirm(null)
              },
            }, h(Icon, { name: 'close', size: 13 })),
          ]
        }
        return [
          h('button', {
            key: 'note',
            type: 'button',
            title: t('newNoteHere'),
            onClick: (event) => {
              event.stopPropagation()
              createNoteIn(folder.id)
            },
          }, h(Icon, { name: 'notePlus', size: 14 })),
          h('button', {
            key: 'add',
            type: 'button',
            title: t('newSubfolder'),
            onClick: (event) => {
              event.stopPropagation()
              setPending({ kind: 'create', parentId: folder.id })
              openFolder(folder.id)
            },
          }, h(Icon, { name: 'folderPlus', size: 14 })),
          h('button', {
            key: 'edit',
            type: 'button',
            title: t('rename'),
            onClick: (event) => {
              event.stopPropagation()
              setPending({ kind: 'rename', id: folder.id, value: folder.name })
            },
          }, h(Icon, { name: 'pencil', size: 13 })),
          h('button', {
            key: 'del',
            type: 'button',
            'data-danger': '',
            title: `${t('remove')} — ${t('deleteFolderHint')}`,
            onClick: (event) => {
              event.stopPropagation()
              setConfirm({ kind: 'folder', id: folder.id })
            },
          }, h(Icon, { name: 'trash', size: 13 })),
        ]
      }

      /** What a note row offers on hover: a copy, or a delete that asks first. */
      const noteActions = (note) => {
        if (confirm !== null && confirm.kind === 'note' && confirm.id === note.id) {
          return [
            h('button', {
              key: 'ok',
              type: 'button',
              'data-danger': '',
              title: t('confirmRemove'),
              onClick: (event) => {
                event.stopPropagation()
                removeNote(note.id)
              },
            }, h(Icon, { name: 'check', size: 13 })),
            h('button', {
              key: 'no',
              type: 'button',
              title: t('cancel'),
              onClick: (event) => {
                event.stopPropagation()
                setConfirm(null)
              },
            }, h(Icon, { name: 'close', size: 13 })),
          ]
        }
        return [
          h('button', {
            key: 'copy',
            type: 'button',
            title: t('duplicate'),
            onClick: (event) => {
              event.stopPropagation()
              duplicateNote(note.id)
            },
          }, h(Icon, { name: 'copy', size: 14 })),
          h('button', {
            key: 'del',
            type: 'button',
            'data-danger': '',
            title: `${t('remove')} — ${t('deleteNoteHint')}`,
            onClick: (event) => {
              event.stopPropagation()
              setConfirm({ kind: 'note', id: note.id })
            },
          }, h(Icon, { name: 'trash', size: 13 })),
        ]
      }

      const roots = folders.filter((entry) => entry.parentId === null)
      const unfiled = filteredNotes.filter((note) => note.folderId === null)
      const searching = query.trim() !== ''
      const unfiledOpen = searching || !collapsed.has(UNFILED)
      const recent = notes
        .slice()
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, 5)

      return h(
        'div',
        { className: 'nb-host', style: { '--nb-reading': readingFont.stack } },
        h('div', { className: 'nb-head' },
          h('button', {
            type: 'button',
            className: 'nb-btn nb-btn-icon',
            title: treeOpen ? t('hideTree') : t('showTree'),
            'aria-label': treeOpen ? t('hideTree') : t('showTree'),
            'aria-expanded': treeOpen,
            onClick: toggleTree,
          }, h(Icon, { name: 'panel', size: 15 })),
          h('h1', { className: 'nb-h1' }, t('title')),
          h('span', { className: 'nb-spacer' }),
          h('div', { className: 'nb-search' },
            h('input', {
              value: query,
              placeholder: t('search'),
              'aria-label': t('search'),
              onChange: (event) => setQuery(event.target.value),
            }),
            query !== ''
              ? h('button', {
                  type: 'button',
                  className: 'nb-search-clear',
                  title: t('clearSearch'),
                  'aria-label': t('clearSearch'),
                  onClick: () => setQuery(''),
                }, h(Icon, { name: 'close', size: 11 }))
              : null,
          ),
          h('button', { type: 'button', className: 'nb-btn nb-btn-ghost', onClick: () => setPending({ kind: 'create', parentId: null }) },
            h(Icon, { name: 'plus', size: 13 }), t('newFolder')),
          h('button', { type: 'button', className: 'nb-btn nb-btn-primary', onClick: createNote },
            h(Icon, { name: 'plus', size: 13 }), t('newNote')),
        ),
        error !== null
          ? h('div', { className: 'nb-errbar' },
              h('span', { className: 'nb-error' }, error.message),
              state.status === 'error'
                ? h('button', { type: 'button', className: 'nb-btn nb-btn-ghost', onClick: reload }, t('retry'))
                : null,
              h('button', {
                type: 'button',
                className: 'nb-btn nb-btn-icon',
                title: t('cancel'),
                'aria-label': t('cancel'),
                onClick: () => setError(null),
              }, h(Icon, { name: 'close', size: 13 })),
            )
          : null,
        h('div', { className: 'nb-body' },
          h('div', { className: 'nb-tree', 'data-hidden': treeOpen ? undefined : '' },
            h('div', { className: 'nb-tree-head' },
              h('span', { className: 'nb-tree-title' }, t('rootFolder')),
              h('span', { className: 'nb-spacer' }),
              h('span', { className: 'nb-row-count' },
                searching ? `${filteredNotes.length} / ${notes.length}` : String(notes.length)),
            ),
            h(
              'div',
              {
                className: 'nb-tree-scroll',
                role: 'tree',
                'aria-label': t('rootFolder'),
                // The empty space below the rows takes a drop too: a folder
                // goes back to the top level, a note comes out of its folder.
                'data-drop': dnd.target === 'root' ? '' : undefined,
                onDragOver: (event) => {
                  if (event.target !== event.currentTarget || dragRef.current === null) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  dnd.enter('root')
                },
                onDragLeave: (event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) dnd.leave('root')
                },
                onDrop: (event) => {
                  if (event.target !== event.currentTarget || dragRef.current === null) return
                  event.preventDefault()
                  dnd.drop('root')
                },
              },
              pending !== null && pending.kind === 'create' && pending.parentId === null
                ? h(NameInput, {
                    placeholder: t('folderNamePlaceholder'),
                    onSubmit: (name) => createFolder(null, name),
                    onCancel: () => setPending(null),
                  })
                : null,
              ...roots
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((folder) =>
                  h(
                    'div',
                    { key: folder.id },
                    h(FolderNode, {
                      folder,
                      depth: 0,
                      folders,
                      notes: filteredNotes,
                      collapsed,
                      onToggle: toggle,
                      selection,
                      onSelect: select,
                      actions: folderActions,
                      noteActions,
                      forceOpen: searching,
                      renaming: pending !== null && pending.kind === 'rename' ? pending : null,
                      onRename: rename,
                      onCancelRename: () => setPending(null),
                      dnd,
                      t,
                    }),
                    pending !== null && pending.kind === 'create' && pending.parentId === folder.id
                      ? h(NameInput, {
                          placeholder: t('folderNamePlaceholder'),
                          onSubmit: (name) => createFolder(folder.id, name),
                          onCancel: () => setPending(null),
                        })
                      : null,
                  ),
                ),
              // "Unfiled" folds like a folder and is where a note goes to leave
              // its folder. It appears during a note drag even when empty.
              unfiled.length > 0 || dnd.dragging?.kind === 'note'
                ? h(
                    'div',
                    { className: 'nb-tree-group' },
                    h(
                      'div',
                      {
                        className: 'nb-row',
                        'data-kind': 'section',
                        role: 'treeitem',
                        'aria-level': 1,
                        'aria-expanded': unfiledOpen,
                        tabIndex: 0,
                        onClick: () => toggle(UNFILED),
                        onKeyDown: (event) =>
                          rowKeys(event, {
                            onEnter: () => toggle(UNFILED),
                            expand: () => {
                              if (!unfiledOpen) toggle(UNFILED)
                            },
                            collapse: () => {
                              if (unfiledOpen) toggle(UNFILED)
                            },
                          }),
                        ...dropTarget(dnd, 'unfiled', () => dnd.dragging !== null && dnd.dragging.kind === 'note' && dnd.dragging.folderId !== null),
                      },
                      h(Caret, { open: unfiledOpen, onClick: () => toggle(UNFILED), t }),
                      h('span', { className: 'nb-row-icon' }, h(Icon, { name: 'inbox', size: 16 })),
                      h('span', { className: 'nb-row-label' }, t('unfiled')),
                      h('span', { className: 'nb-row-count' }, String(unfiled.length)),
                    ),
                    dnd.target === 'unfiled' ? h('div', { className: 'nb-drop-hint' }, t('dropToUnfile')) : null,
                    unfiledOpen
                      ? h(
                          'div',
                          { className: 'nb-children', role: 'group' },
                          ...unfiled.map((note) =>
                            h(NoteRow, {
                              key: note.id,
                              note,
                              active: selection.kind === 'note' && selection.id === note.id,
                              onSelect: select,
                              actions: noteActions,
                              dnd,
                              t,
                            }),
                          ),
                        )
                      : null,
                  )
                : null,
              state.status === 'ready' && notes.length === 0 && folders.length === 0
                ? h('div', { className: 'nb-tree-group-label' }, t('emptyNotes'))
                : null,
            ),
          ),
          h('div', { className: 'nb-main' },
            activeNote === null
              ? h('div', { className: 'nb-blank' },
                  h('h2', null, notes.length === 0 ? t('emptyNotes') : t('pickNote')),
                  h('p', null, notes.length === 0 ? t('emptyNotesHint') : t('pickNoteHint')),
                  h('div', { className: 'nb-blank-actions' },
                    h('button', { type: 'button', className: 'nb-btn nb-btn-primary', onClick: createNote },
                      h(Icon, { name: 'plus', size: 13 }), t('newNote')),
                  ),
                  recent.length > 0
                    ? h('div', { className: 'nb-recent' },
                        h('div', { className: 'nb-recent-title' }, t('recent')),
                        ...recent.map((note) =>
                          h('button', {
                            key: note.id,
                            type: 'button',
                            className: 'nb-recent-row',
                            onClick: () => select({ kind: 'note', id: note.id }),
                          },
                            h('span', { className: 'nb-recent-name' }, note.title.trim() === '' ? t('untitled') : note.title.trim()),
                            h('span', { className: 'nb-recent-time' }, shortStamp(note.updatedAt)),
                          ),
                        ),
                      )
                    : null,
                )
              : h(NoteSurface, {
                  key: activeNote.id,
                  note: activeNote,
                  folders,
                  t,
                  readingFont,
                  onReadingFont: setReadingFont,
                  onSaved,
                  onError: setError,
                  onBusy: setBusy,
                  onRemove: removeNote,
                  saveNote,
                }),
            notice !== null
              ? h('div', { className: 'nb-status', 'data-notice': '', style: { padding: '0 28px 8px' } }, notice)
              : busy !== null
                ? h('div', { className: 'nb-status', style: { padding: '0 28px 8px' } }, busy)
                : null,
          ),
        ),
      )
    }

    /* ── plugin ─────────────────────────────────────────────────────────── */

    /** The sidebar row icon. */
    function LocalNotebookIcon({ size = 16 }) {
      return h(Icon, { name: 'book', size })
    }

    installStyles()

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-local_notebook: dictionaries')
        const t = ctx.locale.bind(NS)

        const offPanel = ctx.slots.inject('main', () =>
          ctx.slots.register(
            { name: 'main', key: PANEL_ID, locale: NS, inject: () => ({ t }) },
            () => h(LocalNotebookPanel, { t }),
          ),
        )
        const offRow = ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 6, label: () => t('nav'), locale: NS },
            (owner) => h(LocalNotebookIcon, { size: owner?.size ?? 16 }),
          ),
        )
        ctx.effect(
          () => () => {
            if (typeof offRow === 'function') offRow()
            if (typeof offPanel === 'function') offPanel()
          },
          'dsh-local_notebook: registrations',
        )
      },
    }
  },
})
