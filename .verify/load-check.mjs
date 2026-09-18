// client.js 快速加载自检：30 毫秒内回答"这个文件能不能被浏览器加载"。
//
// 为什么需要它：`node --check` 只看语法。这次真实踩到的坑是——
// CSS 模板字符串里出现反引号，会**提前闭合字符串**，剩下的字符仍是合法 JS，
// 于是 `node --check` 通过，但模块求值时抛 ReferenceError，整个客户端挂掉。
// 语法检查抓不到这类错误，只有真正求值才能。
//
// 用法：node .verify/load-check.mjs
// 退出码 0 = 可加载；非 0 = 会挂，禁止覆盖到活跃目录。

import { readFileSync } from 'node:fs'

// 可传入任意文件路径（默认检查插件的 src/client.js），
// 这样能拿一份故意改坏的文件来验证本脚本确实拦得住。
const target = process.argv[2] || new URL('../src/client.js', import.meta.url)
const file = typeof target === 'string' ? target : target
const source = readFileSync(file, 'utf8')

function fail(message) {
  console.error(`❌ ${message}`)
  process.exit(1)
}

// --- 1) 语法 ----------------------------------------------------------------
try {
  new Function('window', source)
} catch (error) {
  fail(`语法错误：${error.message}`)
}

// --- 2) 真正求值 -------------------------------------------------------------
// 最小桩：只要能构造出 factory 并跑通模块顶层代码即可。
const ReactStub = {
  Component: class {
    constructor(props) { this.props = props || {} }
    setState(patch) { this.state = { ...this.state, ...patch } }
  },
  createElement: () => null,
  useCallback: (fn) => fn,
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useRef: (value) => ({ current: value }),
  useId: () => 'id',
}

const primitivesStub = new Proxy(
  {},
  {
    // 任何 primitives 成员都返回一个无害的组件函数，这样模块能完整求值。
    get: () => function PrimitivesStub() { return null },
  },
)

// 文档桩：mountStyles() 会 createElement('style') 并 appendChild。
const styleTags = []
globalThis.document = {
  head: { appendChild: (tag) => styleTags.push(tag) },
  querySelector: () => null,
  createElement: () => ({ dataset: {}, textContent: '' }),
}
if (typeof globalThis.navigator === 'undefined') {
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'zh-CN', languages: ['zh-CN'] },
    configurable: true,
  })
}

let factory = null
try {
  new Function('window', source)({
    __ModuleLoader__: { load: (mod) => { factory = mod.factory } },
  })
} catch (error) {
  fail(`注册 __ModuleLoader__ 时抛错：${error.message}`)
}

if (typeof factory !== 'function') fail('没有通过 window.__ModuleLoader__.load 注册 factory')

let mod = null
try {
  mod = factory((id) => {
    if (id === 'react') return ReactStub
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitivesStub
    throw new Error(`意外的 require：${id}`)
  })
} catch (error) {
  fail(`factory 求值抛错（浏览器里会表现为插件加载失败）：${error.name}: ${error.message}`)
}

// --- 3) 导出契约 -------------------------------------------------------------
if (!mod || typeof mod.apply !== 'function') fail('模块没有导出 apply')
if (!Array.isArray(mod.inject)) fail('模块没有导出 inject 数组')
// --- 4) 跑一遍 apply()：顺带验证插槽注册流程不抛错，并拿到样式表 ------------------
// mountStyles() 是在 apply() 里调用的（不在模块顶层），所以必须走一遍 apply
// 才会注入样式；否则下面的样式断言会误报。
let registered = null
const ctxStub = {
  get: () => undefined,
  inject: (names, fn) => { if (typeof fn === 'function') fn({}) },
  effect: (fn) => { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
  slots: {
    inject: (name, fn) => { if (typeof fn === 'function') fn() },
    register: (options, component) => { registered = { options, component }; return () => {} },
  },
}

try {
  mod.apply(ctxStub)
} catch (error) {
  fail(`apply() 抛错（浏览器里会表现为插件注册失败）：${error.name}: ${error.message}`)
}

if (!registered) fail('apply() 没有注册 settings.section 插槽')
if (registered.options.id !== 'session-trash') fail(`插槽 id 异常：${registered.options.id}`)
if (typeof registered.component !== 'function') fail('插槽组件不是函数')

// --- 5) 样式表必须被注入且完整 -------------------------------------------------
if (styleTags.length === 0) fail('mountStyles 没有注入样式表')
const cssText = String(styleTags[0].textContent || '')
if (cssText.length < 200) fail(`样式表内容过短（${cssText.length} 字符），疑似模板字符串被截断`)

// 这条断言专治本次的坑：模板字符串若被反引号提前闭合，
// 样式文本会短一大截。用花括号数量做粗检，能立刻发现。
const openBraces = (cssText.match(/\{/g) || []).length
const closeBraces = (cssText.match(/\}/g) || []).length
if (openBraces !== closeBraces) {
  fail(`样式表花括号不配对（{ ${openBraces} 个，} ${closeBraces} 个），模板字符串疑似被提前闭合`)
}
console.log('✅ 语法通过')
console.log('✅ factory 求值通过')
console.log(`✅ 导出 apply，inject=${JSON.stringify(mod.inject)}`)
console.log(`✅ 样式表 ${cssText.length} 字符，花括号配对（${openBraces} 对）`)
