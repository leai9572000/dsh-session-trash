// dsh-session-trash — 客户端（浏览器端）。
//
// 打包格式（client-modules 协议）：经典脚本，通过 window.__ModuleLoader__.load({id, factory})
// 注册工厂；factory 拿到 require 并返回插件导出。id 必须等于包名。
// 本文件必须是自包含的单个脚本（没有打包步骤），所以样式层直接内联在下方。
// 只用 React.createElement，不引入任何外部资源，也不访问任何外部域名：
// 所有请求都是本机同源相对路径 /__dsh-session-trash/*。
//
// 界面位置：
//   - 设置 → 「会话与回收站」（settings.section）；
//   - 会话行「⋯」菜单里的「删除到回收站」「彻底删除」（contextMenus 官方接口）；
//   - 前者弹出的确认框挂在 shell.overlay（root 级浮层）。
// 视觉规范对齐内置设置页：卡片分组 + 官方 Button/Modal/Tooltip/StateDot，
// 颜色只取 --dsw-* 设计变量，跟随主题与明暗切换。
// 菜单项走 ctx.contextMenus / contextMenu.icon 官方插槽，不做 DOM 注入。

window.__ModuleLoader__.load({
  id: 'dsh-session-trash',
  factory: (require) => {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useState } = React
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')

    // 只引用 primitives 实际导出的成员；缺失时下方一律做了空值兜底，
    // 避免某个图标没导出就整块面板白屏。
    const Modal = primitives.Modal
    const Button = primitives.Button
    const Tooltip = primitives.Tooltip
    const StateDot = primitives.StateDot
    const IconTrashOutline16 = primitives.IconTrashOutline16
    const IconCheckOutline16 = primitives.IconCheckOutline16
    const IconWarningOutline16 = primitives.IconWarningOutline16
    const IconRefreshOutline14 = primitives.IconRefreshOutline14
    // 没有专门的"恢复"图标，用回退箭头语义的 IconRefreshOutline14 代替。
    const IconRestore = IconRefreshOutline14

    const NS = 'session-trash'
    const ROUTE = '/__dsh-session-trash'

    // --- 文案（中英双语，跟随 DSH 语言；服务不可用时按浏览器语言兜底）----------------

    const dict = {
      zh: {
        nav: '会话与回收站',
        title: '会话与回收站',
        intro: '删除的会话会先移到本机回收站，保留 {days} 天后自动彻底删除。全过程在本机完成，不联网。',
        trashRoot: '回收站位置',
        sweepInterval: '每 {hours} 小时自动巡检一次',
        refresh: '刷新',
        sweep: '清理过期条目',
        loading: '读取中…',
        error: '出错了：{error}',
        sessionsTitle: '会话',
        trashTitle: '回收站',
        countUnit: '{n} 个',
        deletableHint: '可删除 {n} 个',
        totalSize: '占用 {size}',
        trashEmptyTitle: '回收站是空的',
        trashEmptyBody: '删除的会话会出现在这里，保留期内随时可以恢复。',
        archivedTitle: '已归档的会话',
        archivedMeta: '归档只是隐藏，不删数据',
        archivedEmptyTitle: '没有已归档的会话',
        archivedEmptyBody: '在侧边栏会话行的「⋯」菜单里点「归档会话」的会话会出现在这里，可以放回来。',
        archivedNoData: '本机已无此会话的数据',
        unarchive: '恢复显示',
        doneUnarchived: '已恢复显示：{n}',
        sessionsEmptyTitle: '还没有会话',
        sessionsEmptyBody: '新建会话后会显示在这里。',
        labelCreated: '创建',
        labelUpdated: '最近更新',
        labelDeleted: '删除于',
        labelRemain: '剩余',
        untitled: '未命名会话',
        untitledTrash: '已删除的会话',
        flagRunning: '运行中',
        flagCurrent: '当前对话',
        flagOk: '可删除',
        flagBroken: '条目异常',
        blockedRunning: '会话正在运行，先停止再删除。',
        blockedCurrent: '当前对话，先切换到别的对话再删除。',
        delete: '删除到回收站',
        restore: '恢复',
        emptyTrash: '清空回收站',
        purge: '彻底删除',
        menuBlockedRunning: '运行中，先停止',
        menuBlockedCurrent: '当前对话，先切换',
        blockedHostRestart: '这个会话还在旧版 DSH 宿主的内存里，请重启 DSH 后再删除。',
        menuBlockedHostRestart: '需重启 DSH 后可删',
        menuActionFailed: '操作失败，请重试',
        confirmPurgeSessionDesc: '把这个会话从磁盘上永久删除，无法恢复，也不会进入回收站。',
        purgeSessionPartial: '已移入回收站，但彻底删除失败：{error}。可到设置 → 会话与回收站中重试。',
        days: '{n} 天',
        daysLeft: '{n} 天后删除',
        expiring: '即将过期',
        justNow: '刚刚',
        minutesAgo: '{n} 分钟前',
        hoursAgo: '{n} 小时前',
        daysAgo: '{n} 天前',
        confirmDeleteTitle: '删除会话',
        confirmDeleteDesc: '把 {n} 个会话移进本机回收站，{days} 天内都可以恢复；超过保留期会自动彻底删除。',
        confirmPurgeTitle: '彻底删除',
        confirmPurgeDesc: '把回收站里的 {n} 个条目从磁盘上永久删除，无法恢复。',
        ackDelete: '我确认把这些会话移入回收站',
        ackPurge: '我确认永久删除，且无法恢复',
        cancel: '取消',
        confirm: '确认',
        busy: '处理中…',
        resultOk: '完成',
        doneDeleted: '已移入回收站：{n} 个',
        doneRestored: '已恢复：{n} 个',
        donePurged: '已彻底删除：{n} 个',
        doneEmptied: '已清空回收站：删除了 {n} 个条目',
        confirmEmptyTitle: '清空回收站',
        confirmEmptyDesc: '把回收站里的 {n} 个条目（共 {size}）从磁盘上永久删除，无法恢复。',
        ackEmpty: '我确认清空回收站，且无法恢复',
        emptyAllLabel: '回收站全部内容',
        partial: '部分失败：',
        needReload: '恢复后如未立刻出现在列表，刷新页面即可。',
        renderFailedTitle: '面板渲染失败',
        renderFailedBody: '插件自身出错了，刷新页面可重试。',
      },
      en: {
        nav: 'Sessions & Trash',
        title: 'Sessions & trash',
        intro: 'Deleted sessions first move to a local trash folder and are kept for {days} days, then removed automatically. Everything happens on this machine — no network.',
        trashRoot: 'Trash location',
        sweepInterval: 'Auto-checked every {hours} h',
        refresh: 'Refresh',
        sweep: 'Purge expired',
        loading: 'Loading…',
        error: 'Failed: {error}',
        sessionsTitle: 'Sessions',
        trashTitle: 'Trash',
        countUnit: '{n}',
        deletableHint: '{n} deletable',
        totalSize: '{size}',
        trashEmptyTitle: 'Trash is empty',
        trashEmptyBody: 'Deleted sessions appear here and can be restored within the retention window.',
        archivedTitle: 'Archived sessions',
        archivedMeta: 'archiving hides, never deletes',
        archivedEmptyTitle: 'Nothing archived',
        archivedEmptyBody: 'Sessions archived from the sidebar row menu show up here and can be brought back.',
        archivedNoData: 'no local data left',
        unarchive: 'Show again',
        doneUnarchived: 'Shown again: {n}',
        sessionsEmptyTitle: 'No sessions yet',
        sessionsEmptyBody: 'Sessions show up here once they exist.',
        labelCreated: 'created',
        labelUpdated: 'last',
        labelDeleted: 'deleted',
        labelRemain: 'kept for',
        untitled: 'Untitled session',
        untitledTrash: 'Deleted session',
        flagRunning: 'running',
        flagCurrent: 'current',
        flagOk: 'deletable',
        flagBroken: 'broken entry',
        blockedRunning: 'The session is running — stop it before deleting.',
        blockedCurrent: 'This is the current conversation — switch to another conversation before deleting.',
        delete: 'Move to trash',
        restore: 'Restore',
        emptyTrash: 'Empty trash',
        purge: 'Delete forever',
        menuBlockedRunning: 'running — stop first',
        menuBlockedCurrent: 'current conversation — switch first',
        blockedHostRestart: 'This session is still held by the old DSH host process. Restart DSH before deleting it.',
        menuBlockedHostRestart: 'restart DSH to delete',
        menuActionFailed: 'Operation failed. Try again.',
        confirmPurgeSessionDesc: 'Permanently remove this session from disk. It cannot be undone and does not go to the trash.',
        purgeSessionPartial: 'Moved to trash, but permanent deletion failed: {error}. Retry from Settings → Sessions & Trash.',
        days: '{n} d',
        daysLeft: 'removed in {n} d',
        expiring: 'expiring soon',
        justNow: 'just now',
        minutesAgo: '{n} min ago',
        hoursAgo: '{n} h ago',
        daysAgo: '{n} d ago',
        confirmDeleteTitle: 'Delete session',
        confirmDeleteDesc: 'Move {n} session(s) to the local trash. They can be restored within {days} days; after that they are removed automatically.',
        confirmPurgeTitle: 'Delete forever',
        confirmPurgeDesc: 'Permanently remove {n} trash entr(ies) from disk. This cannot be undone.',
        ackDelete: 'I understand these sessions move to the trash',
        ackPurge: 'I understand this is permanent and cannot be undone',
        cancel: 'Cancel',
        confirm: 'Confirm',
        busy: 'Working…',
        resultOk: 'Done',
        doneDeleted: 'Moved to trash: {n}',
        doneRestored: 'Restored: {n}',
        donePurged: 'Permanently deleted: {n}',
        doneEmptied: 'Trash emptied: {n} entr(ies) removed',
        confirmEmptyTitle: 'Empty trash',
        confirmEmptyDesc: 'Permanently remove all {n} trash entr(ies) ({size}) from disk. This cannot be undone.',
        ackEmpty: 'I understand the whole trash is removed permanently',
        emptyAllLabel: 'Everything in the trash',
        partial: 'Some failed: ',
        needReload: 'If a restored session does not show up right away, refresh the page.',
        renderFailedTitle: 'Panel failed to render',
        renderFailedBody: 'The plugin hit an error. Refresh the page to retry.',
      },
    }

    function langFallback() {
      try {
        const tags = (navigator.languages || []).concat([navigator.language])
        for (const tag of tags) {
          const primary = String(tag || '').toLowerCase().split('-')[0]
          if (primary === 'zh') return 'zh'
          if (primary === 'en') return 'en'
        }
      } catch {
        /* navigator 不可用 */
      }
      return 'zh'
    }

    let localeService = null

    function t(key, params) {
      let text
      if (localeService && typeof localeService.translate === 'function') {
        const fromService = localeService.translate(NS, key)
        if (typeof fromService === 'string' && fromService !== key) text = fromService
      }
      if (text === undefined) {
        const table = dict[langFallback()] || dict.zh
        text = table[key] !== undefined ? table[key] : dict.zh[key] !== undefined ? dict.zh[key] : key
      }
      if (params) {
        for (const name of Object.keys(params)) {
          text = text.split(`{${name}}`).join(String(params[name]))
        }
      }
      return text
    }

    // --- 样式（只取 --dsw-* 设计变量；类名 st- 前缀避免冲突）-------------------------

    const STYLE_TAG_ID = 'dsh-session-trash/SessionTrash.css'

    const css = {
      section: 'st-section',
      heading: 'st-heading',
      intro: 'st-intro',
      introPath: 'st-introPath',
      notice: 'st-notice',
      noticeIcon: 'st-noticeIcon',
      error: 'st-error',
      group: 'st-group',
      groupHead: 'st-groupHead',
      groupTitle: 'st-groupTitle',
      groupCount: 'st-groupCount',
      groupMeta: 'st-groupMeta',
      groupBody: 'st-groupBody',
      groupActions: 'st-groupActions',
      danger: 'st-danger',
      list: 'st-list',
      card: 'st-card',
      cardMain: 'st-cardMain',
      cardTitle: 'st-cardTitle',
      cardSub: 'st-cardSub',
      cardMono: 'st-cardMono',
      cardSide: 'st-cardSide',
      cardTime: 'st-cardTime',
      cardTimeLabel: 'st-cardTimeLabel',
      cardActions: 'st-cardActions',
      chips: 'st-chips',
      chip: 'st-chip',
      chipRunning: 'st-chipRunning',
      chipOpen: 'st-chipOpen',
      remain: 'st-remain',
      remainExpired: 'st-remainExpired',
      empty: 'st-empty',
      emptyTitle: 'st-emptyTitle',
      emptyBody: 'st-emptyBody',
      ack: 'st-ack',
      ackBox: 'st-ackBox',
      ackText: 'st-ackText',
      confirmTarget: 'st-confirmTarget',
      confirmTargetTitle: 'st-confirmTargetTitle',
      confirmTargetMeta: 'st-confirmTargetMeta',
      confirmError: 'st-confirmError',
    }

    const STYLES = `
.${css.section} {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 760px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
}
.${css.heading} {
  margin: 0;
  font-size: 18px;
  line-height: 26px;
  font-weight: 600;
}
.${css.intro} {
  margin: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 13px;
  line-height: 21px;
}
.${css.introPath} {
  color: var(--dsw-alias-label-secondary);
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px;
  word-break: break-all;
}
.${css.notice} {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 12px;
  border: .5px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 19px;
}
.${css.noticeIcon} {
  flex: none;
  margin-top: 2px;
  color: var(--dsw-alias-state-success-primary);
}
.${css.error} {
  border-color: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-state-error-primary);
}
.${css.error} .${css.noticeIcon} {
  color: inherit;
}
.${css.group} {
  display: flex;
  flex-direction: column;
  border: .5px solid var(--dsw-alias-border-l3);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1, transparent);
  overflow: hidden;
}
.${css.groupHead} {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 8px 10px 8px 16px;
  border-bottom: .5px solid var(--dsw-alias-border-l3);
  background: var(--dsw-alias-bg-layer-2, transparent);
}
.${css.groupTitle} {
  margin: 0;
  font-size: 14px;
  line-height: 22px;
  font-weight: 600;
}
.${css.groupCount} {
  min-width: 22px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--dsw-alias-fill-l2, var(--dsw-alias-bg-layer-3, transparent));
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}
.${css.groupMeta} {
  margin-left: auto;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  white-space: nowrap;
}
.${css.groupActions} {
  display: flex;
  align-items: center;
  gap: 8px;
}
// 危险操作（清空回收站）：重复 .st-danger 类名以提高选择器特异性，
// 特异性 0-2-0 稳定压过 primitives 自身的单类名规则（0-1-0），
// 且不依赖我方的容器类，因此在分组头与 Modal 底部两处都生效。
.${css.danger}.${css.danger} {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
}
.${css.danger}.${css.danger}:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-danger, transparent);
}
.${css.groupBody} {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 6px;
  list-style: none;
}
.${css.list} {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.${css.card} {
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  min-height: 54px;
  padding: 8px 10px 8px 12px;
  border-radius: 8px;
  transition: background .12s var(--ds-ease-in-out, ease);
}
.${css.card}:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.${css.cardMain} {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}
.${css.cardTitle} {
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 20px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.${css.cardSub} {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 17px;
}
.${css.cardMono} {
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  color: var(--dsw-alias-label-quaternary, var(--dsw-alias-label-tertiary));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.${css.cardSide} {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  flex: none;
  min-width: 84px;
  text-align: right;
}
.${css.cardTime} {
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 18px;
  white-space: nowrap;
}
.${css.cardTimeLabel} {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11.5px;
  line-height: 16px;
  white-space: nowrap;
}
.${css.cardActions} {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.${css.chips} {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.${css.chip} {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border: .5px solid var(--dsw-alias-border-l3);
  border-radius: 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 18px;
  white-space: nowrap;
}
.${css.chipRunning} {
  border-color: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-state-business-primary);
}
.${css.chipOpen} {
  color: var(--dsw-alias-label-tertiary);
}
.${css.remain} {
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 18px;
  white-space: nowrap;
}
.${css.remainExpired} {
  color: var(--dsw-alias-state-warn-primary);
}
.${css.empty} {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 116px;
  padding: 22px 14px;
  color: var(--dsw-alias-label-tertiary);
  text-align: center;
}
.${css.emptyTitle} {
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
}
.${css.emptyBody} {
  font-size: 12px;
  line-height: 18px;
}
.${css.ack} {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: .5px solid var(--dsw-alias-border-l3);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent);
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 19px;
}
.${css.ackBox} {
  flex: none;
  margin-top: 2px;
  cursor: pointer;
  accent-color: var(--dsw-alias-brand-primary, var(--dsw-alias-state-error-primary));
}
.${css.ackText} {
  min-width: 0;
}
.${css.confirmTarget} {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}
.${css.confirmTargetTitle} {
  color: var(--dsw-alias-label-primary);
  font-size: 13.5px;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.${css.confirmTargetMeta} {
  color: var(--dsw-alias-label-tertiary);
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  line-height: 17px;
  overflow-wrap: anywhere;
}
.${css.confirmError} {
  color: var(--dsw-alias-state-error-primary);
  font-size: 12.5px;
  line-height: 19px;
  white-space: pre-wrap;
}
@media (prefers-reduced-motion: reduce) {
  .${css.card} { transition: none; }
}
`

    let stylesMounted = false

    /** 注入样式表（幂等），与内置插件的 data-plugin-css 约定一致。 */
    function mountStyles() {
      if (stylesMounted || typeof document === 'undefined') return
      if (document.querySelector(`style[data-plugin-css=${JSON.stringify(STYLE_TAG_ID)}]`)) {
        stylesMounted = true
        return
      }
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-session-trash'
      tag.dataset.pluginCss = STYLE_TAG_ID
      tag.textContent = STYLES
      document.head.appendChild(tag)
      stylesMounted = true
    }

    // --- 小工具 -------------------------------------------------------------------

    function fmtSize(bytes) {
      if (!bytes || bytes < 0) return '0 B'
      const units = ['B', 'KB', 'MB', 'GB']
      let value = bytes
      let index = 0
      while (value >= 1024 && index < units.length - 1) {
        value /= 1024
        index += 1
      }
      return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
    }

    function fmtAgo(ms) {
      if (!ms) return '—'
      const diff = Date.now() - ms
      if (diff < 60 * 1000) return t('justNow')
      if (diff < 3600 * 1000) return t('minutesAgo', { n: Math.floor(diff / 60000) })
      if (diff < 86400 * 1000) return t('hoursAgo', { n: Math.floor(diff / 3600000) })
      return t('daysAgo', { n: Math.floor(diff / 86400000) })
    }

    // 绝对时间（本地时区），用于"创建 / 最近更新 / 删除于"
    function fmtTime(ms) {
      if (!ms) return '—'
      const d = new Date(ms)
      const pad = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    }

    function remainDays(entry) {
      const until = entry.retainUntil || (entry.deletedAt || 0) + 15 * 86400000
      return Math.max(0, Math.round((until - Date.now()) / 86400000))
    }

    // element-style 简写，避免一行一个 React.createElement 的噪声。
    function el(tag, props, ...children) {
      return React.createElement(tag, props, ...children)
    }

    // --- 会话行菜单的确认框状态 ---------------------------------------------------
    //
    // contextMenus 的 run 回调在 React 之外，所以用一个很小的外部 store
    // 把「要确认哪个会话」交给挂在 shell.overlay 的 React 组件。不引入依赖。

    let hostSupportsLiveDelete = false
    let confirmRequest = null
    let confirmSeq = 0
    const confirmListeners = new Set()

    function setConfirmRequest(next) {
      confirmRequest = next
      for (const listener of [...confirmListeners]) {
        try {
          listener()
        } catch {
          /* 单个订阅者出错不影响其他 */
        }
      }
    }

    function subscribeConfirm(listener) {
      confirmListeners.add(listener)
      return () => {
        confirmListeners.delete(listener)
      }
    }

    // --- 与本机端点通信（只有相对路径）--------------------------------------------

    async function fetchState() {
      const response = await fetch(`${ROUTE}/state`, { headers: { accept: 'application/json' } })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
      hostSupportsLiveDelete = data.supportsLiveDelete === true
      return data
    }

    async function postAction(action, payload) {
      const response = await fetch(`${ROUTE}/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload || {}),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
      return data
    }

    // --- 卡片小组件 ---------------------------------------------------------------

    /** 状态徽标：运行中 / 当前对话。 */
    function Flags(props) {
      const { row } = props
      const chips = []
      if (row.running) {
        chips.push(el('span', { key: 'run', className: `${css.chip} ${css.chipRunning}` }, t('flagRunning')))
      }
      if (isCurrentSession(row.sessionId)) {
        chips.push(el('span', { key: 'current', className: `${css.chip} ${css.chipOpen}` }, t('flagCurrent')))
      }
      if (!chips.length) return null
      return el('div', { className: css.chips }, chips)
    }

    /** 回收站条目卡片。 */
    function TrashCard(props) {
      const { entry, busy, onRestore, onPurge } = props
      const days = remainDays(entry)
      const expiring = days <= 1
      const created = entry.createdAt ? `${t('labelCreated')} ${fmtTime(entry.createdAt)}` : null
      return el(
        'li',
        { className: css.card },
        el(
          'div',
          { className: css.cardMain },
          el('div', { className: css.cardTitle }, entry.title || t('untitledTrash')),
          el(
            'div',
            { className: css.cardSub },
            el('span', null, `${t('labelDeleted')} ${fmtAgo(entry.deletedAt)}`),
            entry.sessionId || entry.trashId
              ? el('span', { className: css.cardMono }, entry.sessionId || entry.trashId)
              : null,
            created ? el('span', { className: css.cardMono }, created) : null,
          ),
        ),
        el(
          'div',
          { className: css.cardSide },
          el(
            'span',
            { className: expiring ? `${css.remain} ${css.remainExpired}` : css.remain },
            t('daysLeft', { n: days }),
          ),
          expiring ? el('span', { className: css.cardTimeLabel }, t('expiring')) : null,
        ),
        el(
          'div',
          { className: css.cardActions },
          el(
            Button,
            {
              variant: 'outline',
              size: 'sm',
              disabled: busy,
              icon: IconRestore ? el(IconRestore, { size: 14 }) : undefined,
              onClick: () => onRestore(entry),
            },
            t('restore'),
          ),
          el(
            Button,
            {
              variant: 'outline',
              size: 'sm',
              disabled: busy,
              icon: IconTrashOutline16 ? el(IconTrashOutline16, { size: 14 }) : undefined,
              onClick: () => onPurge(entry),
            },
            t('purge'),
          ),
        ),
      )
    }

    /**
     * 这一行现在能不能删。
     *
     * - running 仍阻止；
     * - 主视图正在显示的会话（mainView 引用 > 0）阻止；
     * - 只是被 DSH「最近访问」留在宿主内存里的（宿主 state 里的 open，blockReason
     *   现在不会再是 open）不阻止：DSH 会把打开过的会话长期留在内存里，用
     *   sessions.get 当「打开中」会让用户一聊完就永远删不掉。
     */
    function sessionBlockReason(row) {
      if (row.blockReason === 'running' || row.running === true) return 'running'
      if (isCurrentSession(row.sessionId)) return 'current'
      if (row.blockReason === 'open') return hostSupportsLiveDelete ? null : 'open'
      return row.blockReason || null
    }

    /** 删除被阻止的原因文案；供按钮 tooltip 使用。 */
    function blockReasonLabel(reason) {
      if (reason === 'running') return t('blockedRunning')
      if (reason === 'current') return t('blockedCurrent')
      // 旧宿主进程（新客户端已刷页、宿主还没重启）还没有 allowLive 支持。
      if (reason === 'open') return t('blockedHostRestart')
      return null
    }

    /** 已归档会话卡片：标题 + 元信息 + 恢复显示按钮。只摘掉隐藏标记、不动任何数据，所以不做二次确认。 */
    function ArchivedCard(props) {
      const { entry, busy, onUnarchive } = props
      return el(
        'li',
        { className: css.card },
        el(
          'div',
          { className: css.cardMain },
          el('div', { className: css.cardTitle }, entry.title || t('untitled')),
          el(
            'div',
            { className: css.cardSub },
            el('span', { className: css.cardMono }, entry.sessionId),
            entry.workspaceTitle ? el('span', null, entry.workspaceTitle) : null,
            entry.exists ? null : el('span', { className: css.cardMono }, t('archivedNoData')),
          ),
        ),
        el(
          'div',
          { className: css.cardActions },
          el(
            Button,
            {
              variant: 'outline',
              size: 'sm',
              disabled: busy,
              icon: IconRestore ? el(IconRestore, { size: 14 }) : undefined,
              onClick: () => onUnarchive(entry),
            },
            t('unarchive'),
          ),
        ),
      )
    }

    /** 会话条目卡片：标题 + 元信息 + 状态徽标 + 删除按钮（被阻止时用 tooltip 说明原因）。 */
    function SessionCard(props) {
      const { row, busy, onDelete } = props
      const blockReason = sessionBlockReason(row)
      const blocked = blockReason !== null
      const reason = blockReasonLabel(blockReason) || t('blockedCurrent')
      const button = el(
        Button,
        {
          variant: 'outline',
          size: 'sm',
          disabled: busy || blocked,
          icon: IconTrashOutline16 ? el(IconTrashOutline16, { size: 14 }) : undefined,
          onClick: () => onDelete(row),
        },
        t('delete'),
      )
      return el(
        'li',
        { className: css.card },
        el(
          'div',
          { className: css.cardMain },
          el('div', { className: css.cardTitle }, row.title || t('untitled')),
          el(
            'div',
            { className: css.cardSub },
            el('span', { className: css.cardMono }, row.sessionId),
            row.workspaceTitle ? el('span', null, row.workspaceTitle) : null,
            el('span', null, `${t('labelUpdated')} ${fmtAgo(row.updatedAt || row.createdAt)}`),
            el('span', { className: css.cardMono }, `${t('labelCreated')} ${fmtTime(row.createdAt)}`),
          ),
        ),
        el(Flags, { row }),
        blocked
          ? el(Tooltip, { label: reason, side: 'left', delayMs: 300 }, el('span', { className: css.cardActions }, button))
          : el('div', { className: css.cardActions }, button),
      )
    }


    /** 分组外框：标题 + 计数 + 右上角操作。 */
    function Group(props) {
      const { title, count, meta, actions, children } = props
      return el(
        'section',
        { className: css.group },
        el(
          'header',
          { className: css.groupHead },
          el('h3', { className: css.groupTitle }, title),
          el('span', { className: css.groupCount }, String(count)),
          meta ? el('span', { className: css.groupMeta }, meta) : null,
          actions ? el('div', { className: css.groupActions }, actions) : null,
        ),
        children,
      )
    }

    function Empty(props) {
      return el(
        'div',
        { className: css.empty },
        el(IconTrashOutline16 ? IconTrashOutline16 : 'span', IconTrashOutline16 ? { size: 20 } : null),
        el('div', { className: css.emptyTitle }, props.title),
        props.body ? el('div', { className: css.emptyBody }, props.body) : null,
      )
    }

    // --- 会话行菜单的确认框 --------------------------------------------------------

    /** 挂在 shell.overlay 的宿主：只在菜单触发的确认请求存在时渲染。 */
    function ConfirmHost() {
      const [request, setRequest] = useState(confirmRequest)
      useEffect(() => {
        const sync = () => setRequest(confirmRequest)
        sync()
        return subscribeConfirm(sync)
      }, [])
      if (!request) return null
      return el(ConfirmSessionDialog, { key: request.id, request })
    }

    /** 取 /delete、/purge 这类批量端点的第一条结果；失败则抛出宿主给的错误文案。 */
    function firstOkResult(data) {
      const results = data && Array.isArray(data.results) ? data.results : []
      const first = results[0]
      if (!first) throw new Error(t('menuActionFailed'))
      if (first.ok === false) throw new Error(first.error || t('menuActionFailed'))
      return first
    }

    /**
     * 会话行菜单触发的二次确认。
     *
     * 「彻底删除」= 先走 /delete 进回收站（可回滚的同一套校验与记账清理），
     * 紧接着用返回的 trashId 调 /purge，把它从磁盘上永久删掉；没有另开新端点。
     * 对「已加载、非当前」的会话，/delete 会先 flush，移走目录后再从宿主
     * Session store 解绑（需要宿主端新版代码，改了宿主后要重启 DSH）。
     */
    function ConfirmSessionDialog(props) {
      const { request } = props
      const [acked, setAcked] = useState(false)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      // 若 /delete 成功而 /purge 失败，记下 trashId，下次确认直接重试清除。
      const [pendingTrashId, setPendingTrashId] = useState(null)
      const isDelete = request.kind === 'delete'

      const close = () => {
        if (!busy) setConfirmRequest(null)
      }

      const confirm = async () => {
        if (!acked || busy) return
        if (isCurrentSession(request.sessionId)) {
          setError(t('blockedCurrent'))
          return
        }
        setBusy(true)
        setError(null)
        let trashId = pendingTrashId
        try {
          if (isDelete || trashId === null) {
            const deleted = await postAction('delete', { sessionIds: [request.sessionId], allowLive: true })
            const moved = firstOkResult(deleted)
            if (!isDelete) {
              trashId = moved.trashId || null
              if (trashId === null) throw new Error(t('menuActionFailed'))
              setPendingTrashId(trashId)
            }
          }
          if (!isDelete) {
            const purged = await postAction('purge', { trashIds: [trashId] })
            firstOkResult(purged)
          }
          setConfirmRequest(null)
          if (contextMenuService) {
            contextMenuService.notify(t(isDelete ? 'doneDeleted' : 'donePurged', { n: 1 }), true)
          }
          await refreshSessionList()
        } catch (reason) {
          const message = reason && reason.message ? reason.message : String(reason)
          setError(trashId ? t('purgeSessionPartial', { error: message }) : message)
        } finally {
          setBusy(false)
        }
      }

      return el(
        Modal,
        {
          open: true,
          onClose: close,
          title: isDelete ? t('confirmDeleteTitle') : t('confirmPurgeTitle'),
          closeLabel: t('cancel'),
          description: isDelete
            ? t('confirmDeleteDesc', { n: 1, days: request.retentionDays || 15 })
            : t('confirmPurgeSessionDesc'),
          footer: [
            el(
              Button,
              { key: 'cancel', variant: 'outline', disabled: busy, onClick: close },
              t('cancel'),
            ),
            el(
              Button,
              {
                key: 'confirm',
                variant: 'primary',
                disabled: busy || !acked,
                onClick: () => void confirm(),
              },
              busy ? t('busy') : t('confirm'),
            ),
          ],
        },
        [
          el(
            'div',
            { key: 'target', className: css.confirmTarget },
            el('div', { className: css.confirmTargetTitle }, request.title),
            el('div', { className: css.confirmTargetMeta }, request.sessionId),
          ),
          el(
            'label',
            { key: 'ack', className: css.ack },
            el('input', {
              type: 'checkbox',
              className: css.ackBox,
              checked: acked,
              disabled: busy,
              onChange: (event) => setAcked(event.target.checked),
            }),
            el('span', { className: css.ackText }, isDelete ? t('ackDelete') : t('ackPurge')),
          ),
          error
            ? el('div', { key: 'error', className: css.confirmError, role: 'alert' }, t('error', { error }))
            : null,
        ],
      )
    }

    /** 会话行「⋯」菜单的数据贡献（contextMenus 官方接口）。 */
    function sessionMenuContribution() {
      return {
        id: 'session-trash.session',
        target: 'session',
        order: 700,
        observe: () => (localeService ? [localeService] : []),
        resolve: async (target, signal) => {
          let state
          try {
            state = await fetchState()
          } catch {
            return []
          }
          if (signal && signal.aborted) return []
          const rows = state && state.sessions && Array.isArray(state.sessions.items) ? state.sessions.items : []
          const row = rows.find((item) => item.sessionId === target.sessionId)
          if (!row) return []
          const reason = sessionBlockReason(row)
          const blocked = reason !== null
          const label = (base) => {
            if (reason === 'running') return `${base} — ${t('menuBlockedRunning')}`
            if (reason === 'current') return `${base} — ${t('menuBlockedCurrent')}`
            // 旧宿主进程还没重启：提示一下，而不是让点击后 409。
            if (reason === 'open') return `${base} — ${t('menuBlockedHostRestart')}`
            return base
          }
          const retentionDays = typeof state.retentionDays === 'number' ? state.retentionDays : 15
          const title = row.title || target.displayTitle || t('untitled')
          const openConfirm = (kind) => () => {
            setConfirmRequest({
              id: ++confirmSeq,
              kind,
              sessionId: target.sessionId,
              title,
              retentionDays,
            })
          }
          return [
            {
              id: 'sessionTrashDelete',
              label: label(t('delete')),
              icon: { key: 'session-trash.delete' },
              disabled: blocked,
              afterContent: true,
              separatorBefore: true,
              run: openConfirm('delete'),
            },
            {
              id: 'sessionTrashPurge',
              label: label(t('purge')),
              icon: { key: 'session-trash.purge' },
              disabled: blocked,
              danger: true,
              afterContent: true,
              run: openConfirm('purge'),
            },
          ]
        },
      }
    }

    // --- 设置页面板 ----------------------------------------------------------------

    /**
     * 错误边界：插件渲染或运行时抛错时兜底。
     *
     * 为什么需要：本插件注册在 `settings.section` 插槽。React 中一个组件抛错会卸载
     * 整棵父树——设置面板会整个白掉，而且必须刷新页面才能恢复。包一层 boundary 后，
     * 插件自身出错只显示一行可重试的提示，设置面板其余部分不受影响。
     */
    class TrashBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }

      static getDerivedStateFromError() {
        return { failed: true }
      }

      componentDidCatch(error) {
        try {
          console.error('[dsh-session-trash] 渲染失败，已降级显示：', error)
        } catch {
          /* console 不可用 */
        }
      }

      render() {
        if (this.state.failed) {
          return el(
            'div',
            { className: css.empty, role: 'alert' },
            el('div', { className: css.emptyTitle }, t('renderFailedTitle')),
            el('div', { className: css.emptyBody }, t('renderFailedBody')),
          )
        }
        return this.props.children
      }
    }

    /** 注册到 settings.section 的组件：面板外面裹一层错误边界。 */
    function SectionWithBoundary() {
      return el(TrashBoundary, null, el(SessionTrashSection, null))
    }

    function SessionTrashSection() {
      const [state, setState] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState(null)
      const [pending, setPending] = useState(null) // { kind: 'delete' | 'purge', ids: [], label: '', meta: '' }
      const [acked, setAcked] = useState(false)

      useEffect(() => {
        mountStyles()
      }, [])

      const load = useCallback(async () => {
        try {
          setError(null)
          setState(await fetchState())
        } catch (reason) {
          setError(reason && reason.message ? reason.message : String(reason))
        }
      }, [])

      useEffect(() => {
        void load()
      }, [load])

      const refreshSessions = useCallback(() => refreshSessionList(), [])

      const run = useCallback(
        async (action, payload, onDone) => {
          setBusy(true)
          setNotice(null)
          try {
            const data = await postAction(action, payload)
            const results = Array.isArray(data.results) ? data.results : []
            const failed = results.filter((item) => item.ok === false)
            if (failed.length > 0) {
              setNotice({ tone: 'error', text: `${t('partial')}${failed.map((item) => item.error).join('; ')}` })
            } else if (onDone) {
              setNotice({ tone: 'ok', text: onDone(results.filter((item) => item.ok !== false).length) })
            }
            await load()
            await refreshSessions()
          } catch (reason) {
            setError(reason && reason.message ? reason.message : String(reason))
          } finally {
            setBusy(false)
            setPending(null)
            setAcked(false)
          }
        },
        [load, refreshSessions],
      )

      const sessions = (state && state.sessions && state.sessions.items) || []
      const trash = (state && state.trash && state.trash.items) || []
      const rows = useMemo(() => sessions.slice(0, 200), [sessions])
      // 宿主现在只按 running 标 deletable；当前主视图的会话由这里再剔除。
      const deletableCount = sessions.reduce((count, row) => count + (sessionBlockReason(row) === null ? 1 : 0), 0)
      // 回收站的计数与体积以服务端返回的汇总为准（本地 items 可能被截断）。
      const trashCount = (state && state.trash && state.trash.count) || 0
      const trashBytes = (state && state.trash && state.trash.bytes) || 0
      // 已归档的会话：官方只把它从侧边栏藏起来，数据仍在本机（exists 由服务端确认）。
      const archived = (state && state.archived && state.archived.items) || []
      const archivedCount = (state && state.archived && state.archived.count) || 0

      const onDelete = useCallback((row) => {
        setAcked(false)
        setPending({
          kind: 'delete',
          ids: [row.sessionId],
          label: row.title || row.sessionId,
          meta: row.sessionId,
        })
      }, [])

      const onPurge = useCallback((entry) => {
        setAcked(false)
        setPending({
          kind: 'purge',
          ids: [entry.trashId],
          label: entry.title || entry.sessionId || entry.trashId,
          meta: entry.sessionId || entry.trashId,
        })
      }, [])

      // 清空回收站：不带 id，让服务端按当下磁盘内容处理（见 index.js emptyTrash）。
      const onEmpty = useCallback(() => {
        setAcked(false)
        setPending({
          kind: 'empty',
          ids: [],
          label: t('emptyAllLabel'),
          meta: `${t('countUnit', { n: trashCount })} · ${fmtSize(trashBytes)}`,
        })
      }, [trashCount, trashBytes, t])

      const confirm = useCallback(() => {
        if (!pending || !acked) return
        if (pending.kind === 'delete') {
          void run('delete', { sessionIds: pending.ids, allowLive: true }, (n) => t('doneDeleted', { n }))
        } else if (pending.kind === 'empty') {
          // 不传 id：服务端重新读目录，清空此刻磁盘上的全部条目。
          void run('empty', {}, (n) => t('doneEmptied', { n }))
        } else {
          void run('purge', { trashIds: pending.ids }, (n) => t('donePurged', { n }))
        }
      }, [pending, acked, run])

      const retentionDays = (state && state.retentionDays) || 15
      const sweepHours = (state && state.sweepIntervalHours) || 6

      const header = el(
        'div',
        null,
        el('h2', { className: css.heading }, t('title')),
        el(
          'p',
          { className: css.intro },
          t('intro', { days: retentionDays }),
          ' ',
          el('span', { className: css.introPath }, (state && state.trashRoot) || '~/.dsh/session-trash'),
        ),
      )

      const banner = []
      if (notice) {
        banner.push(
          el(
            'div',
            { key: 'notice', className: css.notice, role: 'status' },
            notice.tone === 'error'
              ? el(IconWarningOutline16 || 'span', { size: 14, className: css.noticeIcon })
              : el(IconCheckOutline16 || 'span', { size: 14, className: css.noticeIcon }),
            el('span', null, notice.text),
          ),
        )
      }
      if (error) {
        banner.push(
          el(
            'div',
            { key: 'error', className: `${css.notice} ${css.error}`, role: 'alert' },
            el(IconWarningOutline16 || 'span', { size: 14, className: css.noticeIcon }),
            el('span', null, t('error', { error })),
          ),
        )
      }

      const trashGroup = el(
        Group,
        {
          key: 'trash',
          title: t('trashTitle'),
          count: (state && state.trash && state.trash.count) || 0,
          meta: state ? `${fmtSize(state.trash.bytes)} · ${t('sweepInterval', { hours: sweepHours })}` : null,
          actions: [
            el(
              Button,
              {
                key: 'sweep',
                variant: 'outline',
                size: 'sm',
                disabled: busy || trash.length === 0,
                icon: IconRefreshOutline14 ? el(IconRefreshOutline14, { size: 14 }) : undefined,
                onClick: () => void run('sweep', {}, null),
              },
              t('sweep'),
            ),
            el(
              Button,
              {
                key: 'empty',
                variant: 'outline',
                size: 'sm',
                className: css.danger,
                disabled: busy || trashCount === 0,
                icon: IconTrashOutline16 ? el(IconTrashOutline16, { size: 14 }) : undefined,
                onClick: onEmpty,
              },
              t('emptyTrash'),
            ),
          ],
        },
        trash.length === 0
          ? el(Empty, { key: 'empty', title: t('trashEmptyTitle'), body: t('trashEmptyBody') })
          : el(
              'ul',
              { className: css.groupBody },
              trash.map((entry) =>
                el(TrashCard, {
                  key: entry.trashId,
                  entry,
                  busy,
                  onRestore: (item) =>
                    void run('restore', { trashIds: [item.trashId] }, (n) => t('doneRestored', { n })),
                  onPurge,
                }),
              ),
            ),
      )

      const archivedGroup = el(
        Group,
        {
          key: 'archived',
          title: t('archivedTitle'),
          count: archivedCount,
          meta: t('archivedMeta'),
        },
        archived.length === 0
          ? el(Empty, { key: 'empty', title: t('archivedEmptyTitle'), body: t('archivedEmptyBody') })
          : el(
              'ul',
              { className: css.groupBody },
              archived.map((entry) =>
                el(ArchivedCard, {
                  key: entry.sessionId,
                  entry,
                  busy,
                  onUnarchive: (item) =>
                    void run('unarchive', { sessionIds: [item.sessionId] }, (n) => t('doneUnarchived', { n })),
                }),
              ),
            ),
      )

      const sessionsGroup = el(
        Group,
        {
          key: 'sessions',
          title: t('sessionsTitle'),
          count: state ? state.sessions.total : 0,
          meta: state ? t('deletableHint', { n: deletableCount }) : null,
          actions: [
            el(
              Button,
              {
                key: 'refresh',
                variant: 'outline',
                size: 'sm',
                disabled: busy,
                onClick: () => void load(),
              },
              t('refresh'),
            ),
          ],
        },
        !state
          ? el('div', { className: css.empty }, el(StateDot ? StateDot : 'span', StateDot ? { state: 'ongoing' } : null), el('div', { className: css.emptyTitle }, t('loading')))
          : rows.length === 0
            ? el(Empty, { title: t('sessionsEmptyTitle'), body: t('sessionsEmptyBody') })
            : el(
                'ul',
                { className: css.groupBody },
                rows.map((row) => el(SessionCard, { key: row.sessionId, row, busy, onDelete })),
              ),
      )

      const modal = pending
        ? el(
            Modal,
            {
              open: true,
              onClose: () => {
                setPending(null)
                setAcked(false)
              },
              title:
                pending.kind === 'delete'
                  ? t('confirmDeleteTitle')
                  : pending.kind === 'empty'
                    ? t('confirmEmptyTitle')
                    : t('confirmPurgeTitle'),
              closeLabel: t('cancel'),
              description:
                pending.kind === 'delete'
                  ? t('confirmDeleteDesc', { n: pending.ids.length, days: retentionDays })
                  : pending.kind === 'empty'
                    ? t('confirmEmptyDesc', { n: trashCount, size: fmtSize(trashBytes) })
                    : t('confirmPurgeDesc', { n: pending.ids.length }),
              footer: [
                el(
                  Button,
                  {
                    key: 'cancel',
                    variant: 'outline',
                    disabled: busy,
                    onClick: () => {
                      setPending(null)
                      setAcked(false)
                    },
                  },
                  t('cancel'),
                ),
                el(
                  Button,
                  {
                    key: 'confirm',
                    // 清空是破坏性操作：改用官方 outline 变体 + 红色描边类名区分。
                    // 只调整传给 primitives 的参数，不覆写它自身的样式实现。
                    variant: pending.kind === 'empty' ? 'outline' : 'primary',
                    className: pending.kind === 'empty' ? css.danger : undefined,
                    disabled: busy || !acked,
                    onClick: confirm,
                  },
                  busy ? t('busy') : t('confirm'),
                ),
              ],
            },
            [
              el(
                'div',
                { key: 'target', className: css.confirmTarget },
                el('div', { className: css.confirmTargetTitle }, pending.label),
                pending.meta ? el('div', { className: css.confirmTargetMeta }, pending.meta) : null,
              ),
              el(
                'label',
                { key: 'ack', className: css.ack },
                el('input', {
                  type: 'checkbox',
                  className: css.ackBox,
                  checked: acked,
                  disabled: busy,
                  onChange: (event) => setAcked(event.target.checked),
                }),
                el(
                  'span',
                  { className: css.ackText },
                  pending.kind === 'delete'
                    ? t('ackDelete')
                    : pending.kind === 'empty'
                      ? t('ackEmpty')
                      : t('ackPurge'),
                ),
              ),
            ],
          )
        : null

      return el(
        'div',
        { className: css.section },
        header,
        banner,
        archivedGroup,
        trashGroup,
        sessionsGroup,
        el('div', { className: css.intro }, t('needReload')),
        modal,
      )
    }

    // --- 插件入口 ------------------------------------------------------------------

    let rootSessions = null
    let contextMenuService = null

    /** 删除成功后让侧边栏会话列表重新拉一次宿主数据。 */
    async function refreshSessionList() {
      try {
        const sessions = rootSessions
        if (sessions && typeof sessions.refresh === 'function') await sessions.refresh()
      } catch {
        /* 尽力而为 */
      }
    }

    /**
     * 这个会话是不是当前主视图正在显示的对话？
     *
     * 不能用宿主 sessions.get() 判断——DSH 的「最近访问」会把打开过的会话一直
     * 留在宿主内存里（引用计数来源是 mainView 之外的 recentViews）。官方会话
     * 列表状态里的 retainedBy.mainView 才是真正的当前主视图。
     */
    function isCurrentSession(sessionId) {
      try {
        const list = rootSessions && rootSessions.list
        const snapshot = list && typeof list.getSnapshot === 'function' ? list.getSnapshot() : null
        const row = snapshot && snapshot.byId ? snapshot.byId[sessionId] : null
        const retained = row && row.retainedBy
        return !!(retained && (retained.mainView || 0) > 0)
      } catch {
        return false
      }
    }

    function apply(ctx) {
      // 只声明必需要的 slots；其余服务用 ctx.get / ctx.inject 惰性获取，
      // 这样即使某个服务缺失也不会让整个 web 启动检查失败。
      mountStyles()
      rootSessions = ctx.get('sessions')
      if (!rootSessions) {
        ctx.inject(['sessions'], (sub) => {
          rootSessions = sub.sessions
        })
      }

      const locale = ctx.get('locale')
      if (locale) {
        localeService = locale
        try {
          ctx.effect(() => locale.register(NS, { zh: dict.zh, en: dict.en }), 'session-trash: 文案')
        } catch {
          /* 命名空间已注册：沿用既有文案 */
        }
      }
      if (!localeService) {
        ctx.inject(['locale'], (sub) => {
          localeService = sub.locale
          try {
            sub.effect(() => sub.locale.register(NS, { zh: dict.zh, en: dict.en }), 'session-trash: 文案')
          } catch {
            /* ignore */
          }
        })
      }

      // 会话行「⋯」菜单：走官方 contextMenus 数据接口，不做 DOM 注入。
      const contextMenus = ctx.get('contextMenus')
      if (contextMenus) {
        contextMenuService = contextMenus
        ctx.effect(() => contextMenus.register(sessionMenuContribution()), 'session-trash: 会话行菜单')
      } else {
        ctx.inject(['contextMenus'], (sub) => {
          const menus = sub && sub.contextMenus
          if (!menus) return
          contextMenuService = menus
          if (typeof sub.effect === 'function') {
            sub.effect(() => menus.register(sessionMenuContribution()), 'session-trash: 会话行菜单')
          } else {
            menus.register(sessionMenuContribution())
          }
        })
      }

      ctx.slots.inject('contextMenu.icon', () =>
        ctx.slots.register(
          { name: 'contextMenu.icon', key: 'session-trash.delete' },
          function SessionTrashDeleteIcon() {
            return IconTrashOutline16 ? el(IconTrashOutline16, { size: 14 }) : null
          },
        ),
      )
      ctx.slots.inject('contextMenu.icon', () =>
        ctx.slots.register(
          { name: 'contextMenu.icon', key: 'session-trash.purge' },
          function SessionTrashPurgeIcon() {
            return IconWarningOutline16 ? el(IconWarningOutline16, { size: 14 }) : null
          },
        ),
      )

      // 菜单触发的确认框挂在 root 级浮层上，设置页不渲染时也能弹。
      ctx.slots.inject('shell.overlay', () => {
        const dispose = ctx.slots.register(
          { name: 'shell.overlay', id: 'session-trash.confirm' },
          ConfirmHost,
        )
        return dispose
      })

      ctx.slots.inject('settings.section', () => {
        const dispose = ctx.slots.register(
          {
            name: 'settings.section',
            id: 'session-trash',
            order: 26,
            label: () => t('nav'),
            locale: NS,
          },
          SectionWithBoundary,
        )
        return dispose
      })
    }

    return { apply, inject: ['slots'] }
  },
})
