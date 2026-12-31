# Task chime 任务提示音

English summary: *Task chime* plays a soft synthesized chime in the DSH Web
page when a conversation finishes its work (rising two-note chime) or starts
waiting for you (triple pulse): a question to answer, a tool call to approve,
or a plan to review. It reads the same Session status table that drives the
sidebar's built-in state dots, and every setting is live-synced from the
plugin's configuration.

## 它做什么

- **任务完成提示音**：一个会话结束当前工作（运行状态从“进行中”变为结束，
  且没有等待中的交互、也没有仍在运行的子代理）时，播放一段柔和的双音
  上升提示音（E5 → B5，正弦波）。声音经 600ms 防抖，若工作马上恢复或
  出现待处理交互，则自动取消。
- **需要处理提示音**：会话等待你回答问题（`ask_user_question`）、批准
  工具调用或审查计划时，播放三连短促脉冲音（D5，三角波），与完成音
  有明显区分。
- **状态点（1.1.0 新增）**：在会话行渲染状态点——绿色表示完成、琥珀
  色表示等待处理、红色表示完成但出错、转圈表示进行中。状态点通过
  标准 `sidebar.session.row.leading` 插槽渲染：原生侧边栏中该插槽仅在
  空闲行渲染（本插件返回空，不与内置圆点重复）；在替换了会话列表渲
  染的第三方插件（如对话分类插件）的侧边栏中，则补上状态点。读取的
  正是驱动提示音的同一份状态数据，声音与圆点总是同步。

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
防抖取消与两种提示音的触发逻辑。

## 许可

MIT