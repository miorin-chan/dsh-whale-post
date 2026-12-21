# 项目文档

- [产品设计](../DESIGN.md)：目标体验、职责边界与可观察验收标准。
- [开发约定](../AGENTS.local.md)：本仓库开发、测试与发版规则。
- [中文说明](../README.zh.md) · [English README](../README.md)
- [版本记录](../CHANGELOG.md)

## 实现与宿主接口

浮鲸传信为纯 Client 侧插件（`src/host/index.ts` 为空壳），
注册 `shell.overlay`（`order: 95`）与 `plugins.bundle.config` 两个插槽，
并通过运行时 `ctx.inject(['sidebarActivityHub'], ...)` 弱连接中控台，
不在 `package.json` 的 `dsh.client.inject` 中硬依赖 `@miorin/dsh-activity-hub`。

- **中控台契约**：通过 `isCompatibleHub` 特征检测 `version === 1`、`surface`、`feed` 与 `activate`。
  满足条件后订阅 `feed`，
  仅将 `urgency === 'attention' && interactive === true && !receipt && !navigation` 的条目映射到水面；
  点击通过 `hub.activate(..., { surface: 'overlay', focusFallback })` 转发，
  复用原采集源的 `renderOverlay` 与 `keepMounted`。
- **会话与面板感知**：利用 `shell.overlay` 标准 `usePanelInfo` 在非会话面板自动隐藏。
  隐藏时水面退出 React 画面订阅，后台继续处理提示音、暂潜、排队和回执。
  回到会话页时沿用当前进度。开启「仅提醒后台会话」时，同一批更新从 `ctx.sessions.list` 和中控台读取最新快照，
  以 `(retainedBy.mainView ?? 0) > 0` 识别主视图会话，避免切换会话时误响。
  当条目未提供 `sessionId` 时默认放行，确保第三方或旧版采集源不会漏报。
- **会话中心绝对像素参考系与侧栏感知**：
  `WhaleSlot` 以会话内容列中心 `contentCenterX(geom) = Math.round((contentLeft + contentRight) / 2)` 为水平原点，
  向左右两侧记录有符号绝对像素偏移 `offsetX` 与绝对纵坐标 `y`（不再按 `[safeLeft, safeRight]` 等比例缩放），
  朝向判断 `facingForPosition` 同样以 `contentCenterX` 为中轴；
  同时在 `collectObservableLayoutBoxes` 中监听 `[data-slot="sidebar"]`、`[data-slot="main"]`、
  `[data-slot="rightbar"]` 与 `[data-chat-flow]`。
  左侧栏展开/收起或窗口缩放时，
  `clampWhalePosition` 按 `contentCenterX(geom) + offsetX` 与绝对 `y` 重投影并在触及安全边界、
  正文或障碍物时顺势避让，使在场小鲸鱼随会话刚性平移而不被橡皮筋式挤压拉伸。
- **会话面板（`conversation.chat.aside`）避让与手动摆放覆盖**：
  布局测量仅通过主对话的 DSH 公开槽位 `[data-slot="conversation.chat.aside"]`（自动忽略零高探测节
  点与嵌入对话）与 `[data-chat-flow]` 感知右上角会话面板（如 Forge 等分栏）的 2D 区域，
  不依赖 Forge 或 `dsh-client-ui-session-panel` 服务。
  「留白水域」与「安静岸边」模式在新冒头、拖放回游、浮标与动态开关面板时自动避让并让已有小鲸鱼平滑滑开让位，
  「自由水面」模式不避让会话面板；`dragOverridesZone` 默认关闭（手动拖放仍服从当前水域与面板让位），
  开启后手动拖放的小鲸鱼在视口边界内保持原位，不受水域切换或面板避让影响。
- **偏好与自定义形象存储**：使用浏览器 `localStorage` 键
  `dsh.whale-post.{skin,custom-image,zone,drag-overrides-zone,max-visible,sound-enabled,size-jitter,only-other-sessions,suppress-auto-expand,casual-visit,single-visitor}.v1`，
  跨标签监听 `storage` 事件。
  导入本机图片时校验白名单 MIME、文件大小与 SVG 安全规则（拒绝脚本与事件属性），保留动图 GIF 原帧，
  按需缩放静态大图，不上传网络。
- **水面状态持久化（`pond-storage.ts`）**：使用版本化键 `dsh.whale-post.pond-state.v1` 保存全部非退场小鲸鱼的 `kind`、
  `key`、`slot`（`x`、`y`、`offsetX`、`facing`）、`scale`、`spacing`、`emergedAt`、`pinnedByUser`、
  互动计数（`petCount`、`patCount`、`lastInteraction` 或 `interactedViaPond`）与在途运动物理 `motion`（`phase`、
  `x`、`y`、`vx`、`vy`、`rot`、`vrot`、`lift`、`vlift`、`sx`、`sy`、`facing`、`coastElapsed`、
  `swim` 曲线与 `savedAt`），以及 `nextVisitorSeq`、`recentSpawns` 与 `dismissed` 队列；
  写入按结构签名去重且在空池时自动清理键，解析时严格校验版本、有限数值范围、唯一键与嵌套运动结构。
  启动恢复按真实对话页激活时机（`conversationActive`）水合自由冒头与常用附言小鲸鱼，
  避免在插件/设置页拿非对话几何覆盖持久化坐标；
  中控台与常用附言异步连接前保留待恢复记录，已解决请求不复活并在宽限期后清理；面板切换、
  页面隐藏与卸载（`pagehide` / `beforeunload` / `visibilitychange`）时将活跃物理状态无损快照落盘，
  重挂载时经 `restoreWhaleMotion` 按真实流逝时间推进，短时切回无缝接续动画，长时关闭则物理结算至最终安全落点。
- **偶尔冒头与唯一自由冒头鲸鱼**：默认 `casualVisit = 'off'`、`singleVisitor = true`；
  开启后在 `createWhaleLifecycle` 内维护自由冒头小鲸鱼（`kind: 'visitor'`）与随机计时器（`quick` 5–30 秒、
  `short` 5–12 分钟、`medium` 12–30 分钟），不渲染待处理请求气泡或关闭按钮，不转发 `hub.activate`。
  `singleVisitor = true` 时仅保留单只（`VISITOR_WHALE_KEY`），
  通常不占用待处理 `maxVisible` 名额或浮标计数（仅 `maxVisible = 1` 时与待处理请求互斥让位），
  潜下去后再开始下一轮计时；`singleVisitor = false` 时每次冒头分配独立键并持续计时冒出，
  直至在场总数触及 `effectiveMaxVisible`（`unlimited` 档位实际封顶 `UNLIMITED_MAX_VISIBLE = 16`，
  悬停或聚焦该档位通过 DSH 主题 token 提示展示文案），待处理请求优先占用名额，
  重新开启 `singleVisitor` 或缩小上限时多余自由冒头小鲸鱼平静潜返。
  仅在对话页可见且标签非隐藏时冒头；单击触发 `petWhale`（摸摸）、双击触发 `patWhale`（拍拍）、
  右键触发 `dismissVisitor`（潜下去）；悬停静止约 2 秒且未操作时浮出单行提示。
  详情页通过共享 `VisitorSignal` 提供行内「招呼一下」单次召唤按钮（即使周期设为 `off` 也能单次唤出）。
- **常用附言弱连接（`quickPhrases` v1）**：通过 `ctx.inject(['quickPhrases'], ...)` 弱连接 `@miorin/dsh-quick-phrases`，
  不在 `package.json` 声明静态依赖。
  连接后调用 `registerPresenter` 接收发光圆角的唤出信号，直接经统一的 `createWhaleLifecycle.summonPhrases`
  在角落附近安全水域生成一只 `kind: 'phrases'` 实体（`PHRASES_WHALE_KEY`），
  完整复用普通小鲸鱼的自由拖动、水滑回游、随机缩放间距、单击摸摸、双击拍拍与右键开心潜返，
  且独立于「偶尔冒头」和待处理上限（打字与发送均不退场，仅右键或关闭转交/清空附言时潜走）；
  在 `PondOverlay` 的头顶气泡注册表 `WHALE_POPUPS` 中为 `'phrases'` 注册 `PhraseThoughtBubbles`，
  悬停或聚焦时吐出最多 4 枚复用协议 `iconPaths` 的圆形图标泡泡，点击经 `applyPhrase` 破泡追加并触发轻拍反馈，
  按 `⌘Z` 撤销草稿后由 `appliedIds` 自然恢复。
- **水滴音效**：基于标准 Web Audio API 实时合成 8 种轻音色（含摸摸、拍拍与开心潜返），首次用户手势时懒解锁，
  标签不可见或音频受限时静默跳过，停用时关闭 `AudioContext`。

## 验证命令

```sh
pnpm install --frozen-lockfile
npm test
npm run check
npm pack --dry-run --json
```

在工作区根目录执行骨架与注入校验：

```sh
node tools/new-dsh-plugin/cli.mts --check plugins/dsh-whale-post
node tools/dsh-plugin-ts/check-inject.mts plugins/dsh-whale-post
```
