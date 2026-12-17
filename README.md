# dsh-session-trash

给 DeepSeek Harness 的会话删除加一个**本机回收站**：删掉的会话进 `~/.dsh/session-trash`，
可以恢复、可以彻底删除，15 天后自动过期清理。顺带补上官方缺的那半扇门：
被「归档会话」藏起来的会话可以在这里重新显示出来。

零依赖、零网络请求——只用 Node 内置模块，只访问本机同源端点。

## 为什么需要它

DSH 原生的删除是直接移除会话目录，误删无法找回。这个插件把删除变成可逆操作：
会话目录整体 `rename` 进回收站（不是 `rm`），保留期到了才真正清掉。

## 界面位置

两处入口：

- **会话行「⋯」菜单**：每个会话行的更多菜单底部新增「删除到回收站」与「彻底删除」；
- **设置 → 「会话与回收站」**（`settings.section`）：集中管理回收站、已归档会话与会话列表。

菜单项走官方 `contextMenus` 数据接口（`session` 目标）和 `contextMenu.icon` 图标插槽，
不做 DOM 注入，也不需要 `MutationObserver`。运行中或当前主视图正在显示的会话会被禁用并写明原因；
只是「最近访问过」而仍被 DSH 留在内存里的会话可以正常删除。
选中任一项都会弹官方 `Modal` 二次确认，确认成功后刷新侧边栏会话列表。

「彻底删除」不新开宿主端点：客户端先调 `/delete` 把会话移入回收站，再用返回的
`trashId` 调 `/purge` 立即清掉。它沿用同一套运行中 / 当前对话校验与记账清理；
如果第二步失败，确认框会保留并提示「已移入回收站，但彻底删除失败」，再次确认只会重试
`/purge`。

### 设置页长什么样

设置页里是一屏卡片式面板，视觉规范对齐 DSH 内置设置页：

- 顶部是标题与一句说明（含回收站真实路径、保留天数），随语言切换中英双语；
- 三个分组卡片：「已归档的会话」「回收站」「会话」自上而下，分组头显示计数与右上角操作；
- 每个会话/回收站条目一张卡片：标题 + 会话 id + 工作区 + 时间，右侧是状态徽标与操作按钮；
- 回收站条目显示「N 天后删除」，只剩最后一天时转为警示色并附「即将过期」；
- 删除与彻底删除都要走官方 `Modal` 二次确认，并勾选确认框后才能执行。

样式只取 DSH 的设计变量（`--dsw-*`），不写死任何颜色，因此明暗主题与主题包切换都会跟着变。
按钮、弹窗、徽标、tooltip 一律用官方 `@deepseek-ai/dsh-client-ui-primitives`。

面板外面裹了一层错误边界：插件自身渲染报错时只降级显示一行提示，
不会把设置面板整块拖白（React 中一个组件抛错会卸载整棵父树）。

## 端点

只有相对路径，浏览器同源访问，不涉及任何外部域名：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/__dsh-session-trash/state` | 列出会话 + 回收站内容 |
| POST | `/__dsh-session-trash/delete` | `{ sessionIds: [...], allowLive?: true }` 会话 → 回收站（非当前对话的空闲、已加载会话需要 `allowLive`） |
| POST | `/__dsh-session-trash/restore` | `{ trashIds: [...] }` 回收站 → 原位 |
| POST | `/__dsh-session-trash/purge` | `{ trashIds: [...] }` 彻底删除 |
| POST | `/__dsh-session-trash/empty` | 清空回收站（服务端重新读目录，删掉此刻存在的全部条目） |
| POST | `/__dsh-session-trash/sweep` | 立即清理超过保留期的条目 |
| POST | `/__dsh-session-trash/unarchive` | `{ sessionIds: [...] }` 已归档的会话 → 恢复显示（只摘掉隐藏标记，不动任何数据） |

## 删除流程

顺序是刻意设计的，用来和官方存储服务保持内存/磁盘一致：

1. 拒绝运行中（`agents.status === 'running'`）的会话；
2. 当前主视图正在显示的会话也会禁用——客户端用 `sessions.list` 里的 `retainedBy.mainView` 判断，
   不再用宿主的 `sessions.get(id) !== undefined`；
3. 对空闲、但仍加载在宿主内存里的非当前会话，客户端带 `allowLive: true` 调 `/delete`：
   宿主先 `sessions.flush()`，把会话目录整体 `rename` 进回收站（**不是** `rm`），
   再从 Session store 解绑（触发正常的 `session/disposed`，关闭写句柄并让会话列表移除它）；
4. 确认原目录已消失后，再清理投影缓存行与工作区记账（`sessionIds` / `archivedSessionIds`）。

### 为什么“打开过”的会话曾经也删不掉

旧实现把 `sessions.get(id) !== undefined` 当作“当前已打开”并拒绝删除。DSH 为了切回最近会话时
不用重新加载历史，会把最近访问过的会话一直保留在宿主 Session store 里（`recentViews` 引用）；
这和当前主视图的 `mainView` 引用是两回事。于是「曾经打开过、现在没在干活、也不是当前对话」
的会话也永远被判成打开中，菜单和设置页都会禁用删除。

现在宿主只把 `running` 当作阻止原因，是不是当前对话由客户端用 `retainedBy.mainView` 判断。
对空闲但还在内存里的会话，删除时显式带 `allowLive: true`，宿主会在移走目录后把它从
Session store 解绑；列表立即移除，写句柄也随之关闭，不会把日志写回原目录。

## 归档与取消归档

DSH 官方的「归档会话」（侧边栏会话行 `⋯` 菜单）**不是删除**：它只是把会话 id 追加进
workspace 存储域的 `global.archivedSessionIds`，会话文件与工作区记账槽位都不动，
侧边栏的分组 / 扁平 / 搜索三个视图在渲染时跳过它。官方当前**没有取消归档的接口与
按钮**（宿主端只有 `archiveSession` 一个动词），所以归档是单向的。

本插件补上背面：

- `GET /state` 额外返回 `archived: { count, items }`，每项带 `sessionId` / `title` /
  `workspaceTitle` / `exists`。`exists` 独立走一次文件系统确认——官方持久化对
  「日志已被删掉」的会话仍可能返回会话头，这里只认磁盘上真实存在的目录；
- `POST /unarchive` 通过 `ctx.storageDomain` 写回同一份名单：只摘 id，不碰会话文件、
  不碰工作区记账。不在名单里的 id 返回 `ok: false`；整份名单没有变化时**不写盘**
  （与官方「已归档则直接返回、不写盘」对称）；
- 界面里是「已归档的会话」分组，每条卡片一个「恢复显示」按钮。纯恢复不删任何数据，
  所以不走二次确认。

⚠️ DSH 把这份存储读进内存、写入时才落盘，所以**不要直接改
`~/.dsh/storages/workspace.json`**：运行中的进程会用自己的内存状态覆盖回去。
要么走这里的端点，要么停掉 `dsh web` 再改文件。

## 保留策略

| 项 | 值 |
|---|---|
| 保留期 | 15 天 |
| 自动清理间隔 | 每 6 小时 |
| 请求体上限 | 64 KB |

会话 id 会被拼进回收站路径，所以字符集收紧到十六进制 + 短横线
（`/^(session-)?[0-9a-fA-F-]{8,}$/`）。

## 界面自检

没有浏览器也能验证客户端渲染是否符合预期：

```bash
node .verify/render.mjs
```

它用手写的带状态浅渲染器执行 `src/client.js`，断言插槽注册、卡片数量与数据一致、
关键文案齐备、被阻止的会话给出 tooltip、空数据不渲染空表格，并校验样式表只使用
设计变量、每个用到的类都有定义。

## 安全边界
- 全程只用 Node 内置模块，不引入第三方依赖，不发起任何外部网络请求。
- 服务依赖（`webServer` / `agents` / `sessions` / `sessionPersistence`）通过 `ctx.get`
  惰性获取，缺失时优雅降级，避免插件因少一个服务而完全不加载。
- 遵循 `DSH_HOME` 环境变量，未设置时退回 `~/.dsh`。

## 安装

### 从 GitHub 安装（推荐）

```bash
dsh plugin --profile web add github:leai9572000/dsh-session-trash
```

`dsh plugin` 会转发给 pnpm，在 profile 目录完成安装。装完后把包名登记进
`~/.dsh/profiles/web/package.json` 的 bundle 列表（DSH 0.1.2-rc.1 需要手工登记）：

```json
{
  "dsh": { "profile": { "bundles": ["…已有 bundle…", "dsh-session-trash"] } }
}
```

然后重启 `dsh web`。

### 从本机源码安装（开发时）

```json
{
  "dependencies": { "dsh-session-trash": "file:/绝对路径/dsh-session-trash" },
  "dsh": { "profile": { "bundles": ["…已有 bundle…", "dsh-session-trash"] } }
}
```

在该目录执行 `pnpm install` 并重启 `dsh web`。

### ⚠️ 改了源码却不生效？先看这里

`nodeLinker: hoisted` 模式下，pnpm 把 `file:` 依赖**拷贝**进
`~/.dsh/profiles/web/node_modules/<name>`，不是软链。所以直接改源码目录后重启服务，
跑的还是那份旧拷贝。

处理方式（二选一）：

1. 在 `~/.dsh/profiles/web` 重新跑 `pnpm install`，让拷贝刷新；
2. 把安装位置换成指向源码的软链（推荐，之后改源码即生效）：

```bash
cd ~/.dsh/profiles/web/node_modules/dsh-session-trash
rm -rf src && ln -s /绝对路径/dsh-session-trash/src src
```

注意：后续再次 `pnpm install` 可能把软链改回拷贝，到时重做一次。

另外，纯改源码**不会**热重载：DSH 启动时 HMR 用的是空监听根（`root: []`），
且 Node 已缓存该模块。必须重启 `dsh web`。

## License

MIT
