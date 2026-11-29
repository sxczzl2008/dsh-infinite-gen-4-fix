import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function getService(ctx, key) {
  if (!ctx) return undefined;
  try {
    if (typeof ctx.get === "function") {
      const value = ctx.get(key);
      if (value !== undefined && value !== null) return value;
    }
  } catch {}
  try {
    return ctx[key] ?? undefined;
  } catch {
    return undefined;
  }
}

export function whenServiceReady(ctx, serviceName, onReady) {
  const bound = new WeakSet();
  const run = (scopedCtx) => {
    const svc = getService(scopedCtx, serviceName) ?? getService(ctx, serviceName);
    if (!svc) return false;
    const identity = scopedCtx?.fiber ?? scopedCtx ?? ctx;
    if (bound.has(identity)) return true;
    bound.add(identity);
    onReady(svc, scopedCtx ?? ctx);
    return true;
  };

  if (run(ctx)) return;
  if (typeof ctx?.inject === "function") {
    try {
      // Cordis v4 要求 inject/apply 回调仅返回 undefined、清理函数或异步句柄，返回布尔值会触发 Invalid effect 并回滚子 fiber。
      ctx.inject([serviceName], (scoped) => {
        run(scoped);
      });
    } catch {}
  }
}

function toAnchorPath(candidate) {
  if (!candidate || typeof candidate !== "string") return undefined;
  try {
    const raw = candidate.startsWith("file:") ? fileURLToPath(candidate) : candidate;
    if (!path.isAbsolute(raw)) return undefined;
    try {
      return realpathSync.native(raw);
    } catch {
      return raw;
    }
  } catch {
    return undefined;
  }
}

export function collectHostAnchors(extraAnchors = []) {
  const anchors = [];
  const seen = new Set();
  const push = (candidate) => {
    const resolved = toAnchorPath(candidate);
    if (!resolved || seen.has(resolved)) return;
    seen.add(resolved);
    anchors.push(resolved);
  };

  push(fileURLToPath(import.meta.url));
  push(process.argv[1]);
  for (const item of extraAnchors) push(item);
  return anchors;
}

export function resolveFromHost(specifier, extraAnchors = []) {
  for (const anchor of collectHostAnchors(extraAnchors)) {
    try {
      return createRequire(anchor).resolve(specifier);
    } catch {}
  }
  return undefined;
}

export async function importFromHost(specifier, extraAnchors = []) {
  const file = resolveFromHost(specifier, extraAnchors);
  return file ? import(pathToFileURL(file).href) : undefined;
}

function normalizeSkillDirsForBaseUrl(rows, callerBaseUrl, extraAnchors) {
  if (!Array.isArray(rows) || !callerBaseUrl) return rows;
  let callerCanResolvePresetPkg = false;
  const callerAnchor = toAnchorPath(callerBaseUrl);
  if (callerAnchor) {
    try {
      createRequire(callerAnchor).resolve("@deepseek-ai/dsh-agent-preset/package.json");
      callerCanResolvePresetPkg = true;
    } catch {}
  }
  if (callerCanResolvePresetPkg) return rows;

  const presetPkgPath = resolveFromHost("@deepseek-ai/dsh-agent-preset/package.json", extraAnchors);
  if (!presetPkgPath) return rows;
  const builtinSkillsDir = path.join(path.dirname(presetPkgPath), "skills");

  return rows.map((row) => {
    if (!row || row.name !== "@deepseek-ai/dsh-skill-filesystem" || !Array.isArray(row.config?.customSkillDirs)) {
      return row;
    }
    const nextDirs = row.config.customSkillDirs.map((entry) => {
      if (typeof entry === "string") return entry;
      const expr = typeof entry?.__jsExpr === "string"
        ? entry.__jsExpr
        : typeof entry?.expr === "string"
          ? entry.expr
          : typeof entry?.source === "string"
            ? entry.source
            : "";
      if (expr.includes("@deepseek-ai/dsh-agent-preset/package.json")) return builtinSkillsDir;
      return entry;
    });
    return {
      ...row,
      config: {
        ...row.config,
        customSkillDirs: nextDirs,
      },
    };
  });
}

export async function resolveBasePresetPlugins(
  registry,
  { basePresetId = "standard", binName = "dsh-infinite-gen-4-fix", callerBaseUrl, extraAnchors = [] } = {},
) {
  const anchors = [
    ...extraAnchors,
    callerBaseUrl,
    registry?.definitions?.get?.(basePresetId)?.context?.baseUrl,
  ].filter(Boolean);

  // 渠道 A：走宿主解析器读取宿主当前基线（保留 !!js 表达式与最新插件清单）
  try {
    const boot = await importFromHost("@deepseek-ai/dsh-app-boot", anchors);
    const patchFile = resolveFromHost(`@deepseek-ai/dsh-web-app/presets/${basePresetId}.patch.yml`, anchors);
    if (typeof boot?.loadOverlayPatches === "function" && patchFile) {
      const patches = boot.loadOverlayPatches(binName, patchFile);
      for (const entry of patches) {
        for (const row of entry?.insert ?? []) {
          if (row?.name === "@deepseek-ai/dsh-agent-preset" && row?.config?.id === basePresetId) {
            if (Array.isArray(row.config.plugins) && row.config.plugins.length > 0) {
              return normalizeSkillDirsForBaseUrl([...row.config.plugins], callerBaseUrl, anchors);
            }
          }
        }
      }
    }
  } catch {}

  // 渠道 B：兜底复用宿主注册表里已加载成功的基线定义
  const live = registry?.definitions?.get?.(basePresetId)?.config?.plugins;
  if (Array.isArray(live) && live.length > 0) {
    return normalizeSkillDirsForBaseUrl([...live], callerBaseUrl, anchors);
  }

  return undefined;
}

export function registerDerivedPreset(
  ctx,
  { id, name, description, order, basePresetId = "standard", extraRows = [], binName = "dsh-infinite-gen-4-fix" },
) {
  whenServiceReady(ctx, "agentPresets", (registry, scopedCtx) => {
    let release;
    let disposed = false;

    scopedCtx.effect(() => () => {
      disposed = true;
      Promise.resolve(release?.()).catch(() => {});
    }, `preset:${id}`);

    (async () => {
      const basePlugins = await resolveBasePresetPlugins(registry, {
        basePresetId,
        binName,
        callerBaseUrl: scopedCtx?.baseUrl ?? ctx?.baseUrl,
      });
      if (!basePlugins || disposed) {
        if (!disposed) {
          scopedCtx.logger?.warn?.(`[preset:${id}] 未解析到基线预设 "${basePresetId}"，跳过登记`);
        }
        return;
      }
      const unregister = await registry.register({
        id,
        name,
        description,
        order,
        plugins: [...basePlugins, ...extraRows],
      });
      if (disposed) {
        await Promise.resolve(unregister?.()).catch(() => {});
        return;
      }
      release = unregister;
    })().catch((err) => {
      const message = String(err?.message || err);
      if (/already|duplicate|exists|conflict/i.test(message)) return;
      scopedCtx.logger?.warn?.(`[preset:${id}] 预设登记跳过: ${message}`);
    });
  });
}

export function registerCompatProjection(
  ctx,
  { key, stateVersion = 1, init, apply, toView, summary = true },
) {
  let disposed = false;
  let release = null;

  const disposeHandle = (handle) => {
    if (!handle) return;
    try {
      if (typeof handle === "function") Promise.resolve(handle()).catch(() => {});
      else if (typeof handle.dispose === "function") Promise.resolve(handle.dispose()).catch(() => {});
    } catch {}
  };

  whenServiceReady(ctx, "sessionProjections", (projections, scopedCtx) => {
    if (disposed || typeof projections?.register !== "function") return;

    const passThrough = { parse: (value) => value };
    const isWireProtocol = typeof projections.acquire === "function";

    const definition = isWireProtocol
      ? {
          key,
          stateVersion,
          stateSchema: passThrough,
          init,
          apply,
          wire: { viewSchema: passThrough, view: toView, summary },
        }
      : {
          key,
          stateVersion,
          schema: passThrough,
          init,
          apply,
          view: toView,
        };

    try {
      const handle = projections.register(definition);
      if (handle && typeof handle.catch === "function") {
        handle.catch((err) => {
          scopedCtx.logger?.warn?.(`[projection:${key}] 投影注册失败: ${err?.message || err}`);
        });
      }
      if (disposed) {
        disposeHandle(handle);
        return;
      }
      release = () => disposeHandle(handle);
    } catch (err) {
      scopedCtx.logger?.warn?.(`[projection:${key}] 投影注册失败: ${err?.message || err}`);
    }
  });

  return () => {
    disposed = true;
    const fn = release;
    release = null;
    if (fn) fn();
  };
}
