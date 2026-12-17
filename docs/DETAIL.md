# dsh-version-exempt-all — 技术说明 / Technical Detail

## 中文

### 它解决的具体问题

DSH 的插件兼容性门禁在 `plugin-compatibility.ts` 的 `evaluatePluginCompatibility(manifest, exemptions, runtimeVersion)` 中实现：从 manifest 的 `engines.dsh` 或 `dsh` peer 依赖提取要求，与运行时版本比对；不匹配且没有豁免时拒绝加载。豁免的判定是 `exemptedVersions?.includes(runtimeVersion) === true`——精确字符串相等，不是 semver 区间匹配。豁免表来自活动 profile 目录下的 `compatibility.json`，键格式 `包名@版本`，值是运行时版本字符串数组；读取时会跳过非法键。

在 DSH 从 `0.3.0-rc.2` 升到 `0.3.0-rc.3` 时，此前只写了 rc.1/rc.2 的豁免全部失效，所有受影响的插件被拦。本插件一次性写入「当前版本 + 一段未来精确版本」，让覆盖范围内的升级不需要重新补豁免。

### 实现要点

- `index.js` 是纯 ESM。为跨版本自存活，它**不声明** `engines.dsh`，也不声明任何 dsh peer 依赖；因此 DSH 的门禁不会拦它自己。
- 它**不导入** `@deepseek-ai/dsh-tools`（宿主内部包，从 workspace 插件按 Node 解析不到）。本仓库内置 `localDefineTool(def)`：把作者写的参数 DSL 编译成工具注册表需要的原始 JSON Schema（`{type:'object', properties, required}`），并原样带回 `output` 与 `execute`。这满足宿主 `assertToolDefinition` 的要求（`output.render` 是函数、`output.schema` 是受支持的 JSON Schema、`name` 非保留、`timeoutMs` 合法）。
- 可选 `await import('@deepseek-ai/dsh-app-boot').catch(() => null)`：只在宿主提供该包时用于自动探测当前运行时版本；失败不影响加载，只是失去自动探测。
- 版本列表由 `versionList(config, currentVersion)` 生成：`maxRc`（默认 40，夹到 0–200）个 `0.3.0-rc.N`，`0.3.0`–`0.3.15`，`0.4.0`–`0.4.9`，`0.5.0`/`0.5.1`，`extraVersions` 中每个合法精确版本，以及可探测到的当前版本。合法性用正则 `^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$` 校验。
- `profileDir(ctx, config)` 依次取 `ctx.profileContext.dir`、环境变量 `DSH_PROFILE_DIR`、`config.profileDir`。不硬编码任何 profile 路径，因此换机器/换 profile 也能工作。
- `installedKeys(dir)` 扫描 `node_modules` 顶层目录与 `@scope` 子目录的 `package.json`，收集合法 `name@version` 键。
- `applyNow(ctx, config)` 把已有豁免键与已安装键取并集，对每个键把版本列表并集写回；`JSON.stringify(after, undefined, 2) + '\n'`，`mode 0o600`。只增不删。
- `apply(ctx, config)` 在 bundle 激活时调用 `applyNow`，随后注册工具 `dsh_version_exempt_all`（`status` / `apply`）。

### 时序约束（必须理解）

DSH 在加载插件模块**之前**就用 `compatibility.json` 判兼容性。所以首次安装这一步，插件写的豁免救不了本轮已被拦的插件——必须重启一次 DSH。重启后预写版本生效；之后在覆盖范围内的升级无需补写。

### 配置（cordis.patch.yml 的 config 块）

- `maxRc`：number，默认 40，预授权的最高 `0.3.0-rc.N`。
- `extraVersions`：string[]，默认空，追加任意合法精确版本。
- `currentVersion`：string，覆盖运行时版本探测。
- `profileDir`：string，覆盖 profile 目录探测。

### 安装与验证步骤（含真实回执口径）

1. 先备份 profile 的 `compatibility.json`（安装/更新任何插件都会重放整棵依赖树，可能冲掉本地补丁）。
2. `plugin_manager` → `install_bundle`，target 传仓库根目录绝对路径。若返回 `already-installed`，用 `list_plugins` 找到 `entryId` 为 `include:dsh-version-exempt-all` 的条目，先 `set_plugin(enabled=false)` 再 `set_plugin(enabled=true)`。
3. 重启 DSH 一次。
4. 验证：`list_version_exemptions` 各键应含当前版本；调用 `dsh_version_exempt_all(status)`，`withRc3` 应等于 `entries`；重启后原被拦插件应为启用并能跑通一次真实操作。

### 风险与回滚

豁免是风险接受而非兼容性修复：允许加载不代表 API 变化后行为正确；宽范围还预先授权了尚不存在的未来版本。每次升级后请逐项验证。所有写入都是合并，从不删除；回滚只需用 profile 下 `exempt-all-backup-<timestamp>/` 中的备份覆盖 `compatibility.json`。

---

## English

### The exact problem

DSH's plugin compatibility gate lives in `plugin-compatibility.ts` as `evaluatePluginCompatibility(manifest, exemptions, runtimeVersion)`: it extracts requirements from `engines.dsh` or the `dsh` peer dependency and compares them with the runtime version; a mismatch without an exemption blocks loading. Exemption checks use `exemptedVersions?.includes(runtimeVersion) === true` — exact string equality, not a semver range. The exemption table comes from `compatibility.json` in the active profile directory, keyed `package@version` with arrays of runtime-version strings; invalid keys are skipped on read.

When DSH moves from `0.3.0-rc.2` to `0.3.0-rc.3`, grants that only listed rc.1/rc.2 all stop matching and affected plugins are blocked. This bundle writes the current version plus a range of future exact versions in one go, so in-range upgrades need no re-exemption.

### Implementation notes

- `index.js` is pure ESM. To survive across versions it declares **no** `engines.dsh` and **no** dsh peer dependency, so the gate never blocks the bundle itself.
- It does **not import** `@deepseek-ai/dsh-tools` (a host-only package unresolvable from a workspace plugin). This repo includes `localDefineTool(def)` that compiles the author parameter DSL into the raw JSON Schema expected by the tool registry (`{type:'object', properties, required}`) and passes `output`/`execute` through. This satisfies the host's `assertToolDefinition` (`output.render` is a function, `output.schema` is a supported JSON Schema, `name` is not reserved, `timeoutMs` is valid).
- Optional `await import('@deepseek-ai/dsh-app-boot').catch(() => null)` is used only to auto-detect the current runtime version when the host provides it; failure only disables detection, not loading.
- Version list from `versionList(config, currentVersion)`: `maxRc` (default 40, clamped 0–200) entries `0.3.0-rc.N`, `0.3.0`–`0.3.15`, `0.4.0`–`0.4.9`, `0.5.0`/`0.5.1`, every valid exact version in `extraVersions`, plus the detected current version. Validity uses `^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$`.
- `profileDir(ctx, config)` checks `ctx.profileContext.dir`, env `DSH_PROFILE_DIR`, then `config.profileDir`. No profile path is hard-coded, so it works across machines/profiles.
- `installedKeys(dir)` scans top-level `node_modules` folders and `@scope` subfolders' `package.json`, collecting valid `name@version` keys.
- `applyNow(ctx, config)` unions existing exemption keys with installed keys and merge-writes each key's version list: `JSON.stringify(after, undefined, 2) + '\n'`, `mode 0o600`. Additive only.
- `apply(ctx, config)` calls `applyNow` at bundle activation and registers the tool `dsh_version_exempt_all` (`status` / `apply`).

### Timing constraint (must understand)

DSH evaluates `compatibility.json` **before** loading plugin modules, so the exemption written during the first install cannot rescue plugins already blocked in that same start — restart DSH once. After the restart the pre-written versions apply; later in-range upgrades need no rewrite.

### Configuration (config block in cordis.patch.yml)

- `maxRc`: number, default 40, highest `0.3.0-rc.N` pre-authorized.
- `extraVersions`: string[], default empty, any valid exact versions to add.
- `currentVersion`: string, overrides runtime-version detection.
- `profileDir`: string, overrides profile-directory detection.

### Install & verification (with real receipt semantics)

1. Back up the profile's `compatibility.json` first (installing/updating any plugin replays the whole dependency tree and may overwrite local patches).
2. `plugin_manager` → `install_bundle` with target = absolute repo-root path. If it returns `already-installed`, find the entry with `entryId` `include:dsh-version-exempt-all` via `list_plugins`, then `set_plugin(enabled=false)` followed by `set_plugin(enabled=true)`.
3. Restart DSH once.
4. Verify: `list_version_exemptions` keys should include the current version; call `dsh_version_exempt_all(status)` and `withRc3` should equal `entries`; after restart previously blocked plugins should be enabled and able to run one real operation.

### Risk & rollback

An exemption is risk acceptance, not a compatibility fix: allowing load does not guarantee correct behavior after API changes, and the broad range pre-authorizes future versions that do not exist yet. Verify after every upgrade. All writes are merges and never delete; rollback by restoring `compatibility.json` from `exempt-all-backup-<timestamp>/` under the profile.