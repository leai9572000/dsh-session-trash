// 后端「非当前、空闲的已加载会话可以删除」行为测试。
//
// 背景：DSH 会把最近访问过的会话实例留在宿主 Session store 里（sessions.get 为真）。
// 旧逻辑据此一律判成「打开中」，导致聊完刚离开的会话永远删不掉。现在：
//   - 不带 allowLive：仍然拒绝（保持老客户端的行为）；
//   - allowLive:true（客户端已确认不是当前主视图）：先 flush，再移目录 + detach；
//   - running：即使带 allowLive 也必须拒绝；
//   - 不存在的 detach 能力：拒绝而不是破坏。
//
// 用法：node .verify/backend-live.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'trash-live-test-'))
process.env.DSH_HOME = HOME
const ID = 'session-aaaa1111'
const RUNNING_ID = 'session-bbbb2222'
const sessionDir = path.join(HOME, 'sessions', 'proj', ID)
fs.mkdirSync(sessionDir, { recursive: true })
fs.writeFileSync(path.join(sessionDir, 'session.jsonl'), 'x'.repeat(64))
const runningDir = path.join(HOME, 'sessions', 'proj', RUNNING_ID)
fs.mkdirSync(runningDir, { recursive: true })
fs.writeFileSync(path.join(runningDir, 'session.jsonl'), 'y'.repeat(64))

const logs = []
let flushes = 0
let detaches = 0
let running = false
const liveSessions = new Map([
  [ID, { id: ID }],
  [RUNNING_ID, { id: RUNNING_ID }],
])
const store = new Map([[ID, { detach: () => { detaches += 1; store.delete(ID); liveSessions.delete(ID) } }]])
const sessions = {
  get: (id) => liveSessions.get(id),
  store,
  flush: async () => { flushes += 1; return true },
}
const agents = { get: (id) => ({ status: id === RUNNING_ID && running ? 'running' : 'idle' }) }
const routes = new Map()
const ctx = {
  logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
  get: (name) => {
    if (name === 'webServer') return { register: (r) => routes.set(r.path, r) }
    if (name === 'sessions') return sessions
    if (name === 'agents') return agents
    return undefined
  },
  inject: () => {},
  effect: (fn) => {
    const d = fn()
    return typeof d === 'function' ? d : () => {}
  },
}
const mod = await import(new URL('../src/index.js', import.meta.url).href + '?t=' + Date.now())
try { mod.apply(ctx) } catch (error) { console.log('apply 抛错（视依赖而定）:', error.message) }

const fails = []
const ok = (m) => console.log('✅ ' + m)
const fail = (m) => { fails.push(m); console.log('❌ ' + m) }

async function call(routePath, payload) {
  const route = routes.get(routePath)
  let status = 0
  let body = null
  const res = { writeHead(code) { status = code }, end(p) { body = p } }
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(payload || {}))]), { method: 'POST' })
  await route.handler(req, res)
  return { status, data: JSON.parse(body || '{}') }
}

// 0) /state 声明支持 allowLive（新客户端靠它判断宿主是否已重启加载新逻辑）。
let stateStatus = 0
let stateBody = null
await routes.get('/__dsh-session-trash/state').handler(
  { method: 'GET' },
  { writeHead(code) { stateStatus = code }, end(p) { stateBody = p } },
)
const stateData = JSON.parse(stateBody || '{}')
if (stateStatus !== 200 || stateData.supportsLiveDelete !== true) fail('/state 缺少 supportsLiveDelete: true')
else ok('/state 声明 supportsLiveDelete: true')

// 1) 旧客户端没有 allowLive：仍然拒绝，文件不动，不 detach。
const before = await call('/__dsh-session-trash/delete', { sessionIds: [ID] })
if (before.data.results?.[0]?.ok !== false) fail('没有 allowLive 时仍应拒绝已加载会话')
else ok('没有 allowLive：仍拒绝（向后兼容）')
if (!fs.existsSync(sessionDir)) fail('被拒绝时不应移动会话目录')
else ok('被拒绝时会话目录原封不动')
if (detaches !== 0) fail(`被拒绝时不应 detach，实际 ${detaches} 次`)

// 2) 显式 allowLive：flush → 移走目录 → detach。
const deleted = await call('/__dsh-session-trash/delete', { sessionIds: [ID], allowLive: true })
const result = deleted.data.results?.[0]
if (!result?.ok) fail(`allowLive 应可删除空闲的已加载会话: ${JSON.stringify(result)}`)
else ok(`allowLive 删除成功，返回 trashId=${result.trashId}`)
if (flushes === 0) fail('删除前没有调用 sessions.flush()')
else ok(`删除前先 flush（${flushes} 次）`)
if (detaches !== 1) fail(`应 detach 一次，实际 ${detaches}`)
else ok('目录移走后 detach 了宿主 Session store 里的 live 条目')
if (fs.existsSync(sessionDir)) fail('会话原目录还在')
else ok('会话原目录已被移入回收站')
const trashDirs = fs.readdirSync(path.join(HOME, 'session-trash'))
if (trashDirs.length !== 1) fail(`回收站应有 1 个条目，实际 ${trashDirs.length}`)
else ok(`回收站里生成了 1 个条目：${trashDirs[0]}`)
if (!logs.some((l) => l.includes('已解绑'))) fail('没有记录解绑日志')

// 3) 运行中：即使 allowLive 也还是拒绝。
running = true
const runningRes = await call('/__dsh-session-trash/delete', { sessionIds: [RUNNING_ID], allowLive: true })
if (runningRes.data.results?.[0]?.ok !== false || !String(runningRes.data.results?.[0]?.error).includes('正在运行')) fail(`运行中会话应被拒绝: ${JSON.stringify(runningRes.data.results)}`)
else ok('运行中的会话仍然拒绝（即使 allowLive）')
if (!fs.existsSync(runningDir)) fail('被拒绝的运行中会话目录不应移动')

// 4) 没有 detach 能力（未来 DSH 内部结构变化）：安全拒绝，不动文件。
running = false
liveSessions.set(RUNNING_ID, { id: RUNNING_ID })
store.delete(RUNNING_ID)
const noDetach = await call('/__dsh-session-trash/delete', { sessionIds: [RUNNING_ID], allowLive: true })
if (noDetach.data.results?.[0]?.ok !== false) fail('拿不到 detach 能力时不应假装删除成功')
else ok('Session store 没有 detach 能力时安全拒绝')
if (!fs.existsSync(runningDir)) fail('拿不到 detach 时不应移动目录')

fs.rmSync(HOME, { recursive: true, force: true })
console.log(fails.length ? `\n=== ${fails.length} 项失败 ===` : '\n=== 全部通过 ===')
// 插件注册了 6 小时巡检定时间，显式退出。
process.exit(fails.length ? 1 : 0)
