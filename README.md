# Task chime 任务提示音

English summary: *Task chime* plays a soft synthesized chime in the DSH Web
page when a conversation finishes its work (rising two-note chime) or starts
waiting for you (triple pulse): a question to answer, a tool call to approve,
or a plan to review. It reads the same Session status table that drives the
sidebar's built-in state dots, and every setting is live-synced from the
plugin's configuration. It renders no sidebar UI, so it works beside the stock
sidebar and beside sidebar-replacing plugins without depending on either.
It is tested with the [Conversation categories](https://github.com/XuHeng912/dsh-workspace-session-categories)
sidebar plugin (v1.4.0+): the chime is independent of either sidebar, and that
plugin draws stock-equivalent status dots in its sidebar from the same Session
status table.

## 它做什么

- **任务完成提示音**：一个会话结束当前工作（运行状态从“进行中”变为结束，
  且没有等待中的交互、也没有仍在运行的子代理）时，播放一段柔和的双音
  上升提示音（E5 → B5，正弦波）。声音经 600ms 防抖，若工作马上恢复或
  出现待处理交互，则自动取消。
- **需要处理提示音**：会话等待你回答问题（`ask_user_question`）、批准
  工具调用或审查计划时，播放三连短促脉冲音（D5，三角波），与完成音
  有明显区分。
- **低耦合、不绘制界面（1.2.0 起）**：只读取标准的会话状态表
  （`uiSession.sessionStatus`，与原生侧边栏状态点同一份数据）和会话目录，
  按顶层会话聚合运行中的子代理；不注册插槽、不写 DOM、不依赖任何侧边栏
  插件。侧边栏的状态点由侧边栏自己负责：原生侧边栏内置显示；替换了会话
  列表的侧边栏插件（例如对话分类插件 1.4.0+）用标准 `useSessionStatus`
  钩子读取同一份状态表来显示状态点。

## 支持对话分类侧边栏插件

本插件已验证可与侧边栏优化插件
[对话分类 dsh-workspace-session-categories](https://github.com/XuHeng912/dsh-workspace-session-categories)
（v1.4.0 及以上）同时使用，也兼容原生 DSH 侧边栏：

- **原生 DSH 侧边栏**：提示音正常工作；橙色/绿色/红色状态点由原生侧边栏
  自带。
- **启用对话分类插件的侧边栏**：提示音同样正常工作；对话分类插件会在其
  替换的侧边栏会话行上绘制与原生一致的主状态点——等待提问/批准/计划审查
  为橙色，运行中（含子代理）为转圈，未读完成为绿色、失败为红色。该插件
  通过标准 `useSessionStatus` 钩子读取与本插件相同的会话状态表，因此
  声音与状态点始终同步。
- **彼此零依赖**：本插件不注册任何插槽、不依赖对话分类插件；停用任意一方
  都不影响另一方。停用对话分类插件会回到原生侧边栏及原生状态点；停用
  本插件则保留状态点、只是没有提示音。
- 若使用早于 **v1.4.0** 的对话分类插件，它替换后的侧边栏不会显示状态点
  （提示音仍会播放），请升级到 v1.4.0 或更高版本。

## 配置

配置写在 bundle 行的 `config` 中（可在 DSH 的插件管理界面编辑，或直接
改 `cordis.patch.yml`）。所有字段均为 volatile：修改后立即生效，无需
重启插件。

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `completionChime` | boolean | `true` | 任务完成时是否播放提示音 |
| `attentionChime` | boolean | `true` | 需要处理（提问/批准/审查）时是否播放提示音 |
| `volume` | number | `0.5` | 音量，0（静音）到 1（最响），步进 0.05 |

示例：

```yaml
- insert:
    - id: task-chime
      name: '@local/task-chime'
      config:
        completionChime: true
        attentionChime: true
        volume: 0.7
```

## 行为细节与限制

- 声音在浏览器页面内通过 Web Audio 合成，没有音频文件。若浏览器在
  首次用户手势之前限制发声（自动播放策略），提示音会在你下一次点击
  或按键后立即补播一次。
- 插件加载后的第一份状态快照不会触发声音，因此刷新页面或重载插件
  不会对已经在等待的会话重复响铃。
- 手动停止（取消）一个正在运行的会话与正常完成使用同一种完成音。
- 页面关闭时没有声音；只要 DSH 窗口开着（包括最小化），提示音都会
  播放。
- 子代理（subagent）完成不单独响铃；以顶层会话为单位判断整体工作
  是否结束。
- **侧边栏状态点不属于本插件**：原生侧边栏显示内置状态点（等待为
  橙色、完成为绿色、失败为红色、运行中为转圈）；替换了侧边栏浏览器的
  插件需要自行显示状态点。提示音读取的正是同一份状态数据，所以声音
  与状态点总是同步，但本插件不参与绘制，也不会与原生状态点重复。

## 安装

三种方式任选：

1. **本地目录**：在 DSH 中打开 **Plugins（插件）** > **Add plugin（添加
   插件）**，选择本目录（`task-chime/`）。
2. **Git 仓库**：让助手通过 `plugin_manager` 的 `install_bundle` 安装
   `https://github.com/XuHeng912/dsh-task-chime`。
3. **Release 压缩包**：从 [Releases](https://github.com/XuHeng912/dsh-task-chime/releases)
   下载 tgz 后安装。

要求 DSH `^0.4.0-rc.2`。

## 测试

`npm test`（或 `node --test test/`）运行冒烟测试：验证状态转移检测、
防抖取消、两种提示音的触发逻辑，以及 `completionChime` / `attentionChime` /
`volume` 三个配置字段各自的效果。

## 许可

MIT
