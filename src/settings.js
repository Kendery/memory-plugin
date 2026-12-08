/**
 * 用户设置：settings.json，热读写。
 *
 * 配置（cordis.patch.yml）给的是默认值；设置页写这里，读取时优先用它，
 * 所以开关保存即生效，不用重启。
 */

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { parseJsonText, renameWithRetry } from './jsonx.js'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const DEFAULT_ARCHIVE_ROOT = join(homedir(), 'DSHArchive')

import { DEFAULTS } from './config.js'
import { defaultAliasGroups, normalizeAliasGroups } from './aliases.js'
import { withFileLock } from './fslock.js'
import { PROACTIVE_MODES } from './proactive.js'
import { MOOD_DEFAULTS } from './mood.js'

function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

export function defaultSettings() {
  return {
    version: 1,
    defaultScope: 'global',
    inject: {
      enabled: true,
      recentCount: DEFAULTS.promptRecentCount,
      autoMax: 2,
      maxChars: DEFAULTS.promptMaxChars,
      indexEnabled: DEFAULTS.indexEnabled,
      indexMaxChars: DEFAULTS.indexMaxChars,
    },
    context: {
      enabled: true,
      warnAt: 0.6,
      handoffAt: 0.7,
    },
    snapshot: {
      enabled: true,
    },
    // 0.36.0-dev.20：备份/导出加密（可选）。开启后备份数据封进 payload.dmenc，
    // 口令优先取 DSH_MEMORY_BACKUP_PASSPHRASE，否则用数据根下的 backup-key。
    backup: {
      encrypt: false,
      // 异盘/异机备份目录（3-2-1 的最小实践）；空=不启用。
      offsitePath: '',
      // 每周自动做一次恢复演练；失败只记录，不阻塞。
      drillWeekly: true,
    },
    grading: {
      enabled: true,
      strictness: 'standard',
      handoffHalfLifeDays: 14,
    },
    aliases: {
      groups: defaultAliasGroups(),
    },
    consolidate: {
      enabled: true,
      provider: 'deepseek-account',
      model: 'deepseek-flash',
      maxCandidates: 8,
      ttlDays: DEFAULTS.candidateTtlDays,
      autoWrite: false,
      autoWriteThreshold: 0.8,
      autoWritePerDay: 10,
      // 观察期：自动写入后多少天内在注入里标「待确认」；确认/编辑后立即结束。
      probationDays: 14,
      // 近重复查重：巩固写入候选前，与已有记忆的 2-gram Jaccard ≥ 此值即视为重复。
      dedupeThreshold: 0.62,
      // 冲突检测：新事实与旧记忆相似度落在 [conflictSimilarity, dedupeThreshold) 时，问一次模型是否取代。
      conflictDetect: true,
      conflictSimilarity: 0.3,
      conflictConfidence: 0.75,
    },
    // 记忆体检：近重复判定的相似度阈值（0.62 能识别巩固产生的同义改写）。
    health: {
      nearDuplicateThreshold: 0.62,
    },
    // P1-4：每日记忆（owner 侧，一天一条，聊过才记）。
    // 默认开启，但 provider/model 留空时只走规则版，不会把聊天发给云端；
    // 要 AI 摘要就在设置页选模型。云端生成属于额外外发，页面上有明确开关。
    daily: {
      enabled: true,
      provider: '',
      model: '',
      mode: 'cloud-first', // cloud-first | local-only | rule-only
      inject: true,
      firstTurn: true,
      // 启动/常开时的自动总结：默认只总结「上一次真正有对话的那一天」。
      startup: {
        enabled: true,
        mode: 'lastActive', // off | lastActive | yesterday | catchUp
        maxDays: 3,
        delaySeconds: 20,
      },
        catchUpDays: 3,
        maxPerRun: 3,
        intervalMinutes: 30,
        extractFacts: false,
        ruleFallback: true,
      maxChars: 220,
      injectMaxChars: 600,
    },
    // P2-7：日/月/年规则金字塔 + 那年的今天；不调模型。
    pyramid: {
      enabled: true,
      injectOnRecall: true,
      onThisDay: true,
      maxChars: 400,
    },
    // P0-3：漏召回日志。
    missLog: {
      enabled: true,
      maxEntries: 200,
      ttlDays: 90,
    },
    // P2-8：回收站（memory_forget 默认进这里，30 天内可恢复）。
    trash: {
      retentionDays: 30,
      maxEntries: 500,
    },
    persona: {
      enabled: true,
      activeId: '',
      defaultMode: 'normal',
      // 人格注入总预算（底稿 + 表达/特质）；状态段另有小预算。
      injectMaxChars: 1200,
      // 0.27：私聊子助手默认轻角色；群默认固定轻角色。都按主体单独开关。
      contacts: { enabled: true, defaultLight: true },
      rooms: { enabled: true },
      // 人格演化：默认只观察、不自动改；provider/model 空时回落到巩固配置。
      evolution: {
        enabled: false,
        mode: 'observe',
        provider: '',
        model: '',
        maxProposalsPerRun: 3,
        minConfidence: 0.6,
        dailyLimit: 1,
        holdHours: 72,
        maxChars: 1200,
        // 0.22：子助手自动演化（默认开，但全部有上限）
        contactAuto: true,
        contactIntervalMs: 600_000,
        contactMinNewMessages: 3,
        contactIdleMinutes: 15,
        contactAutoConfidence: 0.85,
        contactMaxAutoPerDay: 2,
        contactMaxTraits: 8,
        contactGlobalDailyLimit: 20,
        // R6：同一类证据第 N 次、且置信度达标才升 active；30 天不出现转 dormant。
        contactEvidenceThreshold: 3,
        contactDormantDays: 30,
      },
    },
    jiri: {
      todoBrief: {
        enabled: true,
        days: 7,
        maxChars: 600,
      },
    },
    // 0.32.0-dev.13：星图偏好落 settings.json，HUD 改了下次打开还在。
    starmap: {
      autoRotate: false,
      labelDensity: 24,
      // M-12：前后遮挡（远节点被更近的节点盖住时隐藏/减淡；边与节点按深度穿插绘制）。
      occlusion: true,
      edgeTypes: {
        link: true,
        superseded: true,
        tag: true,
        conflict: true,
      },
    },
    // 0.35：项目归档（只读快照，不碰源项目；默认根在 S 盘）。
    archive: {
      root: DEFAULT_ARCHIVE_ROOT,
      excludes: [],
      maxBytes: 2 * 1024 * 1024 * 1024,
      maxFiles: 50_000,
      diskWarnPercent: 90,
      triggers: {
        sessionEnd: true,
        daily: true,
        watch: false,
        idleMinutes: 15,
        // 0.36.0-dev.3：空闲触发的源。projects=按本次会话动过的项目目录；cwd=旧行为，整个工作目录当一个项目。
        source: 'projects',
      },
      retention: {
        recent: 20,
        dailyDays: 30,
        weeklyDays: 365,
      },
    },
    proactive: {
      enabled: false,
      owner: {
        enabled: false,
        mode: 'off',
        channel: 'inbox',
        quietFrom: '22:00',
        quietTo: '09:00',
        minGapHours: 24,
        maxPerDay: 1,
        replyWindowHours: 24,
        maxIgnored: 3,
      },
      wechat: {
        enabled: false,
        globalMaxPerDay: 5,
        maxCandidatesPerDay: 3,
        generationMinGapHours: 6,
        defaultMode: 'off',
        minFamiliarity: 0.35,
      },
      content: {
        maxChars: 60,
        banned: ['我想你', '你怎么不理我', '在吗', 'AI', '自动发送', '机器人'],
        allowMemoryQuote: false,
      },
      generation: {
        provider: '',
        model: '',
        maxCandidates: 3,
        timeoutMs: 45_000,
      },
    },
    mood: {
      enabled: false,
      owner: { enabled: true },
      contacts: { enabled: true },
      perception: 'manual',
      inject: true,
      halfLifeHours: { ...MOOD_DEFAULTS.halfLifeHours },
      baseline: {
        v: MOOD_DEFAULTS.baselineV,
        a: MOOD_DEFAULTS.baselineA,
        d: MOOD_DEFAULTS.baselineD,
        e: MOOD_DEFAULTS.baselineE,
      },
      holdHours: MOOD_DEFAULTS.holdHours,
      sampleMinGapMinutes: MOOD_DEFAULTS.sampleMinGapMinutes,
      keepSamples: MOOD_DEFAULTS.keepSamples,
      perceptionCaps: { perMessage: 0.06, perHour: 0.15 },
      promptMaxChars: MOOD_DEFAULTS.promptMaxChars,
      // M-25：appraise 用一次小模型调用评价用户原话；失败/低置信度回退 signals。
      appraise: {
        model: '',
        minConfidence: 0.45,
        minIntervalSeconds: 3,
        maxChars: 800,
      },
    },
    wechat: {
      enabled: false,
      autoStart: true,
      profile: {
        enabled: true,
        maxChars: 400,
      },
      context: {
        contactRecentCount: 3,
        contactMaxChars: 800,
        contactIndexEnabled: false,
      },
      style: {
        enabled: true,
      },
      diary: {
        enabled: true,
        generateAt: '23:30',
        model: '',
        // P1-5：模型不可用/输出不合格时写规则版，保证这一天不空白。
        ruleFallback: true,
      },
      // M-21：按联系人滚动摘要（自动 + 手动刷新）；模型留空时跟随日记/巩固模型。
      summary: {
        enabled: true,
        intervalMinutes: 10,
        minNewMessages: 12,
        minIntervalMinutes: 90,
        minMessages: 4,
        maxChars: 600,
        model: '',
        fallback: true,
      },
      // M-26：群级轻状态（活跃度/氛围/精力），不做成员级关系。
      groupState: {
        enabled: true,
        intervalMinutes: 10,
      },
      proactive: {
        enabled: false,
        globalMaxPerDay: 5,
      },
      familiarity: {
        enabled: true,
      },
      // 新联系人的默认 token 预算；单个联系人的实际额度在注册表 budget 里。
      budget: {
        enabled: false,
        limitTokens: 200_000,
        period: 'monthly',
        warnEnabled: false,
        warnPercent: 80,
        reminderText: '这条聊天助手这个周期的额度用完了，先停一下；需要继续请让主人重置额度。',
        warnText: '这条聊天助手这个周期的额度快用完了（已用 {percent}%），用完会先停一下。',
        // owner 自己的软上限：0=关；只提醒，不断开。
        ownerSoftLimitTokens: 0,
        ownerSoftWarnPercent: 80,
      },
      groupMemory: {
        minNewMessages: 5,
        idleMinutes: 30,
        maxPerBatch: 3,
        intervalMs: 600_000,
      },
    },
  }
}

function clampInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) return fallback
  return number
}

function clampBool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function clampFloat(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < min || number > max) return fallback
  return number
}

function clampTime(value, fallback) {
  const raw = String(value ?? '').trim()
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : fallback
}

function clampMode(value, fallback = 'off') {
  return PROACTIVE_MODES.includes(value) ? value : fallback
}

function clampStringList(value, fallback = [], maxItems = 20, maxItem = 20) {
  if (!Array.isArray(value)) return [...fallback]
  return value
    .map((item) => String(item ?? '').trim().slice(0, maxItem))
    .filter(Boolean)
    .slice(0, maxItems)
}

function clampText(value, fallback = '', max = 80) {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback
}

/** 把任意输入归一成合法设置；越界回落默认，不让一个错字段毁掉整页。 */
export function normalizeSettings(raw, base = defaultSettings()) {
  const inject = raw?.inject ?? {}
  const context = raw?.context ?? {}
  const snapshot = raw?.snapshot ?? {}
  const backup = raw?.backup ?? {}
  const grading = raw?.grading ?? {}
  const aliases = raw?.aliases ?? {}
  const consolidate = raw?.consolidate ?? {}
  const health = raw?.health ?? {}
  const daily = raw?.daily ?? {}
  const pyramid = raw?.pyramid ?? {}
  const missLog = raw?.missLog ?? {}
  const trash = raw?.trash ?? {}
  const persona = raw?.persona ?? {}
  const jiri = raw?.jiri ?? {}
  const starmap = raw?.starmap ?? {}
  const archive = raw?.archive ?? {}
  const wechat = raw?.wechat ?? {}
  const warnAt = clampFloat(context.warnAt, base.context.warnAt, 0.1, 0.95)
  const handoffAt = clampFloat(context.handoffAt, base.context.handoffAt, 0.1, 1)
  const baseGrading = base.grading ?? defaultSettings().grading
  const baseHealth = base.health ?? defaultSettings().health
  const baseAliases = base.aliases ?? defaultSettings().aliases
  const baseJiri = base.jiri ?? defaultSettings().jiri
  const baseStarmap = base.starmap ?? defaultSettings().starmap
  const baseArchive = base.archive ?? defaultSettings().archive
  const baseDaily = base.daily ?? defaultSettings().daily
  const basePyramid = base.pyramid ?? defaultSettings().pyramid
  const baseMissLog = base.missLog ?? defaultSettings().missLog
  const baseTrash = base.trash ?? defaultSettings().trash
  const baseWechat = base.wechat ?? defaultSettings().wechat
  const baseProactive = base.proactive ?? defaultSettings().proactive
  const baseMood = base.mood ?? defaultSettings().mood
  const proactive = raw?.proactive && typeof raw.proactive === 'object' ? raw.proactive : {}
  const mood = raw?.mood && typeof raw.mood === 'object' ? raw.mood : {}
  const hasNewProactive = Boolean(raw?.proactive && typeof raw.proactive === 'object')
  const legacyProactive = wechat.proactive ?? {}
  const baseProactiveOwner = baseProactive.owner ?? defaultSettings().proactive.owner
  const baseProactiveWechat = baseProactive.wechat ?? defaultSettings().proactive.wechat
  const baseProactiveContent = baseProactive.content ?? defaultSettings().proactive.content
  const baseProactiveGeneration = baseProactive.generation ?? defaultSettings().proactive.generation
  const proactiveOwner = proactive.owner && typeof proactive.owner === 'object' ? proactive.owner : {}
  const proactiveWechat = proactive.wechat && typeof proactive.wechat === 'object' ? proactive.wechat : {}
  const proactiveContent = proactive.content && typeof proactive.content === 'object' ? proactive.content : {}
  const proactiveGeneration = proactive.generation && typeof proactive.generation === 'object' ? proactive.generation : {}
  const moodBase = baseMood ?? defaultSettings().mood
  const moodOwner = mood.owner && typeof mood.owner === 'object' ? mood.owner : {}
  const moodContacts = mood.contacts && typeof mood.contacts === 'object' ? mood.contacts : {}
  const moodHalf = mood.halfLifeHours && typeof mood.halfLifeHours === 'object' ? mood.halfLifeHours : {}
  const moodBaseline = mood.baseline && typeof mood.baseline === 'object' ? mood.baseline : {}
  const moodCaps = mood.perceptionCaps && typeof mood.perceptionCaps === 'object' ? mood.perceptionCaps : {}
  const legacyWechatProactiveEnabled = legacyProactive.enabled
  const masterEnabled = proactive.enabled !== undefined
    ? clampBool(proactive.enabled, false)
    : (hasNewProactive ? false : legacyWechatProactiveEnabled === true)
  const wechatProactiveEnabled = proactiveWechat.enabled !== undefined
    ? clampBool(proactiveWechat.enabled, false)
    : (legacyWechatProactiveEnabled !== undefined
      ? legacyWechatProactiveEnabled === true
      : clampBool(baseProactiveWechat.enabled, false))
  const ownerProactiveMode = proactiveOwner.mode !== undefined
    ? clampMode(proactiveOwner.mode, 'off')
    : (proactiveOwner.enabled === true ? 'observe' : baseProactiveOwner.mode)
  const proactiveOut = {
    enabled: masterEnabled,
    owner: {
      enabled: clampBool(proactiveOwner.enabled, baseProactiveOwner.enabled),
      mode: proactiveOwner.enabled === false ? 'off' : ownerProactiveMode,
      channel: ['inbox', 'filehelper', 'dsh'].includes(proactiveOwner.channel)
        ? proactiveOwner.channel
        : baseProactiveOwner.channel,
      quietFrom: clampTime(proactiveOwner.quietFrom, baseProactiveOwner.quietFrom),
      quietTo: clampTime(proactiveOwner.quietTo, baseProactiveOwner.quietTo),
      minGapHours: clampInt(proactiveOwner.minGapHours, baseProactiveOwner.minGapHours, 1, 168),
      maxPerDay: clampInt(proactiveOwner.maxPerDay, baseProactiveOwner.maxPerDay, 1, 5),
      replyWindowHours: clampInt(proactiveOwner.replyWindowHours, baseProactiveOwner.replyWindowHours, 1, 168),
      maxIgnored: clampInt(proactiveOwner.maxIgnored, baseProactiveOwner.maxIgnored, 1, 10),
    },
    wechat: {
      enabled: wechatProactiveEnabled,
      globalMaxPerDay: clampInt(
        proactiveWechat.globalMaxPerDay ?? legacyProactive.globalMaxPerDay,
        baseProactiveWechat.globalMaxPerDay,
        1,
        20,
      ),
      maxCandidatesPerDay: clampInt(proactiveWechat.maxCandidatesPerDay, baseProactiveWechat.maxCandidatesPerDay, 1, 20),
      generationMinGapHours: clampInt(proactiveWechat.generationMinGapHours, baseProactiveWechat.generationMinGapHours, 1, 168),
      defaultMode: clampMode(proactiveWechat.defaultMode, baseProactiveWechat.defaultMode),
      minFamiliarity: clampFloat(proactiveWechat.minFamiliarity, baseProactiveWechat.minFamiliarity, 0, 1),
    },
    content: {
      maxChars: clampInt(proactiveContent.maxChars, baseProactiveContent.maxChars, 10, 500),
      banned: clampStringList(proactiveContent.banned, baseProactiveContent.banned, 30, 30),
      allowMemoryQuote: clampBool(proactiveContent.allowMemoryQuote, baseProactiveContent.allowMemoryQuote),
    },
    generation: {
      provider: clampText(proactiveGeneration.provider, baseProactiveGeneration.provider, 80),
      model: clampText(proactiveGeneration.model, baseProactiveGeneration.model, 80),
      maxCandidates: clampInt(proactiveGeneration.maxCandidates, baseProactiveGeneration.maxCandidates, 1, 10),
      timeoutMs: clampInt(proactiveGeneration.timeoutMs, baseProactiveGeneration.timeoutMs, 1000, 300_000),
    },
  }
  const moodOut = {
    enabled: clampBool(mood.enabled, moodBase.enabled),
    owner: { enabled: clampBool(moodOwner.enabled, moodBase.owner.enabled) },
    contacts: { enabled: clampBool(moodContacts.enabled, moodBase.contacts.enabled) },
    perception: ['manual', 'signals', 'appraise'].includes(mood.perception)
      ? mood.perception
      : moodBase.perception,
    inject: clampBool(mood.inject, moodBase.inject),
    halfLifeHours: {
      v: clampFloat(moodHalf.v, moodBase.halfLifeHours.v, 0.5, 168),
      a: clampFloat(moodHalf.a, moodBase.halfLifeHours.a, 0.5, 168),
      d: clampFloat(moodHalf.d, moodBase.halfLifeHours.d, 0.5, 168),
      e: clampFloat(moodHalf.e, moodBase.halfLifeHours.e ?? MOOD_DEFAULTS.halfLifeHours.e, 0.5, 168),
    },
    baseline: {
      v: clampFloat(moodBaseline.v, moodBase.baseline.v, -1, 1),
      a: clampFloat(moodBaseline.a, moodBase.baseline.a, 0, 1),
      d: clampFloat(moodBaseline.d, moodBase.baseline.d, -1, 1),
      e: clampFloat(moodBaseline.e, moodBase.baseline.e ?? MOOD_DEFAULTS.baselineE, 0, 1),
    },
    holdHours: clampInt(mood.holdHours, moodBase.holdHours, 0, 168),
    sampleMinGapMinutes: clampInt(mood.sampleMinGapMinutes, moodBase.sampleMinGapMinutes, 1, 1440),
    keepSamples: clampInt(mood.keepSamples, moodBase.keepSamples, 20, 2000),
    perceptionCaps: {
      perMessage: clampFloat(moodCaps.perMessage, moodBase.perceptionCaps.perMessage, 0, 1),
      perHour: clampFloat(moodCaps.perHour, moodBase.perceptionCaps.perHour, 0, 2),
    },
    promptMaxChars: clampInt(mood.promptMaxChars, moodBase.promptMaxChars, 40, 400),
    appraise: {
      model: typeof mood.appraise?.model === 'string'
        ? mood.appraise.model.trim().slice(0, 80)
        : (moodBase.appraise?.model ?? ''),
      minConfidence: clampFloat(mood.appraise?.minConfidence, moodBase.appraise?.minConfidence ?? 0.45, 0, 1),
      minIntervalSeconds: clampInt(mood.appraise?.minIntervalSeconds, moodBase.appraise?.minIntervalSeconds ?? 3, 0, 3600),
      maxChars: clampInt(mood.appraise?.maxChars, moodBase.appraise?.maxChars ?? 800, 40, 2000),
    },
  }
  return {
    version: 1,
    defaultScope: ['global', 'workspace', 'session'].includes(raw?.defaultScope)
      ? raw.defaultScope
      : base.defaultScope,
    inject: {
      enabled: clampBool(inject.enabled, base.inject.enabled),
      recentCount: clampInt(inject.recentCount, base.inject.recentCount, 0, 50),
      autoMax: clampInt(inject.autoMax, base.inject.autoMax ?? 2, 0, 20),
      maxChars: clampInt(inject.maxChars, base.inject.maxChars, 200, 20000),
      indexEnabled: clampBool(inject.indexEnabled, base.inject.indexEnabled),
      indexMaxChars: clampInt(inject.indexMaxChars, base.inject.indexMaxChars, 100, 20000),
    },
    context: {
      enabled: clampBool(context.enabled, base.context.enabled),
      warnAt,
      handoffAt: Math.max(warnAt, handoffAt),
    },
    snapshot: {
      enabled: clampBool(snapshot.enabled, base.snapshot.enabled),
    },
    backup: {
      encrypt: clampBool(backup.encrypt, base.backup?.encrypt === true),
      offsitePath: typeof backup.offsitePath === 'string'
        ? backup.offsitePath.trim().slice(0, 260)
        : (base.backup?.offsitePath ?? ''),
      drillWeekly: clampBool(backup.drillWeekly, base.backup?.drillWeekly !== false),
    },
    grading: {
      enabled: clampBool(grading.enabled, baseGrading.enabled),
      strictness: ['loose', 'standard', 'strict'].includes(grading.strictness)
        ? grading.strictness
        : baseGrading.strictness,
      handoffHalfLifeDays: clampInt(grading.handoffHalfLifeDays, baseGrading.handoffHalfLifeDays, 1, 365),
    },
    aliases: {
      groups: Array.isArray(aliases.groups)
        ? (normalizeAliasGroups(aliases.groups) ?? [])
        : baseAliases.groups,
    },
    consolidate: {
      enabled: clampBool(consolidate.enabled, base.consolidate.enabled),
      provider: typeof consolidate.provider === 'string' ? consolidate.provider.trim() : base.consolidate.provider,
      model: typeof consolidate.model === 'string' ? consolidate.model.trim() : base.consolidate.model,
      maxCandidates: clampInt(consolidate.maxCandidates, base.consolidate.maxCandidates, 1, 30),
      ttlDays: clampInt(consolidate.ttlDays, base.consolidate.ttlDays, 1, 365),
      autoWrite: clampBool(consolidate.autoWrite, base.consolidate.autoWrite),
      autoWriteThreshold: clampFloat(consolidate.autoWriteThreshold, base.consolidate.autoWriteThreshold, 0.01, 1),
      autoWritePerDay: clampInt(consolidate.autoWritePerDay, base.consolidate.autoWritePerDay ?? 10, 1, 100),
      probationDays: clampInt(consolidate.probationDays, base.consolidate.probationDays ?? 14, 0, 90),
      dedupeThreshold: clampFloat(consolidate.dedupeThreshold, base.consolidate.dedupeThreshold ?? 0.62, 0.3, 0.99),
      conflictDetect: clampBool(consolidate.conflictDetect, base.consolidate.conflictDetect !== false),
      conflictSimilarity: clampFloat(consolidate.conflictSimilarity, base.consolidate.conflictSimilarity ?? 0.3, 0.05, 0.9),
      conflictConfidence: clampFloat(consolidate.conflictConfidence, base.consolidate.conflictConfidence ?? 0.75, 0.5, 1),
    },
    health: {
      nearDuplicateThreshold: clampFloat(health.nearDuplicateThreshold, baseHealth.nearDuplicateThreshold ?? 0.62, 0.3, 0.99),
    },
    daily: (function () {
      const baseStartup = baseDaily.startup ?? defaultSettings().daily.startup
      const startup = daily.startup && typeof daily.startup === 'object' ? daily.startup : {}
      return {
        enabled: clampBool(daily.enabled, baseDaily.enabled),
        provider: typeof daily.provider === 'string' ? daily.provider.trim().slice(0, 80) : baseDaily.provider,
        model: typeof daily.model === 'string' ? daily.model.trim().slice(0, 80) : baseDaily.model,
        mode: ['cloud-first', 'local-only', 'rule-only'].includes(daily.mode) ? daily.mode : baseDaily.mode,
        startup: {
          enabled: clampBool(startup.enabled, baseStartup.enabled !== false),
          mode: ['off', 'lastActive', 'yesterday', 'catchUp'].includes(startup.mode) ? startup.mode : baseStartup.mode,
          maxDays: clampInt(startup.maxDays, baseStartup.maxDays, 1, 30),
          delaySeconds: clampInt(startup.delaySeconds, baseStartup.delaySeconds, 5, 300),
        },
        inject: clampBool(daily.inject, baseDaily.inject),
        firstTurn: clampBool(daily.firstTurn, baseDaily.firstTurn),
        catchUpDays: clampInt(daily.catchUpDays, baseDaily.catchUpDays, 1, 30),
        maxPerRun: clampInt(daily.maxPerRun, baseDaily.maxPerRun, 1, 10),
        intervalMinutes: clampInt(daily.intervalMinutes, baseDaily.intervalMinutes, 5, 1440),
        extractFacts: clampBool(daily.extractFacts, baseDaily.extractFacts),
        ruleFallback: clampBool(daily.ruleFallback, baseDaily.ruleFallback !== false),
        maxChars: clampInt(daily.maxChars, baseDaily.maxChars, 80, 600),
        injectMaxChars: clampInt(daily.injectMaxChars, baseDaily.injectMaxChars, 100, 2000),
      }
    })(),
    pyramid: {
      enabled: clampBool(pyramid.enabled, basePyramid.enabled),
      injectOnRecall: clampBool(pyramid.injectOnRecall, basePyramid.injectOnRecall),
      onThisDay: clampBool(pyramid.onThisDay, basePyramid.onThisDay),
      maxChars: clampInt(pyramid.maxChars, basePyramid.maxChars, 100, 2000),
    },
    missLog: {
      enabled: clampBool(missLog.enabled, baseMissLog.enabled),
      maxEntries: clampInt(missLog.maxEntries, baseMissLog.maxEntries, 20, 500),
      ttlDays: clampInt(missLog.ttlDays, baseMissLog.ttlDays, 7, 3650),
    },
    trash: {
      retentionDays: clampInt(trash.retentionDays, baseTrash.retentionDays, 1, 365),
      maxEntries: clampInt(trash.maxEntries, baseTrash.maxEntries, 20, 2000),
    },
    persona: {
      enabled: clampBool(persona.enabled, base.persona.enabled),
      activeId: typeof persona.activeId === 'string' ? persona.activeId.trim() : base.persona.activeId,
      defaultMode: ['persona', 'normal'].includes(persona.defaultMode)
        ? persona.defaultMode
        : base.persona.defaultMode,
      injectMaxChars: clampInt(persona.injectMaxChars, base.persona.injectMaxChars, 200, 4000),
      contacts: {
        enabled: clampBool(persona.contacts?.enabled, base.persona.contacts?.enabled !== false),
        defaultLight: clampBool(persona.contacts?.defaultLight, base.persona.contacts?.defaultLight !== false),
      },
      rooms: {
        enabled: clampBool(persona.rooms?.enabled, base.persona.rooms?.enabled !== false),
      },
      evolution: (() => {
        const evolution = persona.evolution ?? {}
        const baseEvolution = base.persona?.evolution ?? defaultSettings().persona.evolution
        return {
          enabled: clampBool(evolution.enabled, baseEvolution.enabled),
          mode: ['observe', 'manual', 'auto'].includes(evolution.mode) ? evolution.mode : baseEvolution.mode,
          provider: typeof evolution.provider === 'string' ? evolution.provider.trim() : baseEvolution.provider,
          model: typeof evolution.model === 'string' ? evolution.model.trim() : baseEvolution.model,
          maxProposalsPerRun: clampInt(evolution.maxProposalsPerRun, baseEvolution.maxProposalsPerRun, 1, 10),
          minConfidence: clampFloat(evolution.minConfidence, baseEvolution.minConfidence, 0.01, 1),
          dailyLimit: clampInt(evolution.dailyLimit, baseEvolution.dailyLimit, 1, 20),
          holdHours: clampInt(evolution.holdHours, baseEvolution.holdHours, 0, 24 * 30),
          maxChars: clampInt(evolution.maxChars, baseEvolution.maxChars, 200, 4000),
          contactAuto: clampBool(evolution.contactAuto, baseEvolution.contactAuto),
          contactIntervalMs: clampInt(evolution.contactIntervalMs, baseEvolution.contactIntervalMs, 60_000, 86_400_000),
          contactMinNewMessages: clampInt(evolution.contactMinNewMessages, baseEvolution.contactMinNewMessages, 1, 20),
          contactIdleMinutes: clampInt(evolution.contactIdleMinutes, baseEvolution.contactIdleMinutes, 1, 1440),
          contactAutoConfidence: clampFloat(evolution.contactAutoConfidence, baseEvolution.contactAutoConfidence, 0.5, 1),
          contactMaxAutoPerDay: clampInt(evolution.contactMaxAutoPerDay, baseEvolution.contactMaxAutoPerDay, 0, 10),
          contactMaxTraits: clampInt(evolution.contactMaxTraits, baseEvolution.contactMaxTraits, 1, 40),
          contactGlobalDailyLimit: clampInt(evolution.contactGlobalDailyLimit, baseEvolution.contactGlobalDailyLimit, 1, 200),
          contactEvidenceThreshold: clampInt(evolution.contactEvidenceThreshold, baseEvolution.contactEvidenceThreshold, 2, 10),
          contactDormantDays: clampInt(evolution.contactDormantDays, baseEvolution.contactDormantDays, 1, 365),
        }
      })(),
    },
    jiri: {
      todoBrief: {
        enabled: clampBool(jiri.todoBrief?.enabled, baseJiri.todoBrief.enabled),
        days: clampInt(jiri.todoBrief?.days, baseJiri.todoBrief.days, 1, 30),
        maxChars: clampInt(jiri.todoBrief?.maxChars, baseJiri.todoBrief.maxChars, 100, 4000),
      },
    },
    starmap: (function () {
      const baseEdge = baseStarmap.edgeTypes ?? defaultSettings().starmap.edgeTypes
      const edge = starmap.edgeTypes && typeof starmap.edgeTypes === 'object' ? starmap.edgeTypes : {}
      return {
        autoRotate: clampBool(starmap.autoRotate, baseStarmap.autoRotate),
        labelDensity: clampInt(starmap.labelDensity, baseStarmap.labelDensity, 0, 48),
        occlusion: clampBool(starmap.occlusion, baseStarmap.occlusion !== false),
        edgeTypes: {
          link: clampBool(edge.link, baseEdge.link !== false),
          superseded: clampBool(edge.superseded, baseEdge.superseded !== false),
          tag: clampBool(edge.tag, baseEdge.tag !== false),
          conflict: clampBool(edge.conflict, baseEdge.conflict !== false),
        },
      }
    })(),
    archive: (function () {
      const triggers = archive.triggers && typeof archive.triggers === 'object' ? archive.triggers : {}
      const retention = archive.retention && typeof archive.retention === 'object' ? archive.retention : {}
      const baseTriggers = baseArchive.triggers ?? defaultSettings().archive.triggers
      const baseRetention = baseArchive.retention ?? defaultSettings().archive.retention
      return {
        root: typeof archive.root === 'string' && archive.root.trim()
          ? archive.root.trim().slice(0, 300)
          : baseArchive.root,
        excludes: clampStringList(archive.excludes, baseArchive.excludes, 50, 120),
        maxBytes: clampInt(archive.maxBytes, baseArchive.maxBytes, 1_048_576, 1_099_511_627_776),
        maxFiles: clampInt(archive.maxFiles, baseArchive.maxFiles, 100, 5_000_000),
        diskWarnPercent: clampInt(archive.diskWarnPercent, baseArchive.diskWarnPercent, 50, 99),
        triggers: {
          sessionEnd: clampBool(triggers.sessionEnd, baseTriggers.sessionEnd),
          daily: clampBool(triggers.daily, baseTriggers.daily),
          watch: clampBool(triggers.watch, baseTriggers.watch),
          idleMinutes: clampInt(triggers.idleMinutes, baseTriggers.idleMinutes ?? 15, 1, 180),
          source: triggers.source === 'cwd' || triggers.source === 'projects'
            ? triggers.source
            : (baseTriggers.source ?? 'projects'),
        },
        retention: {
          recent: clampInt(retention.recent, baseRetention.recent, 1, 200),
          dailyDays: clampInt(retention.dailyDays, baseRetention.dailyDays, 1, 3650),
          weeklyDays: clampInt(retention.weeklyDays, baseRetention.weeklyDays, 7, 3650),
        },
      }
    })(),
    proactive: proactiveOut,
    mood: moodOut,
    wechat: {
      enabled: clampBool(wechat.enabled, baseWechat.enabled),
      autoStart: clampBool(wechat.autoStart, baseWechat.autoStart),
      profile: {
        enabled: clampBool(wechat.profile?.enabled, (baseWechat.profile ?? defaultSettings().wechat.profile).enabled),
        maxChars: clampInt(wechat.profile?.maxChars, (baseWechat.profile ?? defaultSettings().wechat.profile).maxChars, 100, 2000),
      },
      context: {
        contactRecentCount: clampInt(wechat.context?.contactRecentCount, (baseWechat.context ?? defaultSettings().wechat.context).contactRecentCount, 0, 20),
        contactMaxChars: clampInt(wechat.context?.contactMaxChars, (baseWechat.context ?? defaultSettings().wechat.context).contactMaxChars, 200, 4000),
        contactIndexEnabled: clampBool(wechat.context?.contactIndexEnabled, (baseWechat.context ?? defaultSettings().wechat.context).contactIndexEnabled),
      },
      style: {
        enabled: clampBool(wechat.style?.enabled, (baseWechat.style ?? defaultSettings().wechat.style).enabled),
      },
      diary: {
        enabled: clampBool(wechat.diary?.enabled, (baseWechat.diary ?? defaultSettings().wechat.diary).enabled),
        generateAt: clampTime(wechat.diary?.generateAt, (baseWechat.diary ?? defaultSettings().wechat.diary).generateAt),
        model: typeof wechat.diary?.model === 'string'
          ? wechat.diary.model.trim().slice(0, 80)
          : (baseWechat.diary ?? defaultSettings().wechat.diary).model,
        ruleFallback: clampBool(wechat.diary?.ruleFallback, (baseWechat.diary ?? defaultSettings().wechat.diary).ruleFallback !== false),
      },
      summary: (function () {
        const baseSummary = baseWechat.summary ?? defaultSettings().wechat.summary
        const summary = wechat.summary && typeof wechat.summary === 'object' ? wechat.summary : {}
        return {
          enabled: clampBool(summary.enabled, baseSummary.enabled),
          intervalMinutes: clampInt(summary.intervalMinutes, baseSummary.intervalMinutes, 1, 240),
          minNewMessages: clampInt(summary.minNewMessages, baseSummary.minNewMessages, 1, 200),
          minIntervalMinutes: clampInt(summary.minIntervalMinutes, baseSummary.minIntervalMinutes, 0, 1440),
          minMessages: clampInt(summary.minMessages, baseSummary.minMessages, 2, 50),
          maxChars: clampInt(summary.maxChars, baseSummary.maxChars, 100, 1000),
          model: typeof summary.model === 'string' ? summary.model.trim().slice(0, 80) : baseSummary.model,
          fallback: clampBool(summary.fallback, baseSummary.fallback),
        }
      })(),
      groupState: (function () {
        const baseGroup = baseWechat.groupState ?? defaultSettings().wechat.groupState
        const group = wechat.groupState && typeof wechat.groupState === 'object' ? wechat.groupState : {}
        return {
          enabled: clampBool(group.enabled, baseGroup.enabled),
          intervalMinutes: clampInt(group.intervalMinutes, baseGroup.intervalMinutes, 1, 240),
        }
      })(),
      proactive: {
        enabled: proactiveOut.wechat.enabled,
        globalMaxPerDay: proactiveOut.wechat.globalMaxPerDay,
      },
      familiarity: {
        enabled: clampBool(wechat.familiarity?.enabled, (baseWechat.familiarity ?? defaultSettings().wechat.familiarity).enabled),
      },
      budget: (function () {
        const baseBudget = baseWechat.budget ?? defaultSettings().wechat.budget
        const budget = wechat.budget && typeof wechat.budget === 'object' ? wechat.budget : {}
        const period = ['daily', 'weekly', 'monthly', 'total'].includes(budget.period)
          ? budget.period
          : baseBudget.period
        const reminderText = typeof budget.reminderText === 'string'
          ? budget.reminderText.trim().slice(0, 200)
          : ''
        const warnText = typeof budget.warnText === 'string'
          ? budget.warnText.trim().slice(0, 200)
          : ''
        const enabled = clampBool(budget.enabled, baseBudget.enabled)
        const limitTokens = clampInt(budget.limitTokens, baseBudget.limitTokens, 0, 1_000_000_000)
        return {
          enabled,
          // 启用后额度必须是正数；否则新联系人会拿到一个「开着但永远不生效」的预算。
          limitTokens: enabled && limitTokens <= 0
            ? (baseBudget.limitTokens > 0 ? baseBudget.limitTokens : 200_000)
            : limitTokens,
          period,
          warnEnabled: clampBool(budget.warnEnabled, baseBudget.warnEnabled),
          warnPercent: clampInt(budget.warnPercent, baseBudget.warnPercent, 1, 99),
          reminderText: reminderText || baseBudget.reminderText,
          warnText: warnText || baseBudget.warnText,
          ownerSoftLimitTokens: clampInt(budget.ownerSoftLimitTokens, baseBudget.ownerSoftLimitTokens ?? 0, 0, 1_000_000_000),
          ownerSoftWarnPercent: clampInt(budget.ownerSoftWarnPercent, baseBudget.ownerSoftWarnPercent ?? 80, 1, 99),
        }
      })(),
      groupMemory: {
        minNewMessages: clampInt(wechat.groupMemory?.minNewMessages, (baseWechat.groupMemory ?? defaultSettings().wechat.groupMemory).minNewMessages, 1, 50),
        idleMinutes: clampInt(wechat.groupMemory?.idleMinutes, (baseWechat.groupMemory ?? defaultSettings().wechat.groupMemory).idleMinutes, 1, 1440),
        maxPerBatch: clampInt(wechat.groupMemory?.maxPerBatch, (baseWechat.groupMemory ?? defaultSettings().wechat.groupMemory).maxPerBatch, 1, 3),
        intervalMs: clampInt(wechat.groupMemory?.intervalMs, (baseWechat.groupMemory ?? defaultSettings().wechat.groupMemory).intervalMs, 60_000, 86_400_000),
      },
    },
  }
}

export function createSettingsStore(file, defaults = defaultSettings()) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })

  let current = defaults
  try {
    current = normalizeSettings(parseJsonText(readFileSync(path, 'utf8')), defaults)
  } catch {
    current = defaults
  }
  let stamp = fileStamp(path)

  /** 文件被外部改过（手编辑 / 另一处写入）就重读，和 personas/sessions 保持一致。 */
  function refresh() {
    const next = fileStamp(path)
    if (next === stamp) return
    stamp = next
    try {
      current = normalizeSettings(parseJsonText(readFileSync(path, 'utf8')), defaults)
    } catch { /* 坏文件保持内存里的现值 */ }
  }

  function write(next) {
    const tmp = `${path}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, path)
    current = next
    stamp = fileStamp(path)
  }

  return {
    path,
    get: () => {
      refresh()
      return current
    },
    /** 部分更新：只覆盖传进来的分组与字段。 */
    set(patch = {}) {
      return withFileLock(path, () => {
        refresh()
        const merged = normalizeSettings({
        defaultScope: patch.defaultScope === undefined ? current.defaultScope : patch.defaultScope,
        inject: { ...current.inject, ...(patch.inject ?? {}) },
        context: { ...current.context, ...(patch.context ?? {}) },
        snapshot: { ...current.snapshot, ...(patch.snapshot ?? {}) },
        backup: { ...current.backup, ...(patch.backup ?? {}) },
        grading: { ...current.grading, ...(patch.grading ?? {}) },
        aliases: { ...current.aliases, ...(patch.aliases ?? {}) },
        consolidate: { ...current.consolidate, ...(patch.consolidate ?? {}) },
        health: { ...current.health, ...(patch.health ?? {}) },
        daily: {
          ...current.daily,
          ...(patch.daily ?? {}),
          startup: { ...current.daily.startup, ...(patch.daily?.startup ?? {}) },
        },
        pyramid: { ...current.pyramid, ...(patch.pyramid ?? {}) },
        missLog: { ...current.missLog, ...(patch.missLog ?? {}) },
        trash: { ...current.trash, ...(patch.trash ?? {}) },
        persona: { ...current.persona, ...(patch.persona ?? {}) },
        jiri: {
          ...current.jiri,
          ...(patch.jiri ?? {}),
          todoBrief: { ...current.jiri.todoBrief, ...(patch.jiri?.todoBrief ?? {}) },
        },
        starmap: {
          ...current.starmap,
          ...(patch.starmap ?? {}),
          edgeTypes: { ...current.starmap.edgeTypes, ...(patch.starmap?.edgeTypes ?? {}) },
        },
        archive: {
          ...current.archive,
          ...(patch.archive ?? {}),
          triggers: { ...current.archive.triggers, ...(patch.archive?.triggers ?? {}) },
          retention: { ...current.archive.retention, ...(patch.archive?.retention ?? {}) },
        },
        proactive: {
          ...current.proactive,
          ...(patch.proactive ?? {}),
          owner: { ...current.proactive.owner, ...(patch.proactive?.owner ?? {}) },
          wechat: {
            ...current.proactive.wechat,
            ...(patch.wechat?.proactive ?? {}),
            ...(patch.proactive?.wechat ?? {}),
          },
          content: { ...current.proactive.content, ...(patch.proactive?.content ?? {}) },
          generation: { ...current.proactive.generation, ...(patch.proactive?.generation ?? {}) },
        },
        mood: {
          ...current.mood,
          ...(patch.mood ?? {}),
          owner: { ...current.mood.owner, ...(patch.mood?.owner ?? {}) },
          contacts: { ...current.mood.contacts, ...(patch.mood?.contacts ?? {}) },
          halfLifeHours: { ...current.mood.halfLifeHours, ...(patch.mood?.halfLifeHours ?? {}) },
          baseline: { ...current.mood.baseline, ...(patch.mood?.baseline ?? {}) },
          perceptionCaps: { ...current.mood.perceptionCaps, ...(patch.mood?.perceptionCaps ?? {}) },
          appraise: { ...current.mood.appraise, ...(patch.mood?.appraise ?? {}) },
        },
        wechat: {
          ...current.wechat,
          ...(patch.wechat ?? {}),
          profile: { ...current.wechat.profile, ...(patch.wechat?.profile ?? {}) },
          context: { ...current.wechat.context, ...(patch.wechat?.context ?? {}) },
          style: { ...current.wechat.style, ...(patch.wechat?.style ?? {}) },
          diary: { ...current.wechat.diary, ...(patch.wechat?.diary ?? {}) },
          summary: { ...current.wechat.summary, ...(patch.wechat?.summary ?? {}) },
          groupState: { ...current.wechat.groupState, ...(patch.wechat?.groupState ?? {}) },
          proactive: { ...current.wechat.proactive, ...(patch.wechat?.proactive ?? {}) },
          familiarity: { ...current.wechat.familiarity, ...(patch.wechat?.familiarity ?? {}) },
          budget: { ...current.wechat.budget, ...(patch.wechat?.budget ?? {}) },
          groupMemory: { ...current.wechat.groupMemory, ...(patch.wechat?.groupMemory ?? {}) },
        },
      }, current)
      write(merged)
      return merged
      })
    },
    reset() {
      write(defaults)
      return current
    },
  }
}
