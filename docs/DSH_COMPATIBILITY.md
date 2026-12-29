# DSH 宿主兼容

v1.11.6 在既有 **0.2.1-rc.2 / rc.3** 基础上增加 **0.3.0-rc.3 / rc.4**。本次没有变更插件运行时、工具名、配置键、账本格式或权限默认值；主要补齐版本声明、lockfile 与真实宿主验收入口。本版发行包包含这次适配，旧 v1.11.5 Release 附件不包含它。

`engines.dsh` 保留原有 0.2.x 安装范围，新增 0.3 部分只列 rc.3 和 rc.4。宿主优先用 engines 判断兼容；存在 engines 时不会再用 DSH peers 限制范围，因此不采用 PR 原先直接放行所有 0.3 的上界。DSH tools peer 明列四个测试版本；schemastery 接受旧版 3.18.5 与新宿主使用的 ~3.20.1。未验收的 0.3 版本不自动放行，也不写入 compatibility.json 豁免。

0.3 宿主需要 Node **^24.22.3 或 >=26.13.1**；验收固定使用 24.22.3，并在隔离宿主目录安装 pnpm 11.25.0，避免依赖 runner 或用户的全局包管理器。插件的旧宿主/独立 CLI 原有 Node 24+ 要求保留。

## 模式与工具可见性

0.3.0-rc.3 起，官方 `chat` 预设只允许 `web_search`、`web_fetch`。请在 **standard 标准模式新建会话**使用本插件；`sdk-preset` 也应选择 standard。安装成功不代表聊天模式会展示插件工具。本插件不替换预设、绕过允许清单或继承其他插件授权。[官方迁移指南](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.3/docs/upgrade-guide/v0.3.0-rc.2/chat-tools/guide.zh.md)

## 验收入口与范围

- 原生宿主矩阵：Windows / Linux / macOS × 四个固定版本。对打包后的插件检查真实 manifest/bundle 门禁、注册、输入与输出 schema、策略拒绝、渲染、卸载；0.3 使用官方 native root 与批处理协议，旧版保留其原生协议。
- 0.3 真实 CLI：官方 npm CLI 在新的 DSH_HOME/profile 离线安装 TGZ，逐文件核对安装字节，不使用开发源码链接或版本豁免；合成模型适配器驱动真实 Agent/Session/ToolRuntime，覆盖手账保存、人格 read/select/skip、提问准备与实际 assistant 消息、关闭开关和回答后的实验复核。该入口也在三系统矩阵运行。
- 平台素材与模型响应均为合成；不调用真实 B站或模型，不验证真实观影质量、模型训练、GPU、媒体推理、桌面 UI、市场一键安装或真实账号写入。CI 的每个报告绑定自己的提交与安装包哈希，不能拿源码演示代替最终包结果。

```sh
npm ci --ignore-scripts
npm run check
npm test
node scripts/install-dsh-test-host.mjs 0.3.0-rc.4
mkdir -p work/packed
npm pack --ignore-scripts --pack-destination work/packed
tar -xzf work/packed/dsh-bili-humanism-1.11.6.tgz -C work/packed
# 将 DSH_TEST_PLUGIN_ROOT 指向 work/packed/package，DSH_TEST_PACKAGE_TGZ 指向上面的 TGZ
node scripts/test-dsh-host.mjs
node scripts/test-dsh-cli.mjs
```

`DSH_HOST_MODULE_ROOT` 可指定隔离模块目录（默认 work/dsh-host）；官方宿主包必须同版。旧版基础检查同样用 `install-dsh-test-host.mjs` 安装相应版本。具体执行状态见该提交的 [DSH compatibility Actions](https://github.com/InariNGT-Ofiicial/dsh-bili-humanism/actions/workflows/dsh-compat.yml) 和仅含测试摘要的报告，不能把矩阵配置本身当成通过证据。

## 回退

本次不迁移插件账本；保留完整私人 dataDir、手账、人格、授权额度和持久暂停，不删库或自动解除暂停。回退到旧 v1.11.5 安装包时，同时使用其已验收的 0.2.1 宿主；不要用兼容豁免强行运行。宿主 0.3 自身的会话存储变更应按官方迁移说明处理，不能推定旧宿主可读取新会话。隔离验收不读取或修改生产 profile。
