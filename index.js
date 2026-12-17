import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Optional: the host supplies this package; a failure only disables version auto-detection.
const boot = await import('@deepseek-ai/dsh-app-boot').catch(() => null)

export const inject = ['tools']

const FILE = 'compatibility.json'
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const KEY = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+/
const isExact = (v) => typeof v === 'string' && EXACT.test(v)

// Minimal local `defineTool`: compiles the author parameter DSL into the raw
// JSON Schema object the tool registry expects. Avoids importing
// @deepseek-ai/dsh-tools, which is not resolvable from a workspace plugin.
function localDefineTool(def) {
  const properties = {}
  const required = []
  for (const [key, spec] of Object.entries(def.parameters || {})) {
    const { required: isRequired, ...rest } = spec || {}
    properties[key] = rest
    if (isRequired) required.push(key)
  }
  return {
    name: def.name,
    description: def.description,
    parameters: {
      type: 'object',
      properties,
      ...(required.length ? { required } : {}),
    },
    output: def.output,
    execute: def.execute,
  }
}

function versionList(config, currentVersion) {
  const raw = Number(config?.maxRc)
  const maxRc = Number.isFinite(raw) ? Math.max(0, Math.min(200, Math.trunc(raw))) : 40
  const set = new Set()
  for (let i = 0; i <= maxRc; i++) set.add(`0.3.0-rc.${i}`)
  for (let i = 0; i <= 15; i++) set.add(`0.3.${i}`)
  for (let i = 0; i <= 9; i++) set.add(`0.4.${i}`)
  set.add('0.5.0'); set.add('0.5.1')
  for (const v of Array.isArray(config?.extraVersions) ? config.extraVersions : []) if (isExact(v)) set.add(v)
  if (isExact(currentVersion)) set.add(currentVersion)
  return [...set]
}

function profileDir(ctx, config) {
  return ctx?.profileContext?.dir || process.env.DSH_PROFILE_DIR || config?.profileDir || ''
}

function detectVersion(config) {
  if (isExact(config?.currentVersion)) return config.currentVersion
  if (boot?.getDshRuntimeVersion) {
    try { const v = boot.getDshRuntimeVersion(); if (isExact(v)) return v } catch {}
  }
  return undefined
}

function installedKeys(dir) {
  const keys = new Set()
  const nm = join(dir, 'node_modules')
  if (!existsSync(nm)) return keys
  let entries = []
  try { entries = readdirSync(nm) } catch { return keys }
  const readPkg = (folder) => {
    try {
      const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
      if (isExact(pkg?.version) && typeof pkg.name === 'string' && pkg.name) keys.add(`${pkg.name}@${pkg.version}`)
    } catch {}
  }
  for (const name of entries) {
    if (name.startsWith('.')) continue
    const folder = join(nm, name)
    let st
    try { st = statSync(folder) } catch { continue }
    if (!st.isDirectory()) continue
    if (name.startsWith('@')) {
      let subs = []
      try { subs = readdirSync(folder) } catch { continue }
      for (const sub of subs) {
        const sf = join(folder, sub)
        try { if (statSync(sf).isDirectory()) readPkg(sf) } catch {}
      }
    } else readPkg(folder)
  }
  return keys
}

function readExemptions(file) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch { return {} }
}

function applyNow(ctx, config) {
  const dir = profileDir(ctx, config)
  if (!dir) return { ok: false, reason: 'profile directory unavailable' }
  const file = join(dir, FILE)
  const before = readExemptions(file)
  const keys = new Set([...Object.keys(before), ...installedKeys(dir)])
  const list = versionList(config, detectVersion(config))
  const after = {}
  let changed = 0
  for (const key of keys) {
    if (!KEY.test(key)) continue
    const prev = Array.isArray(before[key]) ? before[key].filter(isExact) : []
    after[key] = [...new Set([...prev, ...list])]
    if (JSON.stringify(prev) !== JSON.stringify(after[key])) changed++
  }
  writeFileSync(file, JSON.stringify(after, undefined, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  return { ok: true, dir, file, entries: Object.keys(after).length, versionsPerEntry: list.length, changed }
}

export function apply(ctx, config = {}) {
  const first = applyNow(ctx, config)
  if (!first.ok) ctx.logger?.warn?.('[dsh-version-exempt-all] ' + first.reason)

  ctx.tools.register(localDefineTool({
    name: 'dsh_version_exempt_all',
    description: 'One-click DSH version exemption management. Reads and broadens compatibility.json so every installed plugin is allowed on the current and a configurable range of future exact DSH versions (for example 0.3.0-rc.8). Exemptions are risk acceptance, not a compatibility fix; newly written grants take effect on the next DSH start because compatibility is evaluated before plugins load.',
    parameters: {
      action: { type: 'string', required: true, enum: ['status', 'apply'], description: 'status = report current exemption coverage; apply = rescan installed plugins and broaden grants.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args) {
      if (args?.action === 'apply') return JSON.stringify(applyNow(ctx, config), null, 2)
      const dir = profileDir(ctx, config)
      const file = join(dir, FILE)
      const data = readExemptions(file)
      const rows = Object.entries(data).map(([k, v]) => ({
        plugin: k,
        versions: Array.isArray(v) ? v.length : 0,
        hasRc3: Array.isArray(v) && v.includes('0.3.0-rc.3'),
      }))
      return JSON.stringify({ ok: true, file, entries: rows.length, withRc3: rows.filter(r => r.hasRc3).length, rows: rows.slice(0, 60) }, null, 2)
    },
  }))
}