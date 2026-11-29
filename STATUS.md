# dsh-infinite-gen-4-fix 状态底账

- **当前版本**：`0.5.3-fix.2`（基于上游 `qilingzon/dsh-infinite-gen-4` `v0.5.3`）
- **本地权威仓库**：`E:\DSH\dsh-infinite-gen-4-fix`
- **GitHub 仓库**：`https://github.com/sxczzl2008/dsh-infinite-gen-4-fix`
- **桌面端挂载位置**：`E:\DSH\home\profiles\desktop\node_modules\dsh-infinite-gen-4-fix`（在 `E:\DSH\home\profiles\desktop\package.json` 中以 `file:E:/DSH/dsh-infinite-gen-4-fix` 挂载）
- **必同步的本地备份目录（每次更新维护均需同步刷新）**：
  1. `E:\Gemini garage\EraTW_AI\dsh-infinite-gen-4-fix`
  2. `C:\Users\sxczz\OneDrive\文档\AI相关杂物\dsh-infinite-gen-4-fix`

## 已验证事实（2026-11-29）
- 新增 `host-compat.js`，移除静态快照 `preset-rows.js`，改为运行期动态派生宿主 `standard` 预设并兼容外部 `baseUrl` 下的 `skill-filesystem` 路径（适配 Cordis `__jsExpr`）。
- 按 `typeof projections.acquire === "function"` 自动适配 DSH `0.2.2+` 的 `stateSchema + wire` 协议与旧版 `schema + view` 协议，恢复前端 `useProjection("armor")` 实时状态徽标。
- 统一 `agentPresets`、`webServer`、`sessionProjections` 软绑定与热重载清理，缺省服务下可静默退化且无空转定时器。
- 已对接本机真实 `app.asar`（`0.2.2-rc.5`）完成 7 项离线全链路验证（预设动态派生、wire 投影折叠、旧版兼容、headless 退化、热重载、前端徽标渲染）。

## 下一步
- 重启 DSH 桌面端后，在「设置 → Agent 预设」确认「破甲模式」无红标，新建会话确认底部「破甲已开启 · 无限四代」徽标随回复正常闪烁。
