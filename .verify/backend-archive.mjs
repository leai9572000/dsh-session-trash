// 后端「取消归档」行为测试。
//
// 在临时 DSH_HOME 里造出真实会话目录 + 一个 workspace 存储域桩，驱动真实的插件代码，验证：
//   1) GET  /state      的 archived 名单带 exists 判断（只认磁盘上真实存在的目录）；
//   2) POST /unarchive  通过 ctx.storageDomain 只摘归档名单里的 id，写盘一次；
//   3) 不在名单里的 id  返回 ok=false，且不写盘（与官方「已归档则直接返回、不写盘」对称）；
//   4) 非法 id / 空数组 返回 400；
//   5) 全程不碰 sessions/ 下的任何文件——归档只是显示过滤器，取消归档也不该动数据。
//
// 用法：node .verify/backend-archive.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'trash-archive-test-'))
process.env.DSH_HOME = HOME

// --- 夹具：一个真实存在的会话目录 + 两条归档 id（其中一条在磁盘上不存在）-------------
const KEEP = 'session-aaaa1111'
const GONE = 'session-bbbb2222'
const OTHER = 'session-cccc3333'
const projDir = path.join(HOME, 'sessions', 'proj')
const keepDir = path.join(projDir, KEEP)
fs.mkdirSync(keepDir, { recursive: true })
fs.writeFileSync(path.join(keepDir, 'session.jsonl'), 'x'.repeat(64))
const dirsBefore = fs.readdirSync(projDir)

// --- workspace 存储域桩：global 是唯一权威状态，set 计一次写盘 ----------------------
let writes = 0
const archiveState = { initialized: true, workspaceIds: ['ws-1'], archivedSessionIds: [KEEP, GONE] }
const workspaceDomain = {
  global: {
    get: () => ({ ...archiveState, archivedSessionIds: [...archiveState.archivedSessionIds] }),
    set: async (next) => {
      writes += 1
      Object.assign(archiveState, next)
      archiveState.archivedSessionIds = [...(next.archivedSessionIds || [])]
    },
  },
  table: () =>
    new Map([
      [
        'ws-1',
        {
          path: projDir,
          title: 'plugins',
          sessionIds: [KEEP, OTHER],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    ]),
}
const storageDomain = { get: (name) => (name === 'workspace' ? workspaceDomain : undefined) }

const headers = [
  { id: KEEP, title: '被归档的会话', cwd: projDir, createdAt: 1789632874845 },
  { id: OTHER, title: '普通会话', cwd: projDir, createdAt: 1789632874845 },
]
const persistence = {
  list: async () => headers,
  locate: (header) => (header.id === KEEP ? { path: path.join(keepDir, 'session.jsonl') } : undefined),
}

const logs = []
const ctx = {
  logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
  get: () => undefined,
  inject: () => {},
  // 真实 cordis 里 effect(fn) 会执行 fn 并登记清理函数；桩必须照做，否则路由一个都拿不到。
  effect: (fn) => {
    const d = fn()
    return typeof d === 'function' ? d : () => {}
  },
}
const routes = new Map()
ctx.get = (name) => {
  if (name === 'webServer') return { register: (r) => routes.set(r.path, r) }
  if (name === 'storageDomain') return storageDomain
  if (name === 'sessionPersistence') return persistence
  return undefined
}
ctx.inject = (names, fn) => {
  if (names.includes('webServer')) fn({ webServer: ctx.get('webServer'), effect: ctx.effect })
}

const indexPath = new URL('../src/index.js', import.meta.url).pathname
const mod = await import('file://' + indexPath + '?t=' + Date.now())
try {
  mod.apply(ctx)
} catch (e) {
  console.log('apply 抛错（可忽略，取决于服务依赖）:', e.message)
}

const fails = []
const ok = (m) => console.log('✅ ' + m)
const fail = (m) => {
  fails.push(m)
  console.log('❌ ' + m)
}

async function callRoute(routePath, { method = 'POST', payload } = {}) {
  const route = routes.get(routePath)
  if (!route) throw new Error(`未注册路由 ${routePath}`)
  let status = 0
  let body = null
  const res = { writeHead(code) { status = code }, end(p) { body = p } }
  const req = method === 'GET' ? { method } : Object.assign(Readable.from([Buffer.from(JSON.stringify(payload || {}))]), { method })
  await route.handler(req, res)
  return { status, data: JSON.parse(body || '{}') }
}

// --- 1) 路由注册 ------------------------------------------------------------------
if (!routes.has('/__dsh-session-trash/unarchive')) fail('未注册 /__dsh-session-trash/unarchive')
else ok('路由 /__dsh-session-trash/unarchive 已注册')

// --- 2) /state 的归档名单 ---------------------------------------------------------
const stateRes = await callRoute('/__dsh-session-trash/state', { method: 'GET' })
const archived = stateRes.data.archived
if (!archived || archived.count !== 2) fail(`/state 的 archived 名单不对: ${JSON.stringify(archived)}`)
else ok(`/state 返回归档名单 ${archived.count} 条`)
const keepItem = (archived?.items || []).find((x) => x.sessionId === KEEP)
const goneItem = (archived?.items || []).find((x) => x.sessionId === GONE)
if (!keepItem?.exists) fail(`磁盘上存在的归档项 exists 应为 true: ${JSON.stringify(keepItem)}`)
else ok(`归档项 ${KEEP} 判定 exists=true（标题 ${keepItem.title}，工作区 ${keepItem.workspaceTitle}）`)
if (goneItem?.exists !== false) fail(`磁盘上不存在的数据应判定 exists=false: ${JSON.stringify(goneItem)}`)
else ok(`归档项 ${GONE} 判定 exists=false（只剩标记）`)

// --- 3) 取消归档：只摘 id，写盘一次 ------------------------------------------------
const before3 = writes
const unRes = await callRoute('/__dsh-session-trash/unarchive', { payload: { sessionIds: [KEEP] } })
if (!unRes.data.ok) fail(`/unarchive 返回 ok=false: ${JSON.stringify(unRes.data)}`)
else ok(`/unarchive 返回 ok=true，结果 ${JSON.stringify(unRes.data.results)}`)
if (archiveState.archivedSessionIds.includes(KEEP)) fail('归档名单里仍然有该 id')
else ok(`归档名单已更新: [${archiveState.archivedSessionIds.join(', ')}]`)
if (!(unRes.data.archivedSessionIds || []).includes(KEEP)) ok('响应里带回完整新名单')
if (writes !== before3 + 1) fail(`应只写盘一次，实际写了 ${writes - before3} 次`)
else ok('只写盘一次（走 storageDomain，不是改文件）')
if (archiveState.initialized !== true) fail('写回时丢了 state 里的其他字段')
else ok('写回时保留了 state 的其他字段（initialized 等）')

// --- 4) 重复取消 / 未归档的 id：ok=false 且不写盘 ----------------------------------
const before4 = writes
const again = await callRoute('/__dsh-session-trash/unarchive', { payload: { sessionIds: [KEEP, OTHER] } })
const againKeep = again.data.results.find((r) => r.sessionId === KEEP)
const againOther = again.data.results.find((r) => r.sessionId === OTHER)
if (againKeep?.ok !== false) fail(`已摘掉的 id 再取消应返回 ok=false: ${JSON.stringify(againKeep)}`)
else ok('不在名单里的 id 返回 ok=false')
if (againOther?.ok !== false) fail(`普通会话不该出现在归档名单里: ${JSON.stringify(againOther)}`)
if (writes !== before4) fail(`整份名单没有变化时不该写盘，实际写了 ${writes - before4} 次`)
else ok('名单没有变化时不写盘（与官方「已归档则直接返回」对称）')

// --- 5) 非法入参 ------------------------------------------------------------------
const bad = await callRoute('/__dsh-session-trash/unarchive', { payload: { sessionIds: ['../../etc/passwd'] } })
if (bad.status !== 400) fail(`非法 id 应返回 400，实际 ${bad.status}`)
else ok(`非法 id 返回 400: ${bad.data.error}`)
const emptyIds = await callRoute('/__dsh-session-trash/unarchive', { payload: {} })
if (emptyIds.status !== 400) fail(`缺少 sessionIds 应返回 400，实际 ${emptyIds.status}`)
else ok(`缺少 sessionIds 返回 400: ${emptyIds.data.error}`)

// --- 6) 全程没有碰会话文件 --------------------------------------------------------
const dirsAfter = fs.readdirSync(projDir)
if (dirsAfter.join('|') !== dirsBefore.join('|')) fail(`会话目录被改动了: ${dirsBefore} -> ${dirsAfter}`)
else ok(`会话目录未被移动或删除（仍是 ${dirsAfter.join(', ')}）`)
if (!fs.existsSync(path.join(keepDir, 'session.jsonl'))) fail('会话日志文件不见了')
else ok('会话日志文件原封不动（取消归档只摘隐藏标记）')

if (logs.some((l) => l.includes('已取消归档'))) ok(`日志已记录: ${logs.find((l) => l.includes('已取消归档'))}`)
else fail('没有记录取消归档日志')

fs.rmSync(HOME, { recursive: true, force: true })
console.log(fails.length ? `\n=== ${fails.length} 项失败 ===` : '\n=== 全部通过 ===')
// 插件注册了 6 小时巡检定时器，会拖住事件循环，这里必须显式退出。
process.exit(fails.length ? 1 : 0)
