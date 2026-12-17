# dsh-version-exempt-all · DSH 全插件版本豁免

version 1.0.0 · MIT · 适用于任意 DSH 版本

> 中文：一键为 DeepSeek Harness（DSH）中所有已安装插件写入宽范围精确版本豁免，让因版本门禁失败的插件恢复加载；覆盖范围内的 DSH 升级无需再次补豁免。
> English: One-click, upgrade-proof exact-version exemptions for every installed DeepSeek Harness (DSH) plugin. Plugins blocked by the version gate load again, and DSH upgrades within the covered range need no re-exemption.

> ⚠️ 豁免 = 风险接受，不是兼容性修复。见下方 Risk 一节。

## 目录 / Contents

- 中文说明：背景 / 主要功能 / 工作原理 / 安装 / 使用方法 / 配置项 / 覆盖版本 / 风险 / 验证 / 回滚 / FAQ
- English: Why / Features / How it works / Install / Usage / Config / Coverage / Risk / Verify / Rollback / FAQ

---

## 中文说明

### 背景

DSH 加载插件前会用 engines.dsh（或 dsh peer 依赖）与当前运行时版本比对；不匹配就拒绝加载，即使插件本身能正常工作。豁免记录在活动 profile 的 compatibility.json 中，形式是 包名@版本 → [允许的运行时版本字符串]。匹配是精确字符串比较（exemptedVersions.includes(runtimeVersion)），不是 semver 区间。

DSH 升级到新版本（例如 0.3.0-rc.3）后，只覆盖 0.3.0-rc.1/rc.2 的旧豁免不再命中，插件会集体失效。本插件把当前及未来一段版本一次性写进豁免表，避免每次升级手动补写。

### 主要功能

1. 一键全量豁免：激活时扫描 node_modules 顶层与 @scope 下的所有包，把每个 package@version 与已存在的键一起写入宽范围版本列表；合并写入，不删除任何已有键或版本。
2. 面向未来的版本预置：默认预授权 0.3.0-rc.0–rc.40、0.3.0–0.3.15、0.4.0–0.4.9、0.5.0、0.5.1，外加自动探测到的当前运行时版本。范围内升级免补豁免。
3. Agent 工具 dsh_version_exempt_all：status 查看覆盖情况，apply 立即重扫并补齐新装插件，无需等待重启。
4. 跨版本自存活：插件自身不声明 engines.dsh / dsh peer 依赖，且不依赖宿主包 @deepseek-ai/dsh-tools（内部用本地最小 defineTool 实现），任意 DSH 版本都能加载。
5. 安全落盘：JSON 缩进 2 空格加末尾换行，文件权限 0o600；只改 compatibility.json，不动插件源码。
6. 可回滚：每次都是合并写入；回滚备份目录在 profile 下的 exempt-all-backup-时间戳。

### 工作原理

DSH 启动 → 读 compatibility.json 做兼容性判定（早于插件加载）→ 加载 bundle 调用 apply()：扫描 node_modules 得到已安装键；已有键并集已安装键；生成版本列表 = maxRc 范围 + 固定范围 + extraVersions + 当前版本；并集写回 compatibility.json；注册工具 dsh_version_exempt_all → agent 可调用 status / apply。

关键时序：兼容性判定发生在插件模块加载之前。首次安装时插件自己写的豁免救不了当轮已被拦下的插件，首次需要重启一次 DSH。重启后预写豁免生效，范围内后续升级不再需要补写。

### 安装

1. 克隆本仓库到本地任意目录。
2. 先备份活动 profile 的 compatibility.json（以及你关心的本地插件补丁）：安装/更新任何 DSH 插件会重放整棵依赖树，可能冲掉手工补丁。
3. 用 DSH 插件管理器安装本 bundle（仓库根目录即 bundle 根目录）：工具 plugin_manager → install_bundle，target 传仓库根目录的绝对路径；或用 DSH 界面选择该目录。
4. 若报 already-installed：在 list_plugins 找到 entryId 为 include:dsh-version-exempt-all 的条目，依次 set_plugin(enabled=false) 再 set_plugin(enabled=true) 重载。
5. 重启 DSH 一次，使首次写入的豁免在下一轮加载前生效。

### 使用方法

工具名 dsh_version_exempt_all。action=status 返回 compatibility.json 路径、条目数、含当前版本条目数及前 60 条明细；action=apply 立即重扫已安装插件并把豁免并集写回，返回写入统计。

agent 调用示例：dsh_version_exempt_all(action 为 status)；dsh_version_exempt_all(action 为 apply) 用于新装插件后一键补齐。

status 输出示例（节选）：ok 为 true，file 指向 profiles/desktop/compatibility.json，entries 595，withRc3 595。

### 配置项

在 cordis.patch.yml 本插件 config 下修改：

maxRc（number，默认 40）：预授权的 0.3.0-rc.N 最大值，夹到 0–200。
extraVersions（string[]，默认空）：追加的合法精确版本字符串。
currentVersion（string，默认自动）：覆盖运行时版本探测。
profileDir（string，默认自动）：覆盖 profile 目录探测。

profile 目录自动探测顺序：ctx.profileContext.dir → 环境变量 DSH_PROFILE_DIR → config.profileDir。

### 默认覆盖版本

- 0.3.0-rc.0 … 0.3.0-rc.40（maxRc 可调）
- 0.3.0, 0.3.1, … 0.3.15
- 0.4.0, 0.4.1, … 0.4.9
- 0.5.0, 0.5.1
- 当前实际运行时版本（可探测到时）
- extraVersions 中的任意合法精确版本

### 风险与边界（Important）

- 豁免不等于兼容：它只告诉 DSH 允许加载。API 变化后插件可能崩溃、行为异常甚至数据损失。请自行承担风险，每次升级后逐项验证。
- 宽范围是有意的：预授权了尚不存在的未来 DSH 版本，目的是范围内升级免维护；你接受的是未来版本上也强制加载。
- 首次需重启：兼容性判定早于插件加载，首轮被拦插件只能等重启后放行。
- 不修改插件代码：本插件只写 compatibility.json，不修复插件自身缺陷。
- 安装会重放依赖树：安装/更新其它插件可能覆盖本地补丁，操作前请备份。

### 验证

- plugin_manager → list_version_exemptions：各键版本列表应包含当前运行时版本（如 0.3.0-rc.3）。
- 调用 dsh_version_exempt_all 的 status：withRc3 应等于 entries。
- 重启 DSH 后确认原先被拦插件显示为启用，并各自跑一次真实操作。

### 卸载与回滚

1. 用插件管理器禁用/卸载本 bundle（精确 entryId include:dsh-version-exempt-all）。
2. 如需撤销豁免：从 profile 目录的 exempt-all-backup-时间戳 目录恢复备份的 compatibility.json。
3. 本插件从不删除条目或版本，恢复备份即可完全回退。

### 常见问题

- Q：装完没生效？A：首次必须重启 DSH 一次；之后用 apply 可即时补齐新插件。
- Q：报 already-installed？A：用 list_plugins 找 include:dsh-version-exempt-all，先 disable 再 enable。
- Q：提示 dsh-tools 找不到？A：本版本已移除该依赖；若副本仍报错请更新到最新版本。
- Q：能否预写任意未来版本？A：在 extraVersions 写合法精确版本字符串（如 0.3.0-rc.8），不能写区间。

---

## English

### Why

Before loading plugins, DSH compares each plugin's engines.dsh (or dsh peer dependency) with the running runtime version. A mismatch blocks the plugin even when it would otherwise work. Exemptions live in the active profile's compatibility.json as package@version → [allowed runtime versions], and matching is an exact string comparison (exemptedVersions.includes(runtimeVersion)), not a semver range.

After a DSH upgrade (e.g. to 0.3.0-rc.3), old grants that only listed 0.3.0-rc.1/rc.2 stop matching and plugins break. This bundle pre-writes the current plus a range of future versions in one shot, so upgrades no longer need manual re-exemption.

### Features

1. One-click exemption for everything: on activation it scans all packages at the top level of node_modules and under @scope, writing a broad version list for every package@version plus every existing key. Merge-only, never removes entries.
2. Future-proof version grants: pre-authorizes 0.3.0-rc.0–rc.40, 0.3.0–0.3.15, 0.4.0–0.4.9, 0.5.0, 0.5.1 by default, plus the detected current runtime version. In-range upgrades need no new exemption.
3. Agent tool dsh_version_exempt_all: status reports coverage; apply immediately rescans and backfills newly installed plugins without a restart.
4. Survives DSH upgrades: the bundle declares no engines.dsh / dsh peer dependency and does not depend on the host-only @deepseek-ai/dsh-tools (it uses a tiny local defineTool), so it loads on any DSH version.
5. Safe writes: 2-space JSON plus a trailing newline, mode 0o600; only compatibility.json is touched, never plugin source.
6. Reversible: every write is a merge; rollback copies live in exempt-all-backup-timestamp under the profile.

### How it works

DSH start → read compatibility.json for the compatibility gate (before plugins load) → load bundle and run apply(): scan node_modules for installed keys; union with existing keys; build version list = maxRc range + fixed ranges + extraVersions + current version; merge-write compatibility.json; register tool dsh_version_exempt_all → agent may call status / apply.

Critical timing: the gate runs before plugin modules load, so the exemption this bundle writes cannot rescue plugins already blocked in that first start — restart DSH once after the first install. After the restart the pre-written grants apply, and later in-range upgrades need no rewriting.

### Install

1. Clone this repo anywhere.
2. Back up the active profile's compatibility.json (and any local plugin patches) first — installing/updating any DSH plugin replays the whole dependency tree and may overwrite hand patches.
3. Install the bundle with the DSH plugin manager: plugin_manager → install_bundle, target = absolute path of the repo root; or pick the folder in DSH's plugin UI.
4. If it reports already-installed: find the entry whose entryId is include:dsh-version-exempt-all via list_plugins, then set_plugin(enabled=false) followed by set_plugin(enabled=true).
5. Restart DSH once so the first write takes effect before the next load.

### Usage

Tool dsh_version_exempt_all. action=status reports the compatibility.json path, entry count, count covering the current version, and the first 60 rows. action=apply rescans installed plugins now and merge-writes grants, returning write stats.

Example agent calls: dsh_version_exempt_all with action status; with action apply to backfill after installing plugins.

Sample status output (excerpt): ok true, file pointing to profiles/desktop/compatibility.json, entries 595, withRc3 595.

### Configuration

Edit under this plugin's config in cordis.patch.yml:

maxRc (number, default 40): highest 0.3.0-rc.N pre-authorized, clamped to 0–200.
extraVersions (string[], default empty): additional valid exact version strings.
currentVersion (string, default auto): override runtime-version detection.
profileDir (string, default auto): override profile-directory detection.

Profile detection order: ctx.profileContext.dir → env DSH_PROFILE_DIR → config.profileDir.

### Default version coverage

- 0.3.0-rc.0 … 0.3.0-rc.40 (maxRc adjustable)
- 0.3.0, 0.3.1, … 0.3.15
- 0.4.0, 0.4.1, … 0.4.9
- 0.5.0, 0.5.1
- The actual current runtime version when detectable
- Any valid exact versions in extraVersions

### Risk (important)

- Exemption is not compatibility: it only tells DSH to allow loading. After API changes a plugin may crash, misbehave, or cause data loss. Use at your own risk and verify after every upgrade.
- The broad range is intentional: future, not-yet-existing DSH versions are pre-authorized so upgrades stay maintenance-free. You accept forced loading on those future versions.
- First restart required: the gate precedes module loading, so first-start blocked plugins only load after a restart.
- No plugin code is modified: this bundle only writes compatibility.json and fixes no plugin defects.
- Installs replay the dependency tree: installing/updating other plugins can overwrite local patches — back up first.

### Verification

- plugin_manager → list_version_exemptions: each key's version list should include the running version (e.g. 0.3.0-rc.3).
- Call dsh_version_exempt_all with action status: withRc3 should equal entries.
- After restarting DSH, confirm previously blocked plugins show as enabled and run one real operation for each.

### Uninstall / rollback

1. Disable/uninstall the bundle in the plugin manager (exact entryId include:dsh-version-exempt-all).
2. To revoke grants, restore the backed-up compatibility.json from exempt-all-backup-timestamp under the profile.
3. This bundle never deletes entries or versions, so restoring the backup fully reverts.

### FAQ

- Q: No effect after install? A: Restart DSH once; afterwards use apply to backfill new plugins instantly.
- Q: already-installed? A: Find include:dsh-version-exempt-all via list_plugins, then disable and re-enable.
- Q: dsh-tools not found? A: This version has removed that dependency; update to the latest if your copy still shows it.
- Q: Can I pre-authorize an arbitrary future version? A: Put a valid exact version in extraVersions (e.g. 0.3.0-rc.8); ranges are not accepted.

---

## License

MIT.

Repository: https://github.com/changtianfeiyun/dsh-version-exempt-all