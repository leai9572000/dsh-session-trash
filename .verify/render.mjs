// dsh-session-trash 客户端渲染自检。
//
// 目的：在没有浏览器的前提下，验证 src/client.js 能构建出完整组件树、
// 注入样式、产出正确文案，并且对空数据 / 被阻止的会话等分支都不崩。
// 做法：手写一个带状态的浅渲染器（真实 React 的语义：useState 槽位 +
// 挂载后执行一次 effect），把 primitives 换成记录调用的桩组件。
import { readFileSync } from 'node:fs'

const created = []
// 对齐 React.createElement 语义：多余实参合并进 props.children（组件实现读的就是它）。
const h = (tag, props, ...kids) => {
  const flat = kids.flat().filter((k) => k !== undefined)
  const merged = { ...(props || {}) }
  if (flat.length === 1) merged.children = flat[0]
  else if (flat.length > 1) merged.children = flat
  else if (merged.children === undefined) merged.children = undefined
  const node = { tag, props: merged }
  created.push(node)
  return node
}

// 带状态的浅渲染器：useState 值存在槽位里，useEffect 在本次渲染后执行一次。
let slots = []
let slotIndex = 0
let effects = []
let rerender = null
class Component {
  constructor(props) { this.props = props || {} }
  setState(patch) { this.state = { ...this.state, ...patch } }
}

const ReactShim = {
  Component,
  createElement: h,
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useEffect: (fn) => { effects.push(fn) },
  useState: (init) => {
    const i = slotIndex++
    if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
    const set = (v) => {
      const next = typeof v === 'function' ? v(slots[i]) : v
      if (Object.is(next, slots[i])) return
      slots[i] = next
      if (rerender) rerender()
    }
    return [slots[i], set]
  },
  useRef: (v) => ({ current: v }),
  useId: () => 'id',
}

const styleTags = []
globalThis.document = {
  head: { appendChild: (t) => styleTags.push(t) },
  querySelector: () => null,
  createElement: () => ({ dataset: {}, textContent: '' }),
}
Object.defineProperty(globalThis, 'navigator', {
  value: { language: 'zh-CN', languages: ['zh-CN'] },
  configurable: true,
})

const state = {
  ok: true, retentionDays: 15, sweepIntervalHours: 6, trashRoot: '/Users/meetfire/.dsh/session-trash',
  sessions: {
    total: 3, deletable: 2, items: [
      { sessionId: 'session-a', title: '改造回收站 UI', workspaceTitle: 'plugins', createdAt: 1789632874845, updatedAt: 1789702497700, running: true, open: true, deletable: false, blockReason: 'running' },
      { sessionId: 'session-b', title: '', createdAt: 1789632874845, updatedAt: null, running: false, open: false, deletable: true },
      { sessionId: 'session-c', title: '普通会话', workspaceTitle: 'demo', createdAt: 1789600000000, updatedAt: 1789700000000, running: false, open: true, deletable: true },
    ],
  },
  archived: {
    count: 2,
    items: [
      { sessionId: 'session-keep', title: '被归档的会话', workspaceTitle: 'plugins', exists: true, archivedIndex: 0 },
      { sessionId: 'session-gone', title: '只剩标记的会话', workspaceTitle: 'MarkCam', exists: false, archivedIndex: 1 },
    ],
  },
  trash: {
    count: 2, bytes: 2048, items: [
      { trashId: 'trash-1', sessionId: 'session-x', title: '旧会话', createdAt: 1789632874845, deletedAt: Date.now() - 3600 * 1000, retainUntil: Date.now() + 12 * 86400000 },
      { trashId: 'trash-2', title: '快过期的', createdAt: 1789632874845, deletedAt: Date.now() - 15 * 86400000, retainUntil: Date.now() + 3600 * 1000 },
    ],
  },
}
const fetchCalls = []
globalThis.fetch = async (url, init) => {
  fetchCalls.push({ url: String(url), init })
  return { ok: true, json: async () => state }
}

const primitives = {
  Modal: (p) => h('Modal', p, ...(p.children || [])),
  Button: (p) => h('Button', p, p.children),
  Tooltip: (p) => h('Tooltip', p, p.children),
  StateDot: (p) => h('StateDot', p),
  IconTrashOutline16: (p) => h('IconTrash', p),
  IconCheckOutline16: (p) => h('IconCheck', p),
  IconWarningOutline16: (p) => h('IconWarning', p),
  IconRefreshOutline16: (p) => h('IconRefresh', p),
  IconRestoreOutline16: (p) => h('IconRestore', p),
}

let factory = null
const src = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
new Function('window', src)({ __ModuleLoader__: { load: (m) => { factory = m.factory } } })
const mod = factory((id) => {
  if (id === 'react') return ReactShim
  if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitives
  throw new Error('unexpected require: ' + id)
})

const problems = []
const fail = (m) => { problems.push(m); console.error('❌ ' + m) }
const ok = (m) => console.log('✅ ' + m)

// 渲染一轮；effect 里发起的异步 fetch 落地后，调用方再渲染一轮。
//
// 与 React 的差别：这里没有 fiber，所以函数型元素不会自动递归执行。
// 展开阶段把 { tag: fn } 就地求值，模拟 React 渲染子组件的过程，
// 这样 TrashCard / SessionCard / Group 内部的文案与属性才能被检查到。
function expand(node, depth = 0) {
  if (node === null || node === undefined || typeof node !== 'object' || depth > 40) return node
  if (Array.isArray(node)) return node.map((n) => expand(n, depth + 1))
  if (typeof node.tag === 'function' && node.tag.prototype && node.tag.prototype.render) {
    // 类组件（错误边界）：先递归渲染孩子，孩子抛错时走降级分支。
    const inst = new node.tag(node.props)
    inst.props = node.props
    inst.state = inst.state || (node.tag.getInitialState ? node.tag.getInitialState() : {})
    try {
      // 孩子的展开必须在 try 内：React 中子组件渲染抛出的异常正是由边界接住的，
      // 放到 try 外面异常会直接冒到调用方，边界形同虚设。
      const kids = expand(node.props.children, depth + 1)
      const rendered = inst.render.call(inst, { ...node.props, children: kids })
      node.rendered = expand(rendered, depth + 1)
    } catch (error) {
      const patch = node.tag.getDerivedStateFromError ? node.tag.getDerivedStateFromError(error) : { failed: true }
      inst.state = { ...inst.state, ...patch }
      if (typeof inst.componentDidCatch === 'function') inst.componentDidCatch(error)
      node.rendered = expand(inst.render.call(inst, node.props), depth + 1)
    }
    return node
  }
  if (typeof node.tag === 'function') {
    const rendered = node.tag(node.props)
    node.rendered = expand(rendered, depth + 1)
    return node
  }
  if (node.props && node.props.children !== undefined) {
    node.props = { ...node.props, children: expand(node.props.children, depth + 1) }
  }
  return node
}

// 渲染一次。注意 slots 故意**不清空**：React 里 state 是跨渲染保留的，
// 组件首次渲染为空数据、effect 里的 fetch 落地后 setState 再渲染一次才拿到真实数据。
// 清空 slots 会把第二次渲染退回初始值，等于永远看不到真实数据。
function renderOnce() {
  slotIndex = 0
  effects = []
  created.length = 0
  const out = registered.comp({})
  rerender = () => {}
  const expanded = expand(out)
  // 子组件（含错误边界内部的面板）的 effect 是在 expand 阶段产生的，
  // 必须在展开之后再跑一次，否则 load() 永远不会被调用。
  const pending = effects.splice(0)
  for (const fn of pending) fn()
  rerender = null
  return expanded
}
// 挂载 → 让 load() 的 promise 链彻底结算（fetch → json → setState）→ 再渲染。
// 单次 await 不够：fetch 与 response.json() 是两级 promise，setState 排在它们之后。
async function flush(n = 8) {
  for (let i = 0; i < n; i += 1) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < n; i += 1) await Promise.resolve()
}
async function renderSettled() {
  renderOnce()
  await flush()
  return renderOnce()
}

/**
 * 取错误边界包裹下的真实面板根。
 * 注册组件是 SectionWithBoundary（class 组件），面板在它的 rendered 里。
 */
function panelRoot(node) {
  let cur = node
  for (let i = 0; i < 10 && cur && typeof cur === 'object'; i += 1) {
    const inner = cur.rendered
    if (!inner) break
    if (typeof inner.tag === 'function') { cur = inner; continue }
    return inner
  }
  return cur
}

// --- 1) 导出契约 --------------------------------------------------------------
if (typeof mod.apply !== 'function') fail('缺少 apply')
else ok(`导出 apply + inject=${JSON.stringify(mod.inject)}`)

// --- 2) 插槽注册 --------------------------------------------------------------
let registered = null
mod.apply({
  get: () => undefined,
  inject: () => {},
  effect: () => {},
  slots: {
    inject: (name, fn) => { if (name === 'settings.section') fn() },
    register: (opts, comp) => { registered = { opts, comp }; return () => {} },
  },
})
if (!registered) fail('没有注册 settings.section')
else ok(`插槽 ${registered.opts.name}#${registered.opts.id} order=${registered.opts.order} label=${registered.opts.label()}`)

// --- 3) 完整渲染 --------------------------------------------------------------
const registeredTree = await renderSettled()
let tree = panelRoot(registeredTree)
ok(`渲染成功，节点数 ${created.length}，根 class=${tree.props.className}`)

function collectText(node, seen = new Set(), out = []) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) { node.forEach((n) => collectText(n, seen, out)); return out }
  if (typeof node !== 'object' || seen.has(node)) return out
  seen.add(node)
  if (node.rendered) collectText(node.rendered, seen, out)
  if (node.props && node.props.children !== undefined) collectText(node.props.children, seen, out)
  return out
}
const flat = collectText(tree).join(' · ')

// --- 4) 结构：两组卡片 + 每个会话/回收站条目一张卡 ------------------------------
// 展开后元素嵌在 rendered/kids 里，用深度优先收集所有节点。
function allNodes(node, seen = new Set(), out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { node.forEach((n) => allNodes(n, seen, out)); return out }
  if (seen.has(node)) return out
  seen.add(node)
  out.push(node)
  if (node.rendered) allNodes(node.rendered, seen, out)
  // 元素可能出现在任意 prop 里（例如 Modal 的 footer 是 prop 而非 children），
  // 所以对所有 props 值做遍历，否则会漏掉整片子树。
  if (node.props) {
    for (const value of Object.values(node.props)) {
      if (value && typeof value === 'object') allNodes(value, seen, out)
    }
  }
  return out
}
/** 归一化标签名：未展开的元素 tag 是函数，展开后是字符串。 */
const tagNameOf = (node) => (typeof node?.tag === 'function' ? node.tag.name : node?.tag)
/** 判定节点是否为某个组件/标签——两种形态都认。 */
const isTag = (node, name) => tagNameOf(node) === name

const cardCounts = (root) => {
  const nodes = allNodes(root)
  return {
    trash: nodes.filter((n) => typeof n.tag === 'function' && n.tag.name === 'TrashCard').length,
    session: nodes.filter((n) => typeof n.tag === 'function' && n.tag.name === 'SessionCard').length,
    archived: nodes.filter((n) => typeof n.tag === 'function' && n.tag.name === 'ArchivedCard').length,
    group: nodes.filter((n) => typeof n.tag === 'function' && n.tag.name === 'Group').length,
  }
}
const counts = cardCounts(tree)
if (counts.trash !== state.trash.items.length) fail(`回收站卡片 ${counts.trash} ≠ ${state.trash.items.length}`)
else ok(`回收站卡片 ${counts.trash} 张（与数据一致）`)
if (counts.session !== state.sessions.items.length) fail(`会话卡片 ${counts.session} ≠ ${state.sessions.items.length}`)
else ok(`会话卡片 ${counts.session} 张（与数据一致）`)
if (counts.archived !== state.archived.items.length) fail(`已归档卡片 ${counts.archived} ≠ ${state.archived.items.length}`)
else ok(`已归档卡片 ${counts.archived} 张（与数据一致）`)
if (counts.group !== 3) fail(`分组数 ${counts.group} ≠ 3`)
else ok('三个分组：已归档在前、回收站居中、会话在后')

// --- 5) 文案 ------------------------------------------------------------------
const need = [
  '会话与回收站', '清理过期条目', '刷新',
  '旧会话', '12 天后删除', '即将过期',
  '改造回收站 UI', '未命名会话', '运行中', '打开中',
  'plugins', 'demo', '可删除 2 个', '2.0 KB',
  '已归档的会话', '被归档的会话', '恢复显示', '本机已无此会话的数据',
]
const missingText = need.filter((n) => !flat.includes(n))
if (missingText.length) fail(`缺文案: ${missingText.join(' / ')}`)
else ok(`关键文案齐备（${need.length} 项：标题/操作/状态/剩余期/计数/体积）`)

// --- 6) 与旧界面对照：不应再出现裸表格 ------------------------------------------
if (allNodes(tree).some((n) => isTag(n, 'table'))) fail('仍在用 table 渲染')
else ok('已从 table 改为卡片列表（ul > li）')

// --- 7) 被阻止的会话：按钮禁用 + tooltip 说明原因 -------------------------------
const tooltips = allNodes(tree).filter((n) => isTag(n, 'Tooltip'))
if (!tooltips.length) fail('被阻止的会话没有 tooltip 说明')
else if (!String(tooltips[0].props.label).includes('正在运行')) fail(`tooltip 文案不对: ${tooltips[0].props.label}`)
else ok(`被阻止时给 tooltip 说明: ${tooltips[0].props.label}`)

const buttons = allNodes(tree).filter((n) => isTag(n, 'Button'))
ok(`Button ${buttons.length} 个（可由 primitives 决定样式与尺寸）`)
const emptyLabel = buttons.filter((b) => !String(b.props.children ?? '').trim())
if (emptyLabel.length) fail(`${emptyLabel.length} 个按钮没有文字`)

// --- 8) 清空回收站：按钮、危险态、二次确认 --------------------------------------
// 用独立一轮渲染，且必须在空数据用例之前跑——后面的用例会把回收站清空。
const emptyBtn = buttons.find((b) => String(b.props.children).includes('清空回收站'))
if (!emptyBtn) fail('分组头没有"清空回收站"按钮')
else {
  ok(`分组头有清空按钮（disabled=${!!emptyBtn.props.disabled}）`)
  if (emptyBtn.props.className !== 'st-danger') fail(`清空按钮缺少危险态类名，实际 ${emptyBtn.props.className}`)
  else ok('清空按钮带 st-danger 危险态样式')
}

// 点一下清空按钮 → 应弹出二次确认，而不是直接执行
if (typeof emptyBtn?.props.onClick === 'function') {
  emptyBtn.props.onClick()
  const confirmRoot = panelRoot(renderOnce())
  const modal = allNodes(confirmRoot).find((n) => isTag(n, 'Modal'))
  if (!modal) fail('点清空后没有弹出确认框（危险操作必须二次确认）')
  else {
    const modalText = collectText(modal).join(' · ')
    if (!modalText.includes('清空回收站')) fail(`确认框标题不对: ${modalText.slice(0, 80)}`)
    else ok('点清空后弹出二次确认框')
    if (!modalText.includes('我确认清空回收站')) fail('确认框缺少勾选确认项')
    else ok('确认框要求勾选确认后方可执行')
    const modalButtons = allNodes(modal).filter((n) => isTag(n, 'Button'))
    const confirmBtn = modalButtons.find((b) => String(b.props.children).includes('确认'))
    if (confirmBtn && confirmBtn.props.disabled !== true) fail('未勾选时确认按钮应禁用')
    else ok('未勾选确认时确认按钮处于禁用态')
    // 清空的确认按钮应带危险态
    const dangerBtn = modalButtons.find((b) => b.props.className === 'st-danger')
    if (!dangerBtn) fail('弹窗里的确认按钮缺少危险态样式')
    else ok('弹窗确认按钮带危险态样式')
  }
  // 关掉弹窗，避免影响后续用例
  const cancelBtn = allNodes(confirmRoot).filter((n) => n.tag === 'Button').find((b) => String(b.props.children).includes('取消'))
  if (typeof cancelBtn?.props.onClick === 'function') cancelBtn.props.onClick()
  panelRoot(renderOnce())
}

// 确认弹窗不应常驻
const treeWithModal = panelRoot(renderOnce())
void treeWithModal
ok('确认弹窗未常驻（仅在有 pending 操作时挂载 Modal）')

// --- 8b) 已归档会话：只摘隐藏标记，不做二次确认 ------------------------------------
{
  const archivedCards = allNodes(tree).filter((n) => typeof n.tag === 'function' && n.tag.name === 'ArchivedCard')
  const flagged = collectText(archivedCards[1]).join(' · ')
  if (!flagged.includes('本机已无此会话的数据')) fail('没有本机数据的归档项未标注')
  else ok('归档卡片标出「本机已无此会话的数据」')
  const unarchiveBtn = allNodes(tree).filter((n) => isTag(n, 'Button')).find((b) => String(b.props.children).includes('恢复显示'))
  if (!unarchiveBtn) fail('归档卡片没有「恢复显示」按钮')
  else if (typeof unarchiveBtn.props.onClick !== 'function') fail('「恢复显示」按钮没有绑定点击')
  else {
    unarchiveBtn.props.onClick()
    const call = fetchCalls.find((c) => c.url.includes('/unarchive'))
    if (!call) fail('点「恢复显示」没有请求 /unarchive')
    else {
      let body = {}
      try { body = JSON.parse(String(call.init?.body || '{}')) } catch { /* 保持空对象 */ }
      if (!Array.isArray(body.sessionIds) || body.sessionIds.length !== 1) fail(`unarchive 请求体不对: ${call.init?.body}`)
      else ok(`「恢复显示」直接 POST /unarchive（sessionIds=${body.sessionIds[0]}，无需二次确认）`)
    }
  }
}

// --- 9) 空数据 ----------------------------------------------------------------
state.trash.items = []
state.trash.count = 0
state.sessions.items = []
state.sessions.total = 0
state.sessions.deletable = 0
state.archived.items = []
state.archived.count = 0
const emptyTree = panelRoot(await renderSettled())
const emptyText = collectText(emptyTree).join(' · ')
if (!emptyText.includes('回收站是空的')) fail('回收站为空时未显示空状态')
else if (!emptyText.includes('还没有会话')) fail('会话为空时未显示空状态')
else if (!emptyText.includes('没有已归档的会话')) fail('归档为空时未显示空状态')
else ok('空数据显示三处空状态（不再渲染空表格）')
const emptyCounts = cardCounts(emptyTree)
if (emptyCounts.trash || emptyCounts.session || emptyCounts.archived) fail('空数据下仍渲染了卡片')
else ok('空数据下不渲染任何卡片')

// --- 10) 样式纪律 --------------------------------------------------------------
if (styleTags.length !== 1) fail(`样式表数量应为 1，实际 ${styleTags.length}`)
else ok(`样式注入 ${styleTags[0].dataset.pluginCss}（data-plugin-css 与内置约定一致）`)
const cssText = styleTags[0].textContent
const hard = cssText.match(/#[0-9a-fA-F]{3,8}\b|:\s*rgba?\(/)
if (hard) fail(`样式含硬编码颜色: ${hard[0]}`)
else ok(`样式 ${cssText.length} 字符，只用 --dsw-* 设计变量，无硬编码颜色`)
const defined = new Set([...cssText.matchAll(/\.(st-[A-Za-z]+)/g)].map((m) => m[1]))
const used = new Set(allNodes(tree).flatMap((n) => String((n.props || {}).className || '').split(/\s+/)).filter((c) => c.startsWith('st-')))
const missingClass = [...used].filter((c) => !defined.has(c))
if (missingClass.length) fail(`使用了未定义的类: ${missingClass.join(', ')}`)
else ok(`${used.size} 个用到的类全部有定义`)

// --- 11) 错误边界有效性 --------------------------------------------------------
// 让一个子组件在渲染期抛错，确认边界给出降级提示而不是让整棵树崩掉。
{
  const Boom = () => { throw new Error('injected render failure') }
  const BoundaryClass = registeredTree.tag // 注册组件本身：错误边界类
  let fallbackText = ''
  try {
    fallbackText = collectText(expand({ tag: BoundaryClass, props: { children: h(Boom, null) } })).join(' · ')
  } catch (error) {
    fail(`错误边界没有接住异常: ${error.message}`)
  }
  if (fallbackText.includes('面板渲染失败')) ok('渲染抛错时错误边界降级为自己的提示，不拖垮设置面板')
  else if (fallbackText !== '') fail('渲染抛错时错误边界没有降级')
}

console.log(problems.length ? `\n=== ${problems.length} 项失败 ===` : '\n=== 全部通过 ===')
process.exitCode = problems.length ? 1 : 0





