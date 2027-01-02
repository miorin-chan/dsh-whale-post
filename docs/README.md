# 项目文档

- [产品设计](../DESIGN.md)：目标体验、职责边界与可观察验收标准。
- [开发约定](../AGENTS.md)：本仓库开发、测试与发版规则。
- [中文说明](../README.zh.md) · [English README](../README.md)
- [版本记录](../CHANGELOG.md)

## 实现与宿主接口

Host 通过 Cordis `Config` 声明共享偏好，各字段用 `.volatile()` 原位更新。
详情页已有独立控件，因此 Host 在可选的 `settings` 服务上关闭自动生成表单。
Client 注册 `shell.overlay`（`order: 95`）与 `plugins.bundle.config` 两个插槽，
并通过运行时 `ctx.inject(['sidebarActivityHub'], ...)` 弱连接中控台，
不在 `package.json` 的 `dsh.client.inject` 中硬依赖 `@miorin/dsh-activity-hub`。

- **中控台契约**：通过 `isCompatibleHub` 特征检测 `version === 1`、`surface`、`feed` 与 `activate`。
  满足条件后订阅 `feed`，
  仅将 `urgency === 'attention' && interactive === true && !receipt && !navigation` 的条目映射到水面；
  点击通过 `hub.activate(..., { surface: 'overlay', focusFallback })` 转发，
  复用原采集源的 `renderOverlay` 与 `keepMounted`。
  同步时分别判断画面和本地记录是否变化。可见内容不变时复用原快照，持久化数据不变时跳过序列化。
  同键请求换了 `item` 对象时更新画面，以便点击使用最新对象。
  过期记录可以静默清理，保存失败则在下次同步时重试。
- **会话与面板感知**：利用 `shell.overlay` 标准 `usePanelInfo` 在非会话面板自动隐藏。
  隐藏时水面退出 React 画面订阅，后台继续处理提示音、暂潜、排队和回执。
  回到会话页时沿用当前进度。开启「仅提醒后台会话」时，同一批更新从 `ctx.sessions.list` 和中控台读取最新快照，
  以 `(retainedBy.mainView ?? 0) > 0` 识别主视图会话，避免切换会话时误响。
  当条目未提供 `sessionId` 时默认放行，确保第三方或旧版采集源不会漏报。
- **布局测量时机**：窗口、布局观察器和会话切换通知共用下一帧，按最终布局重绑观察器并测量一次。
  几何与全屏覆盖状态都没变时，跳过这次布局引起的同步。
  输入框圆角召唤和拖动起止需要即时坐标，会提前完成待处理的测量。
  中控台请求与会话过滤仍在微任务中一起采样。
- **会话中心绝对像素参考系与侧栏感知**：
  `WhaleSlot` 以会话内容列中心 `contentCenterX(geom) = Math.round((contentLeft + contentRight) / 2)` 为水平原点，
  向左右两侧记录有符号绝对像素偏移 `offsetX` 与绝对纵坐标 `y`（不再按 `[safeLeft, safeRight]` 等比例缩放），
  朝向判断 `facingForPosition` 同样以 `contentCenterX` 为中轴；
  同时在 `collectObservableLayoutBoxes` 中监听 `[data-slot="sidebar"]`、`[data-slot="main"]`、
  `[data-slot="rightbar"]` 与 `[data-chat-flow]`。
  首次冒头、重新拖放或主动切换水域时确定首选落点 `preferredSlot`，持久化时沿用存储中的 `slot` 字段。
  布局重排从首选落点投影，只更新画面上的 `slot`。
  弹窗展开时锁定当前位置，手动覆盖时按视口坐标定位。
  其他小鲸鱼优先保留已有的安全位置。临时让位后，布局恢复、弹窗收起或邻近小鲸鱼移开时会重新检查原位。
  右侧栏处于全屏覆盖态时（`isRightbarFullscreen` 检测 `[data-rightbar-fullscreen]` 或可见的已展开全屏面板），
  宿主仍会在底层保留压缩后的 `rightbarTrack`；水面在此期间冻结 `relayout`、延后冷启动复原与自动冒头，
  并通过帧级 `MutationObserver` 监听 `data-rightbar-fullscreen` 移除，待退出全屏（收起或切回分屏）后再按可见布局重算。
- **会话面板（`conversation.chat.aside`）避让与手动摆放覆盖**：
  布局测量仅通过主对话的 DSH 公开槽位 `[data-slot="conversation.chat.aside"]`（自动忽略零高探测节
  点与嵌入对话）与 `[data-chat-flow]` 感知右上角会话面板（如 Forge 等分栏）的 2D 区域，
  不依赖 Forge 或 `dsh-client-ui-session-panel` 服务。
  「留白水域」与「安静岸边」模式在新冒头、拖放回游、浮标与动态开关面板时自动避让并让已有小鲸鱼平滑滑开让位，
  「自由水面」模式不避让会话面板；`dragOverridesZone` 默认关闭（手动拖放仍服从当前水域与面板让位），
  开启后手动拖放的小鲸鱼在视口边界内保持原位，不受水域切换或面板避让影响。
- **共享偏好**由 `ctx.configForms.get('dsh-whale-post')` 提供。客户端使用
  [`@miorin/dsh-client-preferences/profile`](https://github.com/miorin-chan/dsh-client-preferences/blob/main/README.zh.md)
  迁移旧键并订阅 `skin`（内置款）、`sizeJitter`、`onlyOtherSessions`、
  `suppressAutoExpand`、`casualVisit` 和 `singleVisitor`。
  旧开关接受 `1` / `0` 与 `true` / `false`。
  配置加载时暂用有效旧值或默认值，等待首次配置结果后再恢复已有鲸鱼，避免按临时上限丢掉第二只鲸鱼或重置个体大小。
- **本机偏好与自定义形象**保留
  `dsh.whale-post.{size-percent,custom-image,zone,drag-overrides-zone,max-visible,sound-enabled}.v1`，
  通过 `storage` 事件同步同一浏览器的标签页。
  `dsh.whale-post.skin.v1` 仅用 `custom` 覆盖共享形象，用户切回内置形象时，等 Host 保存成功再解除覆盖。
  导入本机图片时校验白名单 MIME、文件大小与 SVG 安全规则（拒绝脚本与事件属性），保留动图 GIF 原帧，
  静态大图优先按最长边 `512 px` 缩放并在超出存储上限时回退 `256 px`，不上传网络。
- **水面状态持久化（`pond-storage.ts`）**：
  使用版本化键 `dsh.whale-post.pond-state.v1` 保存全部非退场小鲸鱼的 `kind`（仅 `'request' | 'visitor'`）、
`key`、`slot`（`x`、`y`、`offsetX`、`facing`）、`scale`、`spacing`、`pinnedByUser`、
主动召唤标记（`summoned`）与互动计数（`petCount`/`patCount` 或 `interactedViaPond`），
以及 `recentSpawns` 与 `dismissed` 队列；写入按序列化 JSON 去重并在空池时自动清理键，解析时严格校验版本、
有限数值范围与唯一键（旧版残余的 `kind: 'phrases'` 条目升级后静默跳过）。
启动恢复按真实对话页激活时机（`conversationActive`）水合普通小鲸鱼，避免在插件/设置页拿非对话几何覆盖持久化坐标；
中控台异步连接前保留待恢复请求，已解决请求不复活并在宽限期后清理；面板切换或 `pagehide` 卸载时，
经 `projectedRestPoint` 将进行中的拖动/滑行/回游结算到安全落点并落盘。
- **单池容量与 4 级驱逐优先级**：
  `createWhaleLifecycle` 与 `pond-storage.ts` 仅维护 `'request' | 'visitor'` 两种实体且完全不感知 Quick Phrases。
全池严格受 `liveRequests + liveVisitors <= effectiveMaxVisible`（`unlimited` 实际封顶
`UNLIMITED_MAX_VISIBLE = 16`）与普通小鲸鱼配额 `liveVisitors <= (singleVisitor ? 1 : cap)` 约束，
所有在场小鲸鱼按单一 4 级驱逐优先级排序：`0`（`casualVisit` 自动冒头）< `1`（待处理请求，
按 FIFO 队尾优先 `stashRequest` 暂退回队列）< `2`（用户主动召唤 `summoned: true`，
含「招呼一下」与常用附言发光圆角）< `∞`（展开弹窗中的请求 `phase === 'active'`）。
自动冒头永不挤人；请求补位只挤 `0` 级闲鱼、绝不反挤 `2` 级主动召唤；用户主动召唤调用统一 `summonVisitor(hint?)`——
若带 `hint` 且已有普通小鲸鱼停在目标落点 `MIN_WHALE_SPACING` 内则提升为 `summoned: true` 并泛涟漪，
否则按配额与优先级驱逐 1 只（普通鱼满额时先潜远处普通鱼，
总池满时将 FIFO 队尾非弹窗请求暂退回队列并即时更新浮标计数）后在 `hint` 附近破水，
任意小鲸鱼潜完离场均触发 `scheduleRefill()` + `syncVisitorSchedule()` 使暂退的请求自动按原位置补回；
关闭 `casualVisit` 仅清空 `0` 级自动闲鱼，单击 `petWhale`、双击 `patWhale`、右键统一走 `dismissWhale`。
- **常用附言弱连接（`quickPhrases` v1）**：通过 `ctx.inject(['quickPhrases'], ...)` 弱连接 `@miorin/dsh-quick-phrases`，
  不在 `package.json` 声明静态依赖。
  连接后调用 `registerPresenter` 接收发光圆角信号，
  直接转发到 `lifecycle.summonVisitor(hint)` 并返回布尔结果（仅当全池被展开弹窗锁定时返回 `false`，
  交由常用附言临时回落为独立圆泡）；左键圆角经 `onDismiss` 转发到 `lifecycle.dismissVisitorNear(hint)`，
  按与召唤相同的落点判定找到角落旁的普通小鲸鱼并潜走，没有时返回 `false`，
  由常用附言改为召唤；仍在 `emerging` 的小鲸鱼视为刚被移入动作唤出，不会被同一下点击带走；
  视图层在 `PondOverlay` 可见时订阅 `phrasesService.state` 派生 `activePhrasesService`（不订阅击键），
  于 `WHALE_POPUPS.visitor` 中在启用转交且有附言时为**任意**普通小鲸鱼渲染 `PhraseThoughtBubbles`（与 `.dwp-peek`、
  `.dwp-visitor-tip` 共用 `.dwp-popup` CSS 规则），
  关闭转交或清空附言时在场小鲸鱼留在水面并无缝切回 2 秒 `.dwp-visitor-tip`；
  仅在悬停或键盘聚焦时订阅输入框状态并吐出最多 4 枚复用协议 `iconPaths` 的圆形图标泡泡；
  泡泡角度由纯函数 `phraseFan()`（`phrase-fan.ts`）按数量、落点、缩放与视口计算：先取最小倾角，再翻到水面下方，
  角落里改用更大半径、更窄张角的外圈；`hoverWedgePath()` 按附言总数生成透明扇形命中区，
  点破外侧泡泡后指针仍留在悬停范围内；点击经 `applyPhrase` 破泡追加并触发轻拍反馈，
  按 `⌘Z` 撤销草稿后由 `appliedIds` 自然恢复。
- **水滴音效**：基于标准 Web Audio API 实时合成 8 种轻音色（含摸摸、拍拍与开心潜返），
  标签不可见或音频受限时静默跳过，停用时关闭 `AudioContext`。
  在 Chromium 里首次创建 `AudioContext` 会阻塞主线程 100 ms 以上，
  而页面有过一次手势后随时可以启动音频，因此等到第一次出声才创建。
  WebKit 只在手势后几秒内允许启动，创建耗时约 2 ms，所以由首次手势创建。
  代码用 WebKit 独有的 `GestureEvent` 区分两者。
- **涟漪与水花的前后层（`view.tsx`、`styles.ts`）**：涟漪圈平铺在水面上，由 `WaterRippleLayer` 画在所有鲸鱼之后；
  水滴、爱心与星星从水面溅起，由 `WaterSplashLayer` 画在鲸鱼之前，`z-index` 与悬停中的鲸鱼相同、
  DOM 顺序在其后，右键潜走仍被悬停的鲸鱼时也不会被遮住。
  下潜时 `.dwp-body` 全程不透明，沉到水线以下后由 `.dwp-clip` 裁掉；若在水面上淡出，身后的涟漪圈会透过身体显现。
  水下倒影由 `dwp-sub-fade` 单独淡出。
  减少动态效果时身体不下沉，仍用短促淡出。
- **水上精灵合成层约束（`styles.ts`）**：`.dwp-body` 在待机浮水态持续运行 `dwp-float` 变换动画；
  在 Chromium/Blink 中，动画变换子树内部若包含 `filter` 或未提升合成层的非平移 `transform`（缩放、
  旋转、`scaleX(-1)`），会触发离屏降精度重采样，使 Retina 屏幕下的精灵明显发糊。
  因此须维持两条约束：
  ① 精灵阴影与自定义白边统一放在动画子树之外的静止 `.dwp-clip` 上（CSS 先应用 `filter` 再裁 `clip-path`，
  阴影仍在水线处切齐），不给 `.dwp-sprite` 及 `.dwp-body` 后代添加 `filter`；
  ② `.dwp-clip` 内位于 `.dwp-body` 之下的常驻非平移变换层（现为 `.dwp-hover-layer` 与 `.dwp-clip .dwp-flip`，
  以及后续新增的同类层）必须保留 `will-change: transform`（水下 `.dwp-submerged` 本就带模糊折射，不额外提升）；
  ③ 内置角色采用无 `<filter>` 矢量 SVG（`sprites.ts`），「小鲸鱼娘」水上保持 `220×220` 矢量主图与眼窝裁切三态叠层，
  水下折射与倒影绑定 `112×112` 预栅格化 Sharp-YUV WebP（`WHALE_GIRL_SUBMERGED_SPRITE`），
  避免 `#dwp-refract` 逐帧光栅化大量渐变路径。

## 验证命令

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm run check
pnpm pack --dry-run --json
```

在工作区根目录执行骨架与注入校验：

```sh
node tools/new-dsh-plugin/cli.mts --check plugins/dsh-whale-post
node tools/dsh-plugin-ts/check-inject.mts plugins/dsh-whale-post
```
