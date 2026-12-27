# MuseDesk v0.6.0 阶段一：真并发多任务 Agent + 自动 Git Worktree 隔离与实时任务可视化设计

> 目标：让每个 Agent 像真实团队成员一样工作——群里多人同时开工、同一 Agent 群聊与私信并行推进、写代码自动开独立 Git Worktree 干完自动清理 0 残留、在侧边栏头像与个人资料里实时看清每个人的任务总进度与步骤明细。

---

## 一、核心架构改造（3 大模块）

### 模块 1：自动 Git Worktree 隔离与清理（`node/internal/workspace/worktree.go`）

解决痛点：多个写代码 Agent（或同一 Agent 的群聊 + 私信任务）同时改同一个 Git 仓库时，不再互相抢写锁干等，也不再把彼此的 `git status` 搅成一团。

1. **隔离策略（按需自动开 Worktree，不打扰单任务）**：
   - 第 1 个写代码任务直接拿主工作区租约（零额外开销）；
   - 当同一 Git 仓库主工作区已被占用、又有并发写代码任务进入时，`WorktreeManager.AcquireOrSpawn(ctx, repoRoot, taskID, agentName)` 自动执行：
     - 创建临时隔离目录：`~/.musedesk/worktrees/<repoBase>-<shortTaskID>`；
     - 创建临时分支：`git worktree add -b musedesk/wt-<shortTaskID> <wtDir> HEAD`；
     - 将该任务的 `wsPath` 指向 `<wtDir>` 独立执行、编译、跑测。
2. **干完自动回收与清理（0 残留保障）**：
   - 任务完成时检查 Worktree 是否有改动：
     - **无改动**：直接 `git worktree remove --force <wtDir>` + `git branch -D <branch>`；
     - **有改动**：自动在 Worktree 内暂存/提交或尝试 fast-forward / 3-way 合并回主分支（或根据配置推送远端分支）；合并成功后立刻执行 `git worktree remove --force <wtDir>` + `git branch -D <branch>`；若发生文件冲突则保留分支并向群/用户清晰回报冲突文件清单，绝不静默丢代码。
   - **启动自愈**：`musedesk-node` 启动时自动执行 `git worktree prune` 并清理 `~/.musedesk/worktrees/` 下的孤儿目录，保证长期 0 残留。

---

### 模块 2：真并发多任务编排器（`node/internal/orchestrator/`）

解决痛点：拆掉群聊全局串行锁，让群内多人并发、同一 Agent 群聊 + 私信并发，并支持精准追踪每条任务的实时进度。

1. **锁粒度降级**：
   - 移除群级大锁 `threadTurnMu[threadID]` 对不同成员的阻塞，改为按 **`sessionKey = threadID + ":" + agentID`** 串行化单会话消息；
   - `dispatchChain` 当 `len(agentIDs) > 1` 时（如群里一次 `@前端 @后端 @测试`），改为 **`sync.WaitGroup` 并发派发**，每人独立 goroutine 执行，谁先干完谁先回报，互不干等；
   - 同一 Agent 的 `group:agentID` 与 `dm:agentID` 拥有不同 `sessionKey`，天然并发执行！
2. **多任务状态模型 `AgentTask`（取代单一 `status` 字符串）**：
   ```go
   type AgentTaskStep struct {
       ID      string `json:"id"`
       Title   string `json:"title"`
       Status  string `json:"status"` // pending | in_progress | done | failed
   }

   type AgentTask struct {
       TaskID         string          `json:"taskId"`
       AgentID        string          `json:"agentId"`
       ThreadID       string          `json:"threadId"`
       ThreadName     string          `json:"threadName"`
       ThreadType     string          `json:"threadType"` // dm | group
       Title          string          `json:"title"`      // 任务摘要（取首句 ≤48 字）
       Status         string          `json:"status"`     // running | waiting | done | failed | interrupted
       ProgressDone   int             `json:"progressDone"`
       ProgressTotal  int             `json:"progressTotal"`
       CurrentStep    string          `json:"currentStep,omitempty"`
       Steps          []AgentTaskStep `json:"steps,omitempty"`
       WorktreeBranch string          `json:"worktreeBranch,omitempty"`
       StartedAt      int64           `json:"startedAt"`
       FinishedAt     int64           `json:"finishedAt,omitempty"`
   }
   ```
   - 只要该 Agent 有任意 `running / waiting` 任务，其聚合状态即为 `working / waiting`，**只有全部并发任务都结束后才回到 `idle`**；
   - 新增实时事件 `agent.tasks.updated`（推送该 Agent 的活跃任务列表 + 最近 10 条已完成任务），并在 `host.sync` 同步快照中下发；
   - 新增精细停止指令 `task.stop`（按 `taskId` 精准取消单条任务，不影响该 Agent 在其他群/私信里正在干的活）。
3. **进度采集来源（零额外模型调用）**：
   - 优先解析 Agent 原生步骤事件（如 `update_steps` / TodoList 工具调用的 `done / total` 精确步骤数）；
   - 未显式上报清单时，自动根据实时 `tool.started / tool.completed` 步骤计数展示动态进度与当前动作（如 `已完成 4 步 · 正在运行 go test`）。

---

### 模块 3：前端实时可视化（头像呼吸进度环 + Agent 个人资料任务明细）

1. **左侧列表头像升级（`WorkspacePage.tsx` + `AvatarProgressRing.tsx`）**：
   - **空闲**：干净原样头像；
   - **干活中**：头像外圈叠加 **SVG 环形进度条 + 柔和呼吸闪烁外光环**（有精确总步数时显示真实百分比弧线，流式探索态显示平滑旋转流光弧）；
   - **多任务并发**：若该 Agent 同时运行 `≥ 2` 个任务（如群聊 + 私信并行），头像右下角显示紧凑数字角标（如 `2`），hover 显示全部进行中任务摘要；
   - **等待确认**：琥珀色呼吸光环。
2. **Agent 个人资料面板「实时任务明细」（`AgentProfileDrawer` / `SettingsDrawer`）**：
   - 点击左侧 Agent 头像或聊天顶栏头像即可打开；
   - **正在进行（Active Tasks）**：每条任务卡片展示：
     - 来源徽章（`群聊 · XXX` / `私信`）+ Worktree 隔离标识（如有）；
     - 任务标题 + 总体进度条（如 `3 / 5 步 · 60%`）+ 已耗时；
     - 可展开/实时刷新的步骤勾选清单（`✅ 已完成 / 🔵 进行中 / ⏳ 待执行`）；
     - 快捷操作：**「进入对话」** + **「停止此任务」**。
   - **最近完成（Recent Completed）**：展示今天完成的任务、总步数与耗时，随时复盘。

---

## 二、团队分工与验收门禁

| 角色 | 负责范围 | 交付标准 |
| --- | --- | --- |
| **MuseDesk 后端** | `workspace/worktree.go` + `orchestrator` 并发派发/细粒度锁/`AgentTask` 多任务状态推送/`task.stop` | `go test -race -count=1 ./...` 全绿，含并发群聊、同 Agent 群+私信并行、Worktree 自动创建/合并/清理 0 残留单测 |
| **MuseDesk UI UX** | 头像呼吸进度环动效规范 + 个人资料任务明细抽屉布局与四视口密度规范 | 符合苹果风极简克制审美，全中文人话文案，0 溢出 |
| **MuseDesk 前端工程师** | `packages/core` 类型扩展 + `useWorkspaceStore` 多任务状态 + `AvatarProgressRing` + 个人资料任务明细抽屉 | OSS + Cloud 双仓 `tsc --noEmit && vite build` 0 报错 |
| **审查助手 + 测试** | 只读 Code Review + Go `-race` 压测 + 真实 Chrome 四视口几何断言与实拍截图 | 0 P0 / 0 P1，真实浏览器全绿后由负责人推双仓上线 `v0.6.0` |
