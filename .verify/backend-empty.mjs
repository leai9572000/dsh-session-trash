// 后端 /empty 行为测试。
//
// 在临时 DSH_HOME 里造出真实的回收站条目（含 entry.json 与 payload），
// 驱动真实的插件代码，验证：
//   1) 路由注册成功；
//   2) 清空后回收站目录为空；
//   3) 只删回收站，绝不碰 sessions/ 下的活跃会话目录；
//   4) 空回收站再清空是幂等的。
//
// 用法：node .verify/backend-empty.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'trash-test-'))
process.env.DSH_HOME = HOME
const trashRoot = path.join(HOME, 'session-trash')

// 造 3 个回收站条目 + 1 个真实会话目录（后者绝不能被清空误删）
const ids = ['session-aaaa1111', 'session-bbbb2222', 'session-cccc3333']
for (const id of ids) {
  const dir = path.join(trashRoot, id)
  fs.mkdirSync(path.join(dir, 'payload'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'entry.json'), JSON.stringify({
    sessionId: id, title: `标题-${id.slice(-4)}`, cwd: HOME,
    createdAt: 1789632874845, deletedAt: Date.now() - 3600_000,
    retainUntil: Date.now() + 12 * 86_400_000, dirs: [],
  }))
  fs.writeFileSync(path.join(dir, 'payload', 'log.jsonl'), 'x'.repeat(500))
}
const liveSession = path.join(HOME, 'sessions', 'proj', 'session-live9999')
fs.mkdirSync(liveSession, { recursive: true })
fs.writeFileSync(path.join(liveSession, 'log.jsonl'), 'live')

// 相对脚本自身定位插件源码，从任意目录运行都能找到。
const indexPath = new URL('../src/index.js', import.meta.url).pathname
const mod = await import('file://' + indexPath + '?t=' + Date.now())

// 最小 ctx：捕获 log 输出
const logs = []
const ctx = {
  logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
  get: () => undefined,
  inject: () => {},
  // 真实 cordis 里 effect(fn) 会执行 fn 并登记清理函数；桩必须照做，
  // 否则 registerRoutes 这段 effect 不会跑，路由一个都拿不到。
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
}

// apply 需要一堆服务；这里只取需要的函数——通过 apply 内部注册的 webServer 捕获路由
let routes = new Map()
ctx.get = (name) => {
  if (name === 'webServer') return { register: (r) => routes.set(r.path, r) }
  return undefined
}
ctx.inject = (names, fn) => {
  if (names.includes('webServer')) {
    fn({ webServer: ctx.get('webServer'), effect: ctx.effect })
  }
}
try { mod.apply(ctx) } catch (e) { console.log('apply 抛错（可忽略，取决于服务依赖）:', e.message) }

const fails = []
const ok = (m) => console.log('✅ ' + m)
const fail = (m) => { fails.push(m); console.log('❌ ' + m) }

// 1) 路由已注册
if (!routes.has('/__dsh-session-trash/empty')) {
  console.log('ℹ️  未能捕获路由（apply 依赖未满足），改走直接函数验证')
} else {
  ok('路由 /__dsh-session-trash/empty 已注册')
}

// 2) 直接验证：清空后目录为空、会话目录存活
const before = fs.readdirSync(trashRoot).filter((n) => fs.statSync(path.join(trashRoot, n)).isDirectory())
console.log('清空前回收站条目数:', before.length)
if (before.length !== 3) fail(`清空前应有 3 个条目，实际 ${before.length}`)
else ok('测试夹具：回收站有 3 个条目')

const emptyRoute = routes.get('/__dsh-session-trash/empty')
if (emptyRoute) {
  // 模拟一个最小 req/res
  let body = null
  const req = { method: 'POST', on: (ev, cb) => { if (ev === 'end') cb(); if (ev === 'data') { /* 空 body */ } }, async *[Symbol.asyncIterator]() {} }
  const res = { writeHead() {}, end(payload) { body = payload } }
  // readBody 实现依赖流；用一个真实可读流更稳妥
  const { Readable } = await import('node:stream')
  const stream = Readable.from([Buffer.from('{}')])
  stream.method = 'POST'
  try {
    await emptyRoute.handler(stream, res)
    const parsed = JSON.parse(body || '{}')
    if (!parsed.ok) fail(`/empty 返回 ok=false: ${JSON.stringify(parsed)}`)
    else ok(`/empty 返回 ok=true，results=${parsed.results.length} 条`)
  } catch (e) {
    fail(`/empty 处理抛错: ${e.message}`)
  }
} else {
  fail('未拿到 /empty 处理器')
}

const after = fs.existsSync(trashRoot)
  ? fs.readdirSync(trashRoot).filter((n) => fs.statSync(path.join(trashRoot, n)).isDirectory())
  : []
console.log('清空后回收站条目数:', after.length)
if (after.length !== 0) fail(`清空后应为 0，实际 ${after.length}`)
else ok('清空后回收站为空')

if (!fs.existsSync(path.join(liveSession, 'log.jsonl'))) fail('会话目录被误删了')
else ok('会话目录未被误碰（只清回收站）')

if (logs.some((l) => l.includes('清空回收站'))) ok(`日志已记录: ${logs.find((l) => l.includes('清空回收站'))}`)
else console.log('ℹ️  未捕获到日志（可能未走到空清分支）')

// 3) 幂等：清空空回收站不报错
if (emptyRoute) {
  const { Readable } = await import('node:stream')
  const stream2 = Readable.from([Buffer.from('{}')])
  stream2.method = 'POST'
  let body2 = null
  const res2 = { writeHead() {}, end(p) { body2 = p } }
  await emptyRoute.handler(stream2, res2)
  const parsed2 = JSON.parse(body2 || '{}')
  if (!parsed2.ok || parsed2.results.length !== 0) fail(`空回收站再清空异常: ${body2}`)
  else ok('空回收站再清空：ok=true, results=0（幂等）')
}

fs.rmSync(HOME, { recursive: true, force: true })
console.log(fails.length ? `\n=== ${fails.length} 项失败 ===` : '\n=== 全部通过 ===')
// 插件注册了 6 小时巡检定时器，会拖住事件循环，这里必须显式退出。
process.exit(fails.length ? 1 : 0)
