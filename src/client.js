/**
 * 浏览器面：手写 CJS 工厂，形状与 dsh.client 包一致。
 *   window.__ModuleLoader__.load({ id, factory: (require) => module.exports })
 * 只外置 react / react-dom，所以这里只 require('react')。
 */

window.__ModuleLoader__.load({
  id: '@sunr/dsh-memory',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const ROUTE = '/api/dsh-memory/api'
    const ACCENT = 'var(--dsw-accent, #4f6ef7)'
    const BORDER = 'var(--dsw-border, rgba(127,127,127,.25))'
    const MUTED = 'var(--dsw-text-secondary, #888)'
    const DANGER = 'var(--dsw-danger, #d33)'

    const styles = {
      wrap: { padding: '20px 24px 32px', overflow: 'auto', height: '100%', boxSizing: 'border-box' },
      header: { display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 14px', flexWrap: 'wrap' },
      title: { margin: 0, fontSize: 18, fontWeight: 600, marginRight: 6 },
      tabs: { display: 'flex', gap: 6, margin: '0 0 14px', flexWrap: 'wrap' },
      tab: { border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', borderRadius: 6, padding: '5px 12px', fontSize: 13, cursor: 'pointer' },
      tabActive: { border: `1px solid ${ACCENT}`, color: ACCENT, background: 'rgba(79,110,247,.08)' },
      input: { border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', borderRadius: 6, padding: '6px 10px', fontSize: 13, minWidth: 220 },
      select: { border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', borderRadius: 6, padding: '4px 8px', fontSize: 12 },
      button: { border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', borderRadius: 6, padding: '4px 10px', fontSize: 12, cursor: 'pointer' },
      linkButton: { border: 'none', background: 'transparent', color: ACCENT, fontSize: 12, cursor: 'pointer', padding: 0 },
      primary: { border: 'none', background: ACCENT, color: '#fff', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer' },
      danger: { border: 'none', background: 'transparent', color: DANGER, fontSize: 12, cursor: 'pointer' },
      card: { border: `1px solid ${BORDER}`, borderRadius: 10, padding: '12px 14px', margin: '0 0 10px' },
      rowHead: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' },
      summary: { fontSize: 14, fontWeight: 600 },
      meta: { color: MUTED, fontSize: 12 },
      text: { color: MUTED, fontSize: 12, marginTop: 6, whiteSpace: 'pre-wrap' },
      badge: { display: 'inline-block', padding: '1px 6px', borderRadius: 4, fontSize: 11, background: 'rgba(127,127,127,.14)', color: MUTED },
      empty: { padding: 18, color: MUTED, fontSize: 13 },
      error: { padding: '8px 12px', margin: '0 0 12px', color: DANGER, fontSize: 12, border: `1px solid ${DANGER}`, borderRadius: 6 },
      notice: { padding: '8px 12px', margin: '0 0 12px', color: 'var(--dsw-success, #15803d)', fontSize: 12, border: '1px solid var(--dsw-success, #15803d)', borderRadius: 6, display: 'flex', alignItems: 'center', gap: 8 },
      field: { display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 10px', fontSize: 13 },
      fieldLabel: { width: 170, color: MUTED },
      // 星图：游戏化 HUD。整块舞台固定深空底，左右分别是星域和图例。
      stage: {
        position: 'relative', display: 'flex', height: 660, borderRadius: 14, overflow: 'hidden',
        colorScheme: 'dark',
        background:
          // 暗角：把视线收向中心星域
          'radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 50%, rgba(2,5,12,.6) 100%), ' +
          // 斜向银河亮带
          'linear-gradient(125deg, rgba(150,190,255,0) 28%, rgba(150,190,255,.06) 42%, rgba(205,230,255,.12) 50%, rgba(150,190,255,.06) 58%, rgba(150,190,255,0) 72%), ' +
          // 青色星云（右上）
          'radial-gradient(ellipse at 74% 24%, rgba(70,185,255,.16), rgba(70,185,255,0) 52%), ' +
          // 蓝色星云（左中）
          'radial-gradient(ellipse at 20% 70%, rgba(60,115,240,.15), rgba(60,115,240,0) 55%), ' +
          // 极淡暗星云（中下，克制）
          'radial-gradient(ellipse at 60% 84%, rgba(90,120,220,.09), rgba(90,120,220,0) 60%), ' +
          // 深空底色
          'radial-gradient(ellipse at 45% 42%, #0c1c3a 0%, #071024 54%, #030710 100%)',
      },
      stageMain: { position: 'relative', flex: 1, minWidth: 0 },
      stageSvg: {
        position: 'absolute', inset: 0, zIndex: 1, width: '100%', height: '100%',
        touchAction: 'none', cursor: 'grab', userSelect: 'none',
      },
      hudTop: { position: 'absolute', left: 18, top: 14, zIndex: 2, pointerEvents: 'none' },
      hudTitle: {
        fontSize: 17, fontWeight: 600, letterSpacing: '.18em', color: '#dcecff',
        textShadow: '0 0 18px rgba(90,190,255,.35)',
      },
      hudStats: { marginTop: 5, fontSize: 11.5, color: '#9fb8d4', fontVariantNumeric: 'tabular-nums' },
      hudActions: { position: 'absolute', right: 14, top: 14, zIndex: 3, display: 'flex', gap: 8 },
      hudButton: {
        border: '1px solid rgba(90,190,255,.3)', background: 'rgba(9,20,36,.72)', color: '#9fc6ea',
        borderRadius: 5, padding: '3px 9px', fontSize: 11.5, cursor: 'pointer',
      },
      stageLegend: {
        width: 236, flex: 'none', margin: '14px 14px 14px 0', padding: '12px 13px 14px', zIndex: 2,
        background: 'linear-gradient(180deg, rgba(6,10,18,.86), rgba(4,8,14,.8))',
        border: '1px solid rgba(140,230,255,.32)',
        boxShadow: '0 0 22px rgba(80,200,255,.14), inset 0 1px 0 rgba(210,240,255,.08), inset 0 0 24px rgba(0,0,0,.35)',
        borderRadius: 10, overflow: 'auto', backdropFilter: 'blur(10px)',
      },
      legendTitle: { fontSize: 10, letterSpacing: '.16em', color: '#7fa6c6', margin: '9px 0 4px' },
      legendRow: { display: 'flex', alignItems: 'center', gap: 8, padding: '2px 0', fontSize: 11.5, color: '#c9d8e8' },
      legendCount: { marginLeft: 'auto', color: '#8fb2d2', fontVariantNumeric: 'tabular-nums' },
      legendDot: { width: 8, height: 8, borderRadius: 4, flex: 'none' },
      legendLine: { width: 18, height: 0, borderTop: '1px solid', flex: 'none' },
      legendCard: {
        marginTop: 6, padding: '7px 8px', borderRadius: 7,
        background: 'rgba(20,40,66,.6)', border: '1px solid rgba(90,190,255,.18)',
      },
      hudBottom: {
        position: 'absolute', left: '50%', bottom: 14, transform: 'translateX(-50%)', zIndex: 2,
        width: 'min(520px, calc(100% - 30px))', padding: '9px 15px 11px',
        background: 'rgba(7,15,28,.82)', border: '1px solid rgba(90,190,255,.22)',
        borderRadius: 9, backdropFilter: 'blur(6px)',
      },
      hudSliderRow: { display: 'flex', alignItems: 'center', gap: 10 },
      hudLabel: { fontSize: 11, color: '#7fa3c8', whiteSpace: 'nowrap' },
      hudValue: { fontSize: 11, color: '#9fc6ea', whiteSpace: 'nowrap', minWidth: 50, textAlign: 'right' },
      hudTicks: { display: 'flex', justifyContent: 'space-between', marginTop: 2, fontSize: 9.5, color: '#5f7fa3' },
      confirm: {
        display: 'block', margin: '9px auto 0', border: '1px solid rgba(255,210,150,.65)', borderRadius: 5,
        padding: '7px 28px', background: '#ff9a3c', color: '#1b1206',
        fontSize: 12.5, fontWeight: 600, letterSpacing: '.08em', cursor: 'pointer',
        boxShadow: '0 2px 10px rgba(255,140,50,.18)',
      },
      confirmOff: {
        display: 'block', margin: '8px auto 0', border: '1px solid rgba(255,180,95,.25)', borderRadius: 6,
        padding: '6px 26px', background: 'rgba(255,150,60,.16)', color: 'rgba(255,220,180,.45)',
        fontSize: 12.5, fontWeight: 600, letterSpacing: '.08em', cursor: 'not-allowed',
      },
      // ArchiveTab 等旧组件引用了这些键；缺了会让 table/表单退化成无样式。
      row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      form: { display: 'grid', gap: 10 },
      cardTitle: { fontSize: 13, fontWeight: 600, margin: '0 0 8px' },
      muted: { color: MUTED, fontSize: 12 },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 },
      th: {
        textAlign: 'left', padding: '6px 8px', color: MUTED, fontWeight: 500,
        borderBottom: `1px solid ${BORDER}`, whiteSpace: 'nowrap',
      },
      td: { padding: '8px', borderBottom: `1px solid ${BORDER}`, verticalAlign: 'top' },
      actions: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    }

    function storageLayoutLabel(layout) {
      if (layout === 'sqlite') return 'SQLite'
      if (layout === 'physical') return '物理分目录'
      return '单文件 JSON'
    }

    async function call(action, payload) {
      const res = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({ action: action }, payload || {})),
      })
      const data = await res.json()
      if (!data.ok) {
        const error = new Error((data.error && data.error.message) || '请求失败')
        // 页面按 code 做二次确认（如 archive create 的 confirm-required）时不能只丢 message。
        if (data.error && data.error.code) error.code = data.error.code
        throw error
      }
      return data
    }

    const INITIAL_LOAD_RETRY_DELAYS = [300, 800, 1500]

    /**
     * 首屏渐进加载：primary 先发、各自成功就立即 apply，不等兄弟请求；
     * primary 全部落定后再在后台发 secondary，每个请求独立降级。
     * 返回 primaryDone（主数据落定）与 finished（全部落定），调用方可以只等主数据。
     */
    function startProgressiveLoad(primary, secondary) {
      const primaryFailed = []
      const secondaryFailed = []
      function track(task, failed) {
        let promise
        try {
          promise = Promise.resolve(task.run())
        } catch (error) {
          promise = Promise.reject(error)
        }
        return promise.then(function (value) {
          if (task.apply) return task.apply(value)
          return undefined
        }).catch(function (error) {
          failed.push({ name: task.name, message: String((error && error.message) || error) })
        })
      }
      const primaryDone = Promise.all((primary || []).map(function (task) {
        return track(task, primaryFailed)
      })).then(function () {
        return { ok: primaryFailed.length === 0, failed: primaryFailed.slice() }
      })
      const finished = primaryDone.then(function () {
        return Promise.all((secondary || []).map(function (task) {
          return track(task, secondaryFailed)
        }))
      }).then(function () {
        return {
          primary: { ok: primaryFailed.length === 0, failed: primaryFailed.slice() },
          secondary: { ok: secondaryFailed.length === 0, failed: secondaryFailed.slice() },
        }
      })
      return { primaryDone: primaryDone, finished: finished }
    }

    /**
     * 首轮加载失败后的短间隔退避：300 → 800 → 1500ms，成功即停；
     * 之后由自动刷新 tick 兜底重试（primaryReadyRef 尚未就绪时会重载）。
     */
    function scheduleInitialLoad(loadFn, delays, timers) {
      const wait = (timers && timers.setTimeout) || setTimeout
      const cancel = (timers && timers.clearTimeout) || clearTimeout
      const steps = Array.isArray(delays) ? delays : INITIAL_LOAD_RETRY_DELAYS
      let stopped = false
      let attempt = 0
      let timer = null
      function scheduleNext() {
        if (stopped || attempt >= steps.length) return
        const delay = steps[attempt]
        attempt += 1
        timer = wait(run, delay)
      }
      function run() {
        if (stopped) return
        Promise.resolve().then(loadFn).then(function (ok) {
          if (stopped || ok) return
          scheduleNext()
        }, function () {
          scheduleNext()
        })
      }
      run()
      return function stop() {
        stopped = true
        if (timer) cancel(timer)
        timer = null
      }
    }

    function when(ts) {
      if (!ts) return '—'
      const diff = Date.now() - ts
      if (diff < 60e3) return '刚刚'
      if (diff < 3600e3) return Math.floor(diff / 60e3) + ' 分钟前'
      if (diff < 86400e3) return Math.floor(diff / 3600e3) + ' 小时前'
      return Math.floor(diff / 86400e3) + ' 天前'
    }

    function formatTokens(value) {
      const n = Number(value) || 0
      if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
      if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k'
      return String(n)
    }

    function clip(text, max) {
      const value = String(text || '')
      return value.length > max ? value.slice(0, max) + '…' : value
    }

    function shortTokens(value) {
      const number = Number(value) || 0
      return number >= 1000 ? Math.round(number / 1000) + 'k' : String(number)
    }

    function shortPercent(value) {
      return Math.round((Number(value) || 0) * 100) + '%'
    }

    function isExpired(item) {
      return Boolean(item && item.invalidAt && item.invalidAt <= Date.now())
    }

    // ── 0.40 UI 设计系统 ────────────────────────────────────────────────────
    // 页面只注入这一段 CSS；颜色全部走宿主变量，深色/浅色主题都不用改代码。
    // 布局：左侧分组导航 + 右侧工作区，窄屏自动折成顶部横向导航。
    const CSS = `
      .mem-shell {
        --mem-bg: var(--dsw-alias-bg-base, #0f1117);
        --mem-layer: var(--dsw-alias-bg-layer-1, rgba(127,127,127,.06));
        --mem-layer-2: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.10));
        --mem-text: var(--dsw-alias-label-primary, #e9ecf5);
        --mem-muted: var(--dsw-alias-label-secondary, #8b93a7);
        --mem-border: var(--dsw-border, rgba(140,150,180,.20));
        --mem-accent: var(--dsw-accent, #5b7cfa);
        --mem-danger: var(--dsw-danger, #e05555);
        --mem-success: var(--dsw-success, #3fb950);
        --mem-warn: #d29922;
        position: relative;
        display: grid;
        grid-template-columns: 232px minmax(0, 1fr);
        height: 100%;
        min-height: 0;
        overflow: hidden;
        color: var(--mem-text);
        background:
          radial-gradient(1100px 520px at 78% -8%, rgba(91,124,250,.10), transparent 62%),
          radial-gradient(800px 420px at 8% 108%, rgba(56,189,248,.055), transparent 60%),
          var(--mem-bg);
      }
      .mem-shell *, .mem-shell *::before, .mem-shell *::after { box-sizing: border-box; }
      .mem-shell button { font: inherit; color: inherit; }
      .mem-shell ::selection { background: rgba(91,124,250,.28); }

      .mem-nav {
        display: flex; flex-direction: column; gap: 14px; min-height: 0;
        padding: 18px 12px 12px;
        border-right: 1px solid var(--mem-border);
        background: linear-gradient(180deg, rgba(127,127,127,.045), rgba(127,127,127,.015));
        backdrop-filter: blur(8px);
      }
      .mem-brand { display: flex; align-items: center; gap: 10px; padding: 2px 8px 6px; }
      .mem-brand-mark {
        width: 32px; height: 32px; border-radius: 10px; flex: none;
        display: grid; place-items: center; color: #fff;
        background: linear-gradient(140deg, #6f8bff, #4361ee 58%, #2f7cf6);
        box-shadow: 0 6px 18px rgba(67,97,238,.28), inset 0 1px 0 rgba(255,255,255,.25);
      }
      .mem-brand-name { font-size: 14px; font-weight: 650; letter-spacing: .02em; line-height: 1.2; }
      .mem-brand-sub { font-size: 10.5px; color: var(--mem-muted); margin-top: 2px; letter-spacing: .04em; }
      .mem-nav-scroll { flex: 1; min-height: 0; overflow: auto; padding-right: 2px; }
      .mem-nav-group { margin: 0 0 12px; }
      .mem-nav-label {
        padding: 0 10px 5px; font-size: 10px; font-weight: 600; letter-spacing: .16em;
        color: color-mix(in srgb, var(--mem-muted) 78%, transparent); text-transform: uppercase;
      }
      .mem-nav-item {
        position: relative; display: flex; align-items: center; gap: 9px; width: 100%;
        padding: 7px 10px; margin: 1px 0; border: 0; border-radius: 8px; cursor: pointer;
        background: transparent; color: var(--mem-muted); text-align: left; font-size: 12.5px;
        transition: background .15s ease, color .15s ease, transform .15s ease;
      }
      .mem-nav-item:hover { background: rgba(127,127,127,.09); color: var(--mem-text); }
      .mem-nav-item.is-active {
        color: var(--mem-text); background: rgba(91,124,250,.13);
        box-shadow: inset 2px 0 0 var(--mem-accent);
      }
      .mem-nav-item.is-active .mem-nav-icon { color: var(--mem-accent); }
      .mem-nav-icon { flex: none; display: grid; place-items: center; width: 18px; height: 18px; opacity: .95; }
      .mem-nav-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .mem-nav-badge {
        margin-left: auto; min-width: 20px; padding: 1px 6px; border-radius: 999px;
        background: rgba(127,127,127,.14); color: var(--mem-muted);
        font-size: 10.5px; text-align: center; font-variant-numeric: tabular-nums;
      }
      .mem-nav-item.is-active .mem-nav-badge { background: rgba(91,124,250,.20); color: var(--mem-text); }
      .mem-nav-foot {
        padding: 10px 10px 4px; border-top: 1px solid var(--mem-border);
        font-size: 10.5px; color: var(--mem-muted); line-height: 1.5;
      }
      .mem-nav-foot-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
      .mem-nav-foot-path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: left; }
      .mem-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--mem-success); flex: none; }
      .mem-dot.is-warn { background: var(--mem-warn); }
      .mem-dot.is-danger { background: var(--mem-danger); }

      .mem-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
      .mem-top {
        display: flex; align-items: flex-start; justify-content: space-between; gap: 18px;
        padding: 20px 26px 12px; border-bottom: 1px solid var(--mem-border);
        background: linear-gradient(180deg, rgba(127,127,127,.035), transparent);
      }
      .mem-eyebrow { font-size: 10.5px; letter-spacing: .18em; color: var(--mem-muted); text-transform: uppercase; margin-bottom: 4px; }
      .mem-title { margin: 0; font-size: 22px; font-weight: 650; letter-spacing: -.01em; line-height: 1.2; }
      .mem-sub { margin-top: 4px; font-size: 12px; color: var(--mem-muted); }
      .mem-top-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; padding-top: 6px; }
      .mem-search {
        display: flex; align-items: center; gap: 7px; height: 34px; padding: 0 10px;
        border: 1px solid var(--mem-border); border-radius: 9px; background: var(--mem-layer);
        min-width: 240px; color: var(--mem-muted);
      }
      .mem-search:focus-within { border-color: var(--mem-accent); box-shadow: 0 0 0 3px rgba(91,124,250,.13); }
      .mem-search input {
        flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--mem-text); font-size: 12.5px;
      }
      .mem-search input::placeholder { color: color-mix(in srgb, var(--mem-muted) 80%, transparent); }

      .mem-btn {
        display: inline-flex; align-items: center; justify-content: center; gap: 6px;
        height: 32px; padding: 0 12px; border: 1px solid var(--mem-border); border-radius: 8px;
        background: var(--mem-layer); color: var(--mem-text); font-size: 12px; cursor: pointer;
        transition: border-color .15s ease, background .15s ease, transform .1s ease;
        white-space: nowrap;
      }
      .mem-btn:hover { border-color: color-mix(in srgb, var(--mem-accent) 55%, var(--mem-border)); background: var(--mem-layer-2); }
      .mem-btn:active { transform: translateY(1px); }
      .mem-btn:disabled { opacity: .45; cursor: not-allowed; transform: none; }
      .mem-btn-primary {
        border-color: transparent; color: #fff;
        background: linear-gradient(135deg, #6f8bff, #4361ee);
        box-shadow: 0 4px 14px rgba(67,97,238,.22);
      }
      .mem-btn-primary:hover { background: linear-gradient(135deg, #7d97ff, #4c6bf3); border-color: transparent; }
      .mem-btn-ghost { border-color: transparent; background: transparent; color: var(--mem-muted); }
      .mem-btn-ghost:hover { color: var(--mem-text); background: rgba(127,127,127,.10); border-color: transparent; }
      .mem-btn-danger { color: var(--mem-danger); border-color: color-mix(in srgb, var(--mem-danger) 35%, var(--mem-border)); }
      .mem-btn-sm { height: 26px; padding: 0 9px; font-size: 11.5px; border-radius: 7px; }
      .mem-icon-btn {
        width: 32px; height: 32px; padding: 0; border-radius: 8px;
        display: inline-flex; align-items: center; justify-content: center;
        border: 1px solid var(--mem-border); background: var(--mem-layer); color: var(--mem-muted); cursor: pointer;
      }
      .mem-icon-btn:hover { color: var(--mem-text); border-color: color-mix(in srgb, var(--mem-accent) 45%, var(--mem-border)); }

      .mem-statusline { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 26px 0; }
      .mem-chip {
        display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 9px;
        border: 1px solid var(--mem-border); border-radius: 999px; background: rgba(127,127,127,.05);
        color: var(--mem-muted); font-size: 11px; white-space: nowrap; cursor: default;
      }
      .mem-chip b { color: var(--mem-text); font-weight: 600; font-variant-numeric: tabular-nums; }
      .mem-chip.is-clickable { cursor: pointer; }
      .mem-chip.is-clickable:hover { border-color: color-mix(in srgb, var(--mem-accent) 55%, var(--mem-border)); color: var(--mem-text); }
      .mem-chip .mem-dot { width: 5px; height: 5px; }

      .mem-content { flex: 1; min-height: 0; overflow: auto; padding: 16px 26px 40px; }
      .mem-content::-webkit-scrollbar { width: 10px; height: 10px; }
      .mem-content::-webkit-scrollbar-thumb { background: rgba(127,127,127,.22); border-radius: 999px; border: 3px solid transparent; background-clip: content-box; }
      .mem-tab { min-height: 0; }
      .mem-embed { height: calc(100vh - 196px); min-height: 520px; margin: -4px -8px 0; }
      .mem-embed > div { height: 100%; }

      .mem-panel {
        border: 1px solid var(--mem-border); border-radius: 12px; background: var(--mem-layer);
        padding: 16px 18px; margin: 0 0 12px;
      }
      .mem-panel-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
      .mem-panel-title { font-size: 14px; font-weight: 650; letter-spacing: .01em; }
      .mem-panel-sub { font-size: 11.5px; color: var(--mem-muted); }
      .mem-spacer { flex: 1; }

      .mem-overview { display: grid; gap: 14px; }
      .mem-hero {
        position: relative; overflow: hidden; border: 1px solid var(--mem-border); border-radius: 16px;
        background:
          radial-gradient(560px 220px at 88% -20%, rgba(91,124,250,.28), transparent 68%),
          radial-gradient(420px 200px at 4% 120%, rgba(56,189,248,.14), transparent 70%),
          linear-gradient(150deg, rgba(91,124,250,.10), rgba(127,127,127,.035));
        padding: 22px 24px;
        display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(280px, .9fr); gap: 24px;
      }
      .mem-hero::after {
        content: ''; position: absolute; inset: 0; pointer-events: none;
        background-image: radial-gradient(rgba(255,255,255,.16) .6px, transparent .6px);
        background-size: 18px 18px; opacity: .10; mask-image: linear-gradient(120deg, transparent 20%, #000 100%);
      }
      .mem-hero-copy { position: relative; z-index: 1; min-width: 0; }
      .mem-hero-title { margin: 6px 0 8px; font-size: 25px; line-height: 1.18; letter-spacing: -.02em; font-weight: 680; }
      .mem-hero-text { max-width: 560px; color: var(--mem-muted); font-size: 12.5px; line-height: 1.7; }
      .mem-hero-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
      .mem-hero-stats { position: relative; z-index: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; align-content: center; }
      .mem-stat {
        border: 1px solid var(--mem-border); border-radius: 11px; padding: 10px 12px;
        background: rgba(11,15,25,.24); backdrop-filter: blur(4px);
      }
      .mem-stat-value { font-size: 24px; font-weight: 680; line-height: 1.1; font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
      .mem-stat-label { margin-top: 3px; font-size: 10.5px; color: var(--mem-muted); letter-spacing: .04em; }
      .mem-stat-delta { font-size: 10.5px; color: var(--mem-success); margin-top: 2px; }

      .mem-grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, .85fr); gap: 14px; }
      .mem-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
      .mem-list-card { border: 1px solid var(--mem-border); border-radius: 12px; background: var(--mem-layer); overflow: hidden; }
      .mem-list-head { display: flex; align-items: center; gap: 8px; padding: 13px 16px 10px; }
      .mem-list-title { font-size: 13px; font-weight: 650; }
      .mem-list-body { padding: 0 10px 10px; }
      .mem-attention {
        display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px;
        border: 0; border-radius: 8px; background: transparent; text-align: left; cursor: pointer;
        color: var(--mem-text); font-size: 12.5px;
      }
      .mem-attention:hover { background: rgba(127,127,127,.08); }
      .mem-attention-icon { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; flex: none; background: rgba(210,153,34,.14); color: var(--mem-warn); }
      .mem-attention-icon.is-danger { background: rgba(224,85,85,.14); color: var(--mem-danger); }
      .mem-attention-icon.is-info { background: rgba(91,124,250,.13); color: var(--mem-accent); }
      .mem-attention-text { min-width: 0; flex: 1; }
      .mem-attention-title { font-weight: 550; }
      .mem-attention-sub { font-size: 11px; color: var(--mem-muted); margin-top: 1px; }
      .mem-attention-arrow { color: var(--mem-muted); flex: none; }
      .mem-recent-row {
        display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 8px; cursor: pointer;
      }
      .mem-recent-row:hover { background: rgba(127,127,127,.08); }
      .mem-recent-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--mem-accent); opacity: .8; flex: none; }
      .mem-recent-summary { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; }
      .mem-recent-time { font-size: 10.5px; color: var(--mem-muted); flex: none; }
      .mem-empty { padding: 18px 12px; color: var(--mem-muted); font-size: 12px; text-align: center; }
      .mem-banner { padding: 10px 12px; border-radius: 9px; border: 1px solid var(--mem-border); font-size: 12px; margin: 0 0 10px; line-height: 1.55; }
      .mem-banner.is-warn { color: var(--mem-warn); border-color: rgba(210,153,34,.42); background: rgba(210,153,34,.08); }
      .mem-banner.is-danger { color: var(--mem-danger); border-color: rgba(224,85,85,.42); background: rgba(224,85,85,.08); }

      .mem-quick { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
      .mem-quick-card {
        display: flex; align-items: flex-start; gap: 10px; padding: 12px; border: 1px solid var(--mem-border);
        border-radius: 11px; background: var(--mem-layer); cursor: pointer; text-align: left; color: var(--mem-text);
        transition: border-color .15s ease, transform .15s ease, background .15s ease;
      }
      .mem-quick-card:hover { border-color: color-mix(in srgb, var(--mem-accent) 45%, var(--mem-border)); background: var(--mem-layer-2); transform: translateY(-1px); }
      .mem-quick-icon { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; flex: none; background: rgba(91,124,250,.12); color: var(--mem-accent); }
      .mem-quick-title { font-size: 12.5px; font-weight: 600; }
      .mem-quick-sub { font-size: 10.5px; color: var(--mem-muted); margin-top: 2px; line-height: 1.45; }

      .mem-temp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .mem-temp-card { border: 1px solid var(--mem-border); border-radius: 9px; padding: 9px 10px; background: rgba(127,127,127,.035); min-width: 0; }
      .mem-temp-label { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 11.5px; color: var(--mem-muted); }
      .mem-temp-label b { color: var(--mem-text); font-size: 13px; font-weight: 650; font-variant-numeric: tabular-nums; }
      .mem-temp-meta { margin-top: 5px; font-size: 10.5px; color: var(--mem-muted); line-height: 1.45; }
      .mem-spark { display: block; width: 100%; height: 34px; margin-top: 5px; color: var(--mem-accent); overflow: visible; }
      .mem-spark-line { fill: none; stroke: currentColor; stroke-width: 1.6; vector-effect: non-scaling-stroke; }
      .mem-spark-area { fill: rgba(91,124,250,.12); stroke: none; }
      .mem-spark-dot { fill: currentColor; }
      .mem-spark-empty { margin-top: 5px; height: 34px; display: flex; align-items: center; font-size: 10.5px; color: var(--mem-muted); }
      .mem-bar { height: 5px; border-radius: 999px; background: rgba(127,127,127,.16); overflow: hidden; margin-top: 4px; }
      .mem-bar > span { display: block; height: 100%; border-radius: inherit; background: var(--mem-accent); }
      .mem-bar.is-warn > span { background: var(--mem-warn); }
      .mem-bar.is-danger > span { background: var(--mem-danger); }
      .mem-overview-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-top: 1px solid color-mix(in srgb, var(--mem-border) 65%, transparent); font-size: 11.5px; }
      .mem-overview-row:first-child { border-top: 0; }
      .mem-overview-row .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .mem-overview-row .num { color: var(--mem-muted); font-variant-numeric: tabular-nums; }
      .mem-system-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 18px; }
      .mem-system-item { display: flex; align-items: center; gap: 8px; padding: 5px 0; font-size: 12px; min-width: 0; }
      .mem-system-label { color: var(--mem-muted); width: 74px; flex: none; }
      .mem-system-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .mem-mono { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 11px; }

      .mem-btn-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .mem-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
      .mem-field-label { font-size: 10.5px; color: var(--mem-muted); letter-spacing: .03em; }
      .mem-select, .mem-input {
        height: 32px; padding: 0 9px; border: 1px solid var(--mem-border); border-radius: 8px;
        background: var(--mem-layer); color: var(--mem-text); font-size: 12px; outline: none;
      }
      .mem-select:focus, .mem-input:focus { border-color: var(--mem-accent); box-shadow: 0 0 0 3px rgba(91,124,250,.12); }

      .mem-toolbar { border: 1px solid var(--mem-border); border-radius: 12px; background: var(--mem-layer); padding: 12px 14px; margin-bottom: 10px; }
      .mem-toolbar-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .mem-toolbar-row + .mem-toolbar-row { margin-top: 9px; }
      .mem-toolbar .mem-search { flex: 1; min-width: 220px; max-width: 420px; }
      .mem-filter-label { font-size: 10.5px; color: var(--mem-muted); margin-right: 1px; }
      .mem-count-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 0 8px; font-size: 11.5px; color: var(--mem-muted); }

      .mem-row {
        position: relative; border: 1px solid var(--mem-border); border-radius: 12px;
        background: var(--mem-layer); padding: 11px 14px 10px; margin: 0 0 8px;
        transition: border-color .15s ease, background .15s ease;
        /* 500+ 条时让浏览器跳过视口外的行，滚动/展开不被整页重排拖慢。 */
        content-visibility: auto; contain-intrinsic-size: auto 96px;
      }
      .mem-row:hover { border-color: color-mix(in srgb, var(--mem-accent) 34%, var(--mem-border)); background: color-mix(in srgb, var(--mem-layer) 82%, var(--mem-accent) 3%); }
      .mem-row.is-selected { border-color: color-mix(in srgb, var(--mem-accent) 65%, var(--mem-border)); box-shadow: 0 0 0 2px rgba(91,124,250,.10); }
      .mem-row.is-expired { opacity: .72; }
      .mem-row.is-flash { animation: mem-row-flash 2.4s ease-out; }
      @keyframes mem-row-flash {
        0% { border-color: color-mix(in srgb, var(--mem-accent) 72%, var(--mem-border)); background: color-mix(in srgb, var(--mem-layer) 70%, var(--mem-accent) 14%); }
        70% { border-color: color-mix(in srgb, var(--mem-accent) 42%, var(--mem-border)); }
        100% { border-color: var(--mem-border); background: var(--mem-layer); }
      }
      @media (prefers-reduced-motion: reduce) {
        .mem-row.is-flash { animation: none; border-color: color-mix(in srgb, var(--mem-accent) 55%, var(--mem-border)); }
      }
      .mem-sync { font-size: 11px; color: var(--mem-muted); white-space: nowrap; }
      .mem-sync.is-fresh { color: var(--mem-accent); }
      .mem-row-main { display: flex; align-items: flex-start; gap: 10px; }
      .mem-row-check { margin-top: 3px; flex: none; accent-color: var(--mem-accent); }
      .mem-row-body { flex: 1; min-width: 0; }
      .mem-row-title { font-size: 13px; font-weight: 600; line-height: 1.5; cursor: pointer; }
      .mem-row-title:hover { color: var(--mem-accent); }
      .mem-row-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 4px; font-size: 10.5px; color: var(--mem-muted); }
      .mem-badge {
        display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 5px;
        background: rgba(127,127,127,.13); color: var(--mem-muted); font-size: 10px; white-space: nowrap;
      }
      .mem-badge.is-accent { background: rgba(91,124,250,.14); color: color-mix(in srgb, var(--mem-accent) 78%, var(--mem-text)); }
      .mem-badge.is-warn { background: rgba(210,153,34,.15); color: var(--mem-warn); }
      .mem-badge.is-danger { background: rgba(224,85,85,.14); color: var(--mem-danger); }
      .mem-badge.is-success { background: rgba(63,185,80,.14); color: var(--mem-success); }
      .mem-tag { color: var(--mem-muted); }
      .mem-tag + .mem-tag::before { content: '·'; margin-right: 6px; opacity: .6; }
      .mem-row-time { margin-left: auto; color: var(--mem-muted); font-size: 10.5px; white-space: nowrap; }
      .mem-row-why { margin-top: 4px; font-size: 10.5px; color: var(--mem-muted); }
      .mem-row-detail {
        margin-top: 9px; padding: 9px 11px; border-radius: 8px; background: rgba(127,127,127,.06);
        font-size: 12px; line-height: 1.65; white-space: pre-wrap; word-break: break-word;
      }
      .mem-row-actions {
        display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
        margin-top: 8px; padding-top: 8px; border-top: 1px dashed color-mix(in srgb, var(--mem-border) 75%, transparent);
      }
      .mem-row-actions select { height: 26px; padding: 0 6px; border: 1px solid var(--mem-border); border-radius: 6px; background: transparent; color: var(--mem-muted); font-size: 11px; }
      .mem-link {
        border: 0; background: transparent; color: var(--mem-muted); font-size: 11px; cursor: pointer;
        padding: 3px 5px; border-radius: 5px;
      }
      .mem-link:hover { color: var(--mem-text); background: rgba(127,127,127,.10); }
      .mem-link.is-accent { color: var(--mem-accent); }
      .mem-link.is-danger { color: var(--mem-danger); }
      .mem-row-more { flex: none; width: 26px; height: 26px; border-color: transparent; background: transparent; }
      .mem-row-more:hover { background: rgba(127,127,127,.10); }
      .mem-chevron { transition: transform .15s ease; }
      .mem-chevron.is-open { transform: rotate(90deg); }

      .mem-tab .mem-panel:first-child { margin-top: 0; }
      .mem-tab > div > .mem-card { margin-bottom: 10px; }
      .mem-pager { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 8px 0 2px; color: var(--mem-muted); font-size: 11.5px; }

      @media (max-width: 1120px) {
        .mem-quick { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .mem-hero { grid-template-columns: minmax(0, 1fr) 260px; }
      }
      @media (max-width: 920px) {
        .mem-shell { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }
        .mem-nav { flex-direction: row; align-items: center; border-right: 0; border-bottom: 1px solid var(--mem-border); padding: 8px 10px; gap: 8px; overflow: auto; }
        .mem-brand { padding: 0; flex: none; }
        .mem-brand-sub { display: none; }
        .mem-nav-scroll { display: flex; gap: 4px; overflow-x: auto; overflow-y: hidden; padding: 0; }
        .mem-nav-group { display: flex; gap: 4px; margin: 0; }
        .mem-nav-label { display: none; }
        .mem-nav-item { padding: 6px 9px; white-space: nowrap; }
        .mem-nav-badge { display: none; }
        .mem-nav-foot { display: none; }
        .mem-top { padding: 14px 16px 10px; flex-direction: column; align-items: stretch; gap: 10px; }
        .mem-top-actions { justify-content: flex-start; padding-top: 0; }
        .mem-search { flex: 1; min-width: 0; }
        .mem-statusline { padding: 8px 16px 0; }
        .mem-content { padding: 12px 16px 32px; }
        .mem-hero { grid-template-columns: 1fr; gap: 16px; }
        .mem-grid { grid-template-columns: 1fr; }
        .mem-system-grid { grid-template-columns: 1fr; }
        .mem-embed { height: calc(100vh - 260px); }
      }
      @media (prefers-reduced-motion: reduce) {
        .mem-shell *, .mem-shell *::before, .mem-shell *::after { transition: none !important; animation: none !important; }
      }
    `

    const ICON_PATHS = {
      overview: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
      memory: ['M12 5c-2-1.5-4-2-6-2v15c2 0 4 .5 6 2 2-1.5 4-2 6-2V3c-2 0-4 .5-6 2z', 'M12 5v15'],
      candidates: ['M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5', 'M4 13l3-7h10l3 7', 'M8 13h8'],
      proactive: ['M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 16l-1.7-5L6 9.3l4.3-1.7z', 'M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z'],
      jiri: ['M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 'M8 3v4M16 3v4M4 10h16'],
      wechat: ['M21 11.5a8.5 8.5 0 0 1-8.5 8.5H7l-4 3v-6.2A8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5z', 'M8.5 11h.01M12.5 11h.01M16.5 11h.01'],
      graph: ['M5 17a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M17 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M15 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M6.8 14.7l8.4-4.4M7.4 15.8l6.2 2.2M16.6 8.8l-1 4.6'],
      archive: ['M4 7h16v13H4z', 'M3 4h18v3H3z', 'M9 11h6'],
      persona: ['M20 21a8 8 0 0 0-16 0', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
      settings: ['M4 6h10M18 6h2M4 12h2M10 12h10M4 18h7M15 18h5', 'M14 4v4M6 10v4M11 16v4'],
      search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'],
      plus: ['M12 5v14M5 12h14'],
      refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 5v6h-6'],
      shield: ['M12 3l8 3v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6z', 'M9 12l2 2 4-4'],
      clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
      alert: ['M12 3l9 16H3z', 'M12 9v5M12 17h.01'],
      check: ['M20 6L9 17l-5-5'],
      chevron: ['M9 6l6 6-6 6'],
      download: ['M12 4v10M8 10l4 4 4-4M5 20h14'],
      upload: ['M12 20V10M8 14l4-4 4 4M5 4h14'],
      arrow: ['M5 12h14M13 6l6 6-6 6'],
    }

    function UiIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 16
      const paths = ICON_PATHS[props.name] || ICON_PATHS.memory
      return h('svg', {
        className: props.className,
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: props.weight || 1.7,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      }, paths.map(function (d, index) { return h('path', { key: index, d: d }) }))
    }

    const DAY_MS = 86_400_000

    function fmtDay(ms) {
      if (!ms) return '—'
      try {
        return new Date(ms).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      } catch { return String(ms) }
    }

    /** HH:MM:SS：刷新状态条用，让「刷没刷」有一个看得见的落点。 */
    function clockTime(ms) {
      try {
        const date = new Date(Number(ms) || Date.now())
        return [date.getHours(), date.getMinutes(), date.getSeconds()]
          .map(function (part) { return String(part).padStart(2, '0') })
          .join(':')
      } catch {
        return ''
      }
    }

    /** 联系人注册表条目 → 人格 principal。房间用 room:，私聊用 contact:。 */
    function contactPrincipalOf(entry) {
      if (!entry) return ''
      const subject = String(entry.wxid || entry.sessionId || '').trim()
      if (!subject) return ''
      return entry.kind === 'room' ? `room:${subject}` : `contact:${subject}`
    }

    /** 人格演化提案按 principal 过滤；空 principal 表示不过滤。 */
    function filterEvolutionForPrincipal(items, principal) {
      const list = Array.isArray(items) ? items : []
      if (!principal) return list.slice()
      return list.filter(function (item) { return item && item.principal === principal })
    }

    function localDayKey(date) {
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      return `${date.getFullYear()}-${month}-${day}`
    }

    /**
     * 由 stats.daily 反推最近 N 天的熟悉度曲线。
     * 算法与 contacts.js 的 familiarityBreakdown 同口径：30 天消息量 0.5 + 新鲜度 0.35 + 底噪 0.15。
     * 没有 daily 时退化成当前值的一条平线，避免空图。
     */
    function familiaritySeries(stats, now = Date.now(), days = 30) {
      const count = Math.max(2, Math.min(90, Math.trunc(days) || 30))
      const daily = stats && stats.daily && typeof stats.daily === 'object' ? stats.daily : null
      const totalMessages = Math.max(0, Number(stats && stats.messages) || 0)
      const tracked = Number(stats && stats.windowDays) === 30
      const fallbackWindow = tracked ? Math.max(0, Number(stats && stats.last30d) || 0) : totalMessages
      const lastMessageAt = Number(stats && stats.lastMessageAt) || 0
      const today = new Date(now)
      today.setHours(23, 59, 59, 999)
      const out = []
      for (let i = count - 1; i >= 0; i -= 1) {
        const day = new Date(today)
        day.setDate(day.getDate() - i)
        const end = day.getTime()
        let windowMessages = fallbackWindow
        let lastAt = lastMessageAt
        if (daily) {
          windowMessages = 0
          for (let j = 0; j < 30; j += 1) {
            windowMessages += Number(daily[localDayKey(new Date(end - j * DAY_MS))]) || 0
          }
          // 与 contacts.js 的 last30d 口径对齐：daily 是明细，last30d 是桥写回的权威窗口值。
          if (tracked && fallbackWindow > 0) windowMessages = Math.min(windowMessages, fallbackWindow)
          lastAt = 0
          for (let j = 0; j < 30; j += 1) {
            const at = end - j * DAY_MS
            if ((Number(daily[localDayKey(new Date(at))]) || 0) > 0) { lastAt = at; break }
          }
          if (!lastAt && lastMessageAt && lastMessageAt <= end) lastAt = lastMessageAt
        }
        const frequency = Math.min(1, windowMessages / 50)
        const recency = lastAt > 0 ? Math.max(0, 1 - (end - lastAt) / DAY_MS / 30) : 0
        out.push({
          date: localDayKey(day),
          value: Math.min(1, Math.max(0, 0.15 + 0.5 * frequency + 0.35 * recency)),
        })
      }
      return out
    }

    function moodSeries(samples, now = Date.now(), days = 30) {
      const from = now - Math.max(1, Math.trunc(days) || 30) * DAY_MS
      return (Array.isArray(samples) ? samples : [])
        .filter(function (sample) { return sample && Number(sample.t) >= from })
        .map(function (sample) {
          return { t: Number(sample.t), v: Math.max(-1, Math.min(1, Number(sample.v) || 0)), a: Number(sample.a) || 0 }
        })
        .sort(function (left, right) { return left.t - right.t })
    }

    function Sparkline(props) {
      const values = (Array.isArray(props.values) ? props.values : []).map(function (value) { return Number(value) || 0 })
      if (values.length < 2) {
        return h('div', { className: 'mem-spark-empty' }, props.empty || '暂无数据')
      }
      const width = 160
      const height = 34
      const pad = 3
      const min = props.min == null ? Math.min.apply(null, values) : Number(props.min)
      const max = props.max == null ? Math.max.apply(null, values) : Number(props.max)
      const span = Math.max(0.0001, max - min)
      const points = values.map(function (value, index) {
        const x = pad + (width - pad * 2) * (index / (values.length - 1))
        const y = height - pad - (height - pad * 2) * ((value - min) / span)
        return { x: x, y: y }
      })
      const line = points.map(function (point, index) {
        return (index ? 'L' : 'M') + point.x.toFixed(2) + ' ' + point.y.toFixed(2)
      }).join(' ')
      const area = `${line} L ${points[points.length - 1].x.toFixed(2)} ${height - pad} L ${points[0].x.toFixed(2)} ${height - pad} Z`
      const last = points[points.length - 1]
      return h('svg', {
        className: 'mem-spark',
        viewBox: `0 0 ${width} ${height}`,
        preserveAspectRatio: 'none',
        'aria-label': props.label || '趋势图',
      }, [
        h('path', { key: 'area', d: area, className: 'mem-spark-area' }),
        h('path', { key: 'line', d: line, className: 'mem-spark-line' }),
        h('circle', { key: 'dot', cx: last.x, cy: last.y, r: 2.4, className: 'mem-spark-dot' }),
      ])
    }

    /** 联系人资料里的关系温度：熟悉度曲线 + 情绪采样；只读，不新增模型调用。 */
    function RelationTemperatureCard(props) {
      const days = props.days || 30
      const now = Date.now()
      const fam = familiaritySeries(props.stats, now, days)
      const mood = moodSeries(props.moodSamples, now, days)
      const famValues = fam.map(function (point) { return point.value })
      const moodValues = mood.map(function (point) { return point.v })
      const currentFam = famValues.length ? famValues[famValues.length - 1] : (Number(props.relationship && props.relationship.familiarity) || 0)
      const currentMood = moodValues.length ? moodValues[moodValues.length - 1] : null
      const manual = Boolean(props.relationship && props.relationship.manualOverride)
      return h('div', { className: 'mem-panel', style: { margin: '10px 0' } }, [
        h('div', { key: 'h', className: 'mem-panel-head', style: { marginBottom: 8 } }, [
          h('div', { key: 't', className: 'mem-panel-title' }, '关系温度'),
          h('span', { key: 'd', className: 'mem-panel-sub' }, '近 ' + days + ' 天 · 只读'),
          h('span', { key: 'sp', className: 'mem-spacer' }),
          h('span', { key: 'v', className: 'mem-badge is-accent' }, Math.round(currentFam * 100) + '% 熟悉度'),
          manual ? h('span', { key: 'm', className: 'mem-badge' }, '手动固定') : null,
        ]),
        h('div', { key: 'grid', className: 'mem-temp-grid' }, [
          h('div', { key: 'fam', className: 'mem-temp-card' }, [
            h('div', { key: 'l', className: 'mem-temp-label' }, [
              h('span', { key: 'a' }, '熟悉度'),
              h('span', { key: 'b' }, Math.round(currentFam * 100) + '%'),
            ]),
            h(Sparkline, {
              key: 's', values: famValues, min: 0, max: 1,
              label: '熟悉度趋势', empty: '还没有消息统计',
            }),
            h('div', { key: 'm', className: 'mem-temp-meta' },
              manual ? '手动固定：曲线按当前值展示' : '按最近 30 天消息量与最后互动推算'),
          ]),
          h('div', { key: 'mood', className: 'mem-temp-card' }, [
            h('div', { key: 'l', className: 'mem-temp-label' }, [
              h('span', { key: 'a' }, '情绪价'),
              h('span', { key: 'b' }, currentMood == null ? '—' : (currentMood >= 0 ? '+' : '') + currentMood.toFixed(2)),
            ]),
            moodValues.length
              ? h(Sparkline, {
                key: 's', values: moodValues, min: -1, max: 1,
                label: '情绪价趋势', empty: '还没有情绪采样',
              })
              : h('div', { key: 'e', className: 'mem-spark-empty' }, '还没有情绪采样；开启情绪感知或手动事件后会有曲线。'),
            h('div', { key: 'm', className: 'mem-temp-meta' }, '来自 mood.history；只影响语气，不决定主动发送'),
          ]),
        ]),
        h('div', { key: 'hint', className: 'mem-panel-sub', style: { marginTop: 8 } },
          '熟悉度是消息量 + 新鲜度的确定性推算；情绪按 principal 隔离，不会跨联系人。'),
      ])
    }

    function Badge(props) { return h('span', { style: styles.badge }, props.children) }

    const GRADE_STYLES = {
      cite: { background: 'rgba(46,160,67,.14)', color: '#2e7d32' },
      cautious: { background: 'rgba(210,153,34,.16)', color: '#8a5a00' },
      associate: { background: 'rgba(127,127,127,.14)', color: MUTED },
    }

    const FEEDBACK_LABELS = {
      wrong: '不对',
      stale: '已过时',
      confirm: '有用',
      clear: '清除',
      superseded: '以新条为准',
      merged: '合并',
    }

    function GradeBadge(props) {
      const grade = props.grade
      if (!grade || !grade.label) return null
      const style = Object.assign({}, styles.badge, GRADE_STYLES[grade.grade] || GRADE_STYLES.associate)
      const confidence = grade.confidence == null ? '' : ' ' + Math.round(grade.confidence * 100) + '%'
      const title = grade.reason ? (grade.label + '：' + grade.reason) : grade.label
      return h('span', { style: style, title: title }, grade.label + confidence)
    }

    function MemoryRow(props) {
      const item = props.item
      const [open, setOpen] = useState(false)
      // 列表接口只给摘要；展开时才拉正文与反馈历史。
      const [detail, setDetail] = useState(null)
      const [loadingText, setLoadingText] = useState(false)
      // 列表是轻量的：编辑/反馈后 items 更新但组件会复用，旧 detail 会把正文
      // 显示成修改前的版本。updatedAt 变了就关掉并重新按需读取。
      useEffect(function () {
        setDetail(null)
        setOpen(false)
        setLoadingText(false)
      }, [item.id, item.updatedAt])
      const view = detail ? Object.assign({}, item, detail) : item
      const conflictOther = item.grade && item.grade.conflictWith
        ? (props.items || []).find(function (entry) { return entry.id === item.grade.conflictWith })
        : null
      function toggleOpen() {
        const next = !open
        setOpen(next)
        if (next && !detail && item.text == null && typeof props.onRead === 'function') {
          setLoadingText(true)
          Promise.resolve(props.onRead(item.id)).then(function (full) {
            if (full) setDetail(full)
          }).catch(function () {}).then(function () { setLoadingText(false) })
        }
      }
      const shareNames = (item.sharedWith || []).map(function (wxid) {
        const person = (props.contacts || []).find(function (entry) { return entry.wxid === wxid })
        return person && person.name ? person.name : wxid
      })
      const important = []
      if (item.pinned) important.push(h('span', { key: 'p', className: 'mem-badge is-warn' }, '置顶'))
      if (item.sharedWithContacts) {
        important.push(h('span', { key: 'shr', className: 'mem-badge is-accent' },
          shareNames.length ? '共享 · ' + shareNames.join('、') : '共享给联系人'))
      }
      if (item.source === 'auto') important.push(h('span', { key: 'a', className: 'mem-badge' }, item.reviewedAt ? '已确认' : '自动'))
      if (item.evidence && item.evidence.quote) important.push(h('span', { key: 'ev', className: 'mem-badge' }, '有据'))
      if (item.tags && (item.tags.indexOf('handoff') >= 0 || item.tags.indexOf('交接') >= 0)) {
        important.push(h('span', { key: 'h', className: 'mem-badge' }, '交接'))
      }
      if (item.tags && item.tags.indexOf('snapshot') >= 0) important.push(h('span', { key: 'snap', className: 'mem-badge' }, '快照'))
      if (isExpired(item)) important.push(h('span', { key: 'exp', className: 'mem-badge is-danger' }, '已失效'))
      if (item.feedback && item.feedback.kind === 'wrong') important.push(h('span', { key: 'fw', className: 'mem-badge is-danger' }, '已标不对'))
      if (item.feedback && item.feedback.kind === 'stale') important.push(h('span', { key: 'fs', className: 'mem-badge is-warn' }, '已标过时'))
      if (item.feedback && item.feedback.kind === 'confirm') important.push(h('span', { key: 'fc', className: 'mem-badge is-success' }, '已确认'))
      return h('div', {
        className: 'mem-row'
          + (props.selected ? ' is-selected' : '')
          + (isExpired(item) ? ' is-expired' : '')
          + (props.flash ? ' is-flash' : ''),
      }, [
        h('div', { key: 'main', className: 'mem-row-main' }, [
          h('input', {
            key: 'cb', type: 'checkbox', className: 'mem-row-check', checked: Boolean(props.selected),
            'aria-label': '选择记忆',
            onChange: function () { props.onToggle(item.id) },
          }),
          h('div', { key: 'body', className: 'mem-row-body' }, [
            h('div', {
              key: 'title', className: 'mem-row-title', role: 'button', tabIndex: 0,
              onClick: toggleOpen,
              onKeyDown: function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleOpen() } },
            }, item.summary),
            h('div', { key: 'meta', className: 'mem-row-meta' }, [
              h('span', { key: 'k', className: 'mem-badge' }, item.kindLabel),
              item.grade ? h(GradeBadge, { key: 'grade', grade: item.grade }) : null,
              item.scope && item.scope !== 'global' ? h('span', { key: 'sc', className: 'mem-badge' }, item.scopeLabel) : null,
              item.layer === 'core' ? h('span', { key: 'lc', className: 'mem-badge is-accent' }, '核心') : null,
              item.layer === 'archive' ? h('span', { key: 'la', className: 'mem-badge' }, '已归档') : null,
              important.length ? h('span', { key: 'sep', className: 'mem-tag' }, '·') : null,
              important,
              (item.tags || []).length
                ? h('span', { key: 'tags', style: { display: 'inline-flex', gap: 4, flexWrap: 'wrap' } }, item.tags.map(function (tag) {
                  return h('span', { key: tag, className: 'mem-tag' }, '#' + tag)
                }))
                : null,
              h('span', { key: 'time', className: 'mem-row-time', title: fmtDay(item.updatedAt) }, when(item.updatedAt)),
            ]),
            item.grade && item.grade.reason
              ? h('div', { key: 'why', className: 'mem-row-why' }, '分级依据：' + item.grade.reason)
              : null,
            item.grade && item.grade.conflictWith
              ? h('div', { key: 'resolve', className: 'mem-row-why' }, [
                '冲突：另一条 ',
                conflictOther
                  ? ('#' + conflictOther.id + ' ' + conflictOther.summary + '（更新于 ' + when(conflictOther.updatedAt) + '）')
                  : ('#' + item.grade.conflictWith),
                h('button', {
                  key: 'b', className: 'mem-link is-accent',
                  onClick: function () { props.onResolve(item.id, item.grade.conflictWith) },
                }, '以这条为准'),
              ])
              : null,
            open ? h('div', { key: 'text', className: 'mem-row-detail' }, [
              loadingText
                ? h('div', { key: 'loading', style: styles.meta }, '读取正文…')
                : h('div', { key: 'body' }, view.text || (item.textLength ? '（正文读取失败）' : '（空）')),
              view.aliases && view.aliases.length
                ? h('div', { key: 'al', style: Object.assign({}, styles.meta, { marginTop: 8 }) },
                  '别名：' + view.aliases.join(', '))
                : null,
              view.evidence && view.evidence.quote
                ? h('div', { key: 'ev', style: Object.assign({}, styles.meta, { marginTop: 8 }) },
                  '来源摘录：' + view.evidence.quote +
                  (view.evidence.sessionId ? ' · 会话 ' + view.evidence.sessionId.slice(0, 8) + '…' : ''))
                : null,
              h('div', { key: 'editev', style: { marginTop: 4 } }, [
                h('button', {
                  key: 'b', className: 'mem-link',
                  onClick: function () {
                    const current = view.evidence && view.evidence.quote ? view.evidence.quote : ''
                    const next = window.prompt('编辑来源摘录（留空清除）', current)
                    if (next === null) return
                    props.onUpdate(item.id, { evidence: next })
                  },
                }, view.evidence && view.evidence.quote ? '编辑出处' : '添加出处'),
              ]),
              view.feedbackHistory && view.feedbackHistory.length
                ? h('div', { key: 'fh', style: Object.assign({}, styles.meta, { marginTop: 8 }) },
                  '反馈历史：' + view.feedbackHistory.slice(-5).map(function (entry) {
                    const who = entry.sessionId ? ' @' + entry.sessionId.slice(0, 8) : ''
                    const why = entry.note ? '：' + entry.note : ''
                    return (FEEDBACK_LABELS[entry.kind] || entry.kind) + '（' + when(entry.at) + who + '）' + why
                  }).join(' → '))
                : null,
            ]) : null,
          ]),
          h('button', {
            key: 'expand', className: 'mem-icon-btn mem-row-more', title: open ? '收起' : '展开正文',
            onClick: toggleOpen,
          }, h(UiIcon, { name: 'chevron', size: 14, className: open ? 'mem-chevron is-open' : 'mem-chevron' })),
        ]),
        h('div', { key: 'acts', className: 'mem-row-actions' }, [
          h('select', {
            key: 'scope',
            value: item.scope,
            title: '可见范围',
            onChange: function (e) { props.onScope(item.id, e.target.value) },
          }, [
            h('option', { key: 'g', value: 'global' }, '全局'),
            h('option', { key: 'w', value: 'workspace' }, '工作区'),
            h('option', { key: 's', value: 'session' }, '会话'),
          ]),
          h('button', {
            key: 'pin', className: 'mem-link',
            onClick: function () { props.onUpdate(item.id, { pinned: !item.pinned }) },
          }, item.pinned ? '取消置顶' : '置顶'),
          item.scope === 'global' && !(item.tags || []).some(function (tag) { return tag === 'handoff' || tag === '交接' })
            ? h('select', {
              key: 'shr',
              value: !item.sharedWithContacts
                ? '__off'
                : ((item.sharedWith && item.sharedWith[0]) || '__all'),
              title: '共享给联系人',
              onChange: function (e) {
                const value = e.target.value
                if (value === '__off') props.onUpdate(item.id, { sharedWithContacts: false, sharedWith: [] })
                else if (value === '__all') props.onUpdate(item.id, { sharedWithContacts: true, sharedWith: [] })
                else props.onUpdate(item.id, { sharedWithContacts: true, sharedWith: value })
              },
            }, [
              h('option', { key: 'off', value: '__off' }, '不共享'),
              h('option', { key: 'all', value: '__all' }, '共享：全部'),
            ].concat((props.contacts || []).map(function (entry) {
              return h('option', {
                key: entry.wxid || entry.sessionId,
                value: entry.wxid,
              }, '共享：' + (entry.name || entry.wxid) + (entry.kind === 'room' ? '（群）' : ''))
            })))
            : null,
          item.evidence && item.evidence.sessionId && props.onContext
            ? h('button', {
              key: 'ctx', className: 'mem-link',
              onClick: function () { props.onContext(item.id) },
            }, '看原话')
            : null,
          props.onEdit
            ? h('button', { key: 'edit', className: 'mem-link', onClick: function () { props.onEdit(item) } }, '编辑')
            : null,
          h('button', {
            key: 'confirm', className: 'mem-link',
            onClick: function () { props.onFeedback(item.id, 'confirm') },
          }, '有用'),
          h('button', {
            key: 'wrong', className: 'mem-link',
            onClick: function () {
              if (window.confirm('把「' + item.summary + '」标记为不对？')) props.onFeedback(item.id, 'wrong')
            },
          }, '不对'),
          h('button', {
            key: 'stale', className: 'mem-link',
            onClick: function () {
              if (window.confirm('把「' + item.summary + '」标记为已过时？')) props.onFeedback(item.id, 'stale')
            },
          }, '已过时'),
          item.feedback
            ? h('button', {
              key: 'clearfb', className: 'mem-link',
              onClick: function () { props.onFeedback(item.id, 'clear') },
            }, '清除反馈')
            : null,
          h('span', { key: 'sp', style: { flex: 1 } }),
          h('button', {
            key: 'del', className: 'mem-link is-danger',
            onClick: function () {
              if (window.confirm('删除「' + item.summary + '」？')) props.onDelete(item.id)
            },
          }, '删除'),
        ]),
      ])
    }

    function MemoryEditor(props) {
      const item = props.item || {}
      const [draft, setDraft] = useState({
        summary: item.summary || '',
        text: item.text || '',
        kind: item.kind || 'semantic',
        scope: item.scope || 'global',
        tags: (item.tags || []).join(', '),
        aliases: (item.aliases || []).join(', '),
      })
      // 只改正文时不要把编辑前的旧摘要一起写回去：否则列表标题一直是旧文案，
      // 让人以为没保存。没手动动过摘要就交给服务端从新正文重算（0.42.0-dev.4）。
      const [summaryTouched, setSummaryTouched] = useState(false)
      const [saving, setSaving] = useState(false)
      const [error, setError] = useState('')
      const set = function (key, value) {
        setDraft(function (prev) { return Object.assign({}, prev, { [key]: value }) })
      }
      async function save() {
        if (!draft.text.trim()) { setError('正文不能为空'); return }
        setSaving(true)
        setError('')
        try {
          const payload = {
            text: draft.text.trim(),
            kind: draft.kind,
            scope: draft.scope,
            tags: draft.tags,
            aliases: draft.aliases,
          }
          if (summaryTouched || !props.item) payload.summary = draft.summary.trim()
          await props.onSave(payload)
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setSaving(false)
        }
      }
      const field = function (key, label, input) {
        return h('label', { key: key, style: { display: 'grid', gap: 4, fontSize: 12 } }, [
          h('span', { key: 'l', style: styles.meta }, label),
          input,
        ])
      }
      return h('div', { key: 'editor', style: Object.assign({}, styles.card, { borderColor: ACCENT }) }, [
        h('div', { key: 'h', style: styles.rowHead }, [
          h('span', { key: 't', style: styles.summary }, props.item ? '编辑记忆' : '新建记忆'),
          h('span', { key: 'm', style: styles.meta }, '只改正文时摘要会自动重算；保存后列表会高亮这条'),
        ]),
        error ? h('div', { key: 'e', style: styles.error }, error) : null,
        h('div', { key: 'grid', style: { display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10, marginTop: 10 } }, [
          field('summary', '摘要（可选）', h('input', {
            key: 'i', style: styles.input, value: draft.summary,
            onChange: function (e) { setSummaryTouched(true); set('summary', e.target.value) },
          })),
          field('kind', '类型', h('select', {
            key: 's', style: styles.select, value: draft.kind,
            onChange: function (e) { set('kind', e.target.value) },
          }, [
            h('option', { key: 'semantic', value: 'semantic' }, '语义'),
            h('option', { key: 'procedural', value: 'procedural' }, '程序'),
            h('option', { key: 'episodic', value: 'episodic' }, '情景'),
          ])),
          field('scope', '范围', h('select', {
            key: 's', style: styles.select, value: draft.scope,
            onChange: function (e) { set('scope', e.target.value) },
          }, [
            h('option', { key: 'global', value: 'global' }, '全局'),
            h('option', { key: 'workspace', value: 'workspace' }, '工作区'),
            h('option', { key: 'session', value: 'session' }, '会话'),
          ])),
        ]),
        field('text', '正文', h('textarea', {
          key: 't', style: Object.assign({}, styles.input, { width: '100%', minHeight: 110, boxSizing: 'border-box', marginTop: 10 }),
          value: draft.text,
          onChange: function (e) { set('text', e.target.value) },
        })),
        h('div', { key: 'meta', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 } }, [
          field('tags', '标签（逗号分隔）', h('input', {
            key: 'i', style: styles.input, value: draft.tags,
            onChange: function (e) { set('tags', e.target.value) },
          })),
          field('aliases', '别名（逗号分隔）', h('input', {
            key: 'i', style: styles.input, value: draft.aliases,
            onChange: function (e) { set('aliases', e.target.value) },
          })),
        ]),
        h('div', { key: 'acts', style: Object.assign({}, styles.rowHead, { marginTop: 12 }) }, [
          h('span', { key: 'sp', style: { flex: 1 } }),
          h('button', { key: 'c', style: styles.button, onClick: props.onCancel }, '取消'),
          h('button', { key: 's', style: styles.primary, disabled: saving, onClick: save }, saving ? '保存中…' : '保存'),
        ]),
      ])
    }

    function MemoriesTab(props) {
      const [editor, setEditor] = useState(null)
      const [batchSession, setBatchSession] = useState('')
      const [page, setPage] = useState(0)
      const newNonce = useRef(0)
      useEffect(function () {
        if (props.newMemoryNonce && props.newMemoryNonce !== newNonce.current) {
          newNonce.current = props.newMemoryNonce
          setEditor({ mode: 'new' })
        }
      }, [props.newMemoryNonce])
      const [lifecycleOpen, setLifecycleOpen] = useState(false)
      const [lifecycleDays, setLifecycleDays] = useState(90)
      const [lifecycle, setLifecycle] = useState(null)
      const [lifecycleLoading, setLifecycleLoading] = useState(false)
      const pageSize = 50
      useEffect(function () { setPage(0) }, [
        props.query, props.sessionFilter, props.viewFilter, props.layerFilter,
        props.shareFilter, props.gradeFilter,
      ])
      useEffect(function () {
        const maxPage = Math.max(0, Math.ceil(props.items.length / pageSize) - 1)
        if (page > maxPage) setPage(maxPage)
      }, [props.items.length, page])
      async function loadLifecycle(days) {
        setLifecycleLoading(true)
        try {
          const data = await call('lifecycle.simulate', { days: days })
          setLifecycle(data)
        } catch (err) {
          setLifecycle({ count: 0, items: [], error: String(err.message || err) })
        } finally {
          setLifecycleLoading(false)
        }
      }
      const pageCount = Math.max(1, Math.ceil(props.items.length / pageSize))
      const safePage = Math.min(page, pageCount - 1)
      const pageItems = props.items.slice(safePage * pageSize, (safePage + 1) * pageSize)
      const sessionOptions = [
        h('option', { key: 'all', value: '' }, '全部对话'),
        h('option', { key: 'none', value: '__none__' }, '（未关联对话）'),
      ].concat(
        props.sessions.map(function (item) {
          const fallback = item.id ? item.id.slice(0, 8) + '…' : '（未关联）'
          const name = item.title ? clip(item.title, 24) : fallback
          return h('option', {
            key: item.id || 'none', value: item.id, title: item.id || '',
          }, name + ' · ' + item.count + ' 条')
        }),
      )
      const viewOptions = [
        ['all', '全部记忆'],
        ['active', '仅正常'],
        ['snapshot', '压缩快照'],
        ['expired', '已失效'],
      ]
      const gradeOptions = [
        ['all', '全部分级'],
        ['cite', '可引用'],
        ['cautious', '需谨慎'],
        ['associate', '仅联想'],
      ]
      const counts = props.layerCounts || { all: 0, core: 0, active: 0, archive: 0 }
      const withCount = function (label, key) {
        return label + ' · ' + (props.loading ? '—' : (counts[key] || 0))
      }
      const layerOptions = [
        ['all', withCount('全部层级', 'all')],
        ['core', withCount('核心', 'core')],
        ['active', withCount('活跃', 'active')],
        ['archive', withCount('归档', 'archive')],
      ]
      const shareOptions = [
        ['all', '全部来源'],
        ['shared', '仅共享给联系人'],
        ['wechat', '仅微信会话'],
      ]
      const timeOptions = [
        ['all', '全部时间'],
        ['7', '近 7 天更新'],
        ['30', '近 30 天更新'],
        ['90', '近 90 天更新'],
        ['365', '近一年更新'],
      ]
      const hasFilter = props.query || props.sessionFilter
        || (props.viewFilter && props.viewFilter !== 'all')
        || (props.layerFilter && props.layerFilter !== 'all')
        || (props.shareFilter && props.shareFilter !== 'all')
        || (props.timeFilter && props.timeFilter !== 'all')
        || (props.query && props.gradeFilter && props.gradeFilter !== 'all')
      return h('div', null, [
        editor
          ? h(MemoryEditor, {
            key: 'editor',
            item: editor.mode === 'edit' ? editor.item : null,
            onCancel: function () { setEditor(null) },
            onSave: async function (payload) {
              const ok = editor.mode === 'edit'
                ? await props.onUpdate(editor.item.id, payload)
                : await props.onCreate(payload)
              if (ok !== false) setEditor(null)
            },
          })
          : null,
        props.context
          ? h('div', { key: 'ctx', style: styles.card }, [
            h('div', { key: 'h', style: styles.rowHead }, [
              h('span', { key: 't', style: styles.summary }, '来源原话'),
              h('button', { key: 'x', style: styles.button, onClick: props.onCloseContext }, '关闭'),
            ]),
            h('div', {
              key: 'p',
              style: Object.assign({}, styles.text, { whiteSpace: 'pre-wrap', marginTop: 8 }),
            }, props.context),
          ])
          : null,
        h('div', { key: 'bar', className: 'mem-toolbar' }, [
          h('div', { key: 'row1', className: 'mem-toolbar-row' }, [
            h('div', { key: 'search', className: 'mem-search' }, [
              h(UiIcon, { key: 'i', name: 'search', size: 14 }),
              h('input', {
                key: 'q', placeholder: '搜索记忆：正文、摘要、别名…', value: props.query,
                'aria-label': '搜索记忆',
                onChange: function (e) { props.setQuery(e.target.value) },
              }),
              props.query
                ? h('button', {
                  key: 'x', className: 'mem-link', style: { padding: '0 2px' },
                  title: '清空搜索', onClick: function () { props.setQuery('') },
                }, '✕')
                : null,
            ]),
            h('button', {
              key: 'new', className: 'mem-btn mem-btn-primary',
              onClick: function () { setEditor({ mode: 'new' }) },
            }, [h(UiIcon, { key: 'i', name: 'plus', size: 14 }), '新建记忆']),
            h('span', { key: 'sp', style: { flex: 1 } }),
            props.query && props.gradingEnabled !== false
              ? h('select', {
                key: 'grade', className: 'mem-select', value: props.gradeFilter || 'all',
                title: '检索分级',
                onChange: function (e) { props.setGradeFilter(e.target.value) },
              }, gradeOptions.map(function (pair) {
                return h('option', { key: pair[0], value: pair[0] }, pair[1])
              }))
              : null,
            hasFilter
              ? h('button', {
                key: 'clear', className: 'mem-btn mem-btn-sm',
                onClick: function () {
                  props.setQuery('')
                  props.setSessionFilter('')
                  props.setViewFilter('all')
                  props.setLayerFilter('all')
                  props.setShareFilter('all')
                  props.setTimeFilter('all')
                  props.setGradeFilter('all')
                },
              }, '清空筛选')
              : null,
            h('button', {
              key: 'refresh', className: 'mem-icon-btn', title: '重新加载',
              onClick: function () { if (props.onReload) props.onReload() },
            }, h(UiIcon, { name: 'refresh', size: 14 })),
          ]),
          h('div', { key: 'row2', className: 'mem-toolbar-row' }, [
            h('span', { key: 'l1', className: 'mem-filter-label' }, '对话'),
            h('select', {
              key: 'sess', className: 'mem-select', value: props.sessionFilter,
              onChange: function (e) { props.setSessionFilter(e.target.value) },
            }, sessionOptions),
            h('span', { key: 'l2', className: 'mem-filter-label' }, '状态'),
            h('select', {
              key: 'view', className: 'mem-select', value: props.viewFilter || 'all',
              onChange: function (e) { props.setViewFilter(e.target.value) },
            }, viewOptions.map(function (pair) {
              return h('option', { key: pair[0], value: pair[0] }, pair[1])
            })),
            h('span', { key: 'l3', className: 'mem-filter-label' }, '层级'),
            h('select', {
              key: 'layer', className: 'mem-select', value: props.layerFilter || 'all',
              onChange: function (e) { props.setLayerFilter(e.target.value) },
            }, layerOptions.map(function (pair) {
              return h('option', { key: pair[0], value: pair[0] }, pair[1])
            })),
            h('span', { key: 'l4', className: 'mem-filter-label' }, '来源'),
            h('select', {
              key: 'share', className: 'mem-select', value: props.shareFilter || 'all',
              onChange: function (e) { props.setShareFilter(e.target.value) },
            }, shareOptions.map(function (pair) {
              return h('option', { key: pair[0], value: pair[0] }, pair[1])
            })),
            h('span', { key: 'l5', className: 'mem-filter-label' }, '时间'),
            h('select', {
              key: 'time', className: 'mem-select', value: props.timeFilter || 'all',
              title: '按最近更新时间筛选',
              onChange: function (e) { props.setTimeFilter(e.target.value) },
            }, timeOptions.map(function (pair) {
              return h('option', { key: pair[0], value: pair[0] }, pair[1])
            })),
          ]),
        ]),
        h('div', { key: 'legend', className: 'mem-count-line' }, [
          h('span', { key: 'l' }, '分级：可引用 = 可直接引用；需谨慎 = 允许纠正；仅联想 = 不当事实。'),
          h('span', { key: 'sp', style: { flex: 1 } }),
          h('span', { key: 'c' }, props.searching
            ? '搜索中…'
            : props.loading
              ? '加载中…'
              : '显示 ' + (props.items.length ? safePage * pageSize + 1 : 0) + (props.items.length ? '–' + (safePage * pageSize + pageItems.length) : '') +
                ' 条' + (typeof props.total === 'number' ? ' / 共 ' + props.total + ' 条' : '') +
                (pageCount > 1 ? ' · 第 ' + (safePage + 1) + '/' + pageCount + ' 页' : '') +
                (props.query && props.gradingEnabled === false ? ' · 检索分级已关闭' : '')),
        ]),
        h('div', { key: 'lifecycle', className: 'mem-panel' }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '生命周期推演'),
            h('span', { key: 'm', style: styles.meta }, '把归档阈值往后推，看哪些会掉出活跃层（只读，不改数据）'),
            h('span', { key: 'sp', style: { flex: 1 } }),
            h('select', {
              key: 'd', style: styles.select, value: lifecycleDays,
              onChange: function (e) {
                const next = Number(e.target.value) || 90
                setLifecycleDays(next)
                if (lifecycleOpen) loadLifecycle(next)
              },
            }, [30, 60, 90, 180, 365, 730].map(function (days) {
              return h('option', { key: days, value: days }, days + ' 天')
            })),
            h('button', {
              key: 'b', style: styles.button, disabled: lifecycleLoading,
              onClick: function () {
                const next = !lifecycleOpen
                setLifecycleOpen(next)
                if (next) loadLifecycle(lifecycleDays)
              },
            }, lifecycleLoading ? '推演中…' : (lifecycleOpen ? '收起推演' : '开始推演')),
          ]),
          lifecycleOpen && lifecycle
            ? h('div', { key: 'body', style: { marginTop: 8 } }, [
              lifecycle.error
                ? h('div', { key: 'e', style: styles.error }, lifecycle.error)
                : h('div', { key: 'sum', style: styles.meta },
                  '按 ' + lifecycle.days + ' 天阈值：' + lifecycle.count + ' / ' + lifecycle.total +
                  ' 条会被归档（置顶、有使用记录、已失效的条目不受影响）。'),
              lifecycle.items && lifecycle.items.length
                ? h('div', { key: 'list', style: { marginTop: 6 } }, lifecycle.items.slice(0, 20).map(function (entry) {
                  return h('div', { key: entry.id, style: Object.assign({}, styles.meta, { padding: '3px 0' }) },
                    '· ' + entry.summary + '（' + entry.daysIdle + ' 天没动，当前' +
                    (entry.layer === 'core' ? '核心' : '活跃') + '）')
                }))
                : null,
            ])
            : null,
        ]),
        props.selected.length
          ? h('div', { key: 'batch', style: styles.card }, [
            h('div', { key: 'h', style: styles.rowHead }, [
              h('span', { key: 'n', style: styles.summary }, '已选 ' + props.selected.length + ' 条'),
              h('button', { key: 'c', style: styles.linkButton, onClick: props.onClear }, '取消选择'),
            ]),
            h('div', { key: 'b', style: { marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' } }, [
              h('button', { key: 'g', style: styles.primary, onClick: function () { props.onBatchScope('global') } }, '设为全局'),
              h('button', { key: 'w', style: styles.button, onClick: function () { props.onBatchScope('workspace') } }, '设为当前工作区'),
              h('select', {
                key: 'session-pick', style: styles.select, value: batchSession,
                onChange: function (e) { setBatchSession(e.target.value) },
              }, [h('option', { key: 'none', value: '' }, '选择目标会话…')].concat(
                props.sessions.map(function (item) {
                  return h('option', { key: item.id, value: item.id }, (item.title || item.id.slice(0, 8) + '…'))
                }),
              )),
              h('button', {
                key: 's', style: styles.button, disabled: !batchSession,
                onClick: function () {
                  props.onBatchScope('session', batchSession)
                  setBatchSession('')
                },
              }, '设为该会话'),
              h('button', { key: 'p', style: styles.button, onClick: function () { props.onBatchPin(true) } }, '置顶'),
              h('button', { key: 'u', style: styles.button, onClick: function () { props.onBatchPin(false) } }, '取消置顶'),
              h('button', {
                key: 'd', style: styles.danger,
                onClick: function () { if (window.confirm('删除选中的 ' + props.selected.length + ' 条？')) props.onBatchDelete() },
              }, '删除'),
            ]),
          ])
          : null,
        props.searching
          ? null
          : props.items.length === 0
            ? h('div', { key: 'empty', style: styles.empty },
              props.loading
                ? '加载中…'
                : (hasFilter ? '没有匹配的记忆。' : '还没有记忆。对助手说「记住…」就会出现在这里。'))
            : pageItems.map(function (item) {
              return h(MemoryRow, {
                key: item.id, item: item, items: props.items,
                selected: props.selected.indexOf(item.id) >= 0,
                flash: Boolean(props.flashId) && props.flashId === item.id,
                onToggle: props.onToggle,
                onUpdate: props.onUpdate,
                onRead: props.onRead,
                onEdit: function (item) {
                  call('read', { id: item.id }).then(function (res) {
                    setEditor({ mode: 'edit', item: Object.assign({}, item, res.item) })
                  }).catch(function (err) {
                    setEditor({ mode: 'edit', item: item })
                  })
                },
                onDelete: props.onDelete,
                onScope: props.onScope,
                onFeedback: props.onFeedback,
                onResolve: props.onResolve,
                contacts: props.contacts,
                onContext: props.onContext,
              })
            }),
        pageCount > 1
          ? h('div', { key: 'pager', style: { display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', margin: '12px 0' } }, [
            h('button', {
              key: 'prev', style: styles.button, disabled: safePage <= 0,
              onClick: function () { setPage(Math.max(0, safePage - 1)) },
            }, '上一页'),
            h('span', { key: 'n', style: styles.meta }, (safePage + 1) + ' / ' + pageCount),
            h('button', {
              key: 'next', style: styles.button, disabled: safePage >= pageCount - 1,
              onClick: function () { setPage(Math.min(pageCount - 1, safePage + 1)) },
            }, '下一页'),
          ])
          : null,
        props.hasMore
          ? h('div', { key: 'more', style: { display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', margin: '10px 0' } }, [
            h('span', { key: 'n', style: styles.meta },
              '已加载 ' + (props.loaded != null ? props.loaded : props.items.length) + ' / 共 ' + (props.total || 0) + ' 条'),
            h('button', {
              key: 'b', style: styles.primary, disabled: Boolean(props.loadingMore),
              onClick: props.onLoadMore,
            }, props.loadingMore ? '加载中…' : '加载更多'),
          ])
          : null,
      ])
    }

    function CandidatesTab(props) {
      const [digest, setDigest] = useState(null)
      const [confirming, setConfirming] = useState('')
      const loadDigest = useCallback(async function () {
        try {
          const data = await call('autoDigest', { days: 7 })
          setDigest(data)
        } catch (err) {
          setDigest(null)
        }
      }, [])
      useEffect(function () { loadDigest() }, [loadDigest])
      async function confirmAuto(id) {
        setConfirming(id)
        try {
          await call('feedback', { id: id, kind: 'confirm' })
          await loadDigest()
          if (props.onReload) props.onReload()
        } catch (err) {
          /* 失败保留原样，下一次刷新再试 */
        } finally {
          setConfirming('')
        }
      }
      const summary = (digest && digest.summary) || { total: 0, pending: 0, confirmed: 0, wrong: 0, stale: 0 }
      const pendingItems = ((digest && digest.items) || []).filter(function (item) { return !item.reviewedAt }).slice(0, 5)
      const digestCard = h('div', { key: 'autodigest', className: 'mem-panel', style: { padding: '12px 14px', marginBottom: 10 } }, [
        h('div', { key: 'head', className: 'mem-btn-row' }, [
          h('span', { key: 't', className: 'mem-panel-title' }, '自动写入复盘'),
          h('span', { key: 's', className: 'mem-panel-sub' },
            '近 7 天 ' + summary.total + ' 条 · 待确认 ' + summary.pending + ' · 已确认 ' + summary.confirmed +
            (summary.wrong ? ' · 标错 ' + summary.wrong : '')),
          h('span', { key: 'sp', className: 'mem-spacer' }),
          h('button', { key: 'r', className: 'mem-btn mem-btn-sm', onClick: loadDigest }, '刷新'),
        ]),
        pendingItems.length
          ? h('div', { key: 'list', style: { display: 'grid', gap: 6, marginTop: 8 } }, pendingItems.map(function (item) {
            return h('div', { key: item.id, className: 'mem-row', style: { margin: 0 } }, [
              h('div', { key: 'main', className: 'mem-row-main' }, [
                h('div', { key: 'body', className: 'mem-row-body' }, [
                  h('div', { key: 'title', className: 'mem-row-title' }, item.summary),
                  h('div', { key: 'meta', className: 'mem-row-meta' }, [
                    h('span', { key: 'c', className: 'mem-badge' },
                      item.confidence != null ? '自评把握 ' + Math.round(Number(item.confidence) * 100) + '%' : '无置信度'),
                    item.evidence
                      ? h('span', { key: 'e', className: 'mem-badge' }, '有来源摘录')
                      : h('span', { key: 'e', className: 'mem-badge' }, '无来源摘录'),
                    h('span', { key: 'w', className: 'mem-panel-sub' }, when(item.createdAt)),
                  ]),
                ]),
                h('button', {
                  key: 'ok', className: 'mem-btn mem-btn-sm', disabled: confirming === item.id,
                  onClick: function () { confirmAuto(item.id) },
                }, confirming === item.id ? '确认中…' : '确认有用'),
              ]),
            ])
          }))
          : h('div', { key: 'none', className: 'mem-panel-sub', style: { marginTop: 6 } },
            summary.total ? '近 7 天的自动写入都确认过了。' : '近 7 天没有自动写入。'),
        h('div', { key: 'hint', className: 'mem-panel-sub', style: { marginTop: 6 } },
          '观察期内的自动记忆会在注入里标「待确认」；点「确认有用」立即结束观察期。'),
      ])
      if (!props.items.length) {
        return h('div', null, [
          digestCard,
          h('div', { key: 'empty', className: 'mem-list-card', style: { padding: 8 } },
            h('div', { className: 'mem-empty' },
              props.loading ? '加载中…' : '没有待审候选。模型提议和空闲提炼会先落到这里；确认后才会变成正式记忆。')),
        ])
      }
      const now = Date.now()
      const daysLeft = function (item) {
        const expiresAt = Number(item && item.expiresAt) || 0
        return expiresAt ? Math.ceil((expiresAt - now) / 86400000) : null
      }
      const expiring = props.items.filter(function (item) {
        const left = daysLeft(item)
        return left !== null && left <= 3
      }).length
      return h('div', null, [
        digestCard,
        expiring
          ? h('div', { key: 'exp', className: 'mem-banner is-warn' },
            expiring + ' 条候选将在 3 天内过期（保留期 14 天）。到期后自动清掉，想留请先「留下」。')
          : null,
        h('div', { key: 'bulk', className: 'mem-panel', style: { padding: '12px 14px' } }, [
          h('div', { key: 'row', className: 'mem-btn-row' }, [
            h('span', { key: 'c', className: 'mem-panel-sub' }, '共 ' + props.items.length + ' 条待审 · 确认后才入库'),
            h('span', { key: 'sp', className: 'mem-spacer' }),
            h('button', { key: 'distill', className: 'mem-btn', onClick: function () { props.onDistill() } }, '提炼一次'),
            h('button', { key: 'ka', className: 'mem-btn mem-btn-primary', onClick: function () { props.onBulk('keep') } }, '全部留下'),
            h('button', { key: 'da', className: 'mem-btn', onClick: function () { props.onBulk('drop') } }, '全部丢弃'),
          ]),
        ]),
        props.items.map(function (item) {
          const left = daysLeft(item)
          const urgent = left !== null && left <= 3
          return h('div', { key: item.id, className: 'mem-row' }, [
            h('div', { key: 'main', className: 'mem-row-main' }, [
              h('div', { key: 'body', className: 'mem-row-body' }, [
                h('div', { key: 'title', className: 'mem-row-title' }, item.summary),
                h('div', { key: 'meta', className: 'mem-row-meta' }, [
                  h('span', { key: 'k', className: 'mem-badge' }, item.kindLabel),
                  h('span', { key: 'src', className: 'mem-badge is-accent' }, item.source === 'auto' ? '自动提炼' : '模型提议'),
                  item.confidence !== null
                    ? h('span', { key: 'c', className: 'mem-badge' }, '把握 ' + Math.round(item.confidence * 100) + '%')
                    : null,
                  left !== null
                    ? h('span', { key: 'x', className: 'mem-badge' + (urgent ? ' is-warn' : '') },
                      left <= 0 ? '即将过期' : '还有 ' + left + ' 天过期')
                    : null,
                ]),
                item.reason ? h('div', { key: 'r', className: 'mem-row-why' }, '依据：' + item.reason) : null,
                h('div', { key: 't', className: 'mem-row-detail' }, item.text),
              ]),
            ]),
            h('div', { key: 'acts', className: 'mem-row-actions' }, [
              h('button', { key: 'k', className: 'mem-btn mem-btn-primary mem-btn-sm', onClick: function () { props.onDecide(item.id, 'keep') } }, '留下'),
              h('button', { key: 'd', className: 'mem-btn mem-btn-sm', onClick: function () { props.onDecide(item.id, 'drop') } }, '丢弃'),
            ]),
          ])
        }),
      ])
    }

    /** 批量清理低置信/长期未用/休眠人格标签（owner 可预览后确认）。 */
    function TraitCleanupCard() {
      const [mode, setMode] = useState('dormant')
      const [preview, setPreview] = useState(null)
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)

      async function run(dryRun) {
        setBusy(true)
        setNotice('')
        try {
          const result = await call('persona.traits.cleanup', {
            mode: mode,
            dryRun: dryRun,
            confirm: dryRun !== true,
            reason: '设置页批量清理人格标签',
          })
          setPreview(result)
          setNotice(dryRun
            ? `预览：${result.count} 条符合条件`
            : `已清理 ${result.retired} 条（符合 ${result.count} 条）`)
        } catch (error) {
          setNotice(String(error.message || error))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { key: 'cleanup', style: styles.card }, [
        h('div', { key: 'h', style: styles.rowHead }, [
          h('span', { key: 't', style: styles.summary }, '批量清理人格标签'),
          h('select', {
            key: 'm', style: styles.select, value: mode,
            onChange: function (event) { setMode(event.target.value); setPreview(null) },
          }, [
            h('option', { key: 'd', value: 'dormant' }, '休眠标签'),
            h('option', { key: 'l', value: 'low-confidence' }, '低置信自动标签'),
            h('option', { key: 's', value: 'stale' }, '90 天未出现的自动标签'),
          ]),
          h('button', { key: 'p', style: styles.button, disabled: busy, onClick: function () { run(true) } }, '预览'),
          h('button', {
            key: 'x', style: styles.primary, disabled: busy || !preview || !preview.count,
            onClick: function () {
              if (!window.confirm(`停用 ${preview.count} 条标签？之后仍可逐条恢复。`)) return
              run(false)
            },
          }, '清理'),
        ]),
        h('div', { key: 'd', style: styles.meta }, '只清理符合当前模式的标签；钉住和 owner 手写的标签不会被动到。'),
        notice ? h('div', { key: 'n', style: Object.assign({}, styles.meta, { marginTop: 6 }) }, notice) : null,
        preview && preview.count
          ? h('div', { key: 'list', style: { marginTop: 6 } }, preview.candidates.slice(0, 8).map(function (item) {
            return h('div', { key: item.personaId + item.traitId, style: styles.meta },
              `${item.personaName || item.personaId} · ${item.text}`)
          }))
          : null,
      ])
    }

    /** T5：内置角色卡只覆盖未修改的默认值；改过的显示「已自定义」并跳过。 */
    function PresetCardsCard() {
      const [preview, setPreview] = useState(null)
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)

      async function inspect() {
        setBusy(true)
        setNotice('')
        try {
          const result = await call('persona.presets.status')
          const presets = result.presets || {}
          setPreview(presets)
          setNotice('共 ' + (presets.total || 0) + ' 个基于内置卡的角色：可刷新 ' + (presets.canRefresh || 0)
            + '，已自定义 ' + (presets.edited || 0) + '，无基线 ' + (presets.noBaseline || 0))
        } catch (error) {
          setNotice(String(error.message || error))
        } finally {
          setBusy(false)
        }
      }

      async function refresh() {
        setBusy(true)
        setNotice('')
        try {
          const plan = await call('persona.presets.refresh', { dryRun: true })
          if (!plan.canRefresh) {
            setPreview(plan.presets || plan)
            setNotice('没有可刷新的角色：改过的人格不会被覆盖。')
            return
          }
          if (!window.confirm('把 ' + plan.canRefresh + ' 个「仍是默认文本」的角色卡刷新到新版？手改过的不动。')) return
          const result = await call('persona.presets.refresh', {
            dryRun: false, confirm: true, reason: '设置页刷新内置角色卡',
          })
          setPreview(result.presets || null)
          setNotice('已刷新 ' + (result.updated || 0) + ' 个，跳过 ' + (result.skipped || 0) + ' 个（已自定义/无基线）。')
        } catch (error) {
          setNotice(String(error.message || error))
        } finally {
          setBusy(false)
        }
      }

      const rows = (preview && preview.items ? preview.items : []).filter(function (item) {
        return item.status === 'can-refresh' || item.status === 'edited' || item.status === 'no-baseline'
      })
      const statusLabels = { 'can-refresh': '可刷新', edited: '已自定义', 'no-baseline': '无基线' }
      return h('div', { key: 'presets', style: styles.card }, [
        h('div', { key: 'h', style: styles.rowHead }, [
          h('span', { key: 't', style: styles.summary }, '内置角色卡'),
          h('button', { key: 'i', style: styles.button, disabled: busy, onClick: inspect }, busy ? '检查中…' : '检查'),
          h('button', { key: 'r', style: styles.primary, disabled: busy || !preview || !preview.canRefresh, onClick: refresh }, '刷新未修改的'),
        ]),
        h('div', { key: 'd', style: styles.meta },
          '插件升级后默认卡可能变了：只刷新仍是默认文本的角色；手改过或没有基线的保持原样。'),
        notice ? h('div', { key: 'n', style: Object.assign({}, styles.meta, { marginTop: 6 }) }, notice) : null,
        rows.length
          ? h('div', { key: 'list', style: { marginTop: 6 } }, rows.slice(0, 12).map(function (item) {
            return h('div', { key: item.id, style: styles.meta },
              (item.name || item.principal) + ' · ' + (statusLabels[item.status] || item.status))
          }))
          : null,
      ])
    }

    /** 子助手演化时间线：版本快照 + 已应用提案，按联系人隔离。 */
    function PersonaTimeline(props) {
      const [data, setData] = useState({ versions: [], applied: [], loading: true, error: '' })
      const personaId = props.personaId || ''
      const principal = props.principal || ''
      useEffect(function () {
        if (!personaId) {
          setData({ versions: [], applied: [], loading: false, error: '' })
          return undefined
        }
        let cancelled = false
        setData(function (prev) { return Object.assign({}, prev, { loading: true, error: '' }) })
        Promise.all([
          call('persona.versions', { id: personaId }).catch(function () { return { versions: [] } }),
          call('persona.evolution.list', { status: 'applied', scope: 'contact' }).catch(function () { return { items: [] } }),
        ]).then(function (results) {
          if (cancelled) return
          setData({
            versions: results[0].versions || [],
            applied: (results[1].items || []).filter(function (item) { return item.principal === principal }),
            loading: false,
            error: '',
          })
        }).catch(function (err) {
          if (!cancelled) setData({ versions: [], applied: [], loading: false, error: String(err.message || err) })
        })
        return function () { cancelled = true }
      }, [personaId, principal])
      if (!personaId) return null
      const rows = []
      ;(data.versions || []).forEach(function (version, index) {
        rows.push({
          key: 'v-' + index,
          at: Number(version.at) || 0,
          kind: '版本',
          text: version.reason || '人格版本快照',
          action: h('button', {
            key: 'r', className: 'mem-link',
            onClick: function () { props.onRollback(personaId, index) },
          }, '回滚'),
        })
      })
      ;(data.applied || []).forEach(function (item, index) {
        rows.push({
          key: 'a-' + index,
          at: Number(item.reviewedAt || item.createdAt) || 0,
          kind: '已应用',
          text: item.text || '',
          action: null,
        })
      })
      rows.sort(function (left, right) { return right.at - left.at })
      return h('div', { key: 'timeline', style: styles.card }, [
        h('div', { key: 'h', style: styles.rowHead }, [
          h('span', { key: 't', style: styles.summary }, '演化时间线'),
          h('span', { key: 's', style: styles.meta }, props.contactName || '当前联系人'),
          h('span', { key: 'sp', style: { flex: 1 } }),
          data.loading ? h('span', { key: 'l', style: styles.meta }, '读取中…') : null,
        ]),
        data.error ? h('div', { key: 'e', style: styles.meta }, '读取失败：' + data.error) : null,
        rows.length === 0
          ? h('div', { key: 'empty', style: styles.meta }, '还没有版本或已应用提案；给这个联系人跑一次演化并应用后会出现在这里。')
          : h('div', { key: 'list', style: { marginTop: 6 } }, rows.map(function (row) {
            return h('div', { key: row.key, style: { display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', borderTop: '1px solid ' + BORDER } }, [
              h('span', { key: 'k', style: styles.badge }, row.kind),
              h('span', { key: 't', style: Object.assign({}, styles.meta, { minWidth: 90 }) }, when(row.at)),
              h('span', { key: 'x', style: { flex: 1, fontSize: 12 } }, row.text),
              row.action,
            ])
          })),
        h('div', { key: 'hint', style: Object.assign({}, styles.meta, { marginTop: 6 }) },
          '版本和提案都按当前联系人 principal 隔离；回滚会先生成新版本。'),
      ])
    }

    /**
     * P0-3 / P1-4 / P2-7 / P2-8：时间页。
     * 把每日记忆、年轮、漏召回、回收站放在一处，避免散到四个页面。
     */
    function TimelineTab() {
      const [data, setData] = useState({ onThisDay: [], miss: [], trash: [], month: null, year: null, config: null, storage: null, storageUnavailable: false })
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')

      async function load() {
        try {
          const results = await Promise.all([
            call('pyramid.onThisDay'),
            call('miss.list', { limit: 20 }),
            call('trash.list', { limit: 20 }),
            call('pyramid.get', { level: 'month' }),
            call('pyramid.get', { level: 'year' }),
            call('settings.get'),
            // 客户端可能比后台新（桌面端热更新了 UI、后台进程还没重启）：
            // storage.metrics 是 dev.2 才有的 action，旧后台会返回 unknown-action。
            // 这里降级为空值，不让整页顶红字；完整指标重启后台后自然出现。
            call('storage.metrics').catch(function () { return { metrics: null, unavailable: true } }),
          ])
          setData({
            onThisDay: results[0].items || [],
            miss: results[1].items || [],
            trash: results[2].items || [],
            month: results[3].item || null,
            year: results[4].item || null,
            config: results[5].settings || null,
            storage: (results[6] && results[6].metrics) || null,
            storageUnavailable: Boolean(results[6] && results[6].unavailable),
          })
          setError('')
        } catch (err) {
          setError(String(err.message || err))
        }
      }
      useEffect(function () { load() }, [])

      async function run(label, action, payload) {
        setBusy(label)
        setNotice('')
        try {
          const result = await call(action, payload)
          setNotice((result && result.message) || '完成')
          await load()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      function downloadQuestions() {
        call('miss.export').then(function (result) {
          const text = JSON.stringify(result.questions || [], null, 2)
          const blob = new Blob([text], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const link = document.createElement('a')
          link.href = url
          link.download = 'dsh-memory-miss-questions.json'
          document.body.appendChild(link)
          link.click()
          link.remove()
          setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
        }).catch(function (err) { setError(String(err.message || err)) })
      }

      const config = data.config || {}
      function patchConfig(group, key, value) {
        const payload = {}
        payload[group] = {}
        payload[group][key] = value
        return run('config-' + group + '-' + key, 'settings.set', payload)
      }
      function toggleRow(key, label, group, field, value) {
        return h('label', { key: key, style: Object.assign({}, styles.meta, { display: 'flex', gap: 6, alignItems: 'center', marginRight: 14 }) }, [
          h('input', {
            key: 'i', type: 'checkbox', checked: value !== false,
            onChange: function (event) { patchConfig(group, field, event.target.checked) },
          }),
          label,
        ])
      }
      const card = function (key, title, sub, actions, body) {
        return h('div', { key: key, style: Object.assign({}, styles.card, { marginBottom: 12 }) }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('div', { key: 't' }, [
              h('div', { key: 'n', style: styles.summary }, title),
              sub ? h('div', { key: 's', style: styles.meta }, sub) : null,
            ]),
            h('div', { key: 'a', style: styles.actions }, actions),
          ]),
          body,
        ])
      }
      const empty = function (text) { return h('div', { key: 'e', style: styles.meta }, text) }

      const configRows = [
        toggleRow('pyramid-on', '记忆年轮', 'pyramid', 'enabled', config.pyramid && config.pyramid.enabled),
        toggleRow('onthisday', '那年的今天', 'pyramid', 'onThisDay', config.pyramid && config.pyramid.onThisDay),
        toggleRow('miss-on', '漏召回日志', 'missLog', 'enabled', config.missLog && config.missLog.enabled),
        data.storage
          ? h('div', {
            key: 'storage', style: Object.assign({}, styles.meta, {
              marginTop: 10, width: '100%', color: data.storage.level === 'warn' ? 'var(--danger, #e5484d)' : undefined,
            }),
          }, '存储：' + data.storage.count + ' 条 / ' + (data.storage.bytes / 1024 / 1024).toFixed(1) + 'MB'
            + '（阈值 5,000 条 / 10MB）'
            + (data.storage.warnings && data.storage.warnings.length ? '；' + data.storage.warnings.join('；') : ''))
          : (data.storageUnavailable
            ? h('div', { key: 'storage-old', style: Object.assign({}, styles.meta, { marginTop: 10, width: '100%' }) },
              '存储指标暂不可用：后台还是旧版本，完全退出 DSH（含托盘）重启后出现。')
            : null),
      ]

      return h('div', null, [
        error ? h('div', { key: 'err', style: styles.error }, error) : null,
        notice ? h('div', { key: 'notice', style: styles.meta, marginBottom: 8 }, notice) : null,
        card('config', '年轮与日志开关', '默认开启；关掉后不再自动生成，但已有记录保留。', [], configRows),

        card('onthisday', '那年的今天 / 年轮', data.month ? String(data.month.text).slice(0, 160) : '还没有月摘要', [
          h('button', { key: 'r', style: styles.button, disabled: Boolean(busy), onClick: function () { run('pyramid', 'pyramid.refresh') } }, busy === 'pyramid' ? '重建中…' : '重建年轮'),
        ], data.onThisDay.length
          ? h('div', { key: 'list' }, data.onThisDay.map(function (item) {
            return h('div', { key: item.id, style: { padding: '6px 0' } }, [
              h('span', { key: 'y', style: Object.assign({}, styles.meta, { marginRight: 8 }) }, item.year + ' 年'),
              h('span', { key: 's', style: styles.text }, item.summary),
            ])
          }))
          : empty('往年今天没有记录。')),

        card('miss', '漏召回', '空检索与「你不记得」会自动记在这里；复盘后转成记忆或评测题。', [
          h('button', { key: 'e', style: styles.button, onClick: downloadQuestions }, '导出回归题'),
          h('button', { key: 'c', style: styles.button, disabled: Boolean(busy), onClick: function () { run('missclear', 'miss.clear') } }, '清空'),
        ], data.miss.length
          ? h('div', { key: 'list' }, data.miss.map(function (item) {
            return h('div', { key: item.id, style: { padding: '6px 0', borderBottom: '1px solid ' + BORDER } }, [
              h('div', { key: 'q', style: styles.text }, (item.kind === 'phrase' ? '「' + item.text + '」 ' : '') + item.query),
              h('div', { key: 'm', style: styles.meta }, fmtDay(item.at) + ' · ' + (item.handled ? '已处理' : '待处理') + ' · #' + item.id),
              !item.handled
                ? h('button', { key: 'h', style: Object.assign({}, styles.button, { marginTop: 4 }), disabled: Boolean(busy), onClick: function () { run('misshandle', 'miss.handle', { id: item.id }) } }, '标记已处理')
                : null,
            ])
          }))
          : empty('没有漏召回记录。')),

        card('trash', '回收站', 'memory_forget / 页面删除先放这里，30 天内可恢复。', [
          h('button', { key: 'c', style: styles.button, disabled: Boolean(busy), onClick: function () { run('trashclear', 'trash.clear') } }, '清空'),
        ], data.trash.length
          ? h('div', { key: 'list' }, data.trash.map(function (item) {
            return h('div', { key: item.id, style: { padding: '6px 0', borderBottom: '1px solid ' + BORDER } }, [
              h('div', { key: 's', style: styles.summary }, item.summary),
              h('div', { key: 'm', style: styles.meta }, '删除于 ' + fmtDay(item.deletedAt) + ' · #' + item.id),
              h('div', { key: 'a', style: styles.actions }, [
                h('button', { key: 'r', style: styles.button, disabled: Boolean(busy), onClick: function () { run('trashrestore', 'trash.restore', { id: item.id }) } }, '恢复'),
                h('button', { key: 'p', style: styles.button, disabled: Boolean(busy), onClick: function () { run('trashpurge', 'trash.purge', { id: item.id }) } }, '彻底删除'),
              ]),
            ])
          }))
          : empty('回收站是空的。')),
      ])
    }

    /**
     * 0.44.3：每日记忆独立页签（排在「记日」之后）。
     * 以前塞在「时间」页里、和记忆库列表混在一起；现在记忆库只放正式记忆，
     * 每日记忆在这里按天回看、生成与配置，与记日的时间线相邻。
     */
    function DailyTab() {
      const [data, setData] = useState({ status: null, days: [], config: null, weeklyStatus: null, weeklyItems: [] })
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [modelDraft, setModelDraft] = useState({ provider: '', model: '' })
      const [daysFilter, setDaysFilter] = useState('30')
      const [expanded, setExpanded] = useState({})
      const [weeklyWeeks, setWeeklyWeeks] = useState('12')
      const [weeklyExpanded, setWeeklyExpanded] = useState({})
      const [listTotal, setListTotal] = useState(0)
      const [listHasMore, setListHasMore] = useState(false)
      const [listLoadingMore, setListLoadingMore] = useState(false)
      const [weeklyTotal, setWeeklyTotal] = useState(0)
      const [weeklyHasMore, setWeeklyHasMore] = useState(false)
      const [weeklyLoadingMore, setWeeklyLoadingMore] = useState(false)

      async function load() {
        try {
          const results = await Promise.all([
            call('daily.status'),
            call('daily.list', { days: Number(daysFilter) || 0, limit: 60 }),
            call('settings.get'),
            // 客户端可能比后台新：旧后台没有 weekly.*，降级为空，不让整页报错。
            call('weekly.status').catch(function () { return null }),
            call('weekly.list', { weeks: Number(weeklyWeeks) || 0, limit: 12 }).catch(function () { return null }),
          ])
          const config = (results[2] && results[2].settings) || {}
          const items = (results[1] && results[1].items) || []
          const weeklies = (results[4] && results[4].items) || []
          setData({
            status: (results[0] && results[0].status) || null,
            days: items,
            config: config,
            weeklyStatus: (results[3] && results[3].status) || null,
            weeklyItems: weeklies,
          })
          setListTotal(Number(results[1] && results[1].total) || items.length)
          setListHasMore(Boolean(results[1] && results[1].hasMore))
          setWeeklyTotal(Number(results[4] && results[4].total) || weeklies.length)
          setWeeklyHasMore(Boolean(results[4] && results[4].hasMore))
          setModelDraft({
            provider: (config.daily && config.daily.provider) || '',
            model: (config.daily && config.daily.model) || '',
          })
          setError('')
        } catch (err) {
          setError(String(err.message || err))
        }
      }
      useEffect(function () { load() }, [])

      // 只刷新周报列表：周报时间筛选变化时用，不重拉每日记忆。
      async function loadWeekly() {
        try {
          const results = await Promise.all([
            call('weekly.status').catch(function () { return null }),
            call('weekly.list', { weeks: Number(weeklyWeeks) || 0, limit: 12 }).catch(function () { return null }),
          ])
          const weeklies = (results[1] && results[1].items) || []
          setData(function (prev) {
            return Object.assign({}, prev, {
              weeklyStatus: (results[0] && results[0].status) || null,
              weeklyItems: weeklies,
            })
          })
          setWeeklyTotal(Number(results[1] && results[1].total) || weeklies.length)
          setWeeklyHasMore(Boolean(results[1] && results[1].hasMore))
        } catch { /* 旧后台没有 weekly.*，保持空态 */ }
      }

      const weeklyFilterMounted = useRef(false)
      useEffect(function () {
        if (!weeklyFilterMounted.current) { weeklyFilterMounted.current = true; return }
        setWeeklyExpanded({})
        loadWeekly()
      }, [weeklyWeeks])

      async function loadMoreWeekly() {
        if (weeklyLoadingMore || !weeklyHasMore) return
        setWeeklyLoadingMore(true)
        try {
          const res = await call('weekly.list', {
            weeks: Number(weeklyWeeks) || 0,
            offset: data.weeklyItems.length,
            limit: 12,
          })
          const known = new Set(data.weeklyItems.map(function (item) { return item.weekStart }))
          const next = ((res && res.items) || []).filter(function (item) { return !known.has(item.weekStart) })
          setData(function (prev) {
            return Object.assign({}, prev, { weeklyItems: prev.weeklyItems.concat(next) })
          })
          setWeeklyTotal(Number(res && res.total) || data.weeklyItems.length + next.length)
          setWeeklyHasMore(Boolean(res && res.hasMore))
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setWeeklyLoadingMore(false)
        }
      }

      // 时间筛选一变：收起所有分组，回到第一页。
      const dailyFilterMounted = useRef(false)
      useEffect(function () {
        if (!dailyFilterMounted.current) { dailyFilterMounted.current = true; return }
        setExpanded({})
        load()
      }, [daysFilter])

      async function loadMore() {
        if (listLoadingMore || !listHasMore) return
        setListLoadingMore(true)
        try {
          const res = await call('daily.list', {
            days: Number(daysFilter) || 0,
            offset: data.days.length,
            limit: 60,
          })
          const known = new Set(data.days.map(function (item) { return item.id }))
          const next = ((res && res.items) || []).filter(function (item) { return !known.has(item.id) })
          setData(function (prev) {
            return Object.assign({}, prev, { days: prev.days.concat(next) })
          })
          setListTotal(Number(res && res.total) || data.days.length + next.length)
          setListHasMore(Boolean(res && res.hasMore))
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setListLoadingMore(false)
        }
      }

      async function run(label, action, payload) {
        setBusy(label)
        setNotice('')
        try {
          const result = await call(action, payload)
          const fallback = action === 'weekly.generate' && result && result.item
            ? `已生成${result.item.title}`
            : '完成'
          setNotice((result && result.message) || fallback)
          await load()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }

      function yesterday() {
        const date = new Date(Date.now() - 86400000)
        const pad = function (value) { return String(value).padStart(2, '0') }
        return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
      }

      function dayLabel(dayKey) {
        const [year, month, day] = String(dayKey ?? '').split('-').map(Number)
        if (!year || !month || !day) return dayKey || '未标注日期'
        const date = new Date(year, month - 1, day)
        const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()]
        return month + ' 月 ' + day + ' 日 ' + week
      }

      /** 标题里常带日期；日期已经在分组头上，去掉重复的纯日期标题。 */
      function itemTitle(item) {
        const raw = String(item.summary || '').replace(/^【每日记忆】\s*/, '')
        const stripped = raw.replace(/^\d+\s*月\s*\d+\s*日\s*周[日一二三四五六]\s*/, '').trim()
        return /^\d+月\d+日周[日一二三四五六]$/.test(stripped.replace(/\s+/g, '')) ? '' : stripped
      }

      function patchConfig(group, key, value) {
        const payload = {}
        payload[group] = {}
        payload[group][key] = value
        return run('config-' + key, 'settings.set', payload)
      }
      function toggleRow(key, label, group, field, value) {
        return h('label', { key: key, style: Object.assign({}, styles.meta, { display: 'flex', gap: 6, alignItems: 'center', marginRight: 14 }) }, [
          h('input', {
            key: 'i', type: 'checkbox', checked: value !== false,
            onChange: function (event) { patchConfig(group, field, event.target.checked) },
          }),
          label,
        ])
      }
      const card = function (key, title, sub, actions, body) {
        return h('div', { key: key, style: Object.assign({}, styles.card, { marginBottom: 12 }) }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('div', { key: 't' }, [
              h('div', { key: 'n', style: styles.summary }, title),
              sub ? h('div', { key: 's', style: styles.meta }, sub) : null,
            ]),
            h('div', { key: 'a', style: styles.actions }, actions),
          ]),
          body,
        ])
      }
      const empty = function (text) { return h('div', { key: 'e', style: styles.meta }, text) }

      const daily = data.status || {}
      const config = data.config || {}
      const startup = (config.daily && config.daily.startup) || {
        enabled: true, mode: 'lastActive', maxDays: 3,
      }
      function patchStartup(patch) {
        return run('startup', 'settings.set', { daily: { startup: Object.assign({}, startup, patch) } })
      }
      const startupModeOptions = [
        ['lastActive', '上次使用的那天（推荐）'],
        ['yesterday', '昨天'],
        ['catchUp', '补齐最近几天'],
        ['off', '关'],
      ]
      const configRows = [
        toggleRow('daily-on', '每日记忆', 'daily', 'enabled', config.daily && config.daily.enabled),
        h('label', { key: 'startup-on', style: Object.assign({}, styles.meta, { display: 'flex', gap: 6, alignItems: 'center', marginRight: 14 }) }, [
          h('input', {
            key: 'i', type: 'checkbox', checked: startup.enabled !== false,
            onChange: function (event) { patchStartup({ enabled: event.target.checked }) },
          }),
          '启动时自动总结',
        ]),
        h('select', {
          key: 'startup-mode', value: startup.mode || 'lastActive',
          title: '只总结已经结束的日期；当天不生成',
          onChange: function (event) { patchStartup({ mode: event.target.value }) },
          style: Object.assign({}, styles.input, { width: 'auto', minWidth: 150 }),
        }, startupModeOptions.map(function (option) {
          return h('option', { key: option[0], value: option[0] }, option[1])
        })),
        h('label', { key: 'startup-max', style: Object.assign({}, styles.meta, { display: 'flex', gap: 4, alignItems: 'center', marginRight: 14 }) }, [
          '最多补',
          h('input', {
            key: 'i', type: 'number', min: 1, max: 30, value: startup.maxDays || 3,
            style: Object.assign({}, styles.input, { width: 58 }),
            onChange: function (event) {
              const value = Math.max(1, Math.min(30, Number(event.target.value) || 3))
              patchStartup({ maxDays: value })
            },
          }),
          '天',
        ]),
        toggleRow('daily-inject', '每天第一轮注入昨天', 'daily', 'firstTurn', config.daily && config.daily.firstTurn),
      ]

      // 同一天可能来自两台电脑：按天归组，组内每条标机器。
      const dailyGroups = []
      const dayMap = new Map()
      for (const item of data.days) {
        const dayKey = item.dayKey || ''
        if (!dayMap.has(dayKey)) {
          dayMap.set(dayKey, [])
          dailyGroups.push(dayKey)
        }
        dayMap.get(dayKey).push(item)
      }
      const machineText = (daily.machines || []).map(function (entry) {
        return entry.name + ' ' + entry.count
      }).join(' / ')
      const weeklyStatus = data.weeklyStatus || {}
      const weeklyItems = data.weeklyItems || []
      const weeklyLatest = weeklyStatus.latest || weeklyItems[0] || null
      const allWeeksExpanded = weeklyItems.length > 0 && weeklyItems.every(function (item) { return weeklyExpanded[item.weekStart] })
      function toggleWeek(weekStart) {
        setWeeklyExpanded(function (prev) {
          const next = Object.assign({}, prev)
          if (next[weekStart]) delete next[weekStart]
          else next[weekStart] = true
          return next
        })
      }
      function toggleAllWeeks() {
        if (allWeeksExpanded) { setWeeklyExpanded({}); return }
        const next = {}
        for (const item of weeklyItems) next[item.weekStart] = true
        setWeeklyExpanded(next)
      }
      function weekStatsText(item, short) {
        const stats = item.stats || {}
        const head = '覆盖 ' + (stats.days || 0) + ' 天'
        if (short) return head + ' · ' + (stats.dailies || 0) + ' 条每日记忆'
        return head + ' / ' + (stats.dailies || 0) + ' 条每日记忆 / ' + (stats.memories || 0) + ' 条新增记忆 · '
          + (item.source === 'cloud' ? '模型版' : '规则版')
      }
      const weeksOptions = [
        ['4', '近 4 周'],
        ['12', '近 12 周'],
        ['52', '近一年'],
        ['0', '全部'],
      ]
      const allExpanded = dailyGroups.length > 0 && dailyGroups.every(function (dayKey) { return expanded[dayKey] })
      function toggleDay(dayKey) {
        setExpanded(function (prev) {
          const next = Object.assign({}, prev)
          if (next[dayKey]) delete next[dayKey]
          else next[dayKey] = true
          return next
        })
      }
      function toggleAllDays() {
        if (allExpanded) { setExpanded({}); return }
        const next = {}
        for (const dayKey of dailyGroups) next[dayKey] = true
        setExpanded(next)
      }
      function previewOf(item) {
        const title = itemTitle(item)
        if (title) return title
        return String(item.text || '').replace(/^【每日记忆】\s*/, '').slice(0, 90)
      }
      const daysOptions = [
        ['7', '近 7 天'],
        ['30', '近 30 天'],
        ['90', '近 90 天'],
        ['365', '近一年'],
        ['0', '全部'],
      ]
      function machineBadge(item) {
        return h('span', {
          key: 'm',
          style: {
            display: 'inline-block', padding: '1px 7px', marginRight: 6,
            border: '1px solid ' + BORDER, borderRadius: 999, fontSize: 11,
            color: 'var(--mem-muted, #8b93a7)', flex: '0 0 auto',
          },
        }, item.machine || '旧版')
      }

      return h('div', null, [
        error ? h('div', { key: 'err', style: styles.error }, error) : null,
        notice ? h('div', { key: 'notice', style: Object.assign({}, styles.meta, { marginBottom: 8 }) }, notice) : null,

        card('daily', '每日记忆', '一天一条、每台机器各一条；' + (daily.dailyCount || 0) + ' 条'
          + (machineText ? '（' + machineText + '）' : '')
          + '，最近 ' + (daily.latest ? dayLabel(daily.latest) : '—')
          + '，上次运行 ' + (daily.lastRunAt ? fmtDay(daily.lastRunAt) : '—')
          + '；启动模式 ' + ((daily.startup && daily.startup.mode) || startup.mode)
          + (daily.lastError ? '；最近错误：' + daily.lastError : ''), [
          h('button', {
            key: 'g', style: styles.primary, disabled: Boolean(busy),
            onClick: function () { run('generate', 'daily.generate', { day: yesterday(), force: true }) },
          }, busy === 'generate' ? '生成中…' : '生成昨天'),
          h('button', {
            key: 'c', style: styles.button, disabled: Boolean(busy),
            onClick: function () { run('catchup', 'daily.catchup') },
          }, busy === 'catchup' ? '补生成中…' : '补最近 3 天'),
        ], h('div', { key: 'body' }, [
          h('div', {
            key: 'ctrl',
            style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '2px 0 8px', borderBottom: '1px solid ' + BORDER },
          }, [
            h('span', { key: 'l', style: styles.meta }, '时间'),
            h('select', {
              key: 'days', style: styles.select, value: daysFilter,
              onChange: function (event) { setDaysFilter(event.target.value) },
            }, daysOptions.map(function (pair) {
              return h('option', { key: pair[0], value: pair[0] }, pair[1])
            })),
            h('span', { key: 't', style: styles.meta }, '共 ' + listTotal + ' 条'),
            h('span', { key: 'sp', style: { flex: 1 } }),
            dailyGroups.length
              ? h('button', { key: 'all', style: styles.button, onClick: toggleAllDays }, allExpanded ? '收起全部' : '展开全部')
              : null,
          ]),
          dailyGroups.length
            ? h('div', { key: 'list' }, dailyGroups.map(function (dayKey) {
              const entries = dayMap.get(dayKey) || []
              const open = Boolean(expanded[dayKey])
              return h('div', { key: dayKey, style: { padding: '7px 0 9px', borderBottom: '1px solid ' + BORDER } }, [
                h('button', {
                  key: 'h',
                  className: 'mem-day-head',
                  style: {
                    display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                    padding: 0, border: 'none', background: 'transparent', color: 'inherit',
                    cursor: 'pointer', textAlign: 'left',
                  },
                  onClick: function () { toggleDay(dayKey) },
                }, [
                  h('span', { key: 'c', style: Object.assign({}, styles.meta, { width: 12, flex: '0 0 auto' }) }, open ? '▾' : '▸'),
                  h('span', { key: 'd', style: styles.summary }, dayLabel(dayKey)),
                  entries.length > 1
                    ? h('span', { key: 'n', style: styles.meta }, entries.length + ' 台机器')
                    : null,
                  h('span', { key: 'sp', style: { flex: 1 } }),
                  h('span', { key: 'x', style: styles.meta }, open ? '收起' : '展开'),
                ]),
                open
                  ? entries.map(function (item) {
                    return h('div', { key: item.id, style: { marginTop: 8 } }, [
                      machineBadge(item),
                      itemTitle(item)
                        ? h('span', { key: 's', style: styles.summary }, itemTitle(item))
                        : null,
                      h('div', { key: 't', style: Object.assign({}, styles.text, { whiteSpace: 'pre-wrap', marginTop: 4 }) }, item.text),
                      h('div', { key: 'x', style: styles.meta }, '来源 ' + (item.originChannel || item.source) + ' · #' + item.id),
                    ])
                  })
                  : h('div', { key: 'pv', style: { marginTop: 4 } }, entries.map(function (item) {
                    return h('div', {
                      key: item.id,
                      style: { display: 'flex', alignItems: 'baseline', gap: 2, padding: '2px 0', minWidth: 0 },
                    }, [
                      machineBadge(item),
                      h('span', {
                        key: 's',
                        style: Object.assign({}, styles.text, {
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0,
                        }),
                      }, previewOf(item)),
                    ])
                  })),
              ])
            }))
            : empty('还没有每日记忆。生成昨天，或等第二天自动补。'),
          listHasMore
            ? h('div', { key: 'more', style: { marginTop: 10 } }, [
              h('button', {
                key: 'b', style: styles.button, disabled: listLoadingMore,
                onClick: loadMore,
              }, listLoadingMore ? '加载中…' : '加载更多（共 ' + listTotal + ' 条）'),
            ])
            : null,
        ])),

        card('weekly', '周报', '每周一条，汇总这一周的每日记忆与新增记忆；本机生成，不写记忆库。'
          + (weeklyStatus.count ? ' 已有 ' + weeklyStatus.count + ' 条，最近 ' + (weeklyLatest?.title || '—') : '')
          + (weeklyStatus.currentLabel ? '；本周 ' + weeklyStatus.currentLabel : ''), [
          h('button', {
            key: 'last', style: styles.primary, disabled: Boolean(busy),
            onClick: function () { run('weekly-last', 'weekly.generate', { week: 'last', force: true }) },
          }, busy === 'weekly-last' ? '生成中…' : '生成上周'),
          h('button', {
            key: 'this', style: styles.button, disabled: Boolean(busy),
            onClick: function () { run('weekly-this', 'weekly.generate', { week: 'this', force: true }) },
          }, busy === 'weekly-this' ? '生成中…' : '生成本周'),
        ], h('div', { key: 'body' }, [
          h('div', {
            key: 'ctrl',
            style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '2px 0 8px', borderBottom: '1px solid ' + BORDER },
          }, [
            h('span', { key: 'l', style: styles.meta }, '时间'),
            h('select', {
              key: 'weeks', style: styles.select, value: weeklyWeeks,
              onChange: function (event) { setWeeklyWeeks(event.target.value) },
            }, weeksOptions.map(function (pair) {
              return h('option', { key: pair[0], value: pair[0] }, pair[1])
            })),
            h('span', { key: 't', style: styles.meta }, '共 ' + weeklyTotal + ' 条'),
            h('span', { key: 'sp', style: { flex: 1 } }),
            weeklyItems.length
              ? h('button', { key: 'all', style: styles.button, onClick: toggleAllWeeks }, allWeeksExpanded ? '收起全部' : '展开全部')
              : null,
          ]),
          weeklyItems.length
            ? h('div', { key: 'list' }, weeklyItems.map(function (item) {
              const open = Boolean(weeklyExpanded[item.weekStart])
              return h('div', { key: item.weekStart, style: { padding: '7px 0 9px', borderBottom: '1px solid ' + BORDER } }, [
                h('button', {
                  key: 'h',
                  className: 'mem-week-head',
                  style: {
                    display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                    padding: 0, border: 'none', background: 'transparent', color: 'inherit',
                    cursor: 'pointer', textAlign: 'left',
                  },
                  onClick: function () { toggleWeek(item.weekStart) },
                }, [
                  h('span', { key: 'c', style: Object.assign({}, styles.meta, { width: 12, flex: '0 0 auto' }) }, open ? '▾' : '▸'),
                  h('span', { key: 't', style: styles.summary }, item.title),
                  h('span', { key: 'm', style: styles.meta }, weekStatsText(item, true)),
                  h('span', { key: 'sp', style: { flex: 1 } }),
                  h('span', { key: 'x', style: styles.meta }, open ? '收起' : '展开'),
                ]),
                open
                  ? h('div', { key: 'b', style: { marginTop: 6 } }, [
                    h('div', { key: 'text', style: Object.assign({}, styles.text, { whiteSpace: 'pre-wrap' }) }, item.text),
                    h('div', { key: 'm', style: Object.assign({}, styles.meta, { marginTop: 6 }) }, weekStatsText(item, false)),
                  ])
                  : null,
              ])
            }))
            : empty('还没有周报。生成上周，或让助手调用 memory_weekly。'),
          weeklyHasMore
            ? h('div', { key: 'more', style: { marginTop: 10 } }, [
              h('button', {
                key: 'b', style: styles.button, disabled: weeklyLoadingMore,
                onClick: loadMoreWeekly,
              }, weeklyLoadingMore ? '加载中…' : '加载更多（共 ' + weeklyTotal + ' 条）'),
            ])
            : null,
        ])),

        card('config', '自动生成设置', '只总结已经结束的日期；关掉后不再自动生成/注入，但已有记录保留。', [], configRows),

        card('model', '摘要模型（可选）', '留空只走规则版，不把当天聊天发给模型。', [], h('div', {
          key: 'row', style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 2, width: '100%' },
        }, [
          h('input', {
            key: 'provider', placeholder: '每日记忆 provider', value: modelDraft.provider,
            style: Object.assign({}, styles.input, { maxWidth: 240 }),
            onChange: function (event) { setModelDraft(Object.assign({}, modelDraft, { provider: event.target.value })) },
          }),
          h('input', {
            key: 'model', placeholder: 'model', value: modelDraft.model,
            style: Object.assign({}, styles.input, { maxWidth: 180 }),
            onChange: function (event) { setModelDraft(Object.assign({}, modelDraft, { model: event.target.value })) },
          }),
          h('button', {
            key: 'save', style: styles.button, disabled: Boolean(busy),
            onClick: function () { run('model', 'settings.set', { daily: { provider: modelDraft.provider.trim(), model: modelDraft.model.trim() } }) },
          }, '保存模型'),
          h('span', { key: 'hint', style: styles.meta }, '配了模型才会把当天聊天发给它；不配就只写规则版。'),
        ])),
      ])
    }

    function PersonasTab(props) {
      const { items, activeId, draft, session, defaultMode } = props
      const editing = Boolean(draft.id)
      const sessionName = session.title ? clip(session.title, 20) : (session.sessionId ? session.sessionId.slice(0, 12) + '…' : '')
      const evolution = props.evolution || {}
      const evoStatus = evolution.status || {}
      const evoItems = evolution.items || []
      const ownerItems = items.filter(function (item) { return !item.principal || item.principal === 'owner' })
      const current = ownerItems.find(function (item) { return item.id === (draft.id || activeId) }) || null
      const activeTraits = (current && current.traits ? current.traits : []).filter(function (trait) { return trait.status === 'active' })
      const scope = props.evolutionScope || 'owner'
      const selectedContact = (props.contacts || []).find(function (item) { return item.sessionId === props.evolutionContact })
      const selectedPersona = (props.contactPersonas || []).find(function (item) { return item.sessionId === props.evolutionContact })
      const selectedPrincipal = contactPrincipalOf(selectedContact)
      const keptCount = Array.isArray(evolution.kept)
        ? evolution.kept.length
        : (scope === 'owner' ? (evoStatus.keptOwner || 0) : (evoStatus.keptContact || 0))
      const sectionLabels = { style: '表达', traits: '特质', state: '状态' }
      const skipLabels = {
        'no-new-activity': '最近没有新对话',
        'too-short': '对话太短',
        'daily-limit': '今天已经跑过',
        'not-ready': '模型服务未就绪',
        'no-model': '没有配置模型',
        disabled: '观察开关关着',
        timeout: '模型超时',
        error: '调用失败',
      }
      const lastRunLabel = evoStatus.lastRunAt ? new Date(evoStatus.lastRunAt).toLocaleString('zh-CN', { hour12: false }) : ''
      return h('div', null, [
        h('div', { key: 'sess', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '本会话'),
          h('div', { key: 'id', style: styles.meta }, session.sessionId ? ('会话「' + sessionName + '」 · 当前' + (session.mode === 'persona' ? '带人格' : '不带人格')) : '还没有活动会话，先在对话里说一句话。'),
          h('div', { key: 'b', style: { marginTop: 8 } }, [
            h('button', {
              key: 't', style: session.mode === 'persona' ? styles.button : styles.primary,
              disabled: !session.sessionId,
              onClick: function () { props.onSession(session.mode === 'persona' ? 'normal' : 'persona') },
            }, session.mode === 'persona' ? '关闭本会话人格' : '本会话使用人格'),
          ]),
          h('div', { key: 'd', style: Object.assign({}, styles.meta, { marginTop: 8 }) }, [
            '新会话默认：',
            h('button', {
              key: 'dd', style: styles.button, onClick: function () { props.onDefaultMode(defaultMode === 'persona' ? 'normal' : 'persona') },
            }, defaultMode === 'persona' ? '带人格' : '不带人格'),
          ]),
        ]),
        h('div', { key: 'list', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '人格'),
            h('button', { key: 'n', style: styles.primary, onClick: props.onNew }, '新建'),
          ]),
          ownerItems.length === 0
            ? h('div', { key: 'e', style: styles.meta }, '还没有人格。新建一个，写清楚「它是谁、怎么说话」。')
            : h('div', { key: 'chips', style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
              ownerItems.map(function (item) {
                const isActive = item.id === activeId
                const isEditing = item.id === draft.id
                return h('button', {
                  key: item.id,
                  style: Object.assign({}, styles.button, isEditing ? styles.tabActive : null),
                  onClick: function () { props.onSelect(item) },
                }, item.name + (isActive ? ' ✓' : ''))
              })),
        ]),
        current
          ? h('div', { key: 'traits', style: styles.card }, [
            h('div', { key: 'h', style: styles.rowHead }, [
              h('span', { key: 't', style: styles.summary }, '规则（' + activeTraits.length + ' 条）'),
              current.lockedUntil && current.lockedUntil > Date.now()
                ? h('span', { key: 'l', style: styles.meta }, '手改锁至 ' + new Date(current.lockedUntil).toLocaleString('zh-CN', { hour12: false }))
                : null,
              h('span', { key: 'sp', style: { flex: 1 } }),
              h('button', {
                key: 'lock', style: styles.button,
                onClick: function () { props.onLockPersona(current.id) },
              }, '锁定 72h'),
            ]),
            activeTraits.length === 0
              ? h('div', { key: 'empty', style: Object.assign({}, styles.meta, { marginTop: 8 }) },
                '还没有人格规则。自动演化会先出提案；也可以直接编辑人格正文。')
              : null,
            h('div', { key: 'list', style: { marginTop: 8 } }, activeTraits.map(function (trait) {
              return h('div', { key: trait.id, style: { marginTop: 6 } }, [
                h(Badge, { key: 'b' }, trait.tag || sectionLabels[trait.section] || trait.section),
                h('span', { key: 't', style: Object.assign({}, styles.text, { marginLeft: 8 }) }, trait.text),
                trait.pinned ? h(Badge, { key: 'p', style: styles.meta }, '钉住') : null,
                h('button', {
                  key: 'pin', style: Object.assign({}, styles.linkButton, { marginLeft: 6 }),
                  onClick: function () { props.onPinTrait(current.id, trait.id, !trait.pinned) },
                }, trait.pinned ? '取消钉住' : '钉住'),
                h('button', {
                  key: 'edit', style: Object.assign({}, styles.linkButton, { marginLeft: 6 }),
                  onClick: function () { props.onEditTrait(current.id, trait) },
                }, '改'),
                h('button', {
                  key: 'retire', style: Object.assign({}, styles.linkButton, { marginLeft: 6 }),
                  onClick: function () { props.onRetireTrait(current.id, trait.id) },
                }, '停用'),
              ])
            })),
            h('div', { key: 'hint', style: Object.assign({}, styles.meta, { marginTop: 6 }) },
              '规则由「应用」或手写写入；钉住/停用只影响注入，不删历史。'),
          ])
          : null,
        current && (current.versions || []).length
          ? h('div', { key: 'versions', style: styles.card }, [
            h('div', { key: 'h', style: styles.summary }, '版本（' + current.versions.length + '）'),
            current.versions.slice(-5).reverse().map(function (version, offset) {
              const realIndex = current.versions.length - 1 - offset
              return h('div', { key: String(version.at) + '-' + realIndex, style: styles.rowHead }, [
                h('span', { key: 't', style: styles.meta },
                  new Date(version.at).toLocaleString('zh-CN', { hour12: false }) + ' · ' + (version.reason || '—')),
                h('button', {
                  key: 'b', style: styles.button,
                  onClick: function () { props.onRollback(current.id, realIndex) },
                }, '回滚'),
              ])
            }),
          ])
          : null,
        h('div', { key: 'preview', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '本轮注入预览'),
            h('button', { key: 'b', style: styles.button, onClick: props.onPreview }, '预览'),
          ]),
          props.preview
            ? h('div', { key: 'p', style: Object.assign({}, styles.text, { whiteSpace: 'pre-wrap' }) }, props.preview)
            : h('div', { key: 'e', style: styles.meta }, '点「预览」看这个会话实际会收到的人格与记忆块。'),
        ]),
        h(TraitCleanupCard, { key: 'cleanup' }),
        h(PresetCardsCard, { key: 'preset-cards' }),
        h('div', { key: 'cpersonas', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '私聊子助手（' + ((props.contactPersonas || []).length) + '）'),
            h('button', { key: 'r', style: styles.button, onClick: props.onReloadContactPersonas }, '刷新'),
          ]),
          h('div', { key: 'd', style: styles.meta },
            '每个联系人默认一张轻角色；可单独关掉/换卡。性格标签只属于这个联系人，不跨会话。'),
          (props.contactPersonas || []).length === 0
            ? h('div', { key: 'e', style: styles.meta }, '注册表里还没有联系人。')
            : (props.contactPersonas || []).map(function (cp) {
              const allTraits = cp.traits || []
              const groups = {}
              allTraits.filter(function (trait) { return trait.status === 'active' }).forEach(function (trait) {
                const tag = trait.tag || sectionLabels[trait.section] || '其他'
                if (!groups[tag]) groups[tag] = []
                groups[tag].push(trait)
              })
              const dormant = allTraits.filter(function (trait) { return trait.status === 'dormant' })
              const retired = allTraits.filter(function (trait) { return trait.status === 'retired' })
              const on = cp.personaEnabled !== false
              return h('div', { key: cp.sessionId || cp.id, style: { borderTop: '1px solid ' + BORDER, paddingTop: 10, marginTop: 10 } }, [
                h('div', { key: 'h', style: styles.rowHead }, [
                  h('span', { key: 'n', style: { fontWeight: 600 } }, cp.name + (on ? '' : '（角色已关）')),
                  h('span', { key: 'c', style: styles.meta },
                    '活跃 ' + (cp.active || 0) + ' · 休眠 ' + (cp.dormant || 0) + ' · 已删 ' + (cp.retired || 0)
                    + (cp.lastEvolvedAt ? ' · 最近演化 ' + when(cp.lastEvolvedAt) : '')),
                ]),
                h('div', { key: 'ops', style: { marginTop: 6, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } }, [
                  h('button', {
                    key: 'on', style: on ? styles.button : styles.primary,
                    onClick: function () { props.onToggleContactPersona(cp) },
                  }, on ? '关闭角色内核' : '开启角色内核'),
                  h('select', {
                    key: 'preset', style: styles.select, value: cp.presetId || '',
                    onChange: function (e) { props.onChangeContactPreset(cp, e.target.value) },
                  }, [h('option', { key: 'custom', value: '' }, '自定义 / 未套卡')].concat(
                    (props.personaPresets || []).map(function (card) {
                      return h('option', { key: card.id, value: card.id }, card.name)
                    }),
                  )),
                  h('button', {
                    key: 'edit', style: styles.button,
                    onClick: function () { props.onEditRoleCard(cp) },
                  }, '编辑角色卡'),
                ]),
                h('div', {
                  key: 'status',
                  style: { marginTop: 8, padding: 8, border: '1px solid ' + BORDER, borderRadius: 6 },
                }, [
                  h('div', { key: 't', style: styles.summary }, '状态卡'),
                  cp.status
                    ? h('div', { key: 'body' }, [
                      h('div', { key: 'm', style: styles.meta },
                        (cp.status.mood && cp.status.mood.line
                          ? cp.status.mood.line.split('\n')[0]
                          : '心情：基线（不额外注入）')),
                      h('div', {
                        key: 'f',
                        style: styles.meta,
                        title: cp.status.familiarityParts
                          ? '熟悉度 = 底噪 15% + 消息量 ' + Math.round((cp.status.familiarityParts.volume || 0) * 100) + '% + 最近互动 ' + Math.round((cp.status.familiarityParts.recency || 0) * 100) + '%'
                            + '（共 ' + (cp.status.familiarityParts.messages || 0) + ' 条，最后互动 ' + Math.round(cp.status.familiarityParts.daysSinceLastMessage || 0) + ' 天前）'
                          : undefined,
                      },
                        '熟悉度 ' + Math.round((cp.status.familiarity || 0) * 100) + '%'
                        + (cp.status.familiaritySource === 'manual' ? '（手动）' : '')
                        + ' · 最后互动 ' + (cp.status.lastInteractionAt ? when(cp.status.lastInteractionAt) : '—')
                        + ' · 主动 ' + ({ off: '关', observe: '观察', auto: '自动' }[cp.status.proactive || 'off'] || '关')),
                    ])
                    : h('div', { key: 'm', style: styles.meta }, '状态数据待加载（重启后生效）'),
                ]),
                Object.keys(groups).length === 0
                  ? h('div', { key: 'e', style: styles.meta }, '还没有活跃性格标签；轻角色默认不预设演化标签。')
                  : Object.keys(groups).map(function (tag) {
                    return h('div', { key: 'g-' + tag, style: { marginTop: 8 } }, [
                      h('div', { key: 'l', style: styles.meta }, tag + ' · ' + groups[tag].length + ' 条'),
                    ].concat(groups[tag].map(function (trait) {
                      return h('div', { key: trait.id, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4, flexWrap: 'wrap' } }, [
                        h(Badge, { key: 'b' }, tag),
                        h('span', { key: 't', style: styles.text }, trait.text),
                        trait.pinned ? h(Badge, { key: 'p', style: styles.meta }, '钉住') : null,
                        h('button', { key: 'e', style: styles.linkButton, onClick: function () { props.onEditTrait(cp.id, trait) } }, '改'),
                        h('button', { key: 'p2', style: styles.linkButton, onClick: function () { props.onPinTrait(cp.id, trait.id, !trait.pinned) } }, trait.pinned ? '取消钉住' : '钉住'),
                        h('button', { key: 'x', style: styles.danger, onClick: function () { props.onRetireTrait(cp.id, trait.id) } }, '删'),
                      ])
                    })))
                  }),
                dormant.length
                  ? h('div', { key: 'dormant', style: { marginTop: 8 } }, [
                    h('div', { key: 'l', style: styles.meta }, '休眠（30 天没出现，不再注入）：'),
                  ].concat(dormant.map(function (trait) {
                    return h('div', { key: trait.id, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 } }, [
                      h('span', { key: 't', style: styles.meta }, (trait.tag || '') + ' · ' + trait.text),
                      h('button', { key: 'r', style: styles.linkButton, onClick: function () { props.onRestoreTrait(cp.id, trait.id) } }, '唤醒'),
                    ])
                  })))
                  : null,
                retired.length
                  ? h('div', { key: 'r', style: { marginTop: 6 } }, [
                    h('div', { key: 'l', style: styles.meta }, '已删除：'),
                  ].concat(retired.map(function (trait) {
                    return h('div', { key: trait.id, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 } }, [
                      h('span', { key: 't', style: Object.assign({}, styles.meta, { textDecoration: 'line-through' }) }, trait.text),
                      h('button', { key: 'r', style: styles.linkButton, onClick: function () { props.onRestoreTrait(cp.id, trait.id) } }, '恢复'),
                    ])
                  })))
                  : null,
              ])
            }),
        ]),
        h('div', { key: 'rpersonas', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '群助手（' + ((props.roomPersonas || []).length) + '）'),
            h('span', { key: 'd', style: styles.meta }, '固定群角色 · 不自动演化'),
          ]),
          h('div', { key: 'd', style: styles.meta },
            '群角色只作用于这个群：不读私聊资料/状态，不做对某个成员的关系，也不自动长标签。'),
          (props.roomPersonas || []).length === 0
            ? h('div', { key: 'e', style: styles.meta }, '还没有群。微信里出现群聊后，这里会按群生成默认角色。')
            : (props.roomPersonas || []).map(function (room) {
              const active = (room.traits || []).filter(function (trait) { return trait.status === 'active' })
              const on = room.personaEnabled !== false
              return h('div', { key: room.sessionId || room.id, style: { borderTop: '1px solid ' + BORDER, paddingTop: 10, marginTop: 10 } }, [
                h('div', { key: 'h', style: styles.rowHead }, [
                  h('span', { key: 'n', style: { fontWeight: 600 } }, room.name + (on ? '' : '（群角色已关）')),
                  h('span', { key: 'c', style: styles.meta }, '活跃 ' + active.length + ' · 固定角色'),
                ]),
                h('div', { key: 'ops', style: { marginTop: 6, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } }, [
                  h('button', {
                    key: 'on', style: on ? styles.button : styles.primary,
                    onClick: function () { props.onToggleRoomPersona(room) },
                  }, on ? '关闭群角色' : '开启群角色'),
                  h('select', {
                    key: 'preset', style: styles.select, value: room.presetId || '',
                    onChange: function (e) { props.onChangeRoomPreset(room, e.target.value) },
                  }, [h('option', { key: 'custom', value: '' }, '自定义 / 未套卡')].concat(
                    (props.personaPresets || []).map(function (card) {
                      return h('option', { key: card.id, value: card.id }, card.name)
                    }),
                  )),
                  h('button', {
                    key: 'edit', style: styles.button,
                    onClick: function () { props.onEditRoleCard(room) },
                  }, '编辑群角色卡'),
                ]),
                active.length
                  ? active.map(function (trait) {
                    return h('div', { key: trait.id, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 } }, [
                      h(Badge, { key: 'b' }, trait.tag || sectionLabels[trait.section] || '角色'),
                      h('span', { key: 't', style: styles.text }, trait.text),
                    ])
                  })
                  : h('div', { key: 'e', style: styles.meta }, '群角色正文在注入里生效，不显示演化标签。'),
              ])
            }),
        ]),
        h('div', { key: 'evo', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '人格演化'),
            h('button', { key: 'run', style: styles.button, onClick: props.onRunEvolution },
              scope === 'contact' ? '从联系人对话演化一次' : '从最近对话演化一次'),
          ]),
          h('div', { key: 'sc', style: { marginTop: 8, display: 'flex', gap: 8 } }, [
            h('button', {
              key: 'o', style: scope === 'owner' ? styles.primary : styles.button,
              onClick: function () { props.onEvolutionScope('owner') },
            }, '主人'),
            h('button', {
              key: 'c', style: scope === 'contact' ? styles.primary : styles.button,
              onClick: function () { props.onEvolutionScope('contact') },
            }, '联系人'),
          ]),
          scope === 'contact'
            ? h('select', {
              key: 'who',
              style: Object.assign({}, styles.select, { marginTop: 8 }),
              value: props.evolutionContact || '',
              onChange: function (e) { props.onEvolutionContact(e.target.value) },
            }, [
              h('option', { key: 'none', value: '' }, (props.contacts || []).length ? '选择联系人…' : '还没有联系人'),
            ].concat((props.contacts || []).filter(function (entry) {
              return entry.sessionId && entry.kind !== 'room'
            }).map(function (entry) {
              return h('option', { key: entry.sessionId, value: entry.sessionId },
                (entry.name || entry.wxid || entry.sessionId))
            })))
            : null,
          scope === 'contact'
            ? h('div', { key: 'whoHint', style: Object.assign({}, styles.meta, { marginTop: 4 }) },
              '只显示当前联系人的提案；应用只写回该联系人的角色卡，不会混到别的联系人。')
            : null,
          h('div', { key: 'st', style: Object.assign({}, styles.meta, { marginTop: 8 }) },
            (scope === 'contact'
              ? '子助手自动演化：' + (evoStatus.contactAuto ? '开' : '关')
                + (evoStatus.lastAutoAt ? ' · 上次扫描 ' + when(evoStatus.lastAutoAt) : '')
              : (evoStatus.enabled ? '已开启' : '未开启（定时不跑，仍可手动跑一次）')
                + ' · 模式 ' + ({ observe: '只观察', manual: '手动应用', auto: '自动（style）' }[evoStatus.mode] || '只观察'))
            + ' · 待审 ' + evoItems.length + ' 条'
            + (keptCount ? ' · 已留下 ' + keptCount + ' 条' : '')
            + (scope === 'owner' && lastRunLabel ? ' · 上次 ' + lastRunLabel : '')
            + (scope === 'owner' && evoStatus.lastResult && evoStatus.lastResult.reason
              ? ' · 最近跳过：' + (skipLabels[evoStatus.lastResult.reason] || evoStatus.lastResult.reason)
              : '')),
          h('div', { key: 'tg', style: { marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' } }, [
            scope === 'owner'
              ? h('button', {
                key: 'b', style: evoStatus.enabled ? styles.button : styles.primary,
                onClick: props.onToggleEvolution,
              }, evoStatus.enabled ? '关闭定时观察' : '开启定时观察')
              : h('button', {
                key: 'ca', style: evoStatus.contactAuto ? styles.button : styles.primary,
                onClick: props.onToggleContactAuto,
              }, evoStatus.contactAuto ? '关闭子助手自动演化' : '开启子助手自动演化'),
            keptCount
              ? h('button', { key: 'a', style: styles.primary, onClick: props.onApplyEvolution }, '应用已留下的（' + keptCount + '）')
              : null,
          ]),
          props.evolutionNote
            ? h('div', { key: 'note', style: Object.assign({}, styles.meta, { marginTop: 8 }) }, props.evolutionNote)
            : null,
          evoItems.length === 0
            ? h('div', { key: 'e', style: Object.assign({}, styles.meta, { marginTop: 10 }) },
              scope === 'contact'
                ? '没有联系人待审提案。点上面的按钮，从联系人最近的对话里提炼。'
                : '没有待审提案。它只从你明确说过的话里提炼，不会自己编。')
            : h('div', { key: 'list', style: { marginTop: 10 } }, evoItems.map(function (item) {
              const quote = item.evidence && item.evidence[0] ? item.evidence[0].quote : ''
              return h('div', { key: item.id, style: Object.assign({}, styles.card, { marginTop: 8 }) }, [
                h('div', { key: 'h', style: styles.rowHead }, [
                  h(Badge, { key: 's' }, item.tag || sectionLabels[item.section] || item.section),
                  scope === 'contact' && item.principal
                    ? h('span', { key: 'p', style: styles.meta }, item.principal)
                    : null,
                  h('span', { key: 'c', style: styles.meta }, '把握 ' + Math.round((item.confidence || 0) * 100) + '%'),
                ]),
                h('div', { key: 't', style: Object.assign({}, styles.text, { marginTop: 6 }) }, '+ ' + item.text),
                quote ? h('div', { key: 'q', style: Object.assign({}, styles.meta, { marginTop: 6 }) }, '证据：「' + quote + '」') : null,
                item.reason ? h('div', { key: 'r', style: styles.meta }, '依据：' + item.reason) : null,
                h('div', { key: 'acts', style: { marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' } }, [
                  h('button', { key: 'k', style: styles.primary, onClick: function () { props.onDecideEvolution(item.id, 'keep') } }, '留下'),
                  h('button', { key: 'e', style: styles.button, onClick: function () { props.onEditEvolution(item.id, item.text) } }, '编辑'),
                  h('button', { key: 'd', style: styles.button, onClick: function () { props.onDecideEvolution(item.id, 'drop') } }, '忽略'),
                ]),
              ])
            })),
          h('div', { key: 'hint', style: Object.assign({}, styles.meta, { marginTop: 10 }) },
              scope === 'contact'
                ? '应用后写进该联系人的角色档案：不影响主人当前人格。自动演化走三次成规，边界/身份类只能由你手写。'
                : '留下只是排队；点「应用」才会写进人格并生成新版本，可在这里回滚。手改底稿后有保持期，auto 不会覆盖。'),
        ]),
        scope === 'contact' && selectedContact && selectedPersona
          ? h(PersonaTimeline, {
            key: 'timeline',
            personaId: selectedPersona.id,
            principal: selectedPrincipal,
            contactName: selectedContact.name || selectedContact.wxid || selectedContact.sessionId,
            onRollback: props.onRollback,
          })
          : null,
        h('div', { key: 'edit', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, editing ? '编辑人格' : '新建人格'),
          h('div', { key: 'name', style: styles.field }, [
            h('span', { key: 'l', style: styles.fieldLabel }, '名字'),
            h('input', {
              key: 'i', style: styles.input, value: draft.name, placeholder: '如：技术搭档',
              onChange: function (e) { props.onDraft({ name: e.target.value }) },
            }),
          ]),
          h('textarea', {
            key: 'text', style: Object.assign({}, styles.input, { width: '100%', minHeight: 120, marginTop: 4 }),
            value: draft.text, placeholder: '你是一个……（逐字注入，别写时间戳）',
            onChange: function (e) { props.onDraft({ text: e.target.value }) },
          }),
          h('div', { key: 'acts', style: { marginTop: 8, display: 'flex', gap: 8 } }, [
            h('button', { key: 's', style: styles.primary, onClick: props.onSave }, editing ? '保存' : '新建并启用'),
            editing ? h('button', { key: 'a', style: styles.button, onClick: function () { props.onActivate(draft.id) } }, '设为当前') : null,
            editing ? h('button', {
              key: 'd', style: styles.danger,
              onClick: function () { if (window.confirm('删除人格「' + draft.name + '」？')) props.onDelete(draft.id) },
            }, '删除') : null,
          ]),
        ]),
      ])
    }

    function NumberField(props) {
      // 输入期间只改草稿，失焦/回车才提交；否则每敲一键 settings.set + 服务端 clamp
      // 会把「8000」在输入第一个 8 时就改写成 200。
      const [draft, setDraft] = useState(props.value == null ? '' : String(props.value))
      const [focused, setFocused] = useState(false)
      useEffect(function () {
        if (!focused) setDraft(props.value == null ? '' : String(props.value))
      }, [props.value, focused])
      function commit() {
        const text = String(draft).trim()
        if (!text) {
          setDraft(props.value == null ? '' : String(props.value))
          return
        }
        const next = Number(text)
        if (!Number.isFinite(next)) {
          setDraft(props.value == null ? '' : String(props.value))
          return
        }
        if (next !== Number(props.value)) props.onChange(next)
      }
      return h('div', { style: styles.field }, [
        h('span', { key: 'l', style: styles.fieldLabel }, props.label),
        h('input', {
          key: 'i', type: 'number', step: props.step == null ? 1 : props.step,
          style: Object.assign({}, styles.input, { minWidth: 100 }),
          value: draft,
          onFocus: function () { setFocused(true) },
          onChange: function (e) { setDraft(e.target.value) },
          onBlur: function () { setFocused(false); commit() },
          onKeyDown: function (e) {
            if (e.key === 'Enter') { e.preventDefault(); commit() }
            if (e.key === 'Escape') setDraft(props.value == null ? '' : String(props.value))
          },
        }),
      ])
    }

    function Toggle(props) {
      return h('div', { style: styles.field }, [
        h('span', { key: 'l', style: styles.fieldLabel }, props.label),
        h('button', {
          key: 'b', style: props.value ? styles.primary : styles.button,
          onClick: function () { props.onChange(!props.value) },
        }, props.value ? '已开启' : '已关闭'),
      ])
    }

    function TextField(props) {
      return h('div', { style: styles.field }, [
        h('span', { key: 'l', style: styles.fieldLabel }, props.label),
        h('input', {
          key: 'i', style: Object.assign({}, styles.input, { minWidth: 260 }),
          value: props.value, placeholder: props.placeholder,
          onChange: function (e) { props.onChange(e.target.value) },
        }),
      ])
    }

    /** 加密状态只展示口令来源，绝不回显口令本身。 */
    function backupEncryptionLabel(enabled, source) {
      if (!enabled) return '明文备份'
      if (source === 'env') return '已加密（环境变量口令）'
      return '已加密（本机 backup-key；跨机备份请设置环境变量）'
    }

    /** 情绪历史：按需读取 mood.history，不占首屏。 */
    function MoodHistory() {
      const [open, setOpen] = useState(false)
      const [rows, setRows] = useState([])
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState('')
      async function toggle() {
        if (open) { setOpen(false); return }
        setOpen(true)
        setLoading(true)
        setError('')
        try {
          const res = await call('mood.history', { principal: 'owner', limit: 80 })
          setRows(res.items || [])
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setLoading(false)
        }
      }
      return h('div', { key: 'mood-history', style: { marginTop: 8 } }, [
        h('button', { key: 'b', style: styles.button, onClick: toggle }, open ? '收起情绪历史' : '情绪历史'),
        open
          ? h('div', { key: 'body', style: { marginTop: 6 } }, [
            loading ? h('div', { key: 'l', style: styles.meta }, '读取中…') : null,
            error ? h('div', { key: 'e', style: styles.error }, error) : null,
            !loading && !error && rows.length === 0
              ? h('div', { key: 'n', style: styles.meta }, '还没有采样；手动事件或弱信号会记在这里。')
              : null,
            rows.slice().reverse().map(function (row, index) {
              return h('div', { key: String(row.t) + '-' + index, style: Object.assign({}, styles.meta, { padding: '2px 0' }) },
                when(row.t) + ' · v=' + Number(row.v).toFixed(2) + ' a=' + Number(row.a).toFixed(2) +
                (row.d == null ? '' : ' d=' + Number(row.d).toFixed(2)))
            }),
          ])
          : null,
      ])
    }

    /** 统一观测卡：把手头分散的 health / usage / backup / bridge / storage 指标收在一处。 */
    function RuntimeMetricsCard(props) {
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const load = useCallback(async function () {
        setLoading(true)
        setError('')
        const safe = function (action, payload) {
          return call(action, payload).catch(function (err) {
            return { __error: String(err.message || err) }
          })
        }
        const [health, usage, backups, wechat, contacts, storage] = await Promise.all([
          safe('health'),
          safe('usage.summary'),
          safe('backup.list', { limit: 3 }),
          safe('wechat.state'),
          safe('contacts.list'),
          safe('storage.status'),
        ])
        const errors = [health, usage, backups, wechat, contacts, storage]
          .filter(function (item) { return item && item.__error })
          .map(function (item) { return item.__error })
        setData({
          health: health && !health.__error ? health.health : null,
          usage: usage && !usage.__error ? usage.summary : null,
          backups: backups && !backups.__error ? backups : null,
          wechat: wechat && !wechat.__error ? wechat : null,
          contacts: contacts && !contacts.__error ? (contacts.items || []) : [],
          storage: storage && !storage.__error ? storage.storage : null,
          errors: errors,
        })
        if (errors.length) setError(errors[0])
        setLoading(false)
      }, [])
      useEffect(function () { load() }, [load])

      const doctor = props.doctor || {}
      const health = data && data.health
      const usage = data && data.usage
      const backups = data && data.backups
      const wechat = data && data.wechat
      const contacts = (data && data.contacts) || []
      const storage = data && data.storage
      const segmentTotal = contacts.reduce(function (sum, item) { return sum + (Number(item.segmentCount) || 1) }, 0)
      const segmented = contacts.filter(function (item) { return (Number(item.segmentCount) || 1) > 1 }).length
      const latestBackup = backups && backups.items && backups.items[0] ? backups.items[0] : null
      const bridge = (wechat && wechat.bridge) || {}
      const contextRatio = doctor.contextPressure && doctor.contextPressure.ratio
      const coverage = health && health.recall && health.recall.coverage7d
        ? Math.round(Number(health.recall.coverage7d.ratio) * 100)
        : null
      const rows = [
        {
          key: 'search',
          label: '检索',
          value: health
            ? ('7 日覆盖 ' + (coverage == null ? '—' : coverage + '%') +
              ' · 重复 ' + ((health.duplicates && health.duplicates.count) || 0) +
              ' · 近似 ' + ((health.nearDuplicates && health.nearDuplicates.count) || 0))
            : (loading ? '读取中…' : '未运行体检'),
          dot: health && (health.duplicates && health.duplicates.count) ? 'is-warn' : '',
        },
        {
          key: 'inject',
          label: '注入',
          value: (doctor.inject ? doctor.inject.recentCount + ' 条 / ' + doctor.inject.maxChars + ' 字' : '—') +
            (doctor.inject && doctor.inject.indexEnabled ? ' · 索引开' : ' · 索引关') +
            (contextRatio == null ? '' : ' · 上下文 ' + Math.round(contextRatio * 100) + '%'),
          dot: contextRatio >= 0.7 ? 'is-warn' : '',
        },
        {
          key: 'segments',
          label: '分段',
          value: contacts.length + ' 个主体 · ' + segmentTotal + ' 段' + (segmented ? ' · ' + segmented + ' 个多段' : ''),
          dot: '',
        },
        {
          key: 'backup',
          label: '备份',
          value: latestBackup
            ? (fmtDay(latestBackup.createdAt) + ' · 共 ' + ((backups && backups.items && backups.items.length) || 0) + ' 份' +
              (backups.encryption && backups.encryption.enabled ? ' · 加密' : ''))
            : (loading ? '读取中…' : '还没有备份'),
          dot: latestBackup && Date.now() - Number(latestBackup.createdAt) > 48 * 3600000 ? 'is-warn' : '',
        },
        {
          key: 'storage',
          label: '存储',
          value: storage
            ? (storageLayoutLabel(storage.layout) + ' · ' +
              ((storage.broken && storage.broken.count) || 0) + ' 个坏文件')
            : (loading ? '读取中…' : '未知'),
          dot: storage && storage.broken && storage.broken.count ? 'is-danger' : '',
        },
        {
          key: 'db',
          label: '数据',
          value: (doctor.memories != null ? doctor.memories + ' 条记忆' : '—') +
            (doctor.candidates != null ? ' · 候选 ' + doctor.candidates : ''),
          dot: '',
        },
      ]
      return h('div', { key: 'metrics', className: 'mem-panel', style: { marginBottom: 12 } }, [
        h('div', { key: 'h', className: 'mem-panel-head', style: { marginBottom: 8 } }, [
          h('div', { key: 't', className: 'mem-panel-title' }, '运行指标'),
          h('span', { key: 's', className: 'mem-panel-sub' }, '检索 / 注入 / 分段 / 备份 / 存储'),
          h('span', { key: 'sp', className: 'mem-spacer' }),
          h('button', { key: 'r', className: 'mem-btn mem-btn-sm', onClick: load, disabled: loading },
            loading ? '读取中…' : '刷新'),
        ]),
        error
          ? h('div', { key: 'e', className: 'mem-panel-sub', style: { marginBottom: 6 } }, '部分指标读取失败：' + error)
          : null,
        h('div', { key: 'grid', className: 'mem-system-grid' }, rows.map(function (row) {
          return h('div', { key: row.key, className: 'mem-system-item' }, [
            h('span', { key: 'd', className: 'mem-dot ' + (row.dot || '') }),
            h('span', { key: 'l', className: 'mem-system-label' }, row.label),
            h('span', { key: 'v', className: 'mem-system-value', title: row.value }, row.value),
          ])
        })),
      ])
    }

    function SettingsTab(props) {
      const [aliasDraft, setAliasDraft] = useState(null)
      const [auditFilter, setAuditFilter] = useState('all')
      const [usageInfo, setUsageInfo] = useState(null)
      const [usageBusy, setUsageBusy] = useState(false)
      const [usageNote, setUsageNote] = useState('')
      const [backupInfo, setBackupInfo] = useState(null)
      const [backupStateInfo, setBackupStateInfo] = useState(null)
      const [backupBusy, setBackupBusy] = useState('')
      const [backupNote, setBackupNote] = useState('')
      const [openDirNote, setOpenDirNote] = useState('')
      const [legacyInfo, setLegacyInfo] = useState(null)
      const [legacyBusy, setLegacyBusy] = useState(false)
      const [legacyNote, setLegacyNote] = useState('')
      function loadBackups() {
        return call('backup.list').then(function (data) {
          setBackupInfo(data)
        }).catch(function () {
          setBackupInfo(null)
        })
      }
      function loadBackupState() {
        return call('backup.state').then(function (data) {
          setBackupStateInfo(data)
        }).catch(function () {
          setBackupStateInfo(null)
        })
      }
      useEffect(function () { void loadBackups(); void loadBackupState() }, [])
      async function setEncryption(value) {
        setBackupNote('')
        try {
          const applied = props.onBackupSetting
            ? await props.onBackupSetting({ encrypt: value })
            : (await props.patch({ backup: { encrypt: value } }), true)
          if (!applied) { setBackupNote('切换加密失败：设置未保存'); return }
          await loadBackups()
          setBackupNote(value
            ? '已开启加密：新备份与 JSON 导出会加密，旧明文备份保持原样。'
            : '已关闭加密：新备份与 JSON 导出恢复明文。')
        } catch (err) {
          setBackupNote('切换加密失败：' + String(err.message || err))
        }
      }
      async function runBackup() {
        setBackupBusy('create')
        setBackupNote('')
        try {
          const data = await call('backup.create', { reason: 'manual' })
          setBackupInfo(data)
          setBackupNote('已创建备份：' + (data.item && data.item.id ? data.item.id : ''))
        } catch (err) {
          setBackupNote('备份失败：' + String(err.message || err))
        } finally {
          setBackupBusy('')
        }
      }
      async function runDrill() {
        setBackupBusy('drill')
        setBackupNote('')
        try {
          const data = await call('backup.drill')
          setBackupInfo(data)
          await loadBackupState()
          const result = data.result || {}
          setBackupNote(result.ok
            ? '恢复演练通过：记忆 ' + (result.actual && result.actual.count) + ' 条，指纹一致'
            : '恢复演练失败：' + (result.reason || '未知原因'))
        } catch (err) {
          setBackupNote('恢复演练失败：' + String(err.message || err))
        } finally {
          setBackupBusy('')
        }
      }
      async function runOffsite() {
        setBackupBusy('offsite')
        setBackupNote('')
        try {
          const data = await call('backup.offsite', {})
          const result = data.result || {}
          await loadBackupState()
          setBackupNote(result.ok
            ? '已复制到异盘：' + result.target + '（' + result.files + ' 个文件）'
            : '异盘备份失败：' + (result.reason || '未知原因'))
        } catch (err) {
          setBackupNote('异盘备份失败：' + String(err.message || err))
        } finally {
          setBackupBusy('')
        }
      }
      async function openDataDir() {
        setOpenDirNote('')
        try {
          const data = await call('storage.open')
          setOpenDirNote('已请求打开 ' + ((data && data.path) || '数据目录'))
        } catch (err) {
          setOpenDirNote('打开失败：' + String(err.message || err))
        }
      }
      function loadLegacy() {
        call('storage.legacy.plan').then(function (data) {
          setLegacyInfo(data.plan || null)
        }).catch(function () {
          setLegacyInfo(null)
        })
      }
      useEffect(function () { loadLegacy() }, [])
      async function runLegacyCleanup() {
        if (!legacyInfo) return
        if (!legacyInfo.deleteCount) { setLegacyNote('没有超过保留期的旧归档。'); return }
        const mb = (legacyInfo.deleteBytes / 1024 / 1024).toFixed(2)
        if (!window.confirm('删除 ' + legacyInfo.deleteCount + ' 个旧归档（' + mb + ' MB）？同一文件的最新与最老各一份会保留。')) return
        setLegacyBusy(true)
        setLegacyNote('')
        try {
          const data = await call('storage.legacy.clean')
          const result = data.result || {}
          setLegacyNote('已删除 ' + (result.deleted || 0) + ' 个，失败 ' + (result.failed || 0) + ' 个。')
          loadLegacy()
        } catch (err) {
          setLegacyNote('清理失败：' + String(err.message || err))
        } finally {
          setLegacyBusy(false)
        }
      }
      function loadUsage() {
        call('usage.summary').then(function (data) {
          setUsageInfo(data)
        }).catch(function () {
          setUsageInfo(null)
        })
      }
      useEffect(function () { loadUsage() }, [])
      async function runUsageBackfill() {
        setUsageBusy(true)
        setUsageNote('')
        try {
          const result = await call('usage.backfill', { force: true })
          const added = result && result.result ? result.result.added : 0
          const duplicates = result && result.result ? result.result.duplicates : 0
          setUsageNote('回填完成：新增 ' + added + ' 条，跳过重复 ' + duplicates + ' 条')
          loadUsage()
        } catch (err) {
          setUsageNote('回填失败：' + String(err.message || err))
        } finally {
          setUsageBusy(false)
        }
      }
      const s = props.settings
      if (!s) return h('div', { style: styles.empty }, '加载中…')
      const orphans = props.doctor.orphaned || []
      const importInfo = props.importInfo
      const contextConfig = s.context || { enabled: true, warnAt: 0.6, handoffAt: 0.7 }
      const snapshotConfig = s.snapshot || { enabled: true }
      const gradingConfig = s.grading || { enabled: true, strictness: 'standard', handoffHalfLifeDays: 14 }
      const wechatContext = (s.wechat && s.wechat.context) || { contactRecentCount: 3, contactMaxChars: 800 }
      const wechatDiary = (s.wechat && s.wechat.diary) || { enabled: true, generateAt: '23:30', model: '' }
      const wechatStyle = (s.wechat && s.wechat.style) || { enabled: true }
      const wechatGroupMemory = (s.wechat && s.wechat.groupMemory) || { minNewMessages: 5, idleMinutes: 30, maxPerBatch: 3 }
      const personaEvolution = (s.persona && s.persona.evolution) || { enabled: false, mode: 'observe', minConfidence: 0.6, dailyLimit: 1, holdHours: 72 }
      const archiveConfig = s.archive || { maxBytes: 2 * 1024 * 1024 * 1024, maxFiles: 50000 }
      const wechatSummary = (s.wechat && s.wechat.summary) || {
        enabled: true, intervalMinutes: 10, minNewMessages: 12, minIntervalMinutes: 90, minMessages: 4, maxChars: 600, model: '', fallback: true,
      }
      const wechatGroup = (s.wechat && s.wechat.groupState) || { enabled: true, intervalMinutes: 10 }
      const moodAppraise = (s.mood && s.mood.appraise) || { model: '', minConfidence: 0.45, minIntervalSeconds: 3, maxChars: 800 }
      // P2-17：这些后台参数原先只能改配置文件，补到设置页。
      const personaConfig = s.persona || { enabled: true, injectMaxChars: 1200 }
      const todoBrief = (s.jiri && s.jiri.todoBrief) || { enabled: true, days: 7, maxChars: 600 }
      const moodCaps = (s.mood && s.mood.perceptionCaps) || { perMessage: 0.06, perHour: 0.15 }
      const health = props.health
      const healthExpanded = Boolean(props.healthExpanded)
      const healthSlice = healthExpanded ? 20 : 3
      const audit = props.audit || []
      const auditLabels = {
        'memory.search.contacts': '跨会话检索联系人记忆',
        'memory.read.contact': '读取联系人记忆',
        'memory.share': '共享范围变更',
        'memory.auto.room': '群记忆自动保存',
        'persona.apply.contact': '应用联系人的人格规则',
        'persona.auto.apply': '子助手自动演化写入',
        'persona.trait.retire': '删除人格标签',
        'persona.trait.restore': '恢复人格标签',
        'persona.trait.pin': '钉住人格标签',
        'persona.trait.update': '编辑人格标签',
        'contacts.purge': '清空并移除联系人',
      }
      return h('div', null, [
        h('div', { key: 'audit', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '审计（最近 20 条）'),
            h('select', {
              key: 'f', style: styles.select, value: auditFilter,
              onChange: function (e) { setAuditFilter(e.target.value) },
            }, [
              h('option', { key: 'all', value: 'all' }, '全部'),
              h('option', { key: 'memory', value: 'memory' }, '记忆'),
              h('option', { key: 'persona', value: 'persona' }, '人格'),
              h('option', { key: 'contacts', value: 'contacts' }, '联系人'),
            ]),
          ]),
          audit.filter(function (entry) {
            return auditFilter === 'all' || String(entry.action || '').startsWith(auditFilter)
          }).length
            ? h('div', { key: 'list', style: { marginTop: 8 } }, audit
              .filter(function (entry) {
                return auditFilter === 'all' || String(entry.action || '').startsWith(auditFilter)
              })
              .map(function (entry, index) {
                return h('div', { key: String(entry.at) + '-' + index, style: { marginTop: 4 } }, [
                  h('span', { key: 't', style: styles.meta }, when(entry.at) + ' · '),
                  h('span', { key: 'a', style: styles.text }, auditLabels[entry.action] || entry.action || '—'),
                  entry.target ? h('span', { key: 'g', style: styles.meta }, ' · ' + entry.target) : null,
                ])
              }))
            : h('div', { key: 'e', style: styles.meta }, auditFilter === 'all'
              ? '没有审计记录。跨会话读联系人记忆、应用联系人人格、改共享范围会记在这里。'
              : '这一类还没有审计记录。'),
        ]),
        h(RuntimeMetricsCard, { key: 'runtime-metrics', doctor: props.doctor }),
        h('div', { key: 'inject', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '注入'),
          h('div', { key: 'scope', style: styles.field }, [
            h('span', { key: 'l', style: styles.fieldLabel }, '新记忆默认范围'),
            h('select', {
              key: 's', style: styles.select, value: s.defaultScope || 'global',
              onChange: function (e) { props.onDefaultScope(e.target.value) },
            }, [
              h('option', { key: 'g', value: 'global' }, '全局（所有会话 / 工作区）'),
              h('option', { key: 'w', value: 'workspace' }, '仅当前工作区'),
              h('option', { key: 's2', value: 'session' }, '仅当前会话'),
            ]),
          ]),
          h(Toggle, { key: 'en', label: '每轮注入记忆', value: s.inject.enabled, onChange: function (v) { props.patch({ inject: { enabled: v } }) } }),
          h(NumberField, { key: 'rc', label: '最近注入条数', value: s.inject.recentCount, onChange: function (v) { props.patch({ inject: { recentCount: v } }) } }),
          h(NumberField, { key: 'am', label: '未确认 auto 正文上限', value: s.inject.autoMax != null ? s.inject.autoMax : 2, onChange: function (v) { props.patch({ inject: { autoMax: v } }) } }),
          h(NumberField, { key: 'mc', label: '注入总字符上限', value: s.inject.maxChars, onChange: function (v) { props.patch({ inject: { maxChars: v } }) } }),
          h(Toggle, { key: 'ix', label: '渲染索引段', value: s.inject.indexEnabled, onChange: function (v) { props.patch({ inject: { indexEnabled: v } }) } }),
          h(NumberField, { key: 'ixm', label: '索引段字符上限', value: s.inject.indexMaxChars, onChange: function (v) { props.patch({ inject: { indexMaxChars: v } }) } }),
                  ]),
        h('div', { key: 'grading', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '检索分级'),
          h(Toggle, {
            key: 'en', label: 'memory_search 显示分级', value: gradingConfig.enabled,
            onChange: function (v) { props.patch({ grading: { enabled: v } }) },
          }),
          h('div', { key: 'strictness', style: styles.field }, [
            h('span', { key: 'l', style: styles.fieldLabel }, '严格度'),
            h('select', {
              key: 's', style: styles.select, value: gradingConfig.strictness,
              onChange: function (e) { props.patch({ grading: { strictness: e.target.value } }) },
            }, [
              h('option', { key: 'loose', value: 'loose' }, '宽松'),
              h('option', { key: 'standard', value: 'standard' }, '标准'),
              h('option', { key: 'strict', value: 'strict' }, '严格'),
            ]),
          ]),
          h(NumberField, {
            key: 'half', label: '交接 half-life（天）', value: gradingConfig.handoffHalfLifeDays,
            onChange: function (v) { props.patch({ grading: { handoffHalfLifeDays: v } }) },
          }),
          h('div', { key: 'hint', style: styles.meta }, '影响 memory_search 的置信度与可引用门槛；关闭后仍能检索，只是不再附等级/置信度。'),
        ]),
        h('div', { key: 'aliases', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '别名表'),
          h('textarea', {
            key: 'g',
            style: Object.assign({}, styles.input, {
              width: '100%', minHeight: 72, resize: 'vertical', fontFamily: 'monospace',
            }),
            value: aliasDraft === null
              ? (s.aliases?.groups || []).map(function (group) { return group.join(', ') }).join('\n')
              : aliasDraft,
            onChange: function (e) { setAliasDraft(e.target.value) },
            onBlur: function (e) {
              const groups = e.target.value.split('\n').map(function (line) {
                return line.split(/[,，、]/).map(function (term) { return term.trim() }).filter(Boolean)
              }).filter(function (group) { return group.length >= 2 })
              setAliasDraft(null)
              props.patch({ aliases: { groups: groups } })
            },
          }),
          h('div', { key: 'hint', style: styles.meta }, '每行一组，组内用逗号分隔；至少两个词。例如：dsh-memory, 记忆插件, 记忆系统。'),
        ]),
        h('div', { key: 'context', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '上下文占用提醒'),
          h(Toggle, {
            key: 'en', label: '按上下文占用提醒交接', value: contextConfig.enabled,
            onChange: function (v) { props.patch({ context: { enabled: v } }) },
          }),
          h(NumberField, {
            key: 'warn', label: '提醒阈值（0–1）', step: 0.05, value: contextConfig.warnAt,
            onChange: function (v) { props.patch({ context: { warnAt: v } }) },
          }),
          h(NumberField, {
            key: 'handoff', label: '交接警戒阈值（0–1）', step: 0.05, value: contextConfig.handoffAt,
            onChange: function (v) { props.patch({ context: { handoffAt: v } }) },
          }),
          h('div', { key: 'hint', style: styles.meta }, '默认 60% 提醒交接、70% 强烈建议；按模型上下文窗口计算，数值来自宿主 token meter。'),
        ]),
        h('div', { key: 'cons', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '巩固（把情景记忆提炼成事实）'),
          h(Toggle, { key: 'en', label: '自动巩固', value: s.consolidate.enabled, onChange: function (v) { props.patch({ consolidate: { enabled: v } }) } }),
          h(Toggle, { key: 'aw', label: '高置信直接写入记忆库', value: s.consolidate.autoWrite, onChange: function (v) { props.patch({ consolidate: { autoWrite: v } }) } }),
          h(NumberField, { key: 'at', label: '直写置信度阈值（0–1）', step: 0.05, value: s.consolidate.autoWriteThreshold, onChange: function (v) { props.patch({ consolidate: { autoWriteThreshold: v } }) } }),
          h(NumberField, { key: 'ad', label: '自动直写每日上限', value: s.consolidate.autoWritePerDay != null ? s.consolidate.autoWritePerDay : 10, onChange: function (v) { props.patch({ consolidate: { autoWritePerDay: v } }) } }),
          h(NumberField, { key: 'pd', label: '观察期（天，注入标待确认）', value: s.consolidate.probationDays != null ? s.consolidate.probationDays : 14, onChange: function (v) { props.patch({ consolidate: { probationDays: v } }) } }),
          h(TextField, { key: 'pv', label: '巩固模型 provider', value: s.consolidate.provider, placeholder: '如 deepseek-account', onChange: function (v) { props.patch({ consolidate: { provider: v } }) } }),
          h(TextField, { key: 'md', label: '巩固模型 model', value: s.consolidate.model, placeholder: '如 deepseek-flash', onChange: function (v) { props.patch({ consolidate: { model: v } }) } }),
          h(NumberField, { key: 'mc', label: '每次候选上限', value: s.consolidate.maxCandidates, onChange: function (v) { props.patch({ consolidate: { maxCandidates: v } }) } }),
          h(NumberField, { key: 'ttl', label: '候选过期（天）', value: s.consolidate.ttlDays, onChange: function (v) { props.patch({ consolidate: { ttlDays: v } }) } }),
          h('div', { key: 'hint', style: styles.meta }, 'provider / model 从宿主已注册的模型里挑（例如本机默认的 deepseek-account / deepseek-flash）。'),
        ]),
        h('div', { key: 'snapshot', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '压缩快照'),
          h(Toggle, {
            key: 'en', label: '压缩时存一条会话范围快照', value: snapshotConfig.enabled,
            onChange: function (v) { props.patch({ snapshot: { enabled: v } }) },
          }),
          h('div', { key: 'hint', style: styles.meta }, '监听 compaction/summary；快照不参与每轮注入，可用 memory_search 找回。'),
        ]),
        h('div', { key: 'export', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '导出与备份'),
          h('div', { key: 'b', style: { display: 'flex', gap: 8, marginTop: 8 } }, [
            h('button', { key: 'md', style: styles.primary, onClick: function () { props.onExport('markdown') } }, '导出 Markdown'),
            h('button', { key: 'json', style: styles.button, onClick: function () { props.onExport('json') } }, '导出 JSON'),
          ]),
          props.exportPath ? h('div', { key: 'p', style: Object.assign({}, styles.meta, { marginTop: 8 }) }, '已导出：' + props.exportPath) : null,
          h('div', { key: 'hint', style: styles.meta }, '每月第一次加载也会自动落一份 Markdown 快照到 exports/ 目录。'),
        ]),
        h('div', { key: 'import', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '导入与恢复'),
          h('div', { key: 'row', style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 } }, [
            h('label', { key: 'pick', style: Object.assign({}, styles.primary, { display: 'inline-block' }) }, [
              '选择 JSON 文件',
              h('input', {
                key: 'file', type: 'file', accept: '.json,application/json',
                style: { display: 'none' },
                onChange: function (e) {
                  const file = e.target.files && e.target.files[0]
                  e.target.value = ''
                  if (file) props.onImport(file)
                },
              }),
            ]),
            h('span', { key: 'hint', style: styles.meta }, '只接受 dsh-memory-export；按 id 去重，已存在的跳过。'),
          ]),
          importInfo
            ? h('div', { key: 'result', style: Object.assign({}, styles.meta, { marginTop: 8 }) },
              '上次导入：新增 ' + importInfo.imported + ' 条，跳过 ' + importInfo.skipped + ' 条（id 已存在或条目无效）')
            : null,
        ]),
        h('div', { key: 'backup', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '备份与恢复演练'),
            h('span', { key: 's', style: styles.meta }, '每日滚动 · 只读演练'),
          ]),
          (function () {
            const items = (backupInfo && backupInfo.items) || []
            const latest = items[0]
            return h('div', { key: 'body' }, [
              h('div', { key: 'latest', style: styles.meta },
                latest
                  ? '最近备份：' + when(latest.createdAt) + ' · 记忆 ' + ((latest.counts && latest.counts.memories) || 0) + ' 条 · 候选 ' + ((latest.counts && latest.counts.candidates) || 0) + ' 条 · ' + latest.files + ' 个文件'
                    + (latest.encrypted ? ' · 加密' : ' · 明文')
                  : '还没有备份；启动时若最近一份超过 24 小时会自动补一份。'),
              h('div', { key: 'hint', style: styles.meta },
                '备份包含记忆、候选、设置、人格、联系人、日记、情绪、主动、用量、记日与审计；恢复演练只复制到临时目录用真实 store 打开比对，绝不覆盖线上库。'),
              h('div', { key: 'enc', style: Object.assign({}, styles.meta, { marginTop: 8 }) },
                '加密状态：' + backupEncryptionLabel(s.backup?.encrypt === true, backupInfo?.encryption?.source)),
              h(Toggle, {
                key: 'encToggle', label: '备份/JSON 导出加密', value: s.backup?.encrypt === true,
                onChange: function (v) { setEncryption(v) },
              }),
              h('div', { key: 'encHint', style: styles.meta },
                '开启后新备份写 payload.dmenc、JSON 导出写 .json.enc；旧明文备份不会自动加密，关掉后新备份恢复明文。恢复加密备份需要同一口令或本机 backup-key。'),
              h('div', { key: 'threat', style: Object.assign({}, styles.meta, { marginTop: 6 }) },
                '威胁模型：同盘 backup-key 只防「误传备份目录」，不防整盘拷贝/失窃；要防这些请用环境变量口令 + 异盘备份。Markdown 快照始终明文。'),
              (function () {
                const state = (backupStateInfo && backupStateInfo.state) || null
                return h('div', { key: 'drillState', style: Object.assign({}, styles.meta, { marginTop: 6 }) },
                  '恢复演练：' + (state && state.lastDrillAt
                    ? (state.lastDrillOk ? '上次通过' : '上次失败（' + (state.lastDrillReason || '未知') + '）') + ' · ' + when(state.lastDrillAt)
                    : '还没演练过') +
                  (state && state.lastOffsiteAt
                    ? ' · 异盘：' + (state.lastOffsiteOk ? '成功' : '失败') + ' ' + when(state.lastOffsiteAt)
                    : ' · 异盘：未配置'))
              })(),
              h('div', { key: 'offsite', style: { display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8, alignItems: 'flex-end' } }, [
                h(TextField, {
                  key: 'path', label: '异盘备份目录（另一块盘/网络位置）',
                  value: s.backup?.offsitePath || '',
                  placeholder: '如 E:\\DSHBackups 或 \\\\nas\\backup',
                  onChange: function (v) { props.patch({ backup: { offsitePath: v } }) },
                }),
                h(Toggle, {
                  key: 'weekly', label: '每周自动恢复演练',
                  value: s.backup?.drillWeekly !== false,
                  onChange: function (v) { props.patch({ backup: { drillWeekly: v } }) },
                }),
              ]),
              h('div', { key: 'list', style: { marginTop: 6, display: 'grid', gap: 2 } }, items.slice(0, 3).map(function (row) {
                return h('div', { key: row.id, style: { fontSize: 12 } },
                  (row.reason || 'backup') + ' · ' + when(row.createdAt) + ' · ' + ((row.counts && row.counts.memories) || 0) + ' 条记忆')
              })),
            ])
          })(),
          h('div', { key: 'act', style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' } }, [
            h('button', { key: 'b', style: styles.button, disabled: Boolean(backupBusy), onClick: runBackup }, backupBusy === 'create' ? '备份中…' : '立即备份'),
            h('button', { key: 'd', style: styles.button, disabled: Boolean(backupBusy), onClick: runDrill }, backupBusy === 'drill' ? '演练中…' : '恢复演练'),
            h('button', {
              key: 'o', style: styles.button, disabled: Boolean(backupBusy) || !(s.backup?.offsitePath || '').trim(),
              onClick: runOffsite,
            }, backupBusy === 'offsite' ? '复制中…' : '复制到异盘'),
            h('span', { key: 'n', style: styles.meta }, backupNote),
          ]),
        ]),
        h('div', { key: 'doctor', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '状态'),
          h('div', { key: 'p', style: styles.meta }, '存储：' + props.doctor.adapter + ' · ' + props.doctor.path),
          h('div', { key: 'layout', style: styles.meta },
            '布局：' + storageLayoutLabel(props.doctor.storage && props.doctor.storage.layout)
            + (props.doctor.storage && props.doctor.storage.status && props.doctor.storage.status.physicalCount != null
              ? ' · 物理 ' + props.doctor.storage.status.physicalCount + ' 条 / ' + (props.doctor.storage.status.files || []).length + ' 个文件'
              : '')),
          props.doctor.storage && props.doctor.storage.broken && props.doctor.storage.broken.count
            ? h('div', { key: 'broken', style: Object.assign({}, styles.meta, { color: DANGER }) },
              '发现 ' + props.doctor.storage.broken.count + ' 个损坏记忆文件（*.broken-*）：'
              + props.doctor.storage.broken.files.slice(0, 3).map(function (file) { return file.name }).join('、')
              + '。不要继续写新库；先「打开目录」备份，再用 node scripts/recover-broken.mjs --list 查看。')
            : null,
          props.doctor.storage && props.doctor.storage.personas
            ? h('div', { key: 'personas', style: styles.meta },
              '人格：' + (props.doctor.storage.personas.layout === 'physical'
                ? (props.doctor.storage.personas.subjects || 0) + ' 个主体 / ' + (props.doctor.storage.personas.files || []).length + ' 个文件'
                : '单文件 personas.json'))
            : null,
          props.doctor.assets
            ? h('div', {
              key: 'assets',
              style: Object.assign({}, styles.meta, props.doctor.assets.ok ? null : { color: DANGER }),
            }, '内置资产：' + (props.doctor.assets.ok
              ? '校验通过（' + props.doctor.assets.total + ' 个文件 / ' + Math.round((props.doctor.assets.bytes || 0) / 1024) + ' KB）'
              : '异常（缺失 ' + (props.doctor.assets.missing || 0) + '、hash 不符 ' + (props.doctor.assets.mismatched || 0)
                + '、多出 ' + (props.doctor.assets.unexpected || 0) + '）' + (props.doctor.assets.detail || '')))
            : null,
          props.doctor.storage && (props.doctor.storage.root || props.doctor.path)
            ? h('div', { key: 'root', style: Object.assign({}, styles.meta, { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }) }, [
              '数据目录：' + (props.doctor.storage.root || props.doctor.path),
              h('button', { key: 'open', style: styles.button, onClick: openDataDir }, '打开目录'),
              openDirNote ? h('span', { key: 'note' }, openDirNote) : null,
            ])
            : null,
          (function () {
            const memFiles = (props.doctor.storage && props.doctor.storage.status && props.doctor.storage.status.files) || []
            const personaFiles = (props.doctor.storage && props.doctor.storage.personas && props.doctor.storage.personas.files) || []
            const stateFiles = (props.doctor.storage && props.doctor.storage.personas && props.doctor.storage.personas.states) || []
            if (!memFiles.length && !personaFiles.length) return null
            const rows = memFiles.map(function (file, index) {
              return h('li', { key: 'm' + index }, typeof file === 'string' ? file : file.path)
            }).concat(personaFiles.map(function (file, index) {
              return h('li', { key: 'p' + index }, '角色 ' + file.path + '（' + file.items + ' 条）')
            })).concat(stateFiles.map(function (file, index) {
              return h('li', { key: 's' + index }, '状态 ' + file.path + '（' + file.traits + ' 个标签）')
            }))
            return h('details', { key: 'files', style: { marginTop: 4 } }, [
              h('summary', { key: 's', style: Object.assign({}, styles.meta, { cursor: 'pointer' }) },
                '文件清单（记忆 ' + memFiles.length + ' · 人格 ' + personaFiles.length + ' · 状态 ' + stateFiles.length + '）'),
              h('ul', { key: 'l', style: { margin: '6px 0 0 16px', padding: 0, fontSize: 12, lineHeight: 1.7 } }, rows),
            ])
          })(),
          h('div', { key: 'c', style: styles.meta }, '记忆 ' + props.doctor.memories + ' 条（置顶 ' + props.doctor.pinned + '）· 待审 ' + props.doctor.candidates + ' 条'),
          props.doctor.contextPressure
            ? h('div', {
              key: 'ctx',
              style: Object.assign({}, styles.meta, {
                color: props.doctor.contextPressure.level >= 2 ? DANGER : (props.doctor.contextPressure.level >= 1 ? '#a66a00' : MUTED),
              }),
            }, '上下文：' + shortPercent(props.doctor.contextPressure.ratio) +
              '（' + shortTokens(props.doctor.contextPressure.pressureTokens) + ' / ' + shortTokens(props.doctor.contextPressure.contextWindow) + '）' +
              (props.doctor.contextPressure.level >= 2 ? ' · 已进入交接警戒区' : (props.doctor.contextPressure.level >= 1 ? ' · 建议交接' : '')))
            : null,
          props.doctor.contextPressure
            ? h('div', {
              key: 'ctx-bar',
              title: shortPercent(props.doctor.contextPressure.ratio),
              style: {
                height: 6,
                marginTop: 6,
                borderRadius: 3,
                overflow: 'hidden',
                background: 'rgba(127,127,127,.18)',
              },
            }, h('div', {
              key: 'fill',
              style: {
                height: '100%',
                borderRadius: 3,
                width: Math.min(100, Math.round(props.doctor.contextPressure.ratio * 100)) + '%',
                background: props.doctor.contextPressure.level >= 2
                  ? DANGER
                  : (props.doctor.contextPressure.level >= 1 ? '#d99a2b' : ACCENT),
              },
            }))
            : null,
          orphans.length
            ? h('div', { key: 'orphans', style: { marginTop: 10, paddingTop: 10, borderTop: '1px solid ' + BORDER } }, [
              h('div', { key: 't', style: { color: DANGER, fontSize: 13, marginBottom: 6 } },
                orphans.length + ' 条会话范围记忆所属会话已不存在或无法读取，任何会话里都看不到：'),
              h('div', { key: 'list' }, orphans.slice(0, 20).map(function (item) {
                return h('div', { key: item.id, style: { display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0' } }, [
                  h('span', { key: 's', style: Object.assign({}, styles.meta, { flex: 1, minWidth: 0 }) },
                    item.summary + ' · ' + (item.sessionId ? item.sessionId.slice(0, 8) + '…' : '无会话 id')),
                  h('button', { key: 'b', style: styles.button, onClick: function () { props.onFixOrphan(item.id) } }, '设为全局'),
                ])
              })),
              h('button', {
                key: 'all', style: Object.assign({}, styles.primary, { marginTop: 8 }),
                onClick: function () { props.onFixOrphans() },
              }, '全部设为全局'),
            ])
            : null,
          props.doctor.orphanCheck === 'unavailable' && props.doctor.sessionScoped
            ? h('div', { key: 'orphan-hint', style: Object.assign({}, styles.meta, { marginTop: 8 }) }, '当前无法读取会话列表，暂不能检查会话范围记忆。')
            : null,
        ]),
        h('div', { key: 'legacy', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '旧文件（legacy / bak）'),
            h('button', { key: 'b', style: styles.button, disabled: legacyBusy, onClick: runLegacyCleanup }, legacyBusy ? '清理中…' : '清理旧归档'),
          ]),
          h('div', { key: 'm', style: styles.meta },
            legacyInfo
              ? (legacyInfo.total
                ? '共 ' + legacyInfo.total + ' 个；超过 ' + legacyInfo.keepDays + ' 天可删 ' + legacyInfo.deleteCount + ' 个（' + (legacyInfo.deleteBytes / 1024 / 1024).toFixed(2) + ' MB）；最新与最老各一份始终保留。'
                : '没有 legacy / bak 归档。')
              : '正在读取…'),
          legacyInfo && legacyInfo.rows.length
            ? h('div', { key: 'list', style: { marginTop: 6, display: 'grid', gap: 2 } }, legacyInfo.rows.slice(0, 8).map(function (row) {
              const actionLabel = row.action === 'delete' ? '将删除' : (row.action === 'keep-young' ? '未到期' : '保留')
              return h('div', { key: row.name, style: { fontSize: 12 } },
                row.name + ' · ' + row.ageDays.toFixed(1) + ' 天 · ' + actionLabel)
            }))
            : null,
          legacyNote ? h('div', { key: 'n', style: Object.assign({}, styles.meta, { marginTop: 6 }) }, legacyNote) : null,
        ]),
        h('div', { key: 'health', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '记忆体检'),
            h('button', {
              key: 'b', style: styles.button, disabled: props.healthLoading,
              onClick: function () { props.onHealth() },
            }, props.healthLoading ? '检查中…' : '开始体检'),
            health ? h('button', {
              key: 'toggle', style: styles.button,
              onClick: function () { props.onToggleHealth() },
            }, healthExpanded ? '收起' : '展开全部') : null,
          ]),
          health
            ? h('div', { key: 'report', style: { marginTop: 8 } }, [
              h('div', { key: 'counts', style: styles.meta },
                '重复 ' + health.duplicates.count + ' 组 · 近似重复 ' + ((health.nearDuplicates && health.nearDuplicates.count) || 0) +
                ' 组 · 同键 ' + ((health.sameKey && health.sameKey.count) || 0) +
                ' 组 · 无出处 ' + ((health.noEvidence && health.noEvidence.count) || 0) +
                ' 条 · 超长 ' + ((health.tooLong && health.tooLong.count) || 0) +
                ' 条 · 衰减 ' + ((health.decay && health.decay.count) || 0) +
                ' 条 · 过期 ' + health.expired.count + ' 条 · 长期未用 ' + health.stale.count + ' 条（>' + health.staleDays + ' 天）'),
              health.recall
                ? h('div', { key: 'recall', style: Object.assign({}, styles.meta, { marginTop: 2 }) },
                  '召回覆盖：从未召回 ' + health.recall.neverRecalled.count + ' 条 · 7 天覆盖 ' +
                  Math.round((health.recall.coverage7d.ratio || 0) * 100) + '% · 搜到未读 ' +
                  health.recall.searchedNotRead.count + ' 条')
                : null,
              ...health.duplicates.groups.slice(0, healthSlice).map(function (group) {
                return h('div', { key: 'dup-' + group.ids[0], style: Object.assign({}, styles.meta, { marginTop: 4 }) }, [
                  '重复：' + group.summary + '（' + group.count + ' 条：' + group.ids.join(', ') + '）',
                  h('button', {
                    key: 'merge', style: styles.linkButton,
                    onClick: function () { props.onMerge(group.ids) },
                  }, '合并到最新'),
                ])
              }),
              ...((health.nearDuplicates && health.nearDuplicates.groups) || []).slice(0, healthSlice).map(function (group) {
                return h('div', { key: 'near-' + group.ids[0], style: Object.assign({}, styles.meta, { marginTop: 4 }) }, [
                  '近似重复：' + group.summary + '（' + group.ids.join(', ') + ' · 相似度 ' + group.similarity + '）',
                  h('button', {
                    key: 'merge', style: styles.linkButton,
                    onClick: function () { props.onMerge(group.ids) },
                  }, '合并到最新'),
                ])
              }),
              ...((health.sameKey && health.sameKey.groups) || []).slice(0, healthSlice).map(function (group) {
                return h('div', { key: 'key-' + group.key, style: Object.assign({}, styles.meta, { marginTop: 4 }) }, [
                  '同键：' + group.key + '（' + group.ids.join(', ') + '）',
                  h('button', {
                    key: 'merge', style: styles.linkButton,
                    onClick: function () { props.onMerge(group.ids) },
                  }, '合并到最新'),
                ])
              }),
              ...((health.noEvidence && health.noEvidence.items) || []).slice(0, healthSlice).map(function (item) {
                return h('div', { key: 'noev-' + item.id, style: Object.assign({}, styles.meta, { marginTop: 4 }) },
                  '无出处 auto：' + item.summary + ' · #' + item.id)
              }),
              ...((health.tooLong && health.tooLong.items) || []).slice(0, healthSlice).map(function (item) {
                return h('div', { key: 'long-' + item.id, style: Object.assign({}, styles.meta, { marginTop: 4 }) },
                  '超长：' + item.summary + ' · #' + item.id + ' · ' + item.length + ' 字')
              }),
              ...((health.decay && health.decay.items) || []).slice(0, healthSlice).map(function (item) {
                return h('div', { key: 'decay-' + item.id, style: Object.assign({}, styles.meta, { marginTop: 4 }) },
                  '衰减候选：' + item.summary + ' · #' + item.id + ' · ' + (item.layer || 'active') + ' · 强度 ' + item.strength)
              }),
              ...health.expired.items.slice(0, healthSlice).map(function (item) {
                return h('div', { key: 'exp-' + item.id, style: Object.assign({}, styles.meta, { marginTop: 4 }) },
                  '过期：' + item.summary + ' · #' + item.id)
              }),
              ...health.stale.items.slice(0, healthSlice).map(function (item) {
                return h('div', { key: 'stale-' + item.id, style: Object.assign({}, styles.meta, { marginTop: 4 }) },
                  '长期未用：' + item.summary + ' · #' + item.id + ' · ' + item.ageDays + ' 天')
              }),
              (health.duplicates.count > health.duplicates.groups.length || health.expired.count > health.expired.items.length || health.stale.count > health.stale.items.length
                || ((health.nearDuplicates && health.nearDuplicates.count) || 0) > ((health.nearDuplicates && health.nearDuplicates.groups) || []).length
                || ((health.sameKey && health.sameKey.count) || 0) > ((health.sameKey && health.sameKey.groups) || []).length
                || ((health.noEvidence && health.noEvidence.count) || 0) > ((health.noEvidence && health.noEvidence.items) || []).length
                || ((health.tooLong && health.tooLong.count) || 0) > ((health.tooLong && health.tooLong.items) || []).length
                || ((health.decay && health.decay.count) || 0) > ((health.decay && health.decay.items) || []).length)
                ? h('div', { key: 'cut', style: Object.assign({}, styles.meta, { marginTop: 6 }) }, '数量超过 20 条，仅显示前 20 条。')
                : null,
              h('div', { key: 'note', style: Object.assign({}, styles.meta, { marginTop: 6 }) }, '默认只报告；重复/近似重复/同键可手动「合并到最新」，其余标为失效；无出处/超长/衰减只提示，不自动改；快照类与跨机每日记忆不参与合并建议。'),
            ])
            : h('div', { key: 'idle', style: Object.assign({}, styles.meta, { marginTop: 8 }) }, '检查重复/近似重复/同键/无出处/超长/衰减/过期/长期未用；只报告，不自动修改；重复组可手动合并。'),
        ]),
      ])
    }

    /** L0 联系人星座：游戏化星图舞台的第一层，点星体进入对应记忆星座。 */
    function ContactGraph(props) {
      useStarCss()
      const nodes = props.nodes || []
      const edges = props.edges || []
      const starmap = props.starmap || {}
      const [scale, setScale] = useState(1)
      const [tx, setTx] = useState(0)
      const [ty, setTy] = useState(0)
      const [hoveredId, setHoveredId] = useState(null)
      const [resetTick, setResetTick] = useState(0)
      const [autoRotate, setAutoRotate] = useState(starmap.autoRotate === true)
      const viewMode = props.viewMode === '2d' ? '2d' : '3d'
      const drag = useRef(null)
      const W = 680
      const H = 600
      const CX = W / 2
      const CY = H / 2
      const R = 195
      const contacts = nodes.filter(function (node) { return node.type === 'contact' })
      const owner = nodes.find(function (node) { return node.type === 'owner' }) || { count: 0 }
      function radiusOf(count) {
        return 5 + Math.min(10, Math.sqrt(Number(count) || 0) * 2.4)
      }
      function posOf(index, total) {
        if (!total) return { x: CX, y: CY }
        const angle = (Math.PI * 2 * index) / total - Math.PI / 2
        return { x: CX + Math.cos(angle) * R, y: CY + Math.sin(angle) * R }
      }
      function onWheel(event) {
        event.preventDefault()
        setScale(Math.min(2.2, Math.max(0.6, scale * (event.deltaY > 0 ? 0.9 : 1.1))))
      }
      function onDown(event) { drag.current = { x: event.clientX, y: event.clientY, tx: tx, ty: ty } }
      function onMove(event) {
        if (!drag.current) return
        setTx(drag.current.tx + (event.clientX - drag.current.x))
        setTy(drag.current.ty + (event.clientY - drag.current.y))
      }
      function onUp() { drag.current = null }
      function resetView() {
        setScale(1)
        setTx(0)
        setTy(0)
        setResetTick(function (value) { return value + 1 })
      }

      const positioned = contacts.map(function (node, index) {
        const point = posOf(index, contacts.length)
        return Object.assign({}, node, point, projectStar(point.x, point.y, node.id))
      })
      const byId = new Map(positioned.map(function (node) { return [node.id, node] }))
      const roomCount = contacts.filter(function (node) { return node.kind === 'room' }).length
      const hovered = hoveredId ? nodes.find(function (node) { return node.id === hoveredId }) : null

      const scene = [
        h('defs', { key: 'defs' }, [
          starGradient('l0-owner', '#ffe9c7', '#c99a5e'),
          starGradient('l0-blue', KIND_COLORS.semantic, '#5a8fc9'),
          starGradient('l0-gold', KIND_COLORS.procedural, '#b8862f'),
          starGradient('l0-orange', KIND_COLORS.episodic, '#c96a3c'),
          glowGradient('l0-glow-owner', '#ffe9c7'),
          glowGradient('l0-glow-blue', KIND_COLORS.semantic),
          glowGradient('l0-glow-gold', KIND_COLORS.procedural),
          glowGradient('l0-glow-orange', KIND_COLORS.episodic),
        ]),
        StarField({ width: W, height: H, seed: 9001, count: 240 }),
      ]
      for (const edge of edges) {
        if (edge.source !== 'owner') continue
        const target = byId.get(edge.target)
        if (!target) continue
        const connected = !hoveredId || hoveredId === 'owner' || hoveredId === edge.target
        scene.push(h('line', {
          key: 'e-' + edge.target,
          x1: CX, y1: CY, x2: target.x, y2: target.y,
          stroke: '#6fe3ff', strokeOpacity: 0.22 * (connected ? 1 : 0.15),
          strokeWidth: 0.8 + Math.min(2.4, (Number(edge.weight) || 1) * 0.5),
          strokeDasharray: '4 5',
        }))
      }
      scene.push(h('g', {
        key: 'owner',
        style: { cursor: 'pointer' },
        onClick: function () { if (props.onOpen) props.onOpen('owner', '主人') },
        onMouseOver: function () { setHoveredId('owner') },
      }, [
        h('circle', { key: 'glow', cx: CX, cy: CY, r: radiusOf(owner.count) * 2.8, fill: 'url(#l0-glow-owner)', pointerEvents: 'none' }),
        starburst(CX, CY, radiusOf(owner.count), '#dff2ff', 0.4),
        h('circle', { key: 'rim', cx: CX, cy: CY, r: radiusOf(owner.count) * 1.35, fill: 'none', stroke: '#bfe4ff', strokeOpacity: 0.45, strokeWidth: 0.8, pointerEvents: 'none' }),
        h('circle', { key: 'core', cx: CX, cy: CY, r: radiusOf(owner.count), fill: 'url(#l0-owner)' }),
        h('circle', { key: 'hot', cx: CX, cy: CY, r: Math.max(1.2, radiusOf(owner.count) * 0.28), fill: '#ffffff', fillOpacity: 0.92 }),
        h('text', {
          key: 'l', x: CX, y: CY + radiusOf(owner.count) + 16,
          textAnchor: 'middle', fontSize: 11, fill: '#cfe4ff',
          paintOrder: 'stroke', stroke: '#050b14', strokeWidth: 3, strokeLinejoin: 'round',
        }, '主人 · ' + (owner.count || 0)),
      ]))
      positioned.forEach(function (node, index) {
        const bucket = node.personaId ? Math.floor(depthOf(node.personaId) * 3) % 3 : index % 3
        const STAR_HUES = [KIND_COLORS.semantic, KIND_COLORS.procedural, KIND_COLORS.episodic]
        const GRADS = ['l0-blue', 'l0-gold', 'l0-orange']
        const GLOW_GRADS = ['l0-glow-blue', 'l0-glow-gold', 'l0-glow-orange']
        const color = STAR_HUES[bucket]
        const r = radiusOf(node.count)
        const dimmed = Boolean(hoveredId) && hoveredId !== node.id
        scene.push(h('g', {
          key: node.id,
          style: { cursor: 'pointer', opacity: dimmed ? 0.3 : 1 },
          onMouseOver: function () { setHoveredId(node.id) },
          onClick: function () { if (node.count > 0 && props.onOpen) props.onOpen(node.id) },
        }, [
          h('circle', { key: 'glow', cx: node.x, cy: node.y, r: r * 2.6, fill: 'url(#' + GLOW_GRADS[bucket] + ')', pointerEvents: 'none' }),
          h('circle', { key: 'rim', cx: node.x, cy: node.y, r: r * 1.25, fill: 'none', stroke: color, strokeOpacity: 0.35, strokeWidth: 0.5, pointerEvents: 'none' }),
          h('circle', { key: 'core', cx: node.x, cy: node.y, r: r, fill: 'url(#' + GRADS[bucket] + ')' }),
          h('circle', { key: 'hot', cx: node.x, cy: node.y, r: Math.max(0.7, r * 0.2), fill: '#ffffff', fillOpacity: 0.78 }),
          node.kind === 'room'
            ? h('circle', { key: 'room', cx: node.x, cy: node.y, r: r + 3, fill: 'none', stroke: '#7fd8ff', strokeOpacity: 0.55, strokeWidth: 1, strokeDasharray: '2 3' })
            : null,
          h('text', {
            key: 'l', x: node.x, y: node.y + r + 15,
            textAnchor: 'middle', fontSize: 10.5, fill: '#f2f7ff',
            paintOrder: 'stroke', stroke: '#050b14', strokeWidth: 3, strokeLinejoin: 'round',
          }, clip(node.label, 12)),
        ]))
      })

      const stats = '联系人 ' + contacts.length + ' · 群聊 ' + roomCount +
        ' · 主人记忆 ' + (owner.count || 0) + ' · 共享 ' + (props.sharedCount || 0)

      return h('div', { key: 'stage', style: styles.stage }, [
        h(SpaceDust, { key: 'dust' }),
        h('div', { key: 'main', style: styles.stageMain }, [
          viewMode === '3d'
            ? h(Galaxy3D, {
              key: 'galaxy',
              mode: 'l0',
              nodes: nodes,
              edges: edges,
              autoRotate: autoRotate,
              labelDensity: starmap.labelDensity == null ? 24 : starmap.labelDensity,
              hoveredId: hoveredId,
              resetTick: resetTick,
              onHover: setHoveredId,
              onOpen: props.onOpen,
              onUnavailable: function () { if (props.onViewMode) props.onViewMode('2d') },
            })
            : h('svg', {
              key: 'map',
              viewBox: '0 0 ' + W + ' ' + H,
              style: styles.stageSvg,
              onWheel: onWheel, onMouseDown: onDown, onMouseMove: onMove,
              onMouseUp: onUp, onMouseLeave: function () { onUp(); setHoveredId(null) },
            }, h('g', {
              transform: 'translate(' + (tx + CX * (1 - scale)) + ' ' + (ty + CY * (1 - scale)) + ') scale(' + scale + ')',
            }, scene)),
          h('div', { key: 'top', style: styles.hudTop }, [
            h('div', { key: 't', style: styles.hudTitle }, '联系人星图'),
            h('div', { key: 's', style: styles.hudStats }, stats),
            h('div', {
              key: 'hint', style: { marginTop: 4, fontSize: 10, color: 'rgba(120,160,205,.6)', letterSpacing: '.05em' },
            }, viewMode === '3d'
              ? '左键拖拽旋转 · 滚轮缩放 · 右键平移 · 点联系人进入记忆星座'
              : '拖动平移 · 滚轮缩放 · 点联系人进入记忆星座'),
          ]),
          h('div', { key: 'actions', style: styles.hudActions }, [
            h('button', {
              key: 'rotate',
              style: autoRotate ? Object.assign({}, styles.hudButton, { borderColor: 'rgba(111,227,255,.65)', color: '#b9f0ff' }) : styles.hudButton,
              onClick: function () {
                const next = !autoRotate
                setAutoRotate(next)
                if (props.onStarmap) props.onStarmap({ autoRotate: next })
              },
            }, autoRotate ? '自动旋转：开' : '自动旋转'),
            h('button', {
              key: 'mode',
              style: styles.hudButton,
              onClick: function () { if (props.onViewMode) props.onViewMode(viewMode === '3d' ? '2d' : '3d') },
            }, viewMode === '3d' ? '平面' : '3D'),
            h('button', { key: 'reset', style: styles.hudButton, onClick: resetView }, '重置'),
          ]),
          h('div', { key: 'bottom', style: styles.hudBottom }, [
            h('div', {
              key: 'hint',
              style: { fontSize: 11, color: '#7fa3c8', textAlign: 'center', lineHeight: 1.5 },
            }, hovered
              ? hovered.label + ' · ' + (hovered.count || 0) + ' 条记忆'
              : '点一颗联系人星，进入它的记忆星座'),
            h('button', {
              key: 'go',
              style: styles.confirm,
              onClick: function () { if (props.onOpen) props.onOpen('owner', '主人') },
            }, '查看主人记忆'),
          ]),
        ]),
        h('aside', { key: 'legend', style: styles.stageLegend }, [
          h('div', { key: 'ct', style: styles.legendTitle }, '联系人'),
          h('div', { key: 'c', style: styles.legendRow }, [
            h('span', { key: 'd', style: Object.assign({}, styles.legendDot, { background: '#8fc2ff' }) }),
            h('span', { key: 'l' }, '联系人'),
            h('span', { key: 'n', style: styles.legendCount }, contacts.length - roomCount),
          ]),
          h('div', { key: 'r', style: styles.legendRow }, [
            h('span', { key: 'd', style: Object.assign({}, styles.legendDot, { background: '#7fd8ff' }) }),
            h('span', { key: 'l' }, '群聊'),
            h('span', { key: 'n', style: styles.legendCount }, roomCount),
          ]),
          h('div', { key: 'ot', style: styles.legendTitle }, '共享'),
          h('div', { key: 's', style: styles.legendRow }, [
            h('span', {
              key: 'line',
              style: Object.assign({}, styles.legendLine, { borderTopColor: '#6fe3ff', borderTopStyle: 'dashed' }),
            }),
            h('span', { key: 'l' }, '共享给联系人的记忆'),
            h('span', { key: 'n', style: styles.legendCount }, props.sharedCount || 0),
          ]),
          h('div', { key: 'nt', style: styles.legendTitle }, '说明'),
          h('div', {
            key: 'note',
            style: { fontSize: 11, color: '#6f8fb2', lineHeight: 1.65 },
          }, '星体大小 = 记忆数；颜色 = 绑定人格；虚线环 = 群聊。点星体进入对应记忆星座。'),
          hovered
            ? h('div', { key: 'hover', style: styles.legendCard }, [
              h('div', { key: 'n', style: { fontSize: 12, color: '#dcecff', fontWeight: 600 } }, clip(hovered.label, 20)),
              h('div', { key: 'm', style: { fontSize: 10.5, color: '#7fa3c8', marginTop: 3 } },
                (hovered.kind === 'room' ? '群聊' : '联系人') + ' · ' + (hovered.count || 0) + ' 条记忆'),
            ])
            : null,
        ]),
      ])
    }

    const KIND_COLORS = { semantic: '#bfe3ff', procedural: '#ffe08a', episodic: '#ff9f6e' }
    const STAR_FALLBACK = '#cfd8e6'
    const STAR_RED = '#cf6f6f'
    const STAR_SHARED = '#5eead4'

    /**
     * 星图的时间推演：和 grade.js 半衰期同一套模型，只是把「未来 t 天」加进年龄。
     * 服务端只给 halfLife（快照/失效条目为 0），客户端算留存，滑杆不产生请求。
     */
    function retentionOf(node, extraDays) {
      // halfLife 由服务端按 kind/tag 算好；旧宿主没这个字段时按 kind 回退，
      // 避免升级过程中「整张星图直接沉底」。
      const raw = Number(node && node.halfLife)
      const halfLife = Number.isFinite(raw)
        ? raw
        : ({ semantic: 180, procedural: 365, episodic: 60 }[node && node.kind] ?? 90)
      if (!(halfLife > 0)) return 0
      const updatedAt = Number(node && node.updatedAt) || 0
      const ageDays = updatedAt > 0 ? Math.max(0, (Date.now() - updatedAt) / 86400000) : 0
      return Math.exp(-(ageDays + Math.max(0, Number(extraDays) || 0)) / halfLife)
    }
    function retentionStateOf(value) {
      if (value >= 0.6) return 'vivid'
      if (value >= 0.25) return 'faded'
      if (value >= 0.08) return 'trace'
      return 'gone'
    }
    const RETENTION_STATES = [
      { key: 'vivid', label: '清晰', color: '#5ee0b8' },
      { key: 'faded', label: '模糊', color: '#ffd166' },
      { key: 'trace', label: '影子', color: '#8fa8c8' },
      { key: 'gone', label: '沉底', color: '#566a86' },
    ]
    const RETENTION_LABELS = { vivid: '清晰', faded: '模糊', trace: '影子', gone: '沉底' }

    /** 星图控件的小样式：原生 range / checkbox 在深色舞台上会发白。 */
    const STAR_CSS = [
      '.dsh-star-range{-webkit-appearance:none;appearance:none;height:4px;border-radius:2px;',
      'background:#2a3441;outline:none;margin:0}',
      '.dsh-star-range::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:#2a3441}',
      '.dsh-star-range::-webkit-slider-thumb{-webkit-appearance:none;width:11px;height:11px;margin-top:-3.5px;border-radius:50%;',
      'background:#7fe8ff;border:1px solid #d6f7ff;box-shadow:0 0 10px rgba(127,232,255,.9);cursor:pointer}',
      '.dsh-star-check{-webkit-appearance:none;appearance:none;width:12px;height:12px;margin:0;cursor:pointer;',
      'border:1px solid rgba(120,170,220,.45);border-radius:2px;background:transparent}',
      '.dsh-star-check:checked{background:#7fe8ff;border-color:#7fe8ff;box-shadow:inset 0 0 0 2px #061626}',
      '.dsh-galaxy-host{position:absolute;inset:0;z-index:1;overflow:hidden}',
      '.dsh-galaxy-layer{position:absolute;inset:0}',
      '.dsh-galaxy-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab;outline:none;z-index:1}',
      '.dsh-galaxy-canvas:focus-visible{outline:1px solid rgba(111,227,255,.55);outline-offset:-1px}',
      '.dsh-galaxy-grade{position:absolute;inset:0;pointer-events:none;z-index:2;opacity:.8;mix-blend-mode:screen;',
      'background:linear-gradient(115deg, rgba(70,150,255,.055), rgba(255,178,102,.035) 62%, transparent 100%)}',
      '.dsh-galaxy-vignette{position:absolute;inset:0;pointer-events:none;z-index:3;',
      'background:radial-gradient(ellipse at 50% 48%, transparent 46%, rgba(0,0,8,.42) 100%)}',
      '.dsh-galaxy-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    ].join('')
    function useStarCss() {
      useEffect(function () {
        try {
          if (typeof document === 'undefined' || document.getElementById('dsh-star-map-css')) return
          const tag = document.createElement('style')
          tag.id = 'dsh-star-map-css'
          tag.textContent = STAR_CSS
          document.head.appendChild(tag)
        } catch { /* 无 DOM 环境（SSR/测试）忽略 */ }
      }, [])
    }

    /** 把类型色压深一档做描边：比白圈克制，深/浅主题下都有轮廓。 */
    function darkenHex(hex, factor) {
      const value = String(hex || '')
      if (!/^#[0-9a-f]{6}$/i.test(value)) return value
      const number = parseInt(value.slice(1), 16)
      const channels = [(number >> 16) & 255, (number >> 8) & 255, number & 255]
        .map(function (channel) { return Math.round(channel * factor) })
      return '#' + channels.map(function (channel) {
        return channel.toString(16).padStart(2, '0')
      }).join('')
    }

    /**
     * 恒星本体：白热核心居中，颜色在中圈，边缘柔和收暗。
     * 旧版用左上高光模拟实体球，读起来像塑料珠；改成自发光恒星，中心对称、整体通透。
     */
    function starGradient(id, color, edgeColor) {
      return h('radialGradient', { key: id, id: id, cx: '50%', cy: '50%', r: '50%' }, [
        h('stop', { key: 'a', offset: '0%', stopColor: '#ffffff' }),
        h('stop', { key: 'b', offset: '22%', stopColor: '#ffffff' }),
        h('stop', { key: 'c', offset: '48%', stopColor: color }),
        h('stop', { key: 'd', offset: '76%', stopColor: color }),
        h('stop', { key: 'e', offset: '100%', stopColor: edgeColor || darkenHex(color, 0.5) }),
      ])
    }

    /**
     * 恒星外辉光：中心是星体本色（半透明），向外均匀衰减到全透明。
     * 比「低透明度纯色圆」更像真正的 bloom，光晕柔和不发糊。
     */
    function glowGradient(id, color) {
      return h('radialGradient', { key: id, id: id, cx: '50%', cy: '50%', r: '50%' }, [
        h('stop', { key: 'a', offset: '0%', stopColor: color, stopOpacity: 0.6 }),
        h('stop', { key: 'b', offset: '30%', stopColor: color, stopOpacity: 0.24 }),
        h('stop', { key: 'c', offset: '62%', stopColor: color, stopOpacity: 0.07 }),
        h('stop', { key: 'd', offset: '100%', stopColor: color, stopOpacity: 0 }),
      ])
    }

    /** 恒星十字光芒：细淡的四向光刃，强化「自发光恒星」而不是圆点。 */
    function starburst(x, y, r, color, opacity) {
      const arm = r * 2.4
      const line = function (key, x1, y1, x2, y2) {
        return h('line', {
          key: key, x1: x1, y1: y1, x2: x2, y2: y2,
          stroke: color, strokeOpacity: opacity || 0.5, strokeWidth: 0.7,
          strokeLinecap: 'round', pointerEvents: 'none',
        })
      }
      return h('g', { key: 'burst', pointerEvents: 'none' }, [
        line('h', x - arm, y, x + arm, y),
        line('v', x, y - arm, x, y + arm),
      ])
    }

    /** 每颗记忆星一个稳定的伪深度，用来做星域的纵深感（不是真 3D 引擎）。 */
    function depthOf(id) {
      const text = String(id || '')
      let hash = 2166136261
      for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
      }
      return ((hash >>> 0) % 1000) / 1000
    }
    function projectStar(x, y, id) {
      const depth = depthOf(id)
      const t = depth - 0.5
      return {
        x: x + t * 38,
        y: y - t * 26,
        depth: depth,
        scale: 0.94 + depth * 0.06,
      }
    }

    /** 星域外的稀疏星尘：远中近三层，远景更小更暗，近景稍亮。 */
    function SpaceDust() {
      const dots = []
      let seed = 20261111
      const rand = function () {
        seed = (seed * 16807) % 2147483647
        return (seed - 1) / 2147483646
      }
      const layers = [
        { count: 120, rMin: 0.02, rMax: 0.05, oMin: 0.06, oMax: 0.2 },
        { count: 70, rMin: 0.04, rMax: 0.08, oMin: 0.14, oMax: 0.4 },
        { count: 32, rMin: 0.06, rMax: 0.12, oMin: 0.3, oMax: 0.7 },
        { count: 9, rMin: 0.1, rMax: 0.18, oMin: 0.55, oMax: 0.95 },
      ]
      for (const layer of layers) {
        for (let i = 0; i < layer.count; i += 1) {
          dots.push({
            x: rand() * 100,
            y: rand() * 100,
            r: layer.rMin + rand() * (layer.rMax - layer.rMin),
            o: layer.oMin + rand() * (layer.oMax - layer.oMin),
          })
        }
      }
      return h('svg', {
        viewBox: '0 0 100 100',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
        style: { position: 'absolute', inset: 0, zIndex: 0, width: '100%', height: '100%', pointerEvents: 'none' },
      }, dots.map(function (dot, index) {
        return h('circle', {
          key: index, cx: dot.x, cy: dot.y, r: dot.r,
          fill: index % 23 === 0 ? '#ffe2b0' : (index % 11 === 0 ? '#7de8d8' : '#cfe6ff'),
          opacity: dot.o,
        })
      }))
    }

    /**
     * 星域内背景星群：在主 SVG 坐标系里铺一层密集远景小星，随视图缩放平移，
     * 营造戴森球/银河的密集感。确定性随机，避免每次渲染抖动；不响应点击。
     */
    function StarField(props) {
      const width = props.width, height = props.height, count = props.count
      let seed = props.seed
      const rand = function () {
        seed = (seed * 16807) % 2147483647
        return (seed - 1) / 2147483646
      }
      const palette = ['#cfe6ff', '#bcd8ff', '#9ec8ff', '#e8f2ff', '#7de8d8', '#ffe2b0', '#ffd9a8']
      const items = []
      for (let i = 0; i < count; i += 1) {
        const x = rand() * width
        const y = rand() * height
        const r = 0.4 + rand() * 1.3
        const color = palette[Math.floor(rand() * palette.length)]
        const opacity = 0.4 + rand() * 0.55
        const bright = rand() > 0.82
        const children = [
          h('circle', { key: 'c', cx: x, cy: y, r: r, fill: color, opacity: opacity }),
        ]
        if (bright) {
          children.push(h('circle', { key: 'g', cx: x, cy: y, r: r * 3.4, fill: color, opacity: 0.2 }))
        }
        items.push(h('g', { key: i, pointerEvents: 'none' }, children))
      }
      return h('g', { key: 'starfield', pointerEvents: 'none' }, items)
    }

    /* =====================================================================
     * Canvas 3D 星图：真透视 + 轨道相机 + 屏幕空间 bloom。
     * 不依赖 WebGL / Three.js；纯函数放在 GALAXY3D 里，方便单测。
     * ===================================================================== */

    const GALAXY3D = (function () {
      const TAU = Math.PI * 2

      function clamp(value, min, max) {
        return Math.min(max, Math.max(min, Number(value) || 0))
      }

      function hash01(text) {
        return depthOf(text)
      }

      function defaultCamera(mode, count) {
        const n = Math.max(0, Number(count) || 0)
        return {
          yaw: -0.34,
          pitch: mode === 'l0' ? 0.34 : 0.42,
          distance: mode === 'l0'
            ? 560 + Math.min(180, n * 5)
            : 720 + Math.min(140, n * 0.3),
          target: { x: 0, y: 0, z: 0 },
          focal: 1000,
          near: 40,
          minDistance: mode === 'l0' ? 260 : 360,
          maxDistance: 1600,
        }
      }

      function projectPoint(point, camera, viewport) {
        const target = camera.target || { x: 0, y: 0, z: 0 }
        const dx = (Number(point && point.x) || 0) - target.x
        const dy = (Number(point && point.y) || 0) - target.y
        const dz = (Number(point && point.z) || 0) - target.z
        const cy = Math.cos(camera.yaw)
        const sy = Math.sin(camera.yaw)
        const cp = Math.cos(camera.pitch)
        const sp = Math.sin(camera.pitch)
        const x1 = dx * cy + dz * sy
        const z1 = -dx * sy + dz * cy
        const y2 = dy * cp - z1 * sp
        const z2 = dy * sp + z1 * cp
        const depth = camera.distance - z2
        if (!(depth > camera.near)) return null
        const scale = camera.focal / depth
        return {
          x: viewport.cx + x1 * scale,
          y: viewport.cy - y2 * scale,
          depth: depth,
          scale: scale,
          alpha: clamp(1.16 - depth / (camera.distance * 1.9), 0.12, 1),
        }
      }

      /**
       * LOD：远处/投影后太小的星退化成 1–2px 点，只有近星才走 sprite + 光晕。
       * hover/选中/主人/置顶/共享/群聊等「有额外装饰」的星始终保留 sprite。
       */
      function lodFor(star, projection, options) {
        const opts = options || {}
        if (!projection) return 'hidden'
        if (opts.special === true) return 'sprite'
        const pointScale = Number(opts.pointScale) || 2.2
        const alphaFloor = Number(opts.alphaFloor) || 0.5
        const radius = Math.max(0, Number(star && star.radius) || 0)
        if (radius * projection.scale < pointScale) return 'point'
        if (projection.alpha < alphaFloor) return 'point'
        return 'sprite'
      }

      /**
       * 标签预算：mandatory（hover/选中/中心/主人）永远保留，
       * 其余按 score 从高到低、再按深度由近到远取前 limit 个。
       */
      function labelPlan(entries, options) {
        const opts = options || {}
        const limit = Math.max(0, Math.min(96, Math.floor(Number(opts.limit) || 0)))
        const always = []
        const rest = []
        for (const entry of Array.isArray(entries) ? entries : []) {
          if (!entry || !entry.projected) continue
          if (typeof opts.mandatory === 'function' && opts.mandatory(entry)) always.push(entry)
          else rest.push(entry)
        }
        rest.sort(function (left, right) {
          const leftScore = typeof opts.score === 'function' ? Number(opts.score(left)) || 0 : 0
          const rightScore = typeof opts.score === 'function' ? Number(opts.score(right)) || 0 : 0
          if (rightScore !== leftScore) return rightScore - leftScore
          return (Number(left.projected.depth) || 0) - (Number(right.projected.depth) || 0)
        })
        return always.concat(rest.slice(0, limit))
      }

      /** 帧时间统计：给 HUD 一个可复现的 fps/95 分位，不在渲染循环里做重活。 */
      function frameSummary(times) {
        const list = (Array.isArray(times) ? times : [])
          .map((value) => Number(value))
          .filter((value) => Number.isFinite(value) && value > 0)
        if (!list.length) return { frames: 0, avgMs: 0, fps: 0, p95Ms: 0 }
        const sorted = list.slice().sort((left, right) => left - right)
        const avg = list.reduce((sum, value) => sum + value, 0) / list.length
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
        return {
          frames: list.length,
          avgMs: Math.round(avg * 100) / 100,
          fps: Math.round((1000 / avg) * 10) / 10,
          p95Ms: Math.round(p95 * 100) / 100,
        }
      }

      /**
       * 分层星尘：近层跟着相机明显视差，远层只做很淡的背景。
       * 远层在引擎里按半分辨率重绘，再放大叠回主画布。
       */
      function starfieldLayers(options) {
        const opts = options || {}
        let seed = Number(opts.seed) || 20261112
        const rand = function () {
          seed = (seed * 16807) % 2147483647
          return (seed - 1) / 2147483646
        }
        const palette = ['#cfe6ff', '#bcd8ff', '#9ec8ff', '#e8f2ff', '#7de8d8', '#ffe2b0', '#ffd9a8']
        const make = function (count, radiusFrom, radiusTo, sizeFrom, sizeTo, alphaFrom, alphaTo) {
          const list = []
          for (let index = 0; index < count; index += 1) {
            const theta = rand() * TAU
            const phi = Math.acos(2 * rand() - 1)
            const radius = radiusFrom + rand() * (radiusTo - radiusFrom)
            list.push({
              x: Math.cos(theta) * Math.sin(phi) * radius,
              y: Math.cos(phi) * radius,
              z: Math.sin(theta) * Math.sin(phi) * radius,
              size: sizeFrom + rand() * (sizeTo - sizeFrom),
              alpha: alphaFrom + rand() * (alphaTo - alphaFrom),
              color: palette[Math.floor(rand() * palette.length)],
            })
          }
          return list
        }
        return {
          near: make(140, 650, 1250, 0.5, 2.1, 0.28, 0.82),
          far: make(420, 2300, 4100, 0.3, 1.0, 0.14, 0.5),
        }
      }

      /** 标签优先级：core/置顶/共享/主人先，其余按屏幕深度近者先。 */
      function labelScore(entry) {
        const star = entry && entry.star ? entry.star : {}
        const projection = entry && entry.projected ? entry.projected : {}
        let score = 0
        if (star.kind === 'owner' || star.kind === 'center') score += 60
        if (star.layer === 'core') score += 100
        if (star.pinned) score += 40
        if (star.shared) score += 20
        if (star.room) score += 10
        score += Math.max(0, 1 - (Number(projection.depth) || 0) / 1800)
        return score
      }
      /** 确定性斥力松弛：把点推开到至少 minDistance；O(n²)，n≤50 时很便宜。 */
      function relaxPoints(points, options) {
        const opts = options || {}
        const minDistance = Math.max(0, Number(opts.minDistance) || 46)
        const iterations = Math.max(0, Number(opts.iterations) || 50)
        const list = Array.isArray(points) ? points : []
        for (let iter = 0; iter < iterations; iter += 1) {
          let moved = false
          for (let i = 0; i < list.length; i += 1) {
            for (let j = i + 1; j < list.length; j += 1) {
              const a = list[i]
              const b = list[j]
              let dx = b.x - a.x
              let dy = b.y - a.y
              let dz = b.z - a.z
              let dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
              if (dist >= minDistance) continue
              if (dist < 1e-6) {
                // 完全重合时给一个只依赖下标的微小方向，保证确定性。
                dx = 0.01 + (i % 7) * 0.001
                dy = 0.005 + (j % 5) * 0.001
                dz = 0.007 + ((i + j) % 5) * 0.001
                dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
              }
              const push = (minDistance - dist) * 0.5
              const nx = dx / dist
              const ny = dy / dist
              const nz = dz / dist
              a.x -= nx * push
              a.y -= ny * push
              a.z -= nz * push
              b.x += nx * push
              b.y += ny * push
              b.z += nz * push
              moved = true
            }
          }
          if (!moved) break
        }
        return list
      }

      /** L0：主人在中心，联系人分布到 1–3 个**倾斜**球壳上（不是同一水平面）。 */
      function layoutL0(nodes) {
        const list = Array.isArray(nodes) ? nodes : []
        const owner = list.find(function (node) { return node.type === 'owner' }) || {
          id: 'owner', type: 'owner', label: '主人', count: 0,
        }
        const contacts = list.filter(function (node) { return node.type === 'contact' })
        const rooms = contacts.filter(function (node) { return node.kind === 'room' })
        const people = contacts.filter(function (node) { return node.kind !== 'room' })
        let ringCount = contacts.length <= 6 ? 1 : (contacts.length <= 14 ? 2 : 3)
        // 群聊单独放最外圈；只有一圈时给它再开一圈，避免群和私聊挤在同一轨道。
        if (rooms.length && ringCount === 1) ringCount = 2

        const byShell = []
        for (let shell = 0; shell < ringCount; shell += 1) byShell.push([])
        people.forEach(function (node, index) {
          byShell[index % ringCount].push(node)
        })
        rooms.forEach(function (node) {
          byShell[ringCount - 1].push(node)
        })

        const placed = []
        const rings = []
        for (let shell = 0; shell < ringCount; shell += 1) {
          const members = byShell[shell]
          // 半径按壳层递增；倾角每层不同，旋转后一眼能看出「盘是斜的」。
          const baseRadius = 165 + shell * 45
          const tilt = ((14 + shell * 17) * Math.PI) / 180
          const points = []
          members.forEach(function (node, index) {
            const spread = (TAU * index) / Math.max(1, members.length) + shell * 0.55 - Math.PI / 2
            const angle = spread + (hash01(node.id + ':a') - 0.5) * 0.12
            const radius = baseRadius + (hash01(node.id + ':r') - 0.5) * 10
            const bx = Math.cos(angle) * radius
            const bz = Math.sin(angle) * radius
            const point = {
              x: bx,
              y: bz * Math.sin(tilt) + (hash01(node.id + ':y') - 0.5) * 8,
              z: bz * Math.cos(tilt),
            }
            points.push(point)
            placed.push({ node: node, point: point, ring: shell })
          })
          // 节点之间拉开距离，避免同圈挤成一团；点对象原地修改，placed 同步生效。
          relaxPoints(points, { minDistance: 46, iterations: 50 })
          const ringPoints = []
          for (let step = 0; step < 72; step += 1) {
            const angle = (TAU * step) / 72
            const bx = Math.cos(angle) * baseRadius
            const bz = Math.sin(angle) * baseRadius
            ringPoints.push({
              x: bx,
              y: bz * Math.sin(tilt),
              z: bz * Math.cos(tilt),
            })
          }
          rings.push({
            radius: baseRadius,
            tilt: tilt,
            count: members.length,
            points: ringPoints,
          })
        }

        return {
          owner: {
            node: owner,
            point: { x: 0, y: 0, z: 0 },
            radius: 11 + Math.min(9, Math.sqrt(Number(owner.count) || 0) * 1.8),
          },
          contacts: placed,
          ringCount: ringCount,
          rings: rings,
          camera: defaultCamera('l0', list.length),
        }
      }

      // L1 力导向的常量：三层「盘」的目标半径带、类型扇区、边权重与理想长度。
      // 用圆柱半径（只算 xz）约束层，垂直方向只保留薄厚度——这样是斜着的银河盘，
      // 而不是把节点包成一个球。
      const L1_LAYERS = {
        core: { min: 45, max: 112, target: 78, thickness: 26 },
        active: { min: 130, max: 300, target: 215, thickness: 50 },
        archive: { min: 320, max: 400, target: 360, thickness: 34 },
      }
      const L1_SPIRAL_TWIST = 1.9
      const L1_SPIRAL_SCALE = 300
      const L1_KIND_SECTORS = { semantic: 0, procedural: TAU / 3, episodic: (TAU * 2) / 3 }
      const L1_EDGE_WEIGHT = { link: 1, conflict: 0.8, superseded: 0.6, tag: 0.15 }
      const L1_EDGE_REST = { link: 54, conflict: 46, superseded: 60, tag: 86 }
      let l1Cache = { signature: '', layout: null }

      function l1LayerOf(node) {
        if (!node) return 'active'
        if (node.layer === 'archive' || node.invalidAt) return 'archive'
        if (node.layer === 'core') return 'core'
        return 'active'
      }

      function l1KindOf(node) {
        const kind = node && node.kind
        return L1_KIND_SECTORS[kind] !== undefined ? kind : 'episodic'
      }

      /**
       * 拉伸后再打散：每个点做确定性的位置扰动，同主标签的点一起偏移，
       * 三层（core/active/archive）在垂直方向错开，避免变成一条光滑的带子。
       */
      function staggerComet(placed) {
        for (const item of placed) {
          const p = item.point
          const node = item.node || {}
          const id = String(node.id || '')
          const tag = Array.isArray(node.tags) && node.tags.length ? String(node.tags[0]) : ''
          const groupShift = (hash01('comet:tag:' + tag) - 0.5) * 52
          const layerLift = item.layer === 'core' ? -16 : (item.layer === 'archive' ? 26 : 0)
          // 少量离群点：把个别节点甩到主带外，打破「整齐的彗星」感。
          const outlier = hash01('comet:out:' + id) < 0.09
            ? (hash01('comet:outdir:' + id) - 0.5) * 150
            : 0
          const wave = Math.sin(p.x * 0.018 + hash01('comet:phase:' + id) * TAU) * 18
          p.x += (hash01(id + ':sx') - 0.5) * 40 + outlier * 0.45
          p.z += (hash01(id + ':sz') - 0.5) * 58 + groupShift * 0.8 + wave
          p.y += (hash01(id + ':sy') - 0.5) * 70 + groupShift * 0.65 + layerLift + wave * 0.6
        }
        return placed
      }

      function wrapAngle(value) {
        let angle = Number(value) || 0
        while (angle > Math.PI) angle -= TAU
        while (angle <= -Math.PI) angle += TAU
        return angle
      }

      /**
       * 把点云沿主轴拉长、垂直方向压扁，并带一点卷曲，形成彗星/星系轮廓。
       * 只用于「拉伸」排布；不改变节点与边的对应关系。
       */
      function stretchCloud(points, options) {
        const list = Array.isArray(points) ? points : []
        if (list.length < 2) return list
        const opts = options || {}
        const stretch = Math.max(1, Number(opts.stretch) || 1.7)
        const squash = Math.min(1, Math.max(0.4, Number(opts.squash) || 0.78))
        const swirl = Math.max(0, Number(opts.swirl) || 0.24)
        let mx = 0
        let mz = 0
        for (const point of list) { mx += point.x; mz += point.z }
        mx /= list.length
        mz /= list.length
        let cxx = 0
        let czz = 0
        let cxz = 0
        for (const point of list) {
          const dx = point.x - mx
          const dz = point.z - mz
          cxx += dx * dx
          czz += dz * dz
          cxz += dx * dz
        }
        // 主轴：协方差矩阵最大特征向量的方向；可显式指定一个在默认视角下
        // 更接近屏幕水平的方向（彗星模式用它来利用画布宽度）。
        const covarianceAngle = 0.5 * Math.atan2(2 * cxz, cxx - czz)
        const angle = Number.isFinite(Number(opts.axis)) ? Number(opts.axis) : covarianceAngle
        const cos = Math.cos(angle)
        const sin = Math.sin(angle)
        let maxU = 1
        for (const point of list) {
          const dx = point.x - mx
          const dz = point.z - mz
          maxU = Math.max(maxU, Math.abs(dx * cos + dz * sin))
        }
        for (const point of list) {
          const dx = point.x - mx
          const dz = point.z - mz
          let u = (dx * cos + dz * sin) * stretch
          let v = (-dx * sin + dz * cos) * squash
          // 两端收窄：越靠彗尾越细，形状不至于只是一个椭圆。
          const taper = 0.58 + 0.42 * (1 - Math.min(1, Math.abs(u) / (maxU * stretch)))
          v *= taper
          // 沿主轴轻微卷曲，尾端更明显，避免变成规整的椭圆。
          const theta = swirl * (u / (maxU * stretch))
          const cu = Math.cos(theta)
          const su = Math.sin(theta)
          const u2 = u * cu - v * su
          const v2 = u * su + v * cu
          point.x = u2 * cos - v2 * sin
          point.z = u2 * sin + v2 * cos
        }
        // 拉长后按最大半径归一，避免彗尾跑出画布/被底部面板挡住。
        let maxRadius = 0
        for (const point of list) {
          maxRadius = Math.max(maxRadius, Math.hypot(point.x, point.z))
        }
        const limit = Number(opts.limit) || 360
        if (maxRadius > limit) {
          const scale = limit / maxRadius
          for (const point of list) {
            point.x *= scale
            point.z *= scale
          }
        }
        return list
      }

      // 星图分组维度：只有 kind 是内容类型，其余都是已有字段的另一种切法。
      const GROUP_MODES = [
        { key: 'kind', label: '记忆类型' },
        { key: 'layer', label: '生命周期' },
        { key: 'scope', label: '作用域' },
        { key: 'source', label: '来源' },
        { key: 'tag', label: '主标签' },
        { key: 'time', label: '时间' },
        { key: 'special', label: '特殊标记' },
      ]
      const GROUP_LABELS = {
        kind: { semantic: '语义', procedural: '程序', episodic: '情景' },
        layer: { core: '核心', active: '活跃', archive: '归档' },
        scope: { global: '全局', workspace: '工作区', session: '会话' },
        source: { manual: '手动', auto: '自动', chat: '对话', import: '导入' },
        time: { recent7: '近 7 天', recent30: '近 30 天', recent90: '近 90 天', older: '更早' },
        special: { pinned: '置顶', shared: '共享', archived: '沉底/失效', normal: '普通' },
      }
      const GROUP_ORDERS = {
        kind: ['semantic', 'procedural', 'episodic'],
        layer: ['core', 'active', 'archive'],
        scope: ['global', 'workspace', 'session'],
        source: ['manual', 'auto', 'chat', 'import'],
        time: ['recent7', 'recent30', 'recent90', 'older'],
        special: ['pinned', 'shared', 'archived', 'normal'],
      }

      function timeBucketOf(updatedAt, nowMs) {
        const at = Number(updatedAt) || 0
        if (!at) return 'older'
        const days = Math.max(0, (Number(nowMs) - at) / 86_400_000)
        if (days <= 7) return 'recent7'
        if (days <= 30) return 'recent30'
        if (days <= 90) return 'recent90'
        return 'older'
      }

      function groupKeyOf(node, groupBy, nowMs) {
        const value = node || {}
        if (groupBy === 'layer') return l1LayerOf(value)
        if (groupBy === 'scope') {
          return value.scope === 'workspace' || value.scope === 'session' ? value.scope : 'global'
        }
        if (groupBy === 'source') {
          return ['manual', 'auto', 'chat', 'import'].includes(value.source) ? value.source : 'manual'
        }
        if (groupBy === 'tag') {
          const tag = Array.isArray(value.tags) ? value.tags[0] : ''
          return String(tag || '').trim() || '无标签'
        }
        if (groupBy === 'time') return timeBucketOf(value.updatedAt, nowMs)
        if (groupBy === 'special') {
          if (value.invalidAt || value.layer === 'archive') return 'archived'
          if (value.pinned) return 'pinned'
          if (value.sharedWithContacts) return 'shared'
          return 'normal'
        }
        return l1KindOf(value)
      }

      /**
       * 分组计划：给布局和右侧图例共用。
       * 主标签取数量前 6 组，其余并成「其他」；其它维度按固定顺序。
       */
      function groupPlanOf(nodes, groupBy, nowMs = Date.now()) {
        const dimension = GROUP_MODES.some(function (mode) { return mode.key === groupBy }) ? groupBy : 'kind'
        const list = Array.isArray(nodes) ? nodes : []
        const counts = new Map()
        for (const node of list) {
          const key = groupKeyOf(node, dimension, nowMs)
          counts.set(key, (counts.get(key) || 0) + 1)
        }
        const order = GROUP_ORDERS[dimension] || []
        const orderIndex = function (key) {
          const index = order.indexOf(key)
          return index < 0 ? 999 : index
        }
        let entries = [...counts.entries()]
        if (dimension === 'tag') {
          entries.sort(function (a, b) {
            if (b[1] !== a[1]) return b[1] - a[1]
            return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0)
          })
        } else {
          entries.sort(function (a, b) {
            const delta = orderIndex(a[0]) - orderIndex(b[0])
            if (delta) return delta
            return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0)
          })
        }
        let groups = []
        if (dimension === 'tag') {
          const top = entries.slice(0, 6)
          const rest = entries.slice(6)
          groups = top.map(function ([key, count]) {
            return { key: key, label: key, count: count }
          })
          if (rest.length) {
            groups.push({
              key: '__other__',
              label: '其他',
              count: rest.reduce(function (sum, entry) { return sum + entry[1] }, 0),
            })
          }
        } else {
          groups = entries.map(function ([key, count]) {
            const labels = GROUP_LABELS[dimension] || {}
            return { key: key, label: labels[key] || key, count: count }
          })
        }
        const keys = new Set(groups.map(function (group) { return group.key }))
        const resolve = function (node) {
          const key = groupKeyOf(node, dimension, nowMs)
          if (keys.has(key)) return key
          if (dimension === 'tag' && keys.has('__other__')) return '__other__'
          return key
        }
        return { dimension: dimension, groups: groups, resolve: resolve }
      }

      /**
       * L1：core/active/archive 三层球壳 + semantic/procedural/episodic 三条扇区，
       * 边参与弹簧、层与类做约束、迭代退火。纯函数 + signature 缓存：
       * 同一份数据每次布局一致，切时间滑杆/悬停不会重排。
       */
      function layoutL1(data) {
        const nodes = Array.isArray(data && data.nodes) ? data.nodes : []
        const edges = Array.isArray(data && data.edges) ? data.edges : []
        const center = (data && data.center) || { id: 'owner', label: '主人', kind: 'owner' }
        const groupBy = data && data.groupBy ? String(data.groupBy) : 'kind'
        const requestedStyle = data && data.layoutStyle
        const layoutStyle = requestedStyle === 'sector' || requestedStyle === 'free' || requestedStyle === 'comet'
          ? requestedStyle
          : 'organic'
        const cometStretch = Math.max(1, Math.min(3.4, Number(data && data.cometStretch) || 2.5))
        const signature = 's:' + layoutStyle + '|k:' + cometStretch + '|g:' + groupBy + '|c:' + String((center && center.id) || '') + '|n:' + nodes.map(function (node) {
          return String(node.id) + ':' + l1LayerOf(node) + ':' + l1KindOf(node)
        }).join(',') + '#e:' + edges.map(function (edge) {
          return String(edge.source) + '>' + String(edge.target) + ':' + String(edge.kind || 'link')
        }).join(',')
        if (l1Cache.signature === signature && l1Cache.layout) return l1Cache.layout

        const plan = groupPlanOf(nodes, groupBy, Date.now())
        const groupIndex = new Map(plan.groups.map(function (group, index) { return [group.key, index] }))
        const sectorSize = TAU / Math.max(1, plan.groups.length)
        const organic = layoutStyle !== 'sector'
        const free = layoutStyle === 'free' || layoutStyle === 'comet'
        const sectorOf = function (key) {
          const index = groupIndex.get(key)
          return (index === undefined ? 0 : index) * sectorSize
        }
        // 每组的旋臂曲率略有差异，避免所有组排成同心扇形；错落模式下更明显。
        const twistOf = function (key) {
          const index = groupIndex.get(key) || 0
          return organic ? L1_SPIRAL_TWIST + ((index % 3) - 1) * 0.16 : 0
        }
        // 三层盘面各自错开一点角度，从侧面看是交错的手臂，不是对齐的扇区。
        const layerPhaseOf = function (layer) {
          if (!organic) return 0
          if (layer === 'core') return 0.16
          if (layer === 'archive') return -0.2
          return 0
        }
        // 错落模式给每条手臂一个很宽的「自由走廊」，只在漂太远时才拉回；
        // 扇形模式则严格拉回扇区中心。
        const arcDeadZone = organic ? Math.min(1.3, sectorSize * 0.85) : 0

        const placed = []
        nodes.forEach(function (node) {
          const layer = l1LayerOf(node)
          const kind = l1KindOf(node)
          const group = plan.resolve(node)
          const sector = sectorOf(group)
          const band = L1_LAYERS[layer]
          const radius = free
            ? 60 + hash01(node.id + ':r') * 340
            : band.min + hash01(node.id + ':r') * (band.max - band.min)
          // 分组扇区 + 随半径扭转的旋臂 + 层相位；错落模式再加大抖动。
          // 自由模式完全不给分组角度种子，只按半径铺盘，靠颜色/图例认组。
          const angle = free
            ? hash01(node.id + ':free') * TAU
            : sector + (radius / L1_SPIRAL_SCALE) * twistOf(group)
              + layerPhaseOf(layer)
              + (hash01(node.id + ':a') - 0.5) * (organic ? 0.7 : 0.12)
          const thickness = free ? 70 : band.thickness
          placed.push({
            node: node,
            layer: layer,
            kind: kind,
            group: group,
            arm: kind === 'semantic' ? 0 : (kind === 'procedural' ? 1 : 2),
            t: Math.max(0, Math.min(1, (radius - band.min) / Math.max(1, band.max - band.min))),
            point: {
              x: Math.cos(angle) * radius,
              y: (hash01(node.id + ':y') - 0.5) * thickness,
              z: Math.sin(angle) * radius,
            },
          })
        })

        const makeResult = function () {
          return {
            center: { node: center, point: { x: 0, y: 0, z: 0 }, radius: 11 },
            placed: placed,
            groups: plan.groups,
            groupBy: plan.dimension,
            camera: defaultCamera('l1', nodes.length),
          }
        }
        if (placed.length === 0) {
          const empty = makeResult()
          l1Cache = { signature: signature, layout: empty }
          return empty
        }

        const indexById = new Map()
        placed.forEach(function (item, index) { indexById.set(String(item.node.id), index) })
        const springs = []
        edges.forEach(function (edge) {
          const a = indexById.get(String(edge.source))
          const b = indexById.get(String(edge.target))
          if (a === undefined || b === undefined || a === b) return
          const kind = L1_EDGE_WEIGHT[edge.kind] !== undefined ? edge.kind : 'link'
          springs.push({ a: a, b: b, weight: L1_EDGE_WEIGHT[kind], rest: L1_EDGE_REST[kind] })
        })

        // 星图已放开 200 条上限，全量节点参与退火。迭代轮数按 n·√n 的预算收敛：
        // ≤200 条保持原来的 220 轮（老布局不变），之后逐步减少，354 条约 165 轮、
        // 1200 条约 90 轮，避免节点越多越卡成几秒。
        const iterations = placed.length <= 200
          ? 220
          : Math.max(80, Math.min(220, Math.round(220 * Math.sqrt(200 / placed.length))))
        const minSep = free ? 34 : 34
        const repulsionCutoff = free ? 100 : 190
        const repulsionBase = free ? 780 : 1200
        const repulsionGain = free ? 1.05 : 0.55
        const springGain = free ? 0.06 : 0.04
        for (let iter = 0; iter < iterations; iter += 1) {
          const progress = iter / iterations
          const step = 1.05 * Math.pow(1 - progress, 1.6) + 0.12
          const maxMove = 2.6 * Math.pow(1 - progress, 1.2) + 0.35
          const disp = placed.map(function () { return { x: 0, y: 0, z: 0 } })

          // 1) 斥力：近处强、远处弱；截断到 170，避免全量节点两两计算太贵。
          for (let i = 0; i < placed.length; i += 1) {
            const p = placed[i].point
            for (let j = i + 1; j < placed.length; j += 1) {
              const q = placed[j].point
              let dx = q.x - p.x
              let dy = q.y - p.y
              let dz = q.z - p.z
              let dist2 = dx * dx + dy * dy + dz * dz
              if (dist2 > repulsionCutoff * repulsionCutoff) continue
              if (dist2 < 1e-6) {
                dx = 0.01 + (i % 7) * 0.001
                dy = 0.005 + (j % 5) * 0.001
                dz = 0.007 + ((i + j) % 5) * 0.001
                dist2 = dx * dx + dy * dy + dz * dz
              }
              const dist = Math.sqrt(dist2)
              let strength = Math.min(3.0, repulsionBase / Math.max(25, dist2)) * repulsionGain
              if (dist < minSep) strength += (minSep - dist) * 0.06
              strength *= step
              const nx = dx / dist
              const ny = dy / dist
              const nz = dz / dist
              // 垂直方向只给 42% 的斥力：让盘在水平面展开，而不是鼓成球。
              disp[i].x -= nx * strength
              disp[i].y -= ny * strength * 0.42
              disp[i].z -= nz * strength
              disp[j].x += nx * strength
              disp[j].y += ny * strength * 0.42
              disp[j].z += nz * strength
            }
          }

          // 2) 弹簧：边把相关记忆拉近；tag 边很弱，避免整张图缩成一团。
          for (const spring of springs) {
            const p = placed[spring.a].point
            const q = placed[spring.b].point
            let dx = q.x - p.x
            let dy = q.y - p.y
            let dz = q.z - p.z
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6
            let pull = 0
            if (dist > spring.rest) pull = Math.min(4.2, (dist - spring.rest) * springGain * spring.weight)
            else if (dist < spring.rest * 0.72) pull = -Math.min(2, (spring.rest * 0.72 - dist) * 0.02 * spring.weight)
            if (!pull) continue
            const nx = (dx / dist) * pull * step
            const ny = (dy / dist) * pull * step * 0.5
            const nz = (dz / dist) * pull * step
            disp[spring.a].x += nx
            disp[spring.a].y += ny
            disp[spring.a].z += nz
            disp[spring.b].x -= nx
            disp[spring.b].y -= ny
            disp[spring.b].z -= nz
          }

          // 3) 层约束：只约束水平半径——层是「盘」，不是球壳。
          // 4) 类约束：沿切向推回「扇区 + 随半径扭转」的旋臂。
          // 5) 垂直向盘面收，保持薄盘。
          placed.forEach(function (item, index) {
            const p = item.point
            const band = L1_LAYERS[item.layer]
            const horizontal = Math.sqrt(p.x * p.x + p.z * p.z)
            if (!free && horizontal > 1e-6) {
              const radial = ((band.target - horizontal) * 0.06 * step) / horizontal
              disp[index].x += p.x * radial
              disp[index].z += p.z * radial
            }
            if (horizontal > 1e-6 && !free) {
              const angle = Math.atan2(p.z, p.x)
              const desired = sectorOf(item.group)
                + (horizontal / L1_SPIRAL_SCALE) * twistOf(item.group)
                + layerPhaseOf(item.layer)
              let diff = wrapAngle(desired - angle)
              // 走廊内不施力：节点可以错落地飘，只有漂出手臂范围才往回拉。
              if (arcDeadZone) {
                if (Math.abs(diff) <= arcDeadZone) diff = 0
                else diff -= Math.sign(diff) * arcDeadZone
              }
              const tangent = diff * horizontal * 0.012 * step
              disp[index].x += -Math.sin(angle) * tangent
              disp[index].z += Math.cos(angle) * tangent
            }
            disp[index].y -= p.y * (free ? 0.03 : 0.05) * step
            disp[index].x -= p.x * (free ? 0.0004 : 0.0006) * step
            disp[index].z -= p.z * (free ? 0.0004 : 0.0006) * step
          })

          // 6) 退火后按最大步长落位，并把垂直方向夹在薄盘厚度内。
          placed.forEach(function (item, index) {
            const d = disp[index]
            const move = Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z)
            const scale = move > maxMove ? maxMove / move : 1
            const band = L1_LAYERS[item.layer]
            const thickness = free ? 70 : band.thickness
            item.point.x += d.x * scale
            item.point.y = GALAXY3D.clamp(item.point.y + d.y * scale, -thickness, thickness)
            item.point.z += d.z * scale
            // 扇形模式：把角度硬夹在组扇区内，保证「一组一条扇形」的读法。
            if (!organic) {
              const horizontal = Math.hypot(item.point.x, item.point.z)
              if (horizontal > 1e-6) {
                const center = sectorOf(item.group)
                const angle = Math.atan2(item.point.z, item.point.x)
                const half = sectorSize * 0.45
                const diff = clamp(wrapAngle(angle - center), -half, half)
                item.point.x = Math.cos(center + diff) * horizontal
                item.point.z = Math.sin(center + diff) * horizontal
              }
            }
          })
        }

        // 收尾：保证视觉上不重叠（布局单位 ≈ 屏幕像素 / 1.2）。
        // 节点多时这一步也按点数减少轮数，避免 O(n²) 松弛成为第二个瓶颈。
        const finalPoints = placed.map(function (item) { return item.point })
        relaxPoints(finalPoints, {
          minDistance: 16,
          iterations: placed.length > 400 ? 18 : 30,
        })
        if (layoutStyle === 'comet') {
          // 沿默认视角的屏幕水平方向拉长，能充分利用画布宽度，尾巴不容易被底部面板挡住。
          const axis = defaultCamera('l1', nodes.length).yaw
          stretchCloud(finalPoints, { stretch: cometStretch, squash: 0.8, swirl: 0.3, limit: 400, axis: axis })
          staggerComet(placed)
        }

        const layout = makeResult()
        l1Cache = { signature: signature, layout: layout }
        return layout
      }

      /**
       * 把「相对视口中心的屏幕像素偏移」换算成相机目标平面上的世界偏移。
       * 用于滚轮缩放到光标：target 按 (1 - 缩放比) 平移，光标下的点尽量不动。
       */
      function screenOffsetToWorld(dxPixels, dyPixels, camera) {
        const distance = Number(camera && camera.distance) || 0
        const focal = Number(camera && camera.focal) || 1000
        const yaw = Number(camera && camera.yaw) || 0
        const pitch = Number(camera && camera.pitch) || 0
        const sx = ((Number(dxPixels) || 0) / focal) * distance
        const sy = (-(Number(dyPixels) || 0) / focal) * distance
        const cp = Math.cos(pitch)
        const sp = Math.sin(pitch)
        const cy = Math.cos(yaw)
        const syw = Math.sin(yaw)
        // 逆旋转：先反 pitch，再反 yaw。
        const y1 = sy * cp
        const z1 = -sy * sp
        return {
          x: sx * cy - z1 * syw,
          y: y1,
          z: sx * syw + z1 * cy,
        }
      }

      function pickNode(projected, x, y) {
        let best = null
        let bestDepth = Infinity
        for (const entry of projected) {
          const p = entry.projected
          if (!p) continue
          const radius = Math.max(8, (entry.star.radius || 4) * p.scale * 1.7 + 4)
          const dx = p.x - x
          const dy = p.y - y
          if (dx * dx + dy * dy > radius * radius) continue
          if (p.depth < bestDepth) {
            best = entry
            bestDepth = p.depth
          }
        }
        return best
      }

      /**
       * M-12 前后遮挡：输入按「远 → 近」排好序的投影节点，返回被更近节点盖住的程度。
       * items: [{ key, x, y, radius, depth, special }]
       * 返回 { key: { by, coverage } }；coverage 0–1，1 = 完全被盖住。
       * special（悬停/选中/中心）不参与被遮挡，保证交互可见。
       */
      function occlusionMap(items, options) {
        const list = Array.isArray(items)
          ? items.filter(function (item) {
            return item && Number.isFinite(item.x) && Number.isFinite(item.y) && Number(item.radius) > 0
          })
          : []
        const minCoverage = clamp(Number(options && options.minCoverage) || 0.08, 0.01, 1)
        const out = {}
        for (let i = 0; i < list.length; i += 1) {
          const far = list[i]
          if (far.special) continue
          let best = 0
          let by = ''
          for (let j = i + 1; j < list.length; j += 1) {
            const near = list[j]
            // 只允许更近的节点遮挡更远的；深度没有单调时跳过。
            if (Number(near.depth) > Number(far.depth)) continue
            if (Number(near.radius) < Number(far.radius) * 0.85) continue
            const dx = near.x - far.x
            const dy = near.y - far.y
            const distance = Math.sqrt(dx * dx + dy * dy)
            const core = Math.max(1, Number(near.radius) * 0.9)
            const reach = core + Number(far.radius) * 0.8
            let coverage = 0
            if (distance <= core) coverage = 1
            else if (distance < reach) coverage = (reach - distance) / (reach - core)
            if (coverage > best) {
              best = coverage
              by = near.key
            }
          }
          if (best >= minCoverage && by) {
            out[far.key] = { by: by, coverage: Math.round(best * 100) / 100 }
          }
        }
        return out
      }

      /**
       * M-12 深度穿插：节点与边用同一个「远 → 近」顺序绘制。
       * 边的深度取两端中较远的那个，这样它会被更近的节点盖住，而不会被远节点压住。
       */
      function depthOrder(nodes, edges) {
        const ops = []
        for (const node of nodes || []) {
          if (!node) continue
          ops.push({ kind: 'node', key: node.key, depth: Number(node.depth) || 0, value: node.value })
        }
        for (const edge of edges || []) {
          if (!edge) continue
          ops.push({ kind: 'edge', key: edge.key, depth: Number(edge.depth) || 0, value: edge.value })
        }
        ops.sort(function (left, right) {
          if (right.depth !== left.depth) return right.depth - left.depth
          // 同深度时边先画，节点压在上面。
          if (left.kind === right.kind) return 0
          return left.kind === 'edge' ? -1 : 1
        })
        return ops
      }

      return {
        TAU: TAU,
        clamp: clamp,
        hash01: hash01,
        defaultCamera: defaultCamera,
        projectPoint: projectPoint,
        screenOffsetToWorld: screenOffsetToWorld,
        lodFor: lodFor,
        labelPlan: labelPlan,
        labelScore: labelScore,
        occlusionMap: occlusionMap,
        depthOrder: depthOrder,
        frameSummary: frameSummary,
        starfieldLayers: starfieldLayers,
        layoutL0: layoutL0,
        layoutL1: layoutL1,
        groupPlan: groupPlanOf,
        groupModes: GROUP_MODES,
        pickNode: pickNode,
      }
    })()

    function galaxyHexToRgba(hex, alpha) {
      const value = String(hex || '').replace('#', '')
      if (value.length !== 6) return 'rgba(207,216,230,' + alpha + ')'
      const number = parseInt(value, 16)
      return 'rgba(' + ((number >> 16) & 255) + ',' + ((number >> 8) & 255) + ',' + (number & 255) + ',' + alpha + ')'
    }

    const GALAXY_EDGE_STYLE = {
      link: { stroke: '#7fe9ff', opacity: 0.8, width: 1.6, dash: null },
      superseded: { stroke: '#ff8a8a', opacity: 0.9, width: 1.6, dash: [6, 4] },
      tag: { stroke: 'rgba(150,225,255,0.7)', opacity: 0.3, width: 0.95, dash: null },
      conflict: { stroke: '#ff8a8a', opacity: 0.85, width: 1.4, dash: [2, 3] },
    }
    const GALAXY_COLORS = { semantic: '#7fc4ff', procedural: '#ffe08a', episodic: '#ff9f6e' }
    const GALAXY_GROUP_COLORS = ['#7fc4ff', '#ffe08a', '#ff9f6e', '#b59cff', '#5eead4', '#ff8fb1', '#a3e635', '#c9d4e3']

    /** 分组颜色：kind 沿用固定的语义/程序/情景色，其它维度按分组顺序取调色板。 */
    function galaxyGroupColor(groupBy, key, groups) {
      if (groupBy === 'kind') return GALAXY_COLORS[key] || STAR_FALLBACK
      const list = Array.isArray(groups) ? groups : []
      const index = list.findIndex(function (group) { return group.key === key })
      return GALAXY_GROUP_COLORS[(index < 0 ? 0 : index) % GALAXY_GROUP_COLORS.length]
    }

    /**
     * 星图 3D 引擎。只依赖 Canvas 2D。
     * 返回的 setData / setInteraction / resetView / destroy 都做了空实现兜底，
     * 这样即使浏览器不给 2D context，React 侧也不会炸。
     */
    function createGalaxy3D(options) {
      const host = options && options.host
      if (!host || typeof document === 'undefined') {
        return { setData: function () {}, setInteraction: function () {}, setAutoRotate: function () {}, setSpread: function () {}, resetView: function () {}, destroy: function () {} }
      }
      const mode = options.mode === 'l1' ? 'l1' : 'l0'
      const callbacks = {
        onHover: options.onHover || function () {},
        onSelect: options.onSelect || function () {},
        onOpen: options.onOpen || function () {},
        onClear: options.onClear || function () {},
        onUnavailable: options.onUnavailable || function () {},
        onStats: options.onStats || function () {},
      }

      const canvas = document.createElement('canvas')
      canvas.className = 'dsh-galaxy-canvas'
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', mode === 'l0' ? '联系人星图' : '记忆星图')
      canvas.tabIndex = 0
      const ctx = canvas.getContext('2d', { alpha: true })
      if (!ctx) {
        callbacks.onUnavailable()
        return { setData: function () {}, setInteraction: function () {}, setAutoRotate: function () {}, setSpread: function () {}, resetView: function () {}, destroy: function () {} }
      }
      host.appendChild(canvas)

      const grade = document.createElement('div')
      grade.className = 'dsh-galaxy-grade'
      host.appendChild(grade)
      const vignette = document.createElement('div')
      vignette.className = 'dsh-galaxy-vignette'
      host.appendChild(vignette)

      const bloomCanvas = document.createElement('canvas')
      const bloomCtx = bloomCanvas.getContext('2d')

      let width = 0
      let height = 0
      let dpr = 1
      let viewport = { cx: 0, cy: 0 }
      let camera = null
      let defaultCam = null
      let cameraInitialized = false
      let sceneNodes = []
      let sceneById = new Map()
      let centerNode = null
      let projected = []
      let rawNodes = []
      let rawEdges = []
      let tDays = 0
      let edgeOn = {}
      let hoverId = null
      let selectId = null
      let neighbors = new Set()
      let drag = null
      let pinch = null
      let activePointers = new Map()
      let velYaw = 0
      let velPitch = 0
      let tween = null
      let autoRotate = false
      let spread = 1
      let labelDensity = (function () {
        const initial = options && options.labelDensity != null ? Number(options.labelDensity) : 24
        return Math.max(0, Math.min(48, Math.floor(Number.isFinite(initial) ? initial : 24)))
      })()
      // M-12：前后遮挡默认开；关掉就退回「所有边先画、节点后画」的旧观感。
      let occlusionEnabled = !(options && options.occlusion === false)
      let needsRender = true
      let raf = 0
      let disposed = false
      let labelBoxes = []
      let starfield = { near: [], far: [] }
      let orbitRings = []
      const spriteCache = new Map()
      const farCanvas = document.createElement('canvas')
      let farCtx = farCanvas.getContext('2d')
      let farKey = ''
      let frameTimes = []
      let lastFrameAt = 0
      let lastStatsAt = 0
      let renderStats = { sprites: 0, points: 0, edges: 0 }

      const motionQuery = (typeof window !== 'undefined' && window.matchMedia)
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null
      let reduced = Boolean(motionQuery && motionQuery.matches)

      function now() {
        return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
      }

      function cloneCamera(source) {
        return {
          yaw: source.yaw,
          pitch: source.pitch,
          distance: source.distance,
          target: { x: source.target.x, y: source.target.y, z: source.target.z },
          focal: source.focal,
          near: source.near,
          minDistance: source.minDistance,
          maxDistance: source.maxDistance,
        }
      }

      function getSprite(color) {
        const key = String(color || '#cfd8e6')
        if (spriteCache.has(key)) return spriteCache.get(key)
        const size = 128
        const sprite = document.createElement('canvas')
        sprite.width = size
        sprite.height = size
        const spriteCtx = sprite.getContext('2d')
        if (!spriteCtx) return sprite
        const gradient = spriteCtx.createRadialGradient(64, 64, 0, 64, 64, 64)
        gradient.addColorStop(0, 'rgba(255,255,255,1)')
        gradient.addColorStop(0.16, 'rgba(255,255,255,.98)')
        gradient.addColorStop(0.38, galaxyHexToRgba(key, 0.95))
        gradient.addColorStop(0.62, galaxyHexToRgba(key, 0.38))
        gradient.addColorStop(0.82, galaxyHexToRgba(key, 0.12))
        gradient.addColorStop(1, galaxyHexToRgba(key, 0))
        spriteCtx.fillStyle = gradient
        spriteCtx.fillRect(0, 0, size, size)
        spriteCache.set(key, sprite)
        return sprite
      }

      function makeStarfield() {
        starfield = GALAXY3D.starfieldLayers({ seed: 20261112 })
        farKey = ''
      }

      function updateNeighbors() {
        neighbors = new Set()
        if (!hoverId) return
        neighbors.add(hoverId)
        for (const edge of rawEdges) {
          if (edge.source === hoverId) neighbors.add(edge.target)
          else if (edge.target === hoverId) neighbors.add(edge.source)
        }
      }

      function setData(data) {
        if (!data) return
        tDays = Number(data.tDays) || 0
        edgeOn = data.edgeOn && typeof data.edgeOn === 'object' ? data.edgeOn : {}
        rawNodes = Array.isArray(data.nodes) ? data.nodes : []
        rawEdges = Array.isArray(data.edges) ? data.edges : []
        sceneNodes = []
        sceneById = new Map()

        if (mode === 'l0') {
          const layout = GALAXY3D.layoutL0(rawNodes)
          const colors = [GALAXY_COLORS.semantic, GALAXY_COLORS.procedural, GALAXY_COLORS.episodic]
          orbitRings = (layout.rings || []).map(function (ring) { return ring.points })
          layout.contacts.forEach(function (item, index) {
            const node = item.node
            const bucket = node.personaId ? Math.floor(depthOf(node.personaId) * 3) % 3 : index % 3
            const count = Number(node.count) || 0
            const star = {
              node: node,
              point: item.point,
              radius: 5 + Math.min(9, Math.sqrt(count) * 2.2),
              color: colors[bucket],
              label: node.label || node.name || '联系人',
              kind: node.kind === 'room' ? 'room' : 'contact',
              count: count,
              room: node.kind === 'room',
            }
            sceneNodes.push(star)
            sceneById.set(node.id, star)
          })
          if (layout.owner) {
            const owner = layout.owner
            const star = {
              node: owner.node,
              point: owner.point,
              radius: owner.radius,
              color: '#ffe9c7',
              label: owner.node.label || '主人',
              kind: 'owner',
              count: Number(owner.node.count) || 0,
            }
            sceneNodes.push(star)
            sceneById.set(star.node.id, star)
          }
          centerNode = null
          defaultCam = layout.camera
        } else {
          orbitRings = []
          const groupBy = data.groupBy || 'kind'
          const requestedStyle = data.layoutStyle
          const layoutStyle = requestedStyle === 'sector' || requestedStyle === 'free' || requestedStyle === 'comet'
            ? requestedStyle
            : 'organic'
          const layout = GALAXY3D.layoutL1({
            nodes: rawNodes,
            edges: rawEdges,
            center: data.center,
            groupBy: groupBy,
            layoutStyle: layoutStyle,
          })
          layout.placed.forEach(function (item) {
            const node = item.node
            const retention = retentionOf(node, tDays)
            const state = retentionStateOf(retention)
            const archived = node.layer === 'archive' || Boolean(node.invalidAt)
            const gone = state === 'gone' || archived
            const groupKey = item.group || node.kind
            const color = gone ? STAR_RED : galaxyGroupColor(groupBy, groupKey, layout.groups)
            const base = 3 + Math.min(3.2, Math.sqrt(Number(node.useCount) || 0) * 1.2) + 3.2 * retention
            const star = {
              node: node,
              point: item.point,
              radius: Math.max(1.4, base * (gone ? 0.72 : 1) + (node.pinned ? 1.1 : 0)),
              color: color,
              label: String(node.summary || ''),
              kind: node.kind || 'semantic',
              layer: node.layer || 'active',
              retention: retention,
              state: state,
              archived: archived,
              gone: gone,
              pinned: Boolean(node.pinned),
              shared: Boolean(node.sharedWithContacts),
              arm: item.arm,
            }
            sceneNodes.push(star)
            sceneById.set(node.id, star)
          })
          const center = layout.center
          centerNode = {
            node: center.node,
            point: center.point,
            radius: center.radius,
            color: '#ffe9c7',
            label: center.node.label || '主人',
            kind: 'center',
          }
          defaultCam = layout.camera
        }

        if (!cameraInitialized) {
          camera = cloneCamera(defaultCam)
          cameraInitialized = true
        } else {
          camera.distance = GALAXY3D.clamp(camera.distance, camera.minDistance, camera.maxDistance)
          camera.pitch = GALAXY3D.clamp(camera.pitch, -1.3, 1.3)
        }
        if (hoverId && !sceneById.has(hoverId)) {
          hoverId = null
          callbacks.onHover(null)
        }
        if (selectId && !sceneById.has(selectId)) {
          selectId = null
          callbacks.onClear()
        }
        updateNeighbors()
        const label = mode === 'l0' ? '联系人星图' : '记忆星图'
        canvas.setAttribute('aria-label', label + '：' + sceneNodes.length + ' 个星体，可拖拽旋转')
        invalidate()
      }

      function setInteraction(interaction) {
        const nextHover = interaction && interaction.hoveredId && sceneById.has(interaction.hoveredId)
          ? interaction.hoveredId
          : null
        const nextSelect = interaction && interaction.selectedId && sceneById.has(interaction.selectedId)
          ? interaction.selectedId
          : null
        const changed = hoverId !== nextHover || selectId !== nextSelect
        hoverId = nextHover
        selectId = nextSelect
        if (changed) {
          updateNeighbors()
          invalidate()
        }
      }

      function resize() {
        if (disposed) return
        const rect = host.getBoundingClientRect()
        const nextWidth = Math.max(1, Math.round(rect.width || host.clientWidth || 0))
        const nextHeight = Math.max(1, Math.round(rect.height || host.clientHeight || 0))
        const nextDpr = Math.min(2, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1))
        width = nextWidth
        height = nextHeight
        dpr = nextDpr
        canvas.width = Math.round(width * dpr)
        canvas.height = Math.round(height * dpr)
        canvas.style.width = width + 'px'
        canvas.style.height = height + 'px'
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        viewport = { cx: width / 2, cy: height / 2 }
        const bw = Math.max(1, Math.floor(width / 4))
        const bh = Math.max(1, Math.floor(height / 4))
        if (bloomCanvas.width !== bw) bloomCanvas.width = bw
        if (bloomCanvas.height !== bh) bloomCanvas.height = bh
        const fw = Math.max(1, Math.floor(width / 2))
        const fh = Math.max(1, Math.floor(height / 2))
        if (farCanvas.width !== fw) farCanvas.width = fw
        if (farCanvas.height !== fh) farCanvas.height = fh
        farKey = ''
        needsRender = true
        invalidate()
      }

      /** 展开度：只缩放坐标，不改布局；让 owner 能实时把星云拉开/收拢。 */
      function worldPoint(point) {
        if (!point) return point
        if (spread === 1) return point
        return { x: point.x * spread, y: point.y * spread, z: point.z * spread }
      }

      function projectAll() {
        const list = []
        for (const star of sceneNodes) {
          list.push({
            star: star,
            projected: GALAXY3D.projectPoint(worldPoint(star.point), camera, viewport),
          })
        }
        if (centerNode) {
          list.push({
            star: centerNode,
            projected: GALAXY3D.projectPoint(centerNode.point, camera, viewport),
            center: true,
          })
        }
        list.sort(function (left, right) {
          const a = left.projected ? left.projected.depth : -Infinity
          const b = right.projected ? right.projected.depth : -Infinity
          return b - a
        })
        projected = list
      }

      function cameraKey() {
        if (!camera) return ''
        return [
          width, height,
          camera.yaw.toFixed(5), camera.pitch.toFixed(5), camera.distance.toFixed(2),
          camera.target.x.toFixed(2), camera.target.y.toFixed(2), camera.target.z.toFixed(2),
        ].join('|')
      }

      /** 远层星尘：半分辨率离屏画布，只在相机/尺寸变化时重绘，放大后天然更软。 */
      function drawFarStarfield() {
        if (!farCtx) return
        const key = cameraKey()
        if (key && key === farKey) return
        farKey = key
        const fw = farCanvas.width
        const fh = farCanvas.height
        farCtx.setTransform(1, 0, 0, 1, 0, 0)
        farCtx.clearRect(0, 0, fw, fh)
        farCtx.setTransform(0.5, 0, 0, 0.5, 0, 0)
        for (const star of starfield.far || []) {
          const p = GALAXY3D.projectPoint(star, camera, viewport)
          if (!p) continue
          const size = Math.max(0.3, star.size * p.scale)
          farCtx.globalAlpha = star.alpha * p.alpha * 0.72
          farCtx.fillStyle = star.color
          farCtx.fillRect(p.x - size / 2, p.y - size / 2, size, size)
        }
        farCtx.setTransform(1, 0, 0, 1, 0, 0)
        farCtx.globalAlpha = 1
        farCtx.imageSmoothingEnabled = true
      }

      function drawStarfield() {
        drawFarStarfield()
        if (farCanvas.width > 0 && farCanvas.height > 0) {
          ctx.save()
          ctx.globalCompositeOperation = 'lighter'
          ctx.globalAlpha = 0.9
          ctx.imageSmoothingEnabled = true
          ctx.drawImage(farCanvas, 0, 0, width, height)
          ctx.restore()
        }
        ctx.save()
        for (const star of starfield.near || []) {
          const p = GALAXY3D.projectPoint(star, camera, viewport)
          if (!p) continue
          const size = Math.max(0.4, star.size * p.scale)
          ctx.globalAlpha = star.alpha * p.alpha * 0.85
          ctx.fillStyle = star.color
          ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size)
        }
        ctx.restore()
      }

      function drawOrbitRings() {
        if (!orbitRings.length) return
        ctx.save()
        ctx.strokeStyle = 'rgba(111,227,255,.13)'
        ctx.lineWidth = 0.8
        ctx.setLineDash([2, 6])
        for (const ring of orbitRings) {
          ctx.beginPath()
          let started = false
          for (const point of ring) {
            const p = GALAXY3D.projectPoint(point, camera, viewport)
            if (!p) {
              started = false
              continue
            }
            if (!started) {
              ctx.moveTo(p.x, p.y)
              started = true
            } else {
              ctx.lineTo(p.x, p.y)
            }
          }
          ctx.stroke()
        }
        ctx.setLineDash([])
        ctx.restore()
      }

      function drawEdge(edge, a, b) {
        if (mode === 'l1' && edgeOn[edge.kind] === false) return
        const style = mode === 'l0'
          ? { stroke: '#7fe9ff', opacity: 0.32 + Math.min(0.4, (Number(edge.weight) || 1) * 0.06), width: 1 + Math.min(2.4, (Number(edge.weight) || 1) * 0.5), dash: [4, 5] }
          : (GALAXY_EDGE_STYLE[edge.kind] || GALAXY_EDGE_STYLE.tag)
        const focus = Boolean(hoverId) && (edge.source === hoverId || edge.target === hoverId)
        const connected = !hoverId || focus || neighbors.has(edge.source) || neighbors.has(edge.target)
        const depthAlpha = 0.5 + 0.5 * ((a.alpha + b.alpha) / 2)
        const alpha = style.opacity * (connected ? (focus ? 1.15 : 1) : 0.1) * depthAlpha
        const dx = b.x - a.x
        const dy = b.y - a.y
        const length = Math.hypot(dx, dy) || 1
        // 线尽量直：只留很轻的弧度避免多条边完全重叠，太弯反而看不清连接关系。
        const curve = (GALAXY3D.hash01(String(edge.kind || '') + String(edge.source || '') + String(edge.target || '')) - 0.5) * Math.min(9, length * 0.08)
        const cx = (a.x + b.x) / 2 + (-dy / length) * curve
        const cy = (a.y + b.y) / 2 + (dx / length) * curve
        ctx.globalAlpha = alpha
        ctx.strokeStyle = style.stroke
        ctx.lineWidth = style.width * (focus ? 1.8 : 1)
        ctx.lineCap = 'round'
        ctx.setLineDash(style.dash || [])
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.quadraticCurveTo(cx, cy, b.x, b.y)
        ctx.stroke()
        ctx.setLineDash([])
        if (edge.kind === 'superseded') {
          const t = 0.82
          const tx = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * cx + t * t * b.x
          const ty = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * cy + t * t * b.y
          const angle = Math.atan2(b.y - a.y, b.x - a.x)
          ctx.fillStyle = '#ff7a7a'
          ctx.beginPath()
          ctx.moveTo(tx, ty)
          ctx.lineTo(tx - 6 * Math.cos(angle - 0.45), ty - 6 * Math.sin(angle - 0.45))
          ctx.lineTo(tx - 6 * Math.cos(angle + 0.45), ty - 6 * Math.sin(angle + 0.45))
          ctx.closePath()
          ctx.fill()
        }
      }

      function drawRing(x, y, radius, color, alpha, dash) {
        ctx.beginPath()
        ctx.arc(x, y, Math.max(0.5, radius), 0, GALAXY3D.TAU)
        ctx.strokeStyle = color
        ctx.globalAlpha = alpha
        ctx.lineWidth = 1
        ctx.setLineDash(dash || [])
        ctx.stroke()
        ctx.setLineDash([])
      }

      function drawSpikes(x, y, radius, color, alpha) {
        const arm = Math.max(4, radius * 2.5)
        ctx.beginPath()
        ctx.moveTo(x - arm, y)
        ctx.lineTo(x + arm, y)
        ctx.moveTo(x, y - arm)
        ctx.lineTo(x, y + arm)
        ctx.strokeStyle = color
        ctx.globalAlpha = alpha
        ctx.lineWidth = 0.7
        ctx.stroke()
      }

      function drawNodeEntry(entry) {
        const p = entry.projected
        if (!p) return
        const star = entry.star
        const isHover = hoverId === star.node.id
        const isSelected = selectId === star.node.id
        const isCenter = Boolean(entry.center)
        const special = isHover || isSelected || isCenter || star.kind === 'owner'
          || star.pinned || star.shared || star.room
        // M-12：被更近的节点完全盖住就不画；部分遮挡按覆盖度减淡（交互中的节点永不隐藏）。
        const occluded = entry.occlusion && !isHover && !isSelected && !isCenter
        if (occluded && entry.occlusion.coverage >= 0.85) {
          renderStats.occluded += 1
          return
        }
        const occlusionDim = occluded ? 1 - Math.min(0.6, entry.occlusion.coverage * 0.6) : 1
        const dim = hoverId && !neighbors.has(star.node.id) && !isHover ? 0.22 : 1
        const r = Math.max(1.2, star.radius * p.scale * (isHover || isSelected ? 1.12 : 1))
        const alpha = p.alpha * dim * occlusionDim * (star.gone ? 0.62 : 1)
        if (GALAXY3D.lodFor(star, p, { special: special }) === 'point') {
          // 远/小节点退化成 1–2px 点：旋转一大片节点时不再每个都画 sprite + 光晕。
          const size = Math.max(1, Math.min(2.2, r * 0.55))
          ctx.globalAlpha = alpha * 0.9
          ctx.fillStyle = star.color
          ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size)
          renderStats.points += 1
          return
        }
        renderStats.sprites += 1
        const sprite = getSprite(star.color)
        const glowSize = r * (star.kind === 'owner' || star.kind === 'center' ? 5.4 : 5.0)
        ctx.globalCompositeOperation = 'lighter'
        ctx.globalAlpha = alpha * (0.24 + 0.20 * (star.retention == null ? 0.7 : star.retention))
        ctx.drawImage(sprite, p.x - glowSize / 2, p.y - glowSize / 2, glowSize, glowSize)
        ctx.globalAlpha = alpha * 0.86
        const coreSize = r * 2.2
        ctx.drawImage(sprite, p.x - coreSize / 2, p.y - coreSize / 2, coreSize, coreSize)
        ctx.globalCompositeOperation = 'source-over'
        ctx.globalAlpha = 1
        if (isCenter) {
          drawRing(p.x, p.y, r * 1.5, '#ffe9c7', 0.35)
          drawSpikes(p.x, p.y, r, '#ffe9c7', 0.4)
          return
        }
        if (star.room) {
          drawRing(p.x, p.y, r + 3, '#7fd8ff', 0.55 * dim, [2, 3])
        }
        if (star.shared) {
          drawRing(p.x, p.y, r + 3.2, STAR_SHARED, 0.75 * dim)
        }
        if (star.pinned) {
          drawSpikes(p.x, p.y, r * 0.9, '#ffffff', 0.35 * dim)
        }
        if (isSelected) {
          drawRing(p.x, p.y, r + 5.5, '#ffffff', 0.95)
          drawRing(p.x, p.y, r + 9, '#ffffff', 0.18)
          drawSpikes(p.x, p.y, r, '#ffffff', 0.55)
        } else if (isHover) {
          drawRing(p.x, p.y, r + 4.5, '#ffffff', 0.35)
        }
        if (star.kind === 'owner') {
          drawSpikes(p.x, p.y, r * 0.55, '#dff2ff', 0.28)
        }
      }

      /**
       * M-12：节点与边按同一深度顺序绘制（远→近），并计算节点遮挡。
       * 旧实现是「所有边 → 所有节点」，近处的边会被画在远处节点下面；
       * 现在边的深度取较远端点，近处节点能盖住它，远处的边也不会压住近处星。
       */
      function drawScene() {
        renderStats = { sprites: 0, points: 0, edges: 0, occluded: 0 }
        const nodeDraws = []
        const spatial = []
        for (const entry of projected) {
          const p = entry.projected
          if (!p) continue
          const star = entry.star
          const isHover = hoverId === star.node.id
          const isSelected = selectId === star.node.id
          const isCenter = Boolean(entry.center)
          const special = isHover || isSelected || isCenter || star.kind === 'owner'
            || star.pinned || star.shared || star.room
          const radius = Math.max(1.2, star.radius * p.scale * (isHover || isSelected ? 1.12 : 1))
          const key = isCenter ? '__center' : star.node.id
          entry.occlusion = null
          nodeDraws.push({ key: key, depth: p.depth, value: entry })
          spatial.push({ key: key, x: p.x, y: p.y, radius: radius, depth: p.depth, special: special })
        }
        const occlusion = occlusionEnabled ? GALAXY3D.occlusionMap(spatial) : {}
        for (const draw of nodeDraws) draw.value.occlusion = occlusion[draw.key] || null

        const edgeDraws = []
        for (const edge of rawEdges) {
          if (mode === 'l1' && edgeOn[edge.kind] === false) continue
          const source = sceneById.get(edge.source)
          const target = sceneById.get(edge.target)
          if (!source || !target) continue
          const a = GALAXY3D.projectPoint(worldPoint(source.point), camera, viewport)
          const b = GALAXY3D.projectPoint(worldPoint(target.point), camera, viewport)
          if (!a || !b) continue
          edgeDraws.push({
            key: String(edge.kind || '') + '|' + String(edge.source || '') + '|' + String(edge.target || ''),
            depth: Math.max(a.depth, b.depth),
            value: { edge: edge, a: a, b: b },
          })
        }
        renderStats.edges = edgeDraws.length

        const ops = GALAXY3D.depthOrder(nodeDraws, edgeDraws)
        ctx.save()
        for (const op of ops) {
          if (op.kind === 'edge') drawEdge(op.value.edge, op.value.a, op.value.b)
          else drawNodeEntry(op.value)
        }
        ctx.restore()
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'source-over'
      }

      function drawBloom() {
        if (!bloomCtx || width <= 0 || height <= 0) return
        const bw = bloomCanvas.width
        const bh = bloomCanvas.height
        if (!bw || !bh) return
        bloomCtx.setTransform(1, 0, 0, 1, 0, 0)
        bloomCtx.clearRect(0, 0, bw, bh)
        bloomCtx.imageSmoothingEnabled = true
        try { bloomCtx.filter = 'blur(4px)' } catch (error) { bloomCtx.filter = 'none' }
        bloomCtx.drawImage(canvas, 0, 0, bw, bh)
        bloomCtx.filter = 'none'
        ctx.save()
        ctx.globalCompositeOperation = 'lighter'
        ctx.globalAlpha = 0.20
        ctx.drawImage(bloomCanvas, 0, 0, width, height)
        ctx.restore()
      }

      function drawLabels() {
        labelBoxes = []
        // M-12：被更近节点完全盖住的标签不再画，避免「星星被挡住但名字还在」。
        const labelItems = projected.filter(function (entry) {
          return !(entry.occlusion && entry.occlusion.coverage >= 0.85)
        })
        const planned = GALAXY3D.labelPlan(labelItems, {
          limit: Math.max(0, Math.floor(labelDensity)),
          mandatory: function (entry) {
            if (!entry || !entry.star) return false
            const id = entry.star.node ? entry.star.node.id : ''
            return Boolean(entry.center) || id === hoverId || id === selectId || entry.star.kind === 'owner'
          },
          score: GALAXY3D.labelScore,
        })
        const font = '11px "Segoe UI", "Microsoft YaHei", sans-serif'
        for (const entry of planned) {
          const p = entry.projected
          if (!p) continue
          const star = entry.star
          const isHover = hoverId === star.node.id
          const isSelected = selectId === star.node.id
          const isCenter = Boolean(entry.center)
          const text = mode === 'l0'
            ? (star.kind === 'owner' ? star.label + ' · ' + (star.count || 0) : star.label)
            : clip(star.label, 12)
          if (!text) continue
          ctx.font = font
          const textWidth = ctx.measureText(text).width
          const r = Math.max(1.2, star.radius * p.scale)
          const x = GALAXY3D.clamp(p.x + r + 7, 8, Math.max(8, width - textWidth - 8))
          const y = GALAXY3D.clamp(p.y + 3, 12, Math.max(12, height - 8))
          const box = { x: x - 2, y: y - 10, w: textWidth + 4, h: 16 }
          if (!isHover && !isSelected && !isCenter) {
            let overlap = false
            for (const other of labelBoxes) {
              if (box.x < other.x + other.w && box.x + box.w > other.x && box.y < other.y + other.h && box.y + box.h > other.y) {
                overlap = true
                break
              }
            }
            if (overlap) continue
          }
          labelBoxes.push(box)
          ctx.textAlign = 'left'
          ctx.textBaseline = 'middle'
          ctx.globalAlpha = star.gone ? 0.55 : 0.95
          ctx.lineWidth = 3
          ctx.strokeStyle = '#050b14'
          ctx.lineJoin = 'round'
          ctx.strokeText(text, x, y)
          ctx.fillStyle = isSelected ? '#ffffff' : '#cfe4ff'
          ctx.fillText(text, x, y)
        }
        ctx.globalAlpha = 1
      }

      function render() {
        if (!camera || width <= 0 || height <= 0) return
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.clearRect(0, 0, width, height)
        ctx.globalCompositeOperation = 'source-over'
        ctx.globalAlpha = 1
        projectAll()
        drawStarfield()
        drawOrbitRings()
        drawScene()
        drawBloom()
        drawLabels()
      }

      function invalidate() {
        needsRender = true
        if (raf || disposed) return
        raf = (typeof window !== 'undefined' && window.requestAnimationFrame)
          ? window.requestAnimationFrame(frame)
          : setTimeout(frame, 16)
      }

      function frame() {
        raf = 0
        if (disposed) return
        const frameAt = now()
        if (lastFrameAt && frameAt - lastFrameAt > 500) frameTimes = []
        if (lastFrameAt) {
          const delta = frameAt - lastFrameAt
          // 只统计连续渲染；静止后再动起来的第一帧间隔很大，不计入。
          if (delta > 0.5 && delta < 200) {
            frameTimes.push(delta)
            if (frameTimes.length > 90) frameTimes.shift()
          }
        }
        lastFrameAt = frameAt
        let moving = false
        // 自动旋转：hover/选中/拖拽/补间时暂停，减少「看星星时自己在动」的干扰。
        if (autoRotate && !reduced && !drag && !pinch && !tween && !hoverId && !selectId) {
          camera.yaw += 0.0016
          moving = true
          needsRender = true
        }
        if (!drag && !pinch && (Math.abs(velYaw) > 0.0001 || Math.abs(velPitch) > 0.0001)) {
          camera.yaw += velYaw
          camera.pitch = GALAXY3D.clamp(camera.pitch + velPitch, -1.3, 1.3)
          velYaw *= 0.92
          velPitch *= 0.92
          moving = true
          needsRender = true
        }
        if (tween) {
          const t = Math.min(1, (now() - tween.start) / tween.duration)
          const eased = 1 - Math.pow(1 - t, 3)
          camera.yaw = tween.from.yaw + (tween.to.yaw - tween.from.yaw) * eased
          camera.pitch = tween.from.pitch + (tween.to.pitch - tween.from.pitch) * eased
          camera.distance = tween.from.distance + (tween.to.distance - tween.from.distance) * eased
          camera.target.x = tween.from.target.x + (tween.to.target.x - tween.from.target.x) * eased
          camera.target.y = tween.from.target.y + (tween.to.target.y - tween.from.target.y) * eased
          camera.target.z = tween.from.target.z + (tween.to.target.z - tween.from.target.z) * eased
          if (t >= 1) tween = null
          moving = true
          needsRender = true
        }
        if (needsRender) {
          needsRender = false
          render()
        }
        if (moving && frameAt - lastStatsAt > 600 && frameTimes.length >= 6) {
          lastStatsAt = frameAt
          const summary = GALAXY3D.frameSummary(frameTimes)
          callbacks.onStats({
            fps: summary.fps,
            avgMs: summary.avgMs,
            p95Ms: summary.p95Ms,
            nodes: sceneNodes.length,
            edges: renderStats.edges,
            sprites: renderStats.sprites,
            points: renderStats.points,
            occluded: renderStats.occluded,
          })
        }
        if (moving) invalidateFrame()
      }

      function invalidateFrame() {
        if (raf || disposed) return
        raf = (typeof window !== 'undefined' && window.requestAnimationFrame)
          ? window.requestAnimationFrame(frame)
          : setTimeout(frame, 16)
      }

      function resetView() {
        const target = defaultCam || (camera ? cloneCamera(camera) : null)
        if (!target) return
        if (reduced) {
          camera = cloneCamera(target)
          velYaw = 0
          velPitch = 0
          tween = null
          invalidate()
          return
        }
        tween = {
          from: {
            yaw: camera.yaw,
            pitch: camera.pitch,
            distance: camera.distance,
            target: { x: camera.target.x, y: camera.target.y, z: camera.target.z },
          },
          to: cloneCamera(target),
          start: now(),
          duration: 480,
        }
        invalidate()
      }

      /** 相机飞向一个点：默认只平移目标，保持当前距离；可传 distance 拉近。 */
      function focusOn(point, options) {
        if (!camera || !point) return
        const opts = options || {}
        const nextDistance = GALAXY3D.clamp(
          Number(opts.distance) || camera.distance,
          camera.minDistance,
          camera.maxDistance,
        )
        if (reduced) {
          camera.target.x = Number(point.x) || 0
          camera.target.y = Number(point.y) || 0
          camera.target.z = Number(point.z) || 0
          camera.distance = nextDistance
          invalidate()
          return
        }
        tween = {
          from: {
            yaw: camera.yaw,
            pitch: camera.pitch,
            distance: camera.distance,
            target: { x: camera.target.x, y: camera.target.y, z: camera.target.z },
          },
          to: {
            yaw: camera.yaw,
            pitch: camera.pitch,
            distance: nextDistance,
            target: { x: Number(point.x) || 0, y: Number(point.y) || 0, z: Number(point.z) || 0 },
          },
          start: now(),
          duration: Math.max(120, Number(opts.duration) || 420),
        }
        velYaw = 0
        velPitch = 0
        invalidate()
      }

      /**
       * 滚轮缩放到光标：把光标处的屏幕偏移换算成相机目标平面上的世界偏移，
       * 按缩放比例同步平移 target，光标下的点尽量留在原地。
       */
      function zoomAt(clientX, clientY, factor) {
        if (!camera) return
        const before = camera.distance
        const after = GALAXY3D.clamp(before * factor, camera.minDistance, camera.maxDistance)
        if (!Number.isFinite(after) || after === before) return
        const rect = canvas.getBoundingClientRect()
        const px = Number(clientX) - rect.left - width / 2
        const py = Number(clientY) - rect.top - height / 2
        const ratio = after / before
        const offset = GALAXY3D.screenOffsetToWorld(px, py, camera)
        const shift = 1 - ratio
        camera.target.x += offset.x * shift
        camera.target.y += offset.y * shift
        camera.target.z += offset.z * shift
        camera.distance = after
      }

      function hitTest(clientX, clientY) {        if (!projected.length || needsRender) projectAll()
        const rect = canvas.getBoundingClientRect()
        const hit = GALAXY3D.pickNode(projected, clientX - rect.left, clientY - rect.top)
        return hit && !hit.center ? hit : null
      }

      function emitHover(nextId) {
        if (hoverId === nextId) return
        hoverId = nextId
        updateNeighbors()
        invalidate()
        callbacks.onHover(nextId)
      }

      function onPointerDown(event) {
        if (!camera) return
        if (event.button === 2 || event.shiftKey) {
          drag = { mode: 'pan', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false, startTime: now() }
        } else if (event.button === 0) {
          drag = { mode: 'rotate', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false, startTime: now() }
        } else {
          return
        }
        activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
        if (activePointers.size >= 2) {
          const points = Array.from(activePointers.values())
          pinch = {
            distance: Math.max(1, Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)),
            cameraDistance: camera.distance,
          }
          drag = null
        }
        try { canvas.setPointerCapture(event.pointerId) } catch (error) { /* ignore */ }
        canvas.focus()
        canvas.style.cursor = 'grabbing'
        event.preventDefault()
      }

      function onPointerMove(event) {
        if (activePointers.has(event.pointerId)) {
          activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
        }
        if (pinch && activePointers.size >= 2) {
          const points = Array.from(activePointers.values())
          const distance = Math.max(1, Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y))
          camera.distance = GALAXY3D.clamp(pinch.cameraDistance * (pinch.distance / distance), camera.minDistance, camera.maxDistance)
          invalidate()
          return
        }
        if (!drag) {
          const hit = hitTest(event.clientX, event.clientY)
          emitHover(hit ? hit.star.node.id : null)
          canvas.style.cursor = hit ? 'pointer' : 'grab'
          return
        }
        const dx = event.clientX - drag.lastX
        const dy = event.clientY - drag.lastY
        if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) > 4) drag.moved = true
        if (drag.mode === 'rotate') {
          camera.yaw += dx * 0.008
          camera.pitch = GALAXY3D.clamp(camera.pitch + dy * 0.008, -1.3, 1.3)
        } else {
          const k = camera.distance * 0.0016
          const cy = Math.cos(camera.yaw)
          const sy = Math.sin(camera.yaw)
          camera.target.x = GALAXY3D.clamp(camera.target.x - dx * cy * k, -420, 420)
          camera.target.z = GALAXY3D.clamp(camera.target.z + dx * sy * k, -420, 420)
          camera.target.y = GALAXY3D.clamp(camera.target.y + dy * k, -320, 320)
        }
        drag.lastX = event.clientX
        drag.lastY = event.clientY
        drag.lastDx = dx
        drag.lastDy = dy
        invalidate()
      }

      function onPointerUp(event) {
        activePointers.delete(event.pointerId)
        if (pinch) {
          pinch = null
          if (activePointers.size === 0) drag = null
          return
        }
        if (!drag || drag.pointerId !== event.pointerId) return
        const elapsed = now() - drag.startTime
        const wasDrag = drag.moved
        const modeWas = drag.mode
        const lastDx = Number(drag.lastDx) || 0
        const lastDy = Number(drag.lastDy) || 0
        drag = null
        canvas.style.cursor = 'grab'
        if (modeWas === 'rotate' && !wasDrag && elapsed < 500) {
          const hit = hitTest(event.clientX, event.clientY)
          if (hit) {
            const star = hit.star
            if (mode === 'l0') {
              if (star.kind === 'owner') callbacks.onOpen('owner')
              else if ((star.count || 0) > 0) callbacks.onOpen(star.node.id)
            } else {
              callbacks.onSelect(star.node.id)
              // 点选时轻轻把镜头移过去（保持距离，避免突然拉近丢了上下文）。
              focusOn(worldPoint(star.point))
            }
          } else if (mode === 'l1') {
            callbacks.onClear()
          }
        } else if (modeWas === 'rotate' && !reduced) {
          velYaw = GALAXY3D.clamp(lastDx * 0.0006, -0.035, 0.035)
          velPitch = GALAXY3D.clamp(lastDy * 0.0006, -0.035, 0.035)
          invalidateFrame()
        }
      }

      function onWheel(event) {
        if (!camera) return
        event.preventDefault()
        const delta = event.deltaY * (event.deltaMode === 1 ? 16 : (event.deltaMode === 2 ? 100 : 1))
        zoomAt(event.clientX, event.clientY, Math.exp(delta * 0.0012))
        invalidate()
      }

      function onDoubleClick(event) {
        event.preventDefault()
        resetView()
      }

      function onContextMenu(event) {
        event.preventDefault()
      }

      function onPointerLeave() {
        if (!drag && !pinch) emitHover(null)
      }

      function onKeyDown(event) {
        if (!camera) return
        const key = event.key
        if (key === 'r' || key === 'R') {
          resetView()
          event.preventDefault()
          return
        }
        if (key === '+' || key === '=') {
          camera.distance = GALAXY3D.clamp(camera.distance * 0.9, camera.minDistance, camera.maxDistance)
          invalidate()
          event.preventDefault()
          return
        }
        if (key === '-') {
          camera.distance = GALAXY3D.clamp(camera.distance * 1.1, camera.minDistance, camera.maxDistance)
          invalidate()
          event.preventDefault()
          return
        }
        if (key === 'f' || key === 'F') {
          const id = selectId || hoverId
          const star = id ? sceneById.get(id) : null
          if (star) focusOn(worldPoint(star.point))
          event.preventDefault()
          return
        }
        if (key === 'Escape') {
          callbacks.onClear()
          emitHover(null)
          resetView()
          return
        }
        const step = 0.08
        if (key === 'ArrowLeft') { camera.yaw -= step; invalidate(); event.preventDefault() }
        if (key === 'ArrowRight') { camera.yaw += step; invalidate(); event.preventDefault() }
        if (key === 'ArrowUp') { camera.pitch = GALAXY3D.clamp(camera.pitch - step, -1.3, 1.3); invalidate(); event.preventDefault() }
        if (key === 'ArrowDown') { camera.pitch = GALAXY3D.clamp(camera.pitch + step, -1.3, 1.3); invalidate(); event.preventDefault() }
      }

      function onVisibilityChange() {
        if (typeof document === 'undefined') return
        if (document.hidden) {
          if (raf) {
            if (typeof window !== 'undefined' && window.cancelAnimationFrame) window.cancelAnimationFrame(raf)
            else clearTimeout(raf)
            raf = 0
          }
        } else {
          invalidate()
        }
      }

      function onMotionChange(event) {
        reduced = Boolean(event.matches)
        if (reduced) {
          velYaw = 0
          velPitch = 0
          tween = null
        }
      }

      const ro = (typeof ResizeObserver !== 'undefined')
        ? new ResizeObserver(function () { resize() })
        : null
      if (ro) ro.observe(host)
      if (typeof window !== 'undefined') window.addEventListener('resize', resize)
      canvas.addEventListener('pointerdown', onPointerDown)
      canvas.addEventListener('pointermove', onPointerMove)
      canvas.addEventListener('pointerup', onPointerUp)
      canvas.addEventListener('pointercancel', onPointerUp)
      canvas.addEventListener('pointerleave', onPointerLeave)
      canvas.addEventListener('wheel', onWheel, { passive: false })
      canvas.addEventListener('dblclick', onDoubleClick)
      canvas.addEventListener('contextmenu', onContextMenu)
      canvas.addEventListener('keydown', onKeyDown)
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange)
      if (motionQuery && motionQuery.addEventListener) motionQuery.addEventListener('change', onMotionChange)

      makeStarfield()
      resize()
      setTimeout(resize, 30)

      return {
        setData: setData,
        setInteraction: setInteraction,
        setAutoRotate: function (value) {
          const next = value === true
          if (autoRotate === next) return
          autoRotate = next
          if (next) invalidateFrame()
        },
        setSpread: function (value) {
          const next = GALAXY3D.clamp(Number(value) || 1, 0.7, 1.8)
          if (Math.abs(next - spread) < 0.001) return
          spread = next
          invalidate()
        },
        setLabelDensity: function (value) {
          const next = Math.max(0, Math.min(48, Math.floor(Number(value) || 0)))
          if (next === labelDensity) return
          labelDensity = next
          invalidate()
        },
        setOcclusion: function (value) {
          const next = value !== false
          if (next === occlusionEnabled) return
          occlusionEnabled = next
          invalidate()
        },
        resetView: resetView,
        resize: resize,
        destroy: function () {
          disposed = true
          if (raf) {
            if (typeof window !== 'undefined' && window.cancelAnimationFrame) window.cancelAnimationFrame(raf)
            else clearTimeout(raf)
            raf = 0
          }
          if (ro) ro.disconnect()
          if (typeof window !== 'undefined') window.removeEventListener('resize', resize)
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange)
          if (motionQuery && motionQuery.removeEventListener) motionQuery.removeEventListener('change', onMotionChange)
          try { canvas.remove() } catch (error) { /* ignore */ }
          try { grade.remove() } catch (error) { /* ignore */ }
          try { vignette.remove() } catch (error) { /* ignore */ }
        },
      }
    }

    /** React 包装：引擎负责 canvas，HUD 仍由父组件渲染。 */
    function Galaxy3D(props) {
      useStarCss()
      const hostRef = useRef(null)
      const engineRef = useRef(null)
      const propsRef = useRef(props)
      propsRef.current = props

      useEffect(function () {
        const host = hostRef.current
        if (!host) return undefined
        let engine = null
        try {
          engine = createGalaxy3D({
            host: host,
            mode: props.mode,
            labelDensity: props.labelDensity,
            occlusion: props.occlusion !== false,
            onHover: function (id) { if (propsRef.current.onHover) propsRef.current.onHover(id) },
            onSelect: function (id) { if (propsRef.current.onSelect) propsRef.current.onSelect(id) },
            onOpen: function (id) { if (propsRef.current.onOpen) propsRef.current.onOpen(id) },
            onClear: function () { if (propsRef.current.onClear) propsRef.current.onClear() },
            onUnavailable: function () { if (propsRef.current.onUnavailable) propsRef.current.onUnavailable() },
            onStats: function (stats) { if (propsRef.current.onStats) propsRef.current.onStats(stats) },
          })
        } catch (error) {
          if (propsRef.current.onUnavailable) propsRef.current.onUnavailable()
        }
        engineRef.current = engine
        return function () {
          if (engine) engine.destroy()
          engineRef.current = null
        }
      }, [props.mode])

      useEffect(function () {
        if (engineRef.current) engineRef.current.setData(props)
      }, [props.mode, props.nodes, props.edges, props.center, props.tDays, props.edgeOn, props.groupBy, props.layoutStyle])

      useEffect(function () {
        if (engineRef.current) engineRef.current.setInteraction({ hoveredId: props.hoveredId, selectedId: props.selectedId })
      }, [props.hoveredId, props.selectedId])

      useEffect(function () {
        if (engineRef.current) engineRef.current.setAutoRotate(props.autoRotate === true)
      }, [props.autoRotate])

      useEffect(function () {
        if (engineRef.current) engineRef.current.setSpread(props.spread == null ? 1 : props.spread)
      }, [props.spread])

      useEffect(function () {
        if (engineRef.current) engineRef.current.setLabelDensity(props.labelDensity == null ? 24 : props.labelDensity)
      }, [props.labelDensity])

      useEffect(function () {
        if (engineRef.current) engineRef.current.setOcclusion(props.occlusion !== false)
      }, [props.occlusion])

      useEffect(function () {
        if (engineRef.current && props.resetTick) engineRef.current.resetView()
      }, [props.resetTick])

      const labels = (props.nodes || []).map(function (node) {
        return h('span', { key: node.id }, node.label || node.summary || '')
      })
      return h('div', { className: 'dsh-galaxy-host', key: 'galaxy-host' }, [
        h('div', { key: 'layer', ref: hostRef, className: 'dsh-galaxy-layer' }),
        h('div', { key: 'sr', className: 'dsh-galaxy-sr' }, labels),
      ])
    }


    /** L1 记忆星座：游戏化星图舞台（深空 / 浮动星群 / 右侧图例 / 底部滑杆）。 */
    function MemoryGraph(props) {
      useStarCss()
      const data = props.data || { nodes: [], edges: [] }
      // 0.42.0-dev.5：超大库保护。布局按 n·√n 收敛，但绘制仍要限一个上限，
      // 否则 5000+ 条时 SVG 节点/边会把主线程拖住。被裁掉的节点在 HUD 里明确报数。
      const MAX_RENDER_NODES = 1200
      const rawNodes = data.nodes || []
      const nodes = rawNodes.length > MAX_RENDER_NODES
        ? rawNodes.slice().sort(function (left, right) {
          if (Boolean(right.pinned) !== Boolean(left.pinned)) return right.pinned ? 1 : -1
          return (Number(right.useCount) || 0) - (Number(left.useCount) || 0)
            || (Number(right.updatedAt) || 0) - (Number(left.updatedAt) || 0)
        }).slice(0, MAX_RENDER_NODES)
        : rawNodes
      const rawEdges = data.edges || []
      const visibleIds = new Set(nodes.map(function (node) { return String(node.id) }))
      const edges = rawNodes.length > nodes.length
        ? rawEdges.filter(function (edge) {
          return visibleIds.has(String(edge.source)) && visibleIds.has(String(edge.target))
        })
        : rawEdges
      const starmap = props.starmap || {}
      const [scale, setScale] = useState(1)
      const [tx, setTx] = useState(0)
      const [ty, setTy] = useState(0)
      const [edgeOn, setEdgeOn] = useState(function () {
        const saved = starmap.edgeTypes || {}
        return {
          link: saved.link !== false,
          superseded: saved.superseded !== false,
          tag: saved.tag !== false,
          conflict: saved.conflict !== false,
        }
      })
      const [tDays, setTDays] = useState(0)
      const [hoveredId, setHoveredId] = useState(null)
      const [selectedId, setSelectedId] = useState(null)
      const [resetTick, setResetTick] = useState(0)
      const [autoRotate, setAutoRotate] = useState(starmap.autoRotate === true)
      const [labelDensity, setLabelDensity] = useState(
        Number.isFinite(Number(starmap.labelDensity))
          ? Math.max(0, Math.min(48, Math.floor(Number(starmap.labelDensity))))
          : 24,
      )
      const [occlusion, setOcclusion] = useState(starmap.occlusion !== false)
      const [fps, setFps] = useState(0)
      const [spread, setSpread] = useState(1)
      const [groupBy, setGroupBy] = useState('kind')
      const [layoutStyle, setLayoutStyle] = useState('comet')
      const viewMode = props.viewMode === '2d' ? '2d' : '3d'
      const drag = useRef(null)
      const centerKey = data.center ? data.center.id : ''
      // 换会话时把推演和选中态归零，避免串到上一个联系人。
      useEffect(function () {
        setTDays(0)
        setHoveredId(null)
        setSelectedId(null)
      }, [centerKey])

      useEffect(function () {
        setAutoRotate(starmap.autoRotate === true)
      }, [starmap.autoRotate])

      useEffect(function () {
        const next = Number(starmap.labelDensity)
        if (Number.isFinite(next)) setLabelDensity(Math.max(0, Math.min(48, Math.floor(next))))
      }, [starmap.labelDensity])

      useEffect(function () {
        setOcclusion(starmap.occlusion !== false)
      }, [starmap.occlusion])

      function patchStarmap(patch) {
        if (props.onStarmap) props.onStarmap(patch)
      }
      function toggleAutoRotate() {
        const next = !autoRotate
        setAutoRotate(next)
        patchStarmap({ autoRotate: next })
      }
      function changeLabelDensity(value) {
        const next = Math.max(0, Math.min(48, Math.floor(Number(value) || 0)))
        setLabelDensity(next)
        patchStarmap({ labelDensity: next })
      }
      function toggleOcclusion() {
        const next = !occlusion
        setOcclusion(next)
        patchStarmap({ occlusion: next })
      }
      function toggleEdge(kind, checked) {
        const next = Object.assign({}, edgeOn)
        next[kind] = checked
        setEdgeOn(next)
        patchStarmap({ edgeTypes: next })
      }

      const W = 680
      const H = 600
      const CX = W / 2
      const CY = H / 2
      const archivedNodes = nodes.filter(function (node) {
        return node.layer === 'archive' || Boolean(node.invalidAt)
      })
      const activeNodes = nodes.filter(function (node) {
        return !(node.layer === 'archive' || Boolean(node.invalidAt))
      })
      const fewNodes = nodes.length <= 6
      const spectralCounts = { blue: 0, yellow: 0, orange: 0, red: 0 }
      const specialCounts = { shared: 0, pinned: 0 }
      const retention = new Map()
      const retentionCounts = { vivid: 0, faded: 0, trace: 0, gone: 0 }
      for (const node of nodes) {
        const value = retentionOf(node, tDays)
        const state = retentionStateOf(value)
        retention.set(node.id, { value: value, state: state })
        retentionCounts[state] += 1
        if (state === 'gone' || node.layer === 'archive' || node.invalidAt) spectralCounts.red += 1
        else if (node.kind === 'semantic') spectralCounts.blue += 1
        else if (node.kind === 'procedural') spectralCounts.yellow += 1
        else spectralCounts.orange += 1
        if (node.sharedWithContacts) specialCounts.shared += 1
        if (node.pinned) specialCounts.pinned += 1
      }

      // 活跃/核心在螺旋里，归档单独放外环——「遗忘了什么」一眼可见。
      // 横版舞台：横向铺得比纵向宽，星群更贴合宽屏。
      const positions = new Map()
      const maxX = 240
      const maxY = 190
      const ringX = 258
      const ringY = 208
      function primaryTag(node) {
        return (node.tags && node.tags.length) ? node.tags[0] : ''
      }
      const sortedActive = activeNodes.slice().sort(function (left, right) {
        const a = primaryTag(left)
        const b = primaryTag(right)
        if (a === b) return 0
        if (!a) return 1
        if (!b) return -1
        return a < b ? -1 : 1
      })
      const spreadX = maxX / Math.sqrt(Math.max(1, sortedActive.length))
      const spreadY = maxY / Math.sqrt(Math.max(1, sortedActive.length))
      sortedActive.forEach(function (node, index) {
        if (sortedActive.length === 1 && archivedNodes.length === 0) {
          positions.set(node.id, { x: CX, y: CY })
          return
        }
        const angle = index * 2.399963229728653
        const rx = fewNodes ? 110 : spreadX * Math.sqrt(index + 1)
        const ry = fewNodes ? 85 : spreadY * Math.sqrt(index + 1)
        positions.set(node.id, {
          x: CX + Math.cos(angle) * rx,
          y: CY + Math.sin(angle) * ry,
        })
      })
      archivedNodes.forEach(function (node, index) {
        const angle = (Math.PI * 2 * index) / Math.max(1, archivedNodes.length) - Math.PI / 2
        positions.set(node.id, { x: CX + Math.cos(angle) * ringX, y: CY + Math.sin(angle) * ringY })
      })
      // 伪深度投影：同一套布局上叠一层纵向错位，读起来像立方体星域。
      const projected = new Map()
      for (const entry of positions) {
        projected.set(entry[0], Object.assign({}, entry[1], projectStar(entry[1].x, entry[1].y, entry[0])))
      }

      function onWheel(event) {
        event.preventDefault()
        setScale(Math.min(2.2, Math.max(0.6, scale * (event.deltaY > 0 ? 0.9 : 1.1))))
      }
      function onDown(event) { drag.current = { x: event.clientX, y: event.clientY, tx: tx, ty: ty } }
      function onMove(event) {
        if (!drag.current) return
        setTx(drag.current.tx + (event.clientX - drag.current.x))
        setTy(drag.current.ty + (event.clientY - drag.current.y))
      }
      function onUp() { drag.current = null }
      function resetView() {
        setScale(1)
        setTx(0)
        setTy(0)
        setResetTick(function (value) { return value + 1 })
      }

      const EDGE_STYLE = {
        link: { stroke: '#6fe3ff', opacity: 0.55, dash: null, width: 1.3 },
        superseded: { stroke: '#ff7a7a', opacity: 0.7, dash: '5 3', width: 1.3 },
        tag: { stroke: 'rgba(140,220,255,.55)', opacity: 0.18, dash: null, width: 0.8 },
        conflict: { stroke: '#ff7a7a', opacity: 0.6, dash: '2 3', width: 1.1 },
      }
      const EDGE_META = [
        { kind: 'link', label: '引用', color: '#6fe3ff' },
        { kind: 'superseded', label: '取代', color: '#ff7a7a', dash: 'dashed' },
        { kind: 'tag', label: '同标签', color: 'rgba(160,190,220,.6)' },
        { kind: 'conflict', label: '可能冲突', color: '#ff7a7a', dash: 'dotted' },
      ]
      const groupPlan = GALAXY3D.groupPlan(nodes, groupBy)
      const groupModeLabel = (GALAXY3D.groupModes.find(function (mode) { return mode.key === groupBy }) || {}).label || '分组'
      const hoveredNode = hoveredId ? nodes.find(function (node) { return node.id === hoveredId }) : null
      const selectedNode = selectedId ? nodes.find(function (node) { return node.id === selectedId }) : null
      const selectedInfo = selectedNode ? retention.get(selectedNode.id) : null
      const detail = props.detail
      const hoverNeighbors = new Set()
      if (hoveredId) {
        hoverNeighbors.add(hoveredId)
        for (const edge of edges) {
          if (edge.source === hoveredId) hoverNeighbors.add(edge.target)
          else if (edge.target === hoveredId) hoverNeighbors.add(edge.source)
        }
      }

      const scene = [
        h('defs', { key: 'defs' }, [
          h('marker', {
            key: 'arrow', id: 'l1-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5,
            markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse',
          }, h('path', { key: 'p', d: 'M 0 0 L 10 5 L 0 10 z', fill: '#ff7a7a' })),
          starGradient('l1-star-blue', KIND_COLORS.semantic),
          starGradient('l1-star-gold', KIND_COLORS.procedural),
          starGradient('l1-star-orange', KIND_COLORS.episodic),
          starGradient('l1-star-red', STAR_RED, '#7d3f3f'),
          glowGradient('l1-glow-blue', KIND_COLORS.semantic),
          glowGradient('l1-glow-gold', KIND_COLORS.procedural),
          glowGradient('l1-glow-orange', KIND_COLORS.episodic),
          glowGradient('l1-glow-red', STAR_RED),
        ]),
        StarField({ width: W, height: H, seed: 7077, count: 220 }),
      ]
      for (const edge of edges) {
        if (!edgeOn[edge.kind]) continue
        const from = projected.get(edge.source)
        const to = projected.get(edge.target)
        if (!from || !to) continue
        const style = EDGE_STYLE[edge.kind] || EDGE_STYLE.tag
        const connected = !hoveredId || edge.source === hoveredId || edge.target === hoveredId
        scene.push(h('line', {
          key: 'e-' + edge.kind + '-' + edge.source + '-' + edge.target,
          x1: from.x, y1: from.y, x2: to.x, y2: to.y,
          stroke: style.stroke,
          strokeOpacity: style.opacity * (connected ? 1 : 0.12),
          strokeWidth: style.width,
          strokeDasharray: style.dash || undefined,
          markerEnd: edge.kind === 'superseded' ? 'url(#l1-arrow)' : undefined,
        }))
      }
      // 选中的恒星系统：用细白线连到有关系的周围星体。
      if (selectedId) {
        const from = projected.get(selectedId)
        if (from) {
          const seen = new Set()
          for (const edge of edges) {
            if (edge.source !== selectedId && edge.target !== selectedId) continue
            const otherId = edge.source === selectedId ? edge.target : edge.source
            const to = projected.get(otherId)
            if (!to || seen.has(otherId)) continue
            seen.add(otherId)
            scene.push(h('line', {
              key: 'sel-line-' + otherId,
              x1: from.x, y1: from.y, x2: to.x, y2: to.y,
              stroke: '#ffffff', strokeOpacity: 0.18, strokeWidth: 0.6,
            }))
          }
        }
      }
      const drawOrder = nodes.slice().sort(function (left, right) {
        return depthOf(left.id) - depthOf(right.id)
      })
      drawOrder.forEach(function (node) {
        const point = projected.get(node.id)
        if (!point) return
        const archived = node.layer === 'archive' || Boolean(node.invalidAt)
        const info = retention.get(node.id) || { value: 0, state: 'gone' }
        const hovered = hoveredId === node.id
        const selected = selectedId === node.id
        const gone = info.state === 'gone' || archived
        const color = gone ? STAR_RED : (KIND_COLORS[node.kind] || STAR_FALLBACK)
        const gradId = gone ? 'l1-star-red'
          : node.kind === 'procedural' ? 'l1-star-gold'
            : node.kind === 'episodic' ? 'l1-star-orange'
              : 'l1-star-blue'
        const glowId = gone ? 'l1-glow-red'
          : node.kind === 'procedural' ? 'l1-glow-gold'
            : node.kind === 'episodic' ? 'l1-glow-orange'
              : 'l1-glow-blue'
        const dimmed = Boolean(hoveredId) && !hoverNeighbors.has(node.id)
        const starR = Math.max(1.2, (3 + Math.min(3.2, Math.sqrt(Number(node.useCount) || 0) * 1.2) + 3.2 * info.value) * (gone ? 0.72 : 1) + (node.pinned ? 1.1 : 0)) * (hovered || selected ? 1.12 : 1)
        const label = selected || hovered || nodes.length <= 30
        scene.push(h('g', {
          key: node.id,
          style: { cursor: 'pointer', opacity: (dimmed ? 0.22 : 1) * (gone ? 0.62 : 1) },
          onMouseOver: function () { setHoveredId(node.id) },
          onClick: function () {
            setSelectedId(node.id)
            props.onSelect(node.id)
          },
        }, [
          h('circle', {
            key: 'glow', cx: point.x, cy: point.y, r: starR * 2.7,
            fill: 'url(#' + glowId + ')', opacity: 0.55 + 0.45 * info.value, pointerEvents: 'none',
          }),
          h('circle', {
            key: 'rim', cx: point.x, cy: point.y, r: starR * 1.25,
            fill: 'none', stroke: color, strokeOpacity: 0.22 + 0.3 * info.value,
            strokeWidth: 0.5, pointerEvents: 'none',
          }),
          h('circle', {
            key: 'core', cx: point.x, cy: point.y, r: starR,
            fill: 'url(#' + gradId + ')',
          }),
          h('circle', {
            key: 'hot', cx: point.x, cy: point.y, r: Math.max(0.5, starR * 0.18),
            fill: '#ffffff', fillOpacity: Math.max(0.35, Math.min(0.9, 0.45 + 0.35 * info.value)),
            pointerEvents: 'none',
          }),
          node.pinned
            ? h('g', { key: 'pin', pointerEvents: 'none' }, [
              h('line', {
                key: 'h', x1: point.x - starR * 2.6, y1: point.y, x2: point.x + starR * 2.6, y2: point.y,
                stroke: '#ffffff', strokeOpacity: 0.35, strokeWidth: 0.7,
              }),
              h('line', {
                key: 'v', x1: point.x, y1: point.y - starR * 2.6, x2: point.x, y2: point.y + starR * 2.6,
                stroke: '#ffffff', strokeOpacity: 0.35, strokeWidth: 0.7,
              }),
            ])
            : null,
          node.sharedWithContacts
            ? h('circle', {
              key: 'shared', cx: point.x, cy: point.y, r: starR + 3.2,
              fill: 'none', stroke: STAR_SHARED, strokeOpacity: 0.75, strokeWidth: 1,
            })
            : null,
          selected
            ? h('g', { key: 'sel', pointerEvents: 'none' }, [
              starburst(point.x, point.y, starR, '#ffffff', 0.55),
              h('circle', {
                key: 'a', cx: point.x, cy: point.y, r: starR + 5.5,
                fill: 'none', stroke: '#ffffff', strokeOpacity: 0.95, strokeWidth: 1.2,
              }),
              h('circle', {
                key: 'b', cx: point.x, cy: point.y, r: starR + 9,
                fill: 'none', stroke: '#ffffff', strokeOpacity: 0.18, strokeWidth: 2,
              }),
            ])
            : null,
          hovered && !selected
            ? h('circle', {
              key: 'hov', cx: point.x, cy: point.y, r: starR + 4.5,
              fill: 'none', stroke: '#ffffff', strokeOpacity: 0.35, strokeWidth: 0.8,
              pointerEvents: 'none',
            })
            : null,
          h('title', { key: 't' }, node.summary + ' · 留存 ' + Math.round(info.value * 100) + '% · ' + RETENTION_LABELS[info.state]),
          label
            ? h('text', {
              key: 'label', x: Math.min(point.x + starR + 6, W - 96), y: point.y + 3,
              fontSize: 10.5, fill: '#cfe4ff', pointerEvents: 'none',
              paintOrder: 'stroke', stroke: '#050b14', strokeWidth: 3, strokeLinejoin: 'round',
            }, clip(node.summary, 10))
            : null,
        ]))
      })

      const stats = '记忆 ' + nodes.length +
        ' · 清晰 ' + retentionCounts.vivid +
        ' · 模糊 ' + retentionCounts.faded +
        ' · 影子 ' + retentionCounts.trace +
        ' · 沉底 ' + retentionCounts.gone +
        (archivedNodes.length ? ' · 归档 ' + archivedNodes.length : '') +
        (rawNodes.length > nodes.length
          ? ' · 仅绘制 ' + nodes.length + '/' + rawNodes.length + '（按置顶/使用量优先）'
          : (Number(data.total) > nodes.length ? ' · 仅显示 ' + nodes.length + '/' + Number(data.total) : '')) +
        (viewMode === '3d' && fps ? ' · ' + fps + ' fps' : '')

      return h('div', { key: 'stage', style: styles.stage }, [
        h(SpaceDust, { key: 'dust' }),
        h('div', { key: 'main', style: styles.stageMain }, [
          viewMode === '3d'
            ? h(Galaxy3D, {
              key: 'galaxy',
              mode: 'l1',
              nodes: nodes,
              edges: edges,
              center: data.center,
              tDays: tDays,
              edgeOn: edgeOn,
              autoRotate: autoRotate,
              labelDensity: labelDensity,
              occlusion: occlusion,
              spread: spread,
              groupBy: groupBy,
              layoutStyle: layoutStyle,
              hoveredId: hoveredId,
              selectedId: selectedId,
              resetTick: resetTick,
              onHover: setHoveredId,
              onSelect: function (id) { setSelectedId(id); if (props.onSelect) props.onSelect(id) },
              onClear: function () {
                setSelectedId(null)
                if (props.onCloseDetail) props.onCloseDetail()
              },
              onUnavailable: function () { if (props.onViewMode) props.onViewMode('2d') },
              onStats: function (info) { setFps(Math.round(info.fps)) },
            })
            : h('svg', {
              key: 'map',
              viewBox: '0 0 ' + W + ' ' + H,
              style: styles.stageSvg,
              onWheel: onWheel, onMouseDown: onDown, onMouseMove: onMove,
              onMouseUp: onUp, onMouseLeave: function () { onUp(); setHoveredId(null) },
            }, h('g', {
              transform: 'translate(' + (tx + CX * (1 - scale)) + ' ' + (ty + CY * (1 - scale)) + ') scale(' + scale + ')',
            }, scene)),
          nodes.length === 0
            ? h('div', {
              key: 'empty',
              style: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6f8fb2', fontSize: 13, zIndex: 2 },
            }, '这个会话还没有记忆。')
            : null,
          h('div', { key: 'top', style: styles.hudTop }, [
            h('div', { key: 't', style: styles.hudTitle }, '记忆星图'),
            h('div', { key: 's', style: styles.hudStats }, stats),
            h('div', {
              key: 'hint', style: { marginTop: 4, fontSize: 10, color: 'rgba(120,160,205,.6)', letterSpacing: '.05em' },
            }, (tDays ? '推演 +' + tDays + ' 天 · ' : '') + (viewMode === '3d'
              ? '左键拖拽旋转 · 滚轮缩放 · 右键平移 · 点星聚焦 · F/Esc/R'
              : '拖动平移 · 滚轮缩放 · 点星查看')),
          ]),
          h('div', { key: 'actions', style: styles.hudActions }, [
            h('button', { key: 'back', style: styles.hudButton, onClick: props.onClose }, '← 联系人星座'),
            h('select', {
              key: 'group',
              style: styles.hudButton,
              value: groupBy,
              title: '按什么分组（扇区与颜色）',
              'aria-label': '星图分组维度',
              onChange: function (event) { setGroupBy(event.target.value) },
            }, GALAXY3D.groupModes.map(function (mode) {
              return h('option', { key: mode.key, value: mode.key }, mode.label)
            })),
            h('select', {
              key: 'layoutStyle',
              style: styles.hudButton,
              value: layoutStyle,
              title: '排布方式：错落（软引导）/ 扇形（严格分组）/ 自由（无切向与径向约束）/ 拉伸（自由 + 主轴拉长）',
              'aria-label': '星图排布方式',
              onChange: function (event) { setLayoutStyle(event.target.value) },
            }, [
              h('option', { key: 'organic', value: 'organic' }, '错落'),
              h('option', { key: 'sector', value: 'sector' }, '扇形'),
              h('option', { key: 'free', value: 'free' }, '自由'),
              h('option', { key: 'comet', value: 'comet' }, '拉伸'),
            ]),
            h('select', {
              key: 'labels',
              style: styles.hudButton,
              value: labelDensity,
              title: '标签密度：关 / 少（12）/ 标准（24）/ 多（48）',
              'aria-label': '标签密度',
              onChange: function (event) { changeLabelDensity(event.target.value) },
            }, [
              h('option', { key: '0', value: 0 }, '标签：关'),
              h('option', { key: '12', value: 12 }, '标签：少'),
              h('option', { key: '24', value: 24 }, '标签：标准'),
              h('option', { key: '48', value: 48 }, '标签：多'),
            ]),
            h('button', {
              key: 'rotate',
              style: autoRotate ? Object.assign({}, styles.hudButton, { borderColor: 'rgba(111,227,255,.65)', color: '#b9f0ff' }) : styles.hudButton,
              onClick: toggleAutoRotate,
            }, autoRotate ? '自动旋转：开' : '自动旋转'),
            h('button', {
              key: 'occlusion',
              title: '前后遮挡：远处星体被更近的星体盖住时隐藏/减淡，边与节点按深度穿插',
              style: occlusion ? Object.assign({}, styles.hudButton, { borderColor: 'rgba(111,227,255,.65)', color: '#b9f0ff' }) : styles.hudButton,
              onClick: toggleOcclusion,
            }, occlusion ? '遮挡：开' : '遮挡：关'),
            h('button', {
              key: 'mode',
              style: styles.hudButton,
              onClick: function () { if (props.onViewMode) props.onViewMode(viewMode === '3d' ? '2d' : '3d') },
            }, viewMode === '3d' ? '平面' : '3D'),
            h('button', { key: 'reset', style: styles.hudButton, onClick: resetView }, '重置'),
          ]),
          h('div', { key: 'bottom', style: styles.hudBottom }, [
            h('div', { key: 'row', style: styles.hudSliderRow }, [
              h('span', { key: 'l', style: styles.hudLabel }, '时间推演'),
              h('input', {
                key: 's', type: 'range', min: 0, max: 365, step: 1, value: tDays,
                className: 'dsh-star-range',
                'aria-label': '时间推演（往后推的天数）',
                onChange: function (event) { setTDays(Number(event.target.value) || 0) },
                style: { flex: 1, minWidth: 90 },
              }),
              h('span', { key: 'v', style: styles.hudValue }, tDays ? '+' + tDays + ' 天' : '今天'),
            ]),
            h('div', { key: 'ticks', style: styles.hudTicks },
              ['今天', '+30', '+90', '+180', '+365'].map(function (label) {
                return h('span', { key: label }, label)
              })),
            h('div', { key: 'spread', style: styles.hudSliderRow }, [
              h('span', { key: 'l', style: styles.hudLabel }, '展开'),
              h('input', {
                key: 's', type: 'range', min: 70, max: 170, step: 5,
                className: 'dsh-star-range',
                'aria-label': '星云展开度',
                value: Math.round(spread * 100),
                onChange: function (event) { setSpread((Number(event.target.value) || 100) / 100) },
                style: { flex: 1, minWidth: 90 },
              }),
              h('span', { key: 'v', style: styles.hudValue }, Math.round(spread * 100) + '%'),
            ]),
            h('button', {
              key: 'go',
              style: selectedId ? styles.confirm : styles.confirmOff,
              disabled: !selectedId,
              onClick: function () { if (selectedId) props.onSelect(selectedId) },
            }, '查看记忆详情'),
          ]),
        ]),
        h('aside', { key: 'legend', style: styles.stageLegend }, [
          h('div', { key: 'kt', style: styles.legendTitle }, '分组 · ' + groupModeLabel),
          ...groupPlan.groups.map(function (group) {
            const color = galaxyGroupColor(groupBy, group.key, groupPlan.groups)
            return h('div', { key: 'g-' + group.key, style: styles.legendRow }, [
              h('span', {
                key: 'd',
                style: Object.assign({}, styles.legendDot, { background: color, boxShadow: '0 0 8px ' + color }),
              }),
              h('span', { key: 'l' }, group.label),
              h('span', { key: 'n', style: styles.legendCount }, group.count),
            ])
          }),
          groupBy === 'special'
            ? null
            : h('div', { key: 'archived', style: styles.legendRow }, [
              h('span', {
                key: 'd',
                style: Object.assign({}, styles.legendDot, { background: STAR_RED, boxShadow: '0 0 8px ' + STAR_RED }),
              }),
              h('span', { key: 'l' }, '沉底 / 失效'),
              h('span', { key: 'n', style: styles.legendCount }, spectralCounts.red),
            ]),
          h('div', { key: 'lt', style: styles.legendTitle }, '留存'),
          ...RETENTION_STATES.map(function (state) {
            return h('div', { key: 's-' + state.key, style: styles.legendRow }, [
              h('span', { key: 'l', style: { color: '#7fa3c8' } }, state.label),
              h('span', { key: 'n', style: styles.legendCount }, retentionCounts[state.key]),
            ])
          }),
          h('div', { key: 'pt', style: styles.legendTitle }, '特殊标记'),
          h('div', { key: 'shared', style: styles.legendRow }, [
            h('span', {
              key: 'd',
              style: { width: 8, height: 8, borderRadius: 4, border: '1px solid ' + STAR_SHARED, flex: 'none', boxSizing: 'border-box' },
            }),
            h('span', { key: 'l' }, '共享给联系人'),
            h('span', { key: 'n', style: styles.legendCount }, specialCounts.shared),
          ]),
          h('div', { key: 'pinned', style: styles.legendRow }, [
            h('span', { key: 'd', style: { width: 10, color: '#ffffff', fontSize: 9, lineHeight: '10px', flex: 'none' } }, '✦'),
            h('span', { key: 'l' }, '置顶'),
            h('span', { key: 'n', style: styles.legendCount }, specialCounts.pinned),
          ]),
          h('div', { key: 'rt', style: styles.legendTitle }, '关系'),
          ...EDGE_META.map(function (meta) {
            const count = edges.filter(function (edge) { return edge.kind === meta.kind }).length
            return h('label', { key: meta.kind, style: styles.legendRow, title: '显示 / 隐藏该类关系' }, [
              h('input', {
                key: 'c', type: 'checkbox', checked: edgeOn[meta.kind] !== false,
                className: 'dsh-star-check',
                onChange: function (event) {
                  toggleEdge(meta.kind, event.target.checked)
                },
              }),
              h('span', {
                key: 'line',
                style: Object.assign({}, styles.legendLine, {
                  borderTopColor: meta.color,
                  borderTopStyle: meta.dash || 'solid',
                }),
              }),
              h('span', { key: 'l' }, meta.label),
              h('span', { key: 'n', style: styles.legendCount }, count),
            ])
          }),
          h('div', { key: 'st', style: styles.legendTitle }, '选中记忆'),
          detail
            ? h('div', { key: 'card', style: styles.legendCard }, [
              h('div', { key: 'sum', style: { fontSize: 12, color: '#dcecff', fontWeight: 600, lineHeight: 1.35 } }, clip(detail.summary, 22)),
              h('div', { key: 'meta', style: { fontSize: 10.5, color: '#7fa3c8', marginTop: 3 } },
                detail.kindLabel + ' · ' + detail.layerLabel +
                (selectedInfo ? ' · 留存 ' + Math.round(selectedInfo.value * 100) + '%' : '')),
              h('div', {
                key: 'text',
                style: { fontSize: 11, color: '#a8c4e0', marginTop: 5, lineHeight: 1.55, maxHeight: 36, overflow: 'auto', whiteSpace: 'pre-wrap' },
              }, detail.text || ''),
              h('button', {
                key: 'close',
                style: { marginTop: 5, border: 'none', background: 'transparent', color: '#6fa8d8', fontSize: 10.5, cursor: 'pointer', padding: 0 },
                onClick: function () {
                  setSelectedId(null)
                  if (props.onCloseDetail) props.onCloseDetail()
                },
              }, '关闭'),
            ])
            : selectedNode
              ? h('div', { key: 'wait', style: { fontSize: 11, color: '#7fa3c8' } }, '读取中…')
              : h('div', {
                key: 'empty',
                style: { fontSize: 11, color: '#6f8fb2', lineHeight: 1.6 },
              }, '点一颗记忆星，查看类型、层级与全文。'),
          hoveredNode
            ? h('div', { key: 'hover', style: { fontSize: 10.5, color: '#6f8fb2', marginTop: 8, lineHeight: 1.5 } },
              '悬停：' + clip(hoveredNode.summary, 22) + ' · 留存 ' +
              Math.round((retention.get(hoveredNode.id) || { value: 0 }).value * 100) + '%')
            : null,
        ]),
      ])
    }

    /** 独立「星图」页签：L0 联系人星座 + 进入 L1 记忆星座。 */
    function GraphTab(props) {
      const graph = props.graph || { nodes: [], edges: [], sharedCount: 0 }
      const nodes = graph.nodes || []
      const [viewMode, setViewMode] = useState('3d')
      return props.l1
        ? h(MemoryGraph, {
          key: 'l1',
          data: props.l1,
          detail: props.l1Detail,
          settings: props.settings,
          starmap: (props.settings && props.settings.starmap) || {},
          onStarmap: props.onStarmap,
          onSelect: props.onSelectMemory,
          onCloseDetail: props.onCloseDetail,
          onClose: props.onCloseL1,
          viewMode: viewMode,
          onViewMode: setViewMode,
        })
        : h(ContactGraph, {
          key: 'l0',
          nodes: nodes,
          edges: graph.edges || [],
          sharedCount: graph.sharedCount || 0,
          starmap: (props.settings && props.settings.starmap) || {},
          onStarmap: props.onStarmap,
          onOpen: props.onOpenL1,
          viewMode: viewMode,
          onViewMode: setViewMode,
        })
    }

    /** 关系总览：暴露 contacts.budget.list / contacts.summary.list 的只读入口。 */
    function ContactOverviewCard(props) {
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const load = useCallback(async function () {
        setLoading(true)
        setError('')
        try {
          const [budgets, summaries, groups] = await Promise.all([
            call('contacts.budget.list').catch(function () { return { items: [] } }),
            call('contacts.summary.list').catch(function () { return { items: [] } }),
            call('contacts.groupState.list').catch(function () { return { items: [] } }),
          ])
          setData({
            budgets: budgets.items || [],
            summaries: summaries.items || [],
            groups: groups.items || [],
          })
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setLoading(false)
        }
      }, [])
      useEffect(function () { load() }, [load])
      const contacts = props.contacts || []
      const budgets = (data && data.budgets) || []
      const summaries = (data && data.summaries) || []
      const groups = (data && data.groups) || []
      const enabled = budgets.filter(function (item) { return item.enabled === true })
      const warn = enabled.filter(function (item) { return item.state === 'warn' || item.state === 'exhausted' })
      const topBudgets = enabled.slice().sort(function (left, right) {
        return (Number(right.percent) || 0) - (Number(left.percent) || 0)
      }).slice(0, 3)
      const recentSummaries = summaries.slice().sort(function (left, right) {
        return (Number(right.updatedAt || right.generatedAt) || 0) - (Number(left.updatedAt || left.generatedAt) || 0)
      }).slice(0, 3)
      const nameOf = function (sessionId) {
        const entry = contacts.find(function (item) { return item.sessionId === sessionId })
        return (entry && (entry.name || entry.wxid)) || sessionId || '—'
      }
      return h('div', { key: 'overview', className: 'mem-panel', style: { marginBottom: 10 } }, [
        h('div', { key: 'h', className: 'mem-panel-head', style: { marginBottom: 8 } }, [
          h('div', { key: 't', className: 'mem-panel-title' }, '关系总览'),
          h('span', { key: 's', className: 'mem-panel-sub' }, '额度 / 摘要只读入口'),
          h('span', { key: 'sp', className: 'mem-spacer' }),
          h('button', { key: 'r', className: 'mem-btn mem-btn-sm', onClick: load, disabled: loading },
            loading ? '读取中…' : '刷新'),
        ]),
        error ? h('div', { key: 'e', className: 'mem-panel-sub' }, '部分指标读取失败：' + error) : null,
        h('div', { key: 'stats', style: { display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 8 } }, [
          h('span', { key: 'c', className: 'mem-chip' }, ['联系人 ', h('b', { key: 'v' }, String(contacts.length))]),
          h('span', { key: 'b', className: 'mem-chip' }, ['预算启用 ', h('b', { key: 'v' }, String(enabled.length))]),
          h('span', { key: 'w', className: 'mem-chip' }, ['预算预警 ', h('b', { key: 'v' }, String(warn.length))]),
          h('span', { key: 's', className: 'mem-chip' }, ['摘要 ', h('b', { key: 'v' }, String(summaries.length))]),
          h('span', { key: 'g', className: 'mem-chip' }, ['群状态 ', h('b', { key: 'v' }, String(groups.length))]),
        ]),
        topBudgets.length
          ? h('div', { key: 'budgets', style: { marginTop: 2 } }, topBudgets.map(function (item) {
            const percent = Math.max(0, Math.min(100, Number(item.percent) || 0))
            const tone = item.state === 'exhausted' ? ' is-danger' : item.state === 'warn' ? ' is-warn' : ''
            return h('div', { key: item.sessionId, className: 'mem-overview-row' }, [
              h('span', { key: 'n', className: 'name' }, nameOf(item.sessionId)),
              h('span', { key: 'p', className: 'num' }, percent + '% · ' + shortTokens(item.used) + '/' + shortTokens(item.limitTokens)),
              h('span', { key: 'b', style: { width: 90 } }, h('span', {
                className: 'mem-bar' + tone,
                style: { display: 'block' },
              }, h('span', { style: { width: percent + '%' } }))),
              h('button', { key: 'o', className: 'mem-link', onClick: function () { props.onOpen(item.sessionId) } }, '打开'),
            ])
          }))
          : h('div', { key: 'be', className: 'mem-panel-sub' }, '还没有联系人启用 token 预算。'),
        recentSummaries.length
          ? h('div', { key: 'summaries', style: { marginTop: 4 } }, recentSummaries.map(function (item) {
            return h('div', { key: item.sessionId, className: 'mem-overview-row' }, [
              h('span', { key: 'n', className: 'name' }, nameOf(item.sessionId)),
              h('span', { key: 't', className: 'num' }, when(item.updatedAt || item.generatedAt)),
              h('button', { key: 'o', className: 'mem-link', onClick: function () { props.onOpen(item.sessionId) } }, '打开'),
            ])
          }))
          : h('div', { key: 'se', className: 'mem-panel-sub' }, '还没有对话滚动摘要。'),
        groups.length
          ? h('div', { key: 'groups', style: { marginTop: 4 } }, groups.slice().sort(function (left, right) {
            return (Number(right.updatedAt) || 0) - (Number(left.updatedAt) || 0)
          }).slice(0, 3).map(function (item) {
            const energy = Math.round((Number(item.energy) || 0) * 100)
            const topics = Array.isArray(item.topics) ? item.topics.length : 0
            return h('div', { key: item.sessionId, className: 'mem-overview-row' }, [
              h('span', { key: 'n', className: 'name' }, nameOf(item.sessionId)),
              h('span', { key: 'a', className: 'num' }, (item.atmosphere || '未知') + ' · 精力 ' + energy + '% · 话题 ' + topics),
              h('button', { key: 'o', className: 'mem-link', onClick: function () { props.onOpen(item.sessionId) } }, '打开'),
            ])
          }))
          : h('div', { key: 'ge', className: 'mem-panel-sub' }, '还没有群级轻状态。'),
      ])
    }

    function WechatContactsTab(props) {
      const contacts = props.contacts || []
      // 联系人只能绑定自己的专属人格；owner 人格借给联系人不会被 inject 采用。
      function personaOptionsFor(contact) {
        const items = props.personas.items || []
        const own = items
          .filter(function (persona) { return persona.principal === 'contact:' + (contact.wxid || '') })
          .map(function (persona) { return { id: persona.id, name: persona.name } })
        return [{ id: '', name: '默认轻角色' }].concat(own)
      }
      const [editing, setEditing] = useState(null)
      const [draft, setDraft] = useState(null)
      const [saving, setSaving] = useState(false)
      const [familiarityDirty, setFamiliarityDirty] = useState(false)
      const [error, setError] = useState('')
      const [moodInfo, setMoodInfo] = useState(null)
      const [moodHistory, setMoodHistory] = useState([])
      const [usageInfo, setUsageInfo] = useState(null)
      const [summaryInfo, setSummaryInfo] = useState(null)
      const [summaryBusy, setSummaryBusy] = useState(false)
      const [summaryNote, setSummaryNote] = useState('')
      const [suggestInfo, setSuggestInfo] = useState(null)
      const [suggestBusy, setSuggestBusy] = useState(false)
      const [suggestChecked, setSuggestChecked] = useState({})
      const [suggestNote, setSuggestNote] = useState('')
      const [roomState, setRoomState] = useState(null)
      const [roomBusy, setRoomBusy] = useState(false)
      const [continuity, setContinuity] = useState(null)
      const [budgetBusy, setBudgetBusy] = useState(false)
      const [adjustUsed, setAdjustUsed] = useState('')

      useEffect(function () {
        if (!editing) {
          setMoodInfo(null); setMoodHistory([]); setUsageInfo(null); setSummaryInfo(null); setSummaryNote('')
          setSuggestInfo(null); setSuggestChecked({}); setSuggestNote('')
          setRoomState(null)
          setContinuity(null)
          return undefined
        }
        const contact = contacts.find(function (item) { return item.sessionId === editing })
        let cancelled = false
        if (contact && contact.kind === 'room') {
          call('contacts.groupState.get', { sessionId: editing }).then(function (data) {
            if (!cancelled) setRoomState(data)
          }).catch(function () { if (!cancelled) setRoomState(null) })
        } else if (!cancelled) {
          setRoomState(null)
        }
        call('contacts.summary.get', { sessionId: editing }).then(function (data) {
          if (!cancelled) setSummaryInfo(data)
        }).catch(function () { if (!cancelled) setSummaryInfo(null) })
        call('contacts.continuity.get', { sessionId: editing }).then(function (data) {
          if (!cancelled) setContinuity(data)
        }).catch(function () { if (!cancelled) setContinuity(null) })
        if (!contact || contact.kind === 'room' || !contact.wxid) {
          setMoodInfo(null); setUsageInfo(null)
          return function () { cancelled = true }
        }
        call('mood.get', { principal: 'contact:' + contact.wxid }).then(function (data) {
          if (!cancelled) setMoodInfo(data)
        }).catch(function () { if (!cancelled) setMoodInfo(null) })
        call('mood.history', { principal: 'contact:' + contact.wxid, limit: 240 }).then(function (data) {
          if (!cancelled) setMoodHistory(data.items || [])
        }).catch(function () { if (!cancelled) setMoodHistory([]) })
        call('usage.principal', { principal: 'contact:' + contact.wxid }).then(function (data) {
          if (!cancelled) setUsageInfo(data)
        }).catch(function () { if (!cancelled) setUsageInfo(null) })
        return function () { cancelled = true }
      }, [editing, contacts])

      function joinList(value) {
        return (Array.isArray(value) ? value : [])
          .map(function (item) { return item && typeof item === 'object' ? item.text : item })
          .filter(Boolean)
          .join('、')
      }
      function splitList(value) {
        return String(value || '').split(/[,，、\n]+/).map(function (item) { return item.trim() }).filter(Boolean)
      }
      function openEditor(contact) {
        const style = contact.style || {}
        const delay = Array.isArray(style.delayMs) ? style.delayMs : [800, 2200]
        setError('')
        setEditing(contact.sessionId)
        setFamiliarityDirty(false)
        setAdjustUsed('')
        setDraft({
          familiarity: String(contact.relationship && contact.relationship.familiarity != null
            ? contact.relationship.familiarity
            : 0.3),
          profile: {
            nickname: (contact.profile && contact.profile.nickname) || '',
            relation: (contact.profile && contact.profile.relation) || '',
            preferences: joinList(contact.profile && contact.profile.preferences),
            boundaries: joinList(contact.profile && contact.profile.boundaries),
            recentTopics: joinList(contact.profile && contact.profile.recentTopics),
            commitments: joinList(contact.profile && contact.profile.commitments),
            notes: (contact.profile && contact.profile.notes) || '',
          },
          style: {
            formality: style.formality || 'auto',
            length: style.length || 'short',
            emoji: style.emoji || 'off',
            split: style.split || 'auto',
            delayMin: String(delay[0] || 800),
            delayMax: String(delay[1] || 2200),
            phrases: joinList(style.phrases),
            emojiHints: joinList(style.emojiHints),
          },
          proactive: {
            mode: contact.proactive?.mode || (contact.proactive?.enabled === true ? 'auto' : 'off'),
            minGapHours: String(contact.proactive?.minGapHours || 24),
            quietFrom: contact.proactive?.quietFrom || '22:00',
            quietTo: contact.proactive?.quietTo || '09:00',
            maxPerDay: String(contact.proactive?.maxPerDay || 1),
          },
          budget: {
            enabled: contact.budget?.enabled === true,
            limitTokens: String(contact.budget?.limitTokens != null ? contact.budget.limitTokens : 200000),
            period: contact.budget?.period || 'monthly',
          },
        })
      }
      function closeEditor() {
        setEditing(null)
        setDraft(null)
        setFamiliarityDirty(false)
        setError('')
      }
      function patchFamiliarity(value) {
        setDraft(function (prev) { return Object.assign({}, prev, { familiarity: value }) })
        setFamiliarityDirty(true)
      }
      function patchProfile(key, value) {
        setDraft(function (prev) { return Object.assign({}, prev, { profile: Object.assign({}, prev.profile, { [key]: value }) }) })
      }
      async function suggestTopics() {
        if (!editing) return
        try {
          const res = await call('contacts.topics.suggest', { sessionId: editing, limit: 8 })
          const text = (res.topics || []).map(function (item) { return item.text }).join('、')
          if (!text) { setError('最近 30 天没有可提取的话题标签'); return }
          patchProfile('recentTopics', text)
          setError('')
          const cfg = results[7].settings || {}
          setModelDraft({
            provider: (cfg.daily && cfg.daily.provider) || '',
            model: (cfg.daily && cfg.daily.model) || '',
          })
        } catch (err) {
          setError(String(err.message || err))
        }
      }
      async function refreshSummary() {
        if (!editing) return
        setSummaryBusy(true)
        setSummaryNote('')
        try {
          const res = await call('contacts.summary.refresh', { sessionId: editing, force: true })
          setSummaryInfo({ item: res.item || null, config: (summaryInfo && summaryInfo.config) || null })
          if (res.skipped === 'too-short') setSummaryNote('消息太少，暂时没有可总结的内容。')
          else if (res.skipped === 'no-model') setSummaryNote('没有配置模型；可先在设置里配置巩固/日记模型。')
          else if (res.fallback) setSummaryNote('没有可用模型，先写了最近几句原话的摘录。')
          else if (res.item) setSummaryNote('已更新。')
        } catch (err) {
          setSummaryNote(String(err.message || err))
        } finally {
          setSummaryBusy(false)
        }
      }
      async function clearSummary() {
        if (!editing) return
        if (!window.confirm('清除这个联系人的对话滚动摘要？聊天记录本身不会删除。')) return
        setSummaryBusy(true)
        setSummaryNote('')
        try {
          await call('contacts.summary.clear', { sessionId: editing, confirm: true })
          setSummaryInfo({ item: null, config: (summaryInfo && summaryInfo.config) || null })
          setSummaryNote('已清除；下次有新消息会重新生成。')
        } catch (err) {
          setSummaryNote(String(err.message || err))
        } finally {
          setSummaryBusy(false)
        }
      }
      async function suggestProfile() {
        if (!editing) return
        setSuggestBusy(true)
        setSuggestNote('')
        try {
          const res = await call('contacts.profile.suggest', { sessionId: editing })
          setSuggestInfo(res)
          const checked = { relation: Boolean(res.fields && res.fields.relation) }
          for (const field of ['preferences', 'boundaries', 'recentTopics', 'commitments']) {
            checked[field] = Boolean(res.fields && res.fields[field] && res.fields[field].length)
          }
          setSuggestChecked(checked)
          setSuggestNote(res.empty ? '没有发现可以补充的新资料。' : '勾选要补充的项，再「填入草稿」；保存仍要手动点。')
        } catch (err) {
          setSuggestNote(String(err.message || err))
        } finally {
          setSuggestBusy(false)
        }
      }
      function toggleSuggest(field) {
        setSuggestChecked(function (prev) { return Object.assign({}, prev, { [field]: !prev[field] }) })
      }
      function applyProfileSuggestion() {
        if (!suggestInfo || !suggestInfo.fields || !draft) return
        const fields = suggestInfo.fields
        setDraft(function (prev) {
          if (!prev) return prev
          const profile = Object.assign({}, prev.profile)
          if (suggestChecked.relation && fields.relation) profile.relation = fields.relation
          for (const field of ['preferences', 'boundaries', 'recentTopics', 'commitments']) {
            if (!suggestChecked[field] || !Array.isArray(fields[field]) || !fields[field].length) continue
            profile[field] = splitList([profile[field], fields[field].join('、')].filter(Boolean).join('、')).join('、')
          }
          return Object.assign({}, prev, { profile })
        })
        setSuggestInfo(null)
        setSuggestNote('已填入草稿；记得点「保存」。')
      }
      async function refreshRoomState() {
        if (!editing) return
        setRoomBusy(true)
        setError('')
        try {
          const res = await call('contacts.groupState.refresh', { sessionId: editing })
          setRoomState({ item: res.item, config: (roomState && roomState.config) || null })
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setRoomBusy(false)
        }
      }
      async function refreshContinuity() {
        if (!editing) return
        try {
          const data = await call('contacts.continuity.get', { sessionId: editing })
          setContinuity(data)
        } catch (err) {
          setError(String(err.message || err))
        }
      }
      function patchStyle(key, value) {
        setDraft(function (prev) { return Object.assign({}, prev, { style: Object.assign({}, prev.style, { [key]: value }) }) })
      }
      function patchProactive(key, value) {
        setDraft(function (prev) { return Object.assign({}, prev, { proactive: Object.assign({}, prev.proactive, { [key]: value }) }) })
      }
      function patchBudget(key, value) {
        setDraft(function (prev) { return Object.assign({}, prev, { budget: Object.assign({}, prev.budget, { [key]: value }) }) })
      }
      async function saveBudget() {
        if (!editing || !draft) return
        setBudgetBusy(true)
        setError('')
        try {
          await call('contacts.budget.set', {
            sessionId: editing,
            enabled: draft.budget.enabled,
            limitTokens: Math.max(0, Math.trunc(Number(draft.budget.limitTokens) || 0)),
            period: draft.budget.period,
          })
          if (props.onReload) await props.onReload()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBudgetBusy(false)
        }
      }
      async function resetBudget() {
        if (!editing) return
        setBudgetBusy(true)
        setError('')
        try {
          await call('contacts.budget.reset', { sessionId: editing })
          setAdjustUsed('')
          if (props.onReload) await props.onReload()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBudgetBusy(false)
        }
      }
      async function applyAdjustBudget(value) {
        if (!editing) return
        setBudgetBusy(true)
        setError('')
        try {
          await call('contacts.budget.adjust', { sessionId: editing, usedOverride: value })
          if (props.onReload) await props.onReload()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBudgetBusy(false)
        }
      }
      async function setCapability(key, value) {
        if (!editing) return
        setSaving(true)
        setError('')
        try {
          await call('contacts.capabilities.set', {
            sessionId: editing,
            capabilities: { [key]: value === true },
          })
          if (props.onReload) await props.onReload()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setSaving(false)
        }
      }
      async function save() {
        if (!editing || !draft) return
        setSaving(true)
        setError('')
        try {
          await call('contacts.profile.set', { sessionId: editing, profile: draft.profile })
          await call('contacts.style.set', {
            sessionId: editing,
            style: {
              formality: draft.style.formality,
              length: draft.style.length,
              emoji: draft.style.emoji,
              split: draft.style.split,
              delayMs: [Number(draft.style.delayMin) || 800, Number(draft.style.delayMax) || 2200],
              phrases: splitList(draft.style.phrases),
              emojiHints: splitList(draft.style.emojiHints),
            },
          })
          if (familiarityDirty) {
            await call('contacts.relationship.set', {
              sessionId: editing,
              familiarity: Number(draft.familiarity),
            })
          }
          const contact = contacts.find(function (item) { return item.sessionId === editing })
          let proactiveMode = draft.proactive.mode || 'off'
          if (contact && contact.kind === 'room') proactiveMode = 'off'
          if (proactiveMode === 'auto' && (!contact || contact.proactive?.mode !== 'auto')) {
            const okay = window.confirm('允许自动给「' + ((contact && (contact.name || contact.wxid)) || editing) + '」发消息？对方没有先说话时也会收到微信。建议先用「只建议」看几条。')
            if (!okay) proactiveMode = 'observe'
          }
          await call('contacts.proactive.set', {
            sessionId: editing,
            proactive: {
              mode: proactiveMode,
              minGapHours: Number(draft.proactive.minGapHours) || 24,
              quietFrom: draft.proactive.quietFrom || '22:00',
              quietTo: draft.proactive.quietTo || '09:00',
              maxPerDay: Number(draft.proactive.maxPerDay) || 1,
            },
            confirm: proactiveMode === 'auto',
          })
          closeEditor()
          if (props.onReload) await props.onReload()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setSaving(false)
        }
      }

      async function resetRelationship() {
        if (!editing) return
        try {
          await call('contacts.relationship.reset', { sessionId: editing })
          setFamiliarityDirty(false)
          setDraft(function (prev) { return prev ? Object.assign({}, prev, { familiarity: '0.3' }) : prev })
          if (props.onReload) await props.onReload()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function resetContactMood() {
        const contact = contacts.find(function (item) { return item.sessionId === editing })
        if (!contact || !contact.wxid) return
        try {
          await call('mood.reset', { principal: 'contact:' + contact.wxid })
          const data = await call('mood.get', { principal: 'contact:' + contact.wxid })
          setMoodInfo(data)
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function setContactMood(event) {
        const contact = contacts.find(function (item) { return item.sessionId === editing })
        if (!contact || !contact.wxid) return
        try {
          await call('mood.set', { principal: 'contact:' + contact.wxid, event: event, intensity: 1 })
          const data = await call('mood.get', { principal: 'contact:' + contact.wxid })
          setMoodInfo(data)
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      const active = editing ? contacts.find(function (contact) { return contact.sessionId === editing }) : null
      const fieldStyle = { display: 'grid', gap: 4, fontSize: 12 }
      const editorInput = Object.assign({}, styles.input, { minWidth: 0, width: '100%', boxSizing: 'border-box' })
      const editorSelect = Object.assign({}, styles.select, { minWidth: 0, width: '100%', boxSizing: 'border-box' })

      function textField(key, label, placeholder, value) {
        return h('label', { key: key, style: fieldStyle }, [
          h('span', { key: 'l', style: styles.meta }, label),
          h('input', {
            key: 'i', style: editorInput, value: value, placeholder: placeholder,
            onChange: function (event) { patchProfile(key, event.target.value) },
          }),
        ])
      }
      function selectField(key, label, value, options, onChange) {
        return h('label', { key: key, style: fieldStyle }, [
          h('span', { key: 'l', style: styles.meta }, label),
          h('select', {
            key: 's', style: editorSelect, value: value,
            onChange: function (event) { onChange(key, event.target.value) },
          }, options.map(function (pair) { return h('option', { key: pair[0], value: pair[0] }, pair[1]) })),
        ])
      }

      const editor = editing && draft ? h('div', { key: 'editor', style: Object.assign({}, styles.card, { borderColor: ACCENT }) }, [
        h('div', { key: 'h', style: styles.rowHead }, [
          h('span', { key: 't', style: styles.summary }, '联系人资料：' + ((active && (active.name || active.wxid)) || editing)),
          h('span', { key: 'm', style: styles.meta }, '只注入这个联系人的会话；不会跨联系人'),
          active && active.relationship
            ? h('span', { key: 'f', style: styles.meta }, '熟悉度 ' + Math.round((active.relationship.familiarity || 0) * 100) + '%' + (active.relationship.manualOverride ? '（手动）' : '（自动）'))
            : null,
          h('button', { key: 'reset-rel', style: styles.button, onClick: resetRelationship }, '重置熟悉度'),
          h('span', { key: 'sp', style: { flex: 1 } }),
          props.onRemove && active
            ? h('button', {
              key: 'remove', style: styles.danger,
              onClick: function () { props.onRemove(active); closeEditor() },
            }, '移除联系人')
            : null,
          h('button', { key: 'x', style: styles.button, onClick: closeEditor }, '关闭'),
        ]),
        active && active.kind === 'room'
          ? h('div', { key: 'room-state', style: { border: '1px solid ' + BORDER, borderRadius: 8, padding: '8px 10px', margin: '10px 0' } }, [
            h('div', { key: 'h', style: styles.rowHead }, [
              h('span', { key: 't', style: Object.assign({}, styles.meta, { fontWeight: 600 }) }, '群级轻状态（只到群这一层，不涉及成员私密资料）'),
              h('span', { key: 'sp', style: { flex: 1 } }),
              h('button', { key: 'r', style: styles.button, disabled: roomBusy, onClick: refreshRoomState }, roomBusy ? '刷新中…' : '刷新群状态'),
            ]),
            roomState && roomState.item
              ? h('div', { key: 'body', style: { marginTop: 4 } }, [
                h('div', { key: 'main', style: styles.meta },
                  '氛围：' + (roomState.item.atmosphere || '未知') +
                  ' · 近 7 天 ' + (roomState.item.activity7d || 0) + ' 条' +
                  ' · 群精力 ' + Math.round((roomState.item.energy || 0) * 100) + '%' +
                  ' · 最后活跃 ' + when(roomState.item.lastMessageAt)),
                roomState.item.topics && roomState.item.topics.length
                  ? h('div', { key: 'topics', style: styles.meta }, '最近话题：' + roomState.item.topics.join('、'))
                  : null,
              ])
              : h('div', { key: 'empty', style: Object.assign({}, styles.meta, { marginTop: 4 }) },
                '还没有群状态；点「刷新群状态」从群会话日志算一次（需已有群消息/记忆）。'),
          ])
          : null,
        h('div', { key: 'continuity', style: { border: '1px solid ' + BORDER, borderRadius: 8, padding: '8px 10px', margin: '10px 0' } }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: Object.assign({}, styles.meta, { fontWeight: 600 }) }, '接续包'),
            h('span', { key: 's', style: styles.meta }, '换会话/分段时给模型的上下文，只读'),
            h('span', { key: 'sp', style: { flex: 1 } }),
            h('button', { key: 'r', style: styles.button, onClick: refreshContinuity }, '刷新'),
          ]),
          continuity && continuity.rendered
            ? h('div', { key: 'body', style: Object.assign({}, styles.text, { whiteSpace: 'pre-wrap', marginTop: 4 }) }, continuity.rendered)
            : h('div', { key: 'empty', style: Object.assign({}, styles.meta, { marginTop: 4 }) },
              continuity ? '还没有接续包；新会话首轮或分段切换后会出现。' : '读取中…'),
        ]),
        active && active.kind !== 'room'
          ? h(RelationTemperatureCard, {
            key: 'temperature',
            stats: active.stats,
            relationship: active.relationship,
            moodSamples: moodHistory,
            days: 30,
          })
          : null,
        h('div', { key: 'grid', style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, margin: '10px 0' } }, [
          textField('nickname', '称呼', '例如：老张', draft.profile.nickname),
          textField('relation', '关系', '例如：朋友 / 家人 / 客户', draft.profile.relation),
          textField('preferences', '偏好', '咖啡、猫、露营（逗号分隔）', draft.profile.preferences),
          textField('boundaries', '边界', '不提工作、不聊政治（逗号分隔）', draft.profile.boundaries),
          h('div', { key: 'recentTopics', style: fieldStyle }, [
            h('span', { key: 'l', style: styles.meta }, '近期话题'),
            h('div', { key: 'r', style: { display: 'flex', gap: 6 } }, [
              h('input', {
                key: 'i', style: editorInput, value: draft.profile.recentTopics,
                placeholder: '周末露营、新项目（逗号分隔）',
                onChange: function (event) { patchProfile('recentTopics', event.target.value) },
              }),
              h('button', {
                key: 's', style: styles.button, title: '从最近 30 天的记忆标签提取',
                onClick: suggestTopics,
              }, '提取'),
            ]),
          ]),
          textField('commitments', '答应过', '帮看简历（逗号分隔）', draft.profile.commitments),
        ]),
        h('label', { key: 'familiarity', style: fieldStyle }, [
          h('span', { key: 'l', style: styles.meta }, '熟悉度（0–1，改后保存为手动固定；可用上方「重置熟悉度」回到自动）'),
          h('input', {
            key: 'i', style: editorInput, type: 'number', min: 0, max: 1, step: 0.05,
            value: draft.familiarity,
            onChange: function (event) { patchFamiliarity(event.target.value) },
          }),
        ]),
        h('label', { key: 'notes', style: fieldStyle }, [
          h('span', { key: 'l', style: styles.meta }, '备注（只给 owner 看，不注入联系人会话）'),
          h('input', {
            key: 'i', style: editorInput, value: draft.profile.notes,
            placeholder: '只给 owner 看的内容',
            onChange: function (event) { patchProfile('notes', event.target.value) },
          }),
        ]),
        (function () {
          const labels = {
            relation: '关系', preferences: '喜好', boundaries: '边界',
            recentTopics: '近期话题', commitments: '答应过',
          }
          const order = ['relation', 'preferences', 'boundaries', 'recentTopics', 'commitments']
          const fields = suggestInfo && suggestInfo.fields ? suggestInfo.fields : null
          const rows = fields
            ? order.filter(function (field) {
              if (field === 'relation') return Boolean(fields.relation)
              return Array.isArray(fields[field]) && fields[field].length > 0
            }).map(function (field) {
              const value = field === 'relation' ? fields.relation : fields[field].join('、')
              return h('label', {
                key: field,
                style: { display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, marginTop: 4 },
              }, [
                h('input', {
                  key: 'c', type: 'checkbox', checked: Boolean(suggestChecked[field]),
                  onChange: function () { toggleSuggest(field) },
                }),
                h('span', { key: 'l', style: { fontWeight: 600, minWidth: 60 } }, labels[field]),
                h('span', { key: 'v', style: styles.meta }, value),
              ])
            })
            : null
          return h('div', { key: 'suggest', style: { borderTop: '1px solid ' + BORDER, marginTop: 14, paddingTop: 12 } }, [
            h('div', { key: 'h', style: styles.rowHead }, [
              h('span', { key: 't', style: Object.assign({}, styles.meta, { fontWeight: 600 }) }, '资料建议（从滚动摘要和最近记忆提炼）'),
              h('span', { key: 'sp', style: { flex: 1 } }),
              h('button', {
                key: 'g', style: styles.button, disabled: suggestBusy,
                onClick: suggestProfile,
              }, suggestBusy ? '生成中…' : '总结建议'),
            ]),
            suggestNote ? h('div', { key: 'n', style: Object.assign({}, styles.meta, { marginTop: 4 }) }, suggestNote) : null,
            rows && rows.length
              ? h('div', { key: 'rows', style: { marginTop: 4 } }, rows)
              : null,
            rows && rows.length
              ? h('div', { key: 'act', style: { display: 'flex', gap: 8, marginTop: 8 } }, [
                h('button', { key: 'a', style: styles.primary, onClick: applyProfileSuggestion }, '填入草稿（选中项）'),
                h('button', { key: 'x', style: styles.button, onClick: function () { setSuggestInfo(null) } }, '关闭建议'),
              ])
              : null,
            h('div', { key: 'hint', style: styles.meta }, '只补现有资料里没有的内容；群聊不生成；填入后仍需点「保存」才会生效。'),
          ])
        })(),
        h('div', { key: 'style-h', style: Object.assign({}, styles.meta, { margin: '14px 0 6px', fontWeight: 600 }) }, '说话风格'),
        h('div', { key: 'style-grid', style: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 } }, [
          selectField('formality', '正式程度', draft.style.formality, [['auto', '自动（按熟悉度）'], ['formal', '正式'], ['casual', '随意']], patchStyle),
          selectField('length', '长度', draft.style.length, [['short', '短句'], ['normal', '正常']], patchStyle),
          selectField('emoji', '表情', draft.style.emoji, [['off', '不用'], ['light', '少量'], ['match', '参考对方']], patchStyle),
          selectField('split', '分段', draft.style.split, [['auto', '自动拆 2–3 条'], ['never', '尽量一条']], patchStyle),
        ]),
        h('div', { key: 'delay', style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, marginTop: 10 } }, [
          h('label', { key: 'min', style: fieldStyle }, [
            h('span', { key: 'l', style: styles.meta }, '首次回复延迟下限（毫秒）'),
            h('input', { key: 'i', style: editorInput, type: 'number', min: 300, max: 3000, value: draft.style.delayMin, onChange: function (e) { patchStyle('delayMin', e.target.value) } }),
          ]),
          h('label', { key: 'max', style: fieldStyle }, [
            h('span', { key: 'l', style: styles.meta }, '首次回复延迟上限（毫秒）'),
            h('input', { key: 'i', style: editorInput, type: 'number', min: 300, max: 3000, value: draft.style.delayMax, onChange: function (e) { patchStyle('delayMax', e.target.value) } }),
          ]),
        ]),
        h('div', { key: 'style-extra', style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, marginTop: 10 } }, [
          h('label', { key: 'phrases', style: fieldStyle }, [
            h('span', { key: 'l', style: styles.meta }, '常用说法（逗号分隔，最多 5 条）'),
            h('input', {
              key: 'i', style: editorInput, value: draft.style.phrases,
              placeholder: '例如：好家伙、收到、慢慢来',
              onChange: function (e) { patchStyle('phrases', e.target.value) },
            }),
          ]),
          h('label', { key: 'emoji-hints', style: fieldStyle }, [
            h('span', { key: 'l', style: styles.meta }, '对方常用文字表情（逗号分隔，最多 5 个）'),
            h('input', {
              key: 'i', style: editorInput, value: draft.style.emojiHints,
              placeholder: '例如：😄、😂、🤔',
              onChange: function (e) { patchStyle('emojiHints', e.target.value) },
            }),
          ]),
        ]),
        h('div', { key: 'caps', style: { borderTop: '1px solid ' + BORDER, marginTop: 14, paddingTop: 12 } }, [
          h('div', { key: 't', style: Object.assign({}, styles.meta, { fontWeight: 600, marginBottom: 6 }) },
            '微信能力（0.39，改动立即生效；guard 以这里为准）'),
          ...[
            ['webSearch', '联网搜索（只搜不抓，不含网页抓取）'],
            ['images', '看懂对方发来的图片'],
            ['multiMessage', '多气泡回复（1–3 条短消息）'],
            ['sendImages', '回复里可带图（对方真实图片 / owner 预设包）'],
          ].map(function (item) {
            const key = item[0]
            return h('label', { key: key, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 6 } }, [
              h('input', {
                key: 'c', type: 'checkbox',
                checked: !!(active && active.capabilities && active.capabilities[key] === true),
                onChange: function (e) { setCapability(key, e.target.checked) },
              }),
              item[1],
            ])
          }),
          h('div', { key: 'hint', style: styles.meta },
            '搜索受 guard 限制（60 秒 2 次、每日 20 次）；图片解码在独立子进程；表情截图 v1 未启用；文件传输助手不参与多气泡。'),
        ]),
        h('div', { key: 'budget', style: { borderTop: '1px solid ' + BORDER, marginTop: 14, paddingTop: 12 } }, [
          h('div', { key: 't', style: Object.assign({}, styles.meta, { fontWeight: 600, marginBottom: 6 }) },
            'Token 预算（按账本实时计算；这里的额度单独保存）'),
          h('label', { key: 'enable', style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 8 } }, [
            h('input', {
              key: 'c', type: 'checkbox', checked: draft.budget.enabled === true,
              onChange: function (e) { patchBudget('enabled', e.target.checked) },
            }),
            '启用额度限制（用完提醒一次，然后暂停这个联系人的自动回复和主动搭话）',
          ]),
          h('div', { key: 'grid', style: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 } }, [
            h('label', { key: 'limit', style: fieldStyle }, [
              h('span', { key: 'l', style: styles.meta }, '额度（tokens）'),
              h('input', {
                key: 'i', style: editorInput, type: 'number', min: 0, step: 1000,
                value: draft.budget.limitTokens,
                onChange: function (e) { patchBudget('limitTokens', e.target.value) },
              }),
            ]),
            h('label', { key: 'period', style: fieldStyle }, [
              h('span', { key: 'l', style: styles.meta }, '周期'),
              h('select', {
                key: 's', style: editorSelect, value: draft.budget.period,
                onChange: function (e) { patchBudget('period', e.target.value) },
              }, [
                h('option', { key: 'daily', value: 'daily' }, '每天'),
                h('option', { key: 'weekly', value: 'weekly' }, '每周（周一起）'),
                h('option', { key: 'monthly', value: 'monthly' }, '每月（1 号起）'),
                h('option', { key: 'total', value: 'total' }, '累计（不滚动）'),
              ]),
            ]),
            h('div', { key: 'state', style: fieldStyle }, [
              h('span', { key: 'l', style: styles.meta }, '本周期已用'),
              h('span', { key: 'v', style: { fontSize: 12 } },
                active && active.budget
                  ? (active.budget.enabled
                    ? formatTokens(active.budget.used) + ' / ' + formatTokens(active.budget.limitTokens) +
                      '（' + (active.budget.percent || 0) + '%）· ' +
                      (active.budget.state === 'exhausted' ? '已用完' : active.budget.state === 'warn' ? '接近上限' : '正常') +
                      (active.budget.usedSource === 'manual' ? '（手动）' : '')
                    : '未启用')
                  : '—'),
            ]),
            h('div', { key: 'actions', style: Object.assign({}, fieldStyle, { alignSelf: 'end' }) }, [
              h('div', { key: 'b', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, [
                h('button', { key: 's', style: styles.primary, disabled: budgetBusy, onClick: saveBudget }, budgetBusy ? '保存中…' : '保存额度'),
                h('button', { key: 'r', style: styles.button, disabled: budgetBusy, onClick: resetBudget }, '重置用量'),
              ]),
            ]),
          ]),
          h('div', { key: 'manual', style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 } }, [
            h('span', { key: 'l', style: styles.meta }, '手动设置已用（绝对 tokens）：'),
            h('input', {
              key: 'i', style: Object.assign({}, editorInput, { width: 140 }), type: 'number', min: 0,
              value: adjustUsed, placeholder: '例如 12000',
              onChange: function (e) { setAdjustUsed(e.target.value) },
            }),
            h('button', {
              key: 'apply', style: styles.button, disabled: budgetBusy || !adjustUsed,
              onClick: function () { applyAdjustBudget(Math.max(0, Math.trunc(Number(adjustUsed) || 0))) },
            }, '设为已用'),
            h('button', {
              key: 'ledger', style: styles.button,
              disabled: budgetBusy || !(active && active.budget && active.budget.usedSource === 'manual'),
              onClick: function () { applyAdjustBudget(null); setAdjustUsed('') },
            }, '恢复按账本'),
          ]),
          h('div', { key: 'hint', style: styles.meta },
            '额度用完：桥只提醒一次，然后不再自动回复/主动；其他联系人不受影响。周期滚动或点「重置用量」后恢复。' +
            (active && active.budget && active.budget.exhaustedAt
              ? ' 上次用完时间：' + when(active.budget.exhaustedAt) + '。'
              : '')),
        ]),
        h('div', { key: 'proactive', style: { borderTop: '1px solid ' + BORDER, marginTop: 14, paddingTop: 12 } }, [
          h('div', { key: 't', style: Object.assign({}, styles.meta, { fontWeight: 600, marginBottom: 6 }) }, '主动会话（仅私聊；还需要设置里的总开关和微信通道打开）'),
          h('label', { key: 'enable', style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 8 } }, [
            h('input', {
              key: 'c', type: 'checkbox',
              checked: (draft.proactive.mode || 'off') !== 'off',
              disabled: active && active.kind === 'room',
              onChange: function (e) { patchProactive('mode', e.target.checked ? 'observe' : 'off') },
            }),
            active && active.kind === 'room' ? '群聊不能主动搭话' : '允许这个子助手主动',
          ]),
          h('div', { key: 'grid', style: { display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 10 } }, [
            h('label', { key: 'mode', style: fieldStyle }, [
              h('span', { key: 'l', style: styles.meta }, '模式'),
              h('select', {
                key: 's', style: editorSelect, value: draft.proactive.mode || 'off',
                disabled: active && active.kind === 'room',
                onChange: function (e) { patchProactive('mode', e.target.value) },
              }, [
                h('option', { key: 'off', value: 'off' }, '关闭'),
                h('option', { key: 'observe', value: 'observe' }, '只建议'),
                h('option', { key: 'auto', value: 'auto' }, '自动发送'),
              ]),
            ]),
            h('label', { key: 'gap', style: fieldStyle }, [
              h('span', { key: 'l', style: styles.meta }, '最短间隔（小时）'),
              h('input', { key: 'i', style: editorInput, type: 'number', min: 1, max: 168, value: draft.proactive.minGapHours, onChange: function (e) { patchProactive('minGapHours', e.target.value) } }),
            ]),
            h('label', { key: 'qf', style: fieldStyle }, [
              h('span', { key: 'l', style: styles.meta }, '安静从'),
              h('input', { key: 'i', style: editorInput, type: 'time', value: draft.proactive.quietFrom, onChange: function (e) { patchProactive('quietFrom', e.target.value) } }),
            ]),
            h('label', { key: 'qt', style: fieldStyle }, [
              h('span', { key: 'l', style: styles.meta }, '安静到'),
              h('input', { key: 'i', style: editorInput, type: 'time', value: draft.proactive.quietTo, onChange: function (e) { patchProactive('quietTo', e.target.value) } }),
            ]),
            h('label', { key: 'max', style: fieldStyle }, [
              h('span', { key: 'l', style: styles.meta }, '每天最多'),
              h('input', { key: 'i', style: editorInput, type: 'number', min: 1, max: 5, value: draft.proactive.maxPerDay, onChange: function (e) { patchProactive('maxPerDay', e.target.value) } }),
            ]),
          ]),
          h('div', { key: 'hint', style: styles.meta },
            '只建议：生成候选但不发送；自动发送：需要设置里配置模型、打开微信通道和总开关。群聊永远不能主动。'),
          moodInfo
            ? h('div', { key: 'mood', style: { marginTop: 6 } }, [
              h('div', { key: 'l', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
                h('span', { key: 't', style: styles.meta },
                  '当前心情：' + ((moodInfo.current && moodInfo.current.label) || '平静') +
                  (moodInfo.current && moodInfo.current.atBaseline ? '（基线）' : '')),
                moodInfo.current && moodInfo.current.e != null
                  ? h('span', { key: 'en', style: styles.meta }, '精力 ' + Math.round(Number(moodInfo.current.e) * 100) + '%')
                  : null,
                h('button', { key: 'r', style: styles.button, onClick: resetContactMood }, '重置'),
              ]),
              h('div', { key: 'e', style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 } }, [
                ['happy', '开心'], ['sad', '难过'], ['excited', '激动'],
                ['nervous', '紧张'], ['comfort', '安慰'], ['rest', '休息'],
              ].map(function (pair) {
                return h('button', { key: pair[0], style: styles.button, onClick: function () { setContactMood(pair[0]) } }, pair[1])
              })),
            ])
            : null,
          usageInfo && usageInfo.summary
            ? (function () {
              const summary = usageInfo.summary
              const today = summary.today || {}
              const month = summary.monthTotal || {}
              const models = (summary.byModel || []).slice(0, 2)
                .map(function (row) { return (row.model || row.provider || '未知模型') + ' ' + formatTokens(row.totalTokens) })
                .join(' · ')
              return h('div', { key: 'usage', style: { marginTop: 8, borderTop: '1px solid ' + BORDER, paddingTop: 8 } }, [
                h('div', { key: 't', style: Object.assign({}, styles.meta, { fontWeight: 600 }) }, 'Token 用量（只记 tokens；未配价格，不估算费用）'),
                h('div', { key: 'n', style: styles.meta },
                  '今日 ' + formatTokens(today.totalTokens) + ' · 本月 ' + formatTokens(month.totalTokens) +
                  ' · 缓存读 ' + formatTokens(month.cacheReadTokens) + ' · 调用 ' + (month.calls || 0) + ' 次'),
                h('div', { key: 'm', style: styles.meta }, models || '还没有这个联系人的账本记录'),
                h('div', { key: 'h', style: styles.meta }, '来自会话日志回填 / 插件直调；可在「设置 → 用量账本」回填历史。'),
              ])
            })()
            : null,
        ]),
        h('div', { key: 'rolling-summary', style: { borderTop: '1px solid ' + BORDER, marginTop: 14, paddingTop: 12 } }, [
          h('div', { key: 'h', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
            h('span', { key: 't', style: Object.assign({}, styles.meta, { fontWeight: 600 }) }, '对话滚动摘要'),
            h('span', { key: 'm', style: styles.meta }, '自动更新 · 只用于这个联系人的会话'),
            h('span', { key: 'sp', style: { flex: 1 } }),
            h('button', {
              key: 'r', style: styles.button,
              disabled: summaryBusy || Boolean(active && active.kind === 'room'),
              onClick: refreshSummary,
            }, summaryBusy ? '生成中…' : '刷新'),
            h('button', {
              key: 'c', style: styles.button,
              disabled: summaryBusy || !(summaryInfo && summaryInfo.item),
              onClick: clearSummary,
            }, '清除'),
          ]),
          summaryInfo && summaryInfo.item
            ? h('div', { key: 'body', style: { marginTop: 6 } }, [
              h('div', { key: 's', style: { fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap' } }, summaryInfo.item.summary),
              h('div', { key: 'meta', style: Object.assign({}, styles.meta, { marginTop: 4 }) },
                '更新于 ' + when(summaryInfo.item.updatedAt || summaryInfo.item.generatedAt) +
                ' · ' + (summaryInfo.item.source === 'extractive' ? '摘录兜底' : '模型生成') +
                (summaryInfo.item.messageCount ? ' · 覆盖 ' + summaryInfo.item.messageCount + ' 条消息' : '')),
              summaryInfo.item.topics && summaryInfo.item.topics.length
                ? h('div', { key: 'topics', style: styles.meta }, '话题：' + summaryInfo.item.topics.join('、'))
                : null,
              summaryInfo.item.openLoops && summaryInfo.item.openLoops.length
                ? h('div', { key: 'loops', style: styles.meta }, '未收尾：' + summaryInfo.item.openLoops.join('、'))
                : null,
            ])
            : h('div', { key: 'empty', style: Object.assign({}, styles.meta, { marginTop: 6 }) },
              active && active.kind === 'room'
                ? '群聊摘要暂不支持（群级轻状态在 0.33 M-26 里做）。'
                : '还没有摘要；积累一些新消息后会自动生成，也可以点「刷新」。'),
          summaryNote ? h('div', { key: 'note', style: Object.assign({}, styles.meta, { marginTop: 4 }) }, summaryNote) : null,
        ]),
        h('div', { key: 'actions', style: Object.assign({}, styles.rowHead, { marginTop: 12 }) }, [
          h('span', { key: 'sp', style: { flex: 1 } }),
          h('button', { key: 'c', style: styles.button, onClick: closeEditor }, '取消'),
          h('button', { key: 's', style: styles.primary, disabled: saving, onClick: save }, saving ? '保存中…' : '保存'),
        ]),
      ]) : null

      return h('div', null, [
        error ? h('div', { key: 'err', style: styles.error }, error) : null,
        editor,
        h(ContactOverviewCard, {
          key: 'contact-overview',
          contacts: contacts,
          onOpen: function (sessionId) {
            const contact = contacts.find(function (item) { return item.sessionId === sessionId })
            if (contact) openEditor(contact)
          },
        }),
        h('div', { key: 'list', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '微信联系人'),
            h('span', { key: 'm', style: styles.meta }, contacts.length + ' 个'),
            h('button', { key: 'r', style: styles.button, onClick: props.onReload }, '刷新'),
          ]),
          contacts.length === 0
            ? h('div', { key: 'empty', style: styles.empty },
              '还没有联系人。bridge 启动后会自动把 policies 里启用的会话写进注册表。')
            : contacts.map(function (contact) {
              const profile = contact.profile || {}
              const style = contact.style || {}
              const styleSummary = [
                style.formality === 'casual' ? '随意' : style.formality === 'formal' ? '正式' : '语气自动',
                style.length === 'normal' ? '正常' : '短句',
                style.emoji === 'off' ? '无表情' : style.emoji === 'light' ? '少表情' : '表情匹配',
              ].join(' · ')
              return h('div', {
                key: contact.sessionId,
                style: {
                  borderTop: '1px solid ' + BORDER, padding: '10px 0',
                  display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                },
              }, [
                h('div', { key: 'who', style: { minWidth: 190 } }, [
                  h('div', { key: 'n', style: { fontSize: 13, fontWeight: 600 } }, [
                    contact.name || contact.wxid || contact.sessionId,
                    contact.kind === 'room' ? h(Badge, { key: 'room' }, '群聊') : null,
                    profile.relation ? h(Badge, { key: 'rel' }, profile.relation) : null,
                    contact.proactive && contact.proactive.enabled ? h(Badge, { key: 'pro' }, '主动') : null,
                    contact.budget && contact.budget.enabled
                      ? h(Badge, { key: 'bud' }, contact.budget.state === 'exhausted'
                        ? '额度用完'
                        : contact.budget.state === 'warn' ? '额度接近上限' : '有预算')
                      : null,
                  ]),
                  h('div', { key: 'id', style: styles.meta },
                    (profile.nickname ? profile.nickname + ' · ' : '') + (contact.wxid || '—') + ' · ' + contact.sessionId),
                  h('div', { key: 'style', style: styles.meta }, styleSummary),
                  h('div', { key: 'rel', style: styles.meta },
                    '熟悉度 ' + Math.round(((contact.relationship && contact.relationship.familiarity) || 0) * 100) + '%' +
                    (contact.relationship && contact.relationship.manualOverride ? '（手动）' : '（自动）')),
                  contact.budget && contact.budget.enabled
                    ? h('div', { key: 'budget', style: styles.meta },
                      '额度 ' + formatTokens(contact.budget.used) + ' / ' + formatTokens(contact.budget.limitTokens) +
                      '（' + (contact.budget.percent || 0) + '%）· ' +
                      (contact.budget.state === 'exhausted' ? '已用完' : contact.budget.state === 'warn' ? '接近上限' : '正常') +
                      (contact.budget.usedSource === 'manual' ? ' · 手动已用' : ''))
                    : null,
                ]),
                contact.kind === 'room'
                  ? h('span', { key: 'nopersona', style: styles.meta }, '群角色在「角色」页按群设置（固定，不自动演化）')
                  : h('select', {
                    key: 'persona',
                    style: styles.select,
                    value: (function () {
                      const options = personaOptionsFor(contact)
                      return options.some(function (persona) { return persona.id === contact.personaId })
                        ? (contact.personaId || '')
                        : ''
                    })(),
                    onChange: function (event) { props.onPersona(contact.sessionId, event.target.value) },
                  }, personaOptionsFor(contact).map(function (persona) {
                    return h('option', { key: persona.id || 'none', value: persona.id }, persona.name)
                  })),
                contact.kind === 'room'
                  ? h('button', {
                    key: 'autoMemory',
                    style: contact.autoMemory ? styles.primary : styles.button,
                    onClick: function () { props.onAutoMemory(contact.sessionId, !contact.autoMemory) },
                  }, contact.autoMemory ? '自动保存群记忆：开' : '自动保存群记忆：关')
                  : null,
                h('span', { key: 'count', style: styles.meta }, (contact.memoryCount || 0) + ' 条记忆'),
                contact.segmentCount > 1
                  ? h('span', { key: 'segments-count', style: styles.meta }, '· ' + contact.segmentCount + ' 段')
                  : null,
                h('span', { key: 'seen', style: styles.meta }, '最后活跃 ' + when(contact.lastSeenAt)),
                h('label', { key: 'enabled', style: { display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 } }, [
                  h('input', {
                    key: 'cb', type: 'checkbox',
                    checked: contact.enabled !== false,
                    onChange: function (event) { props.onEnabled(contact.sessionId, event.target.checked) },
                  }),
                  '启用',
                ]),
                contact.enabled === false ? h(Badge, { key: 'off' }, '已停用') : null,
                h('button', { key: 'profile', style: styles.button, onClick: function () { openEditor(contact) } }, '资料'),
                h('button', { key: 'backup', style: styles.button, onClick: function () { props.onBackup(contact) } }, '备份'),
                h('button', { key: 'restore', style: styles.button, onClick: function () { props.onRestore(contact) } }, '恢复'),
                h('button', { key: 'backupList', style: styles.button, onClick: function () { props.onManage(contact) } }, '备份列表'),
                h('button', { key: 'segments', style: styles.button, onClick: function () { props.onSegments(contact) } }, '分段'),
                h('button', {
                  key: 'graph',
                  style: styles.button,
                  disabled: (contact.memoryCount || 0) === 0,
                  onClick: function () { props.onOpenL1(contact.sessionId, contact.name || contact.wxid) },
                }, '星座'),
                h('button', {
                  key: 'view',
                  style: styles.button,
                  disabled: (contact.memoryCount || 0) === 0,
                  onClick: function () { props.onOpenContact(contact.sessionId) },
                }, '查看记忆'),
                h('button', {
                  key: 'purge',
                  style: styles.danger,
                  onClick: function () { props.onPurge(contact) },
                }, '清空并移除'),
              ])
            }),
        ]),
      ])
    }

    // ===== 记日 UI（自 dsh-reminder 迁入，scripts/merge-jiri-ui.mjs 生成）=====
    // 0.27.1 起「待办」页签并入这里：列表上方加了快捷添加、类型筛选与「只看未完成」。
    const JiriUI = (function (React) {
      const h = React.createElement
    const ROUTE = '/api/dsh-reminder/items'
    const ACCENT = 'var(--dsw-accent, #4f6ef7)'
    const BORDER = 'var(--dsw-border, rgba(127,127,127,.25))'
    const MUTED = 'var(--dsw-text-secondary, #888)'
    const DANGER = 'var(--dsw-danger, #d33)'

    const KIND_OPTIONS = [['anniversary', '纪念日'], ['todo', '待办'], ['memo', '备忘']]
    const REPEAT_OPTIONS = [
      ['none', '不重复'], ['yearly', '每年'], ['monthly', '每月'], ['weekly', '每周'],
      ['daily', '每天'], ['biweeklyOdd', '单周'], ['biweeklyEven', '双周'], ['customDays', '每 N 天'],
    ]
    const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
    const PALETTE = ['#4f6ef7', '#e5484d', '#f5a524', '#30a46c', '#8e4ec6', '#0ea5e9', '#d6409f', '#f76b15']

    function colorOf(id) {
      let hash = 0
      for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0
      return PALETTE[hash % PALETTE.length]
    }

    const styles = {
      wrap: { padding: '20px 24px 32px', overflow: 'auto', height: '100%', boxSizing: 'border-box' },
      header: { display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 12px', flexWrap: 'wrap' },
      title: { margin: 0, fontSize: 18, fontWeight: 600, marginRight: 4 },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
      th: { textAlign: 'left', padding: '8px 10px', color: MUTED, fontWeight: 500, borderBottom: `1px solid ${BORDER}` },
      td: { padding: '8px 10px', borderBottom: `1px solid ${BORDER}`, verticalAlign: 'baseline' },
      badge: { display: 'inline-block', padding: '1px 6px', marginLeft: 6, borderRadius: 4, fontSize: 11, background: 'rgba(127,127,127,.14)', color: MUTED },
      soon: { color: ACCENT, fontWeight: 600 },
      overdue: { color: DANGER, fontWeight: 600 },
      muted: { padding: 16, color: MUTED, fontSize: 13 },
      error: { padding: '10px 12px', margin: '0 0 12px', color: DANGER, fontSize: 12, border: `1px solid ${DANGER}`, borderRadius: 6 },
      button: { border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', borderRadius: 6, padding: '4px 10px', fontSize: 12, cursor: 'pointer' },
      primary: { border: 'none', background: ACCENT, color: '#fff', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer' },
      linkButton: { border: 'none', background: 'transparent', color: MUTED, fontSize: 12, cursor: 'pointer', padding: '2px 6px' },
      form: { border: `1px solid ${BORDER}`, borderRadius: 10, padding: 16, margin: '0 0 16px', display: 'grid', gap: 10, maxWidth: 640 },
      field: { display: 'grid', gap: 4 },
      fieldLabel: { fontSize: 12, color: MUTED },
      input: { padding: '6px 8px', borderRadius: 6, border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', fontSize: 13, fontFamily: 'inherit' },
      row: { display: 'flex', gap: 8, alignItems: 'center' },
      chip: { border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', borderRadius: 999, padding: '2px 9px', fontSize: 12, cursor: 'pointer' },
      chipOn: { border: 'none', background: ACCENT, color: '#fff', borderRadius: 999, padding: '2px 9px', fontSize: 12, cursor: 'pointer' },
      actions: { display: 'flex', gap: 4, justifyContent: 'flex-end' },
      calBar: { display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 8px' },
      calTitle: { fontSize: 14, fontWeight: 600, minWidth: 110 },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4, maxWidth: 820 },
      weekGrid: { display: 'grid', gridTemplateColumns: '46px repeat(7, minmax(0, 1fr))', gap: 4, maxWidth: 720 },
      calRow: { display: 'flex', gap: 12, alignItems: 'stretch', flexWrap: 'wrap', maxWidth: 1080 },
      calCol: { flex: '2 1 540px', minWidth: 0 },
      sideCol: { flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10, alignSelf: 'stretch' },
      retroMark: { position: 'absolute', top: 3, right: 4, fontSize: 9, color: '#e5484d', fontWeight: 700 },
      cardSide: { flex: 'none' },
      strip: { display: 'flex', alignItems: 'baseline', gap: 10, padding: '5px 10px', border: `1px solid ${BORDER}`, borderRadius: 8, marginBottom: 8, maxWidth: 720 },
      compactHead: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 },
      compactScroll: { maxHeight: 300, overflow: 'auto', display: 'grid', gap: 2 },
      compactRow: { display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0', borderTop: `1px solid ${BORDER}`, minWidth: 0 },
      compactTitle: { fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      compactMeta: { fontSize: 10, color: MUTED, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      tiny: { border: 'none', background: 'transparent', color: MUTED, fontSize: 11, cursor: 'pointer', padding: '0 2px' },
      weekLabel: { display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 600, borderRight: `1px solid ${BORDER}` },
      dow: { fontSize: 11, color: MUTED, textAlign: 'center', padding: '2px 0' },
      cell: { minHeight: 62, border: `1px solid ${BORDER}`, borderRadius: 6, padding: '4px 6px 5px', display: 'flex', flexDirection: 'column', gap: 2, cursor: 'pointer', boxSizing: 'border-box', overflow: 'hidden' },
      cellWeekend: { background: 'rgba(229,72,77,.05)' },
      cellToday: { borderColor: ACCENT, background: 'rgba(79,110,247,.08)' },
      cellSelected: { boxShadow: `0 0 0 1.5px ${ACCENT} inset` },
      dayNum: { fontSize: 12, color: 'inherit' },
      lunarDay: { fontSize: 10, color: MUTED, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      jieQi: { fontSize: 10, color: '#e5484d', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      dots: { display: 'flex', gap: 3, flexWrap: 'wrap', marginTop: 'auto' },
      dot: { width: 6, height: 6, borderRadius: 3, display: 'inline-block' },
      more: { fontSize: 10, color: MUTED },
      almanac: { marginTop: 10, border: `1px solid ${BORDER}`, borderRadius: 10, padding: '10px 14px', maxWidth: 820, display: 'grid', gap: 6 },
      cardsRow: { display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 10, maxWidth: 860 },
      card: { flex: '1 1 320px', border: `1px solid ${BORDER}`, borderRadius: 10, padding: '8px 12px', display: 'grid', gap: 3, boxSizing: 'border-box', minWidth: 0, alignContent: 'start' },
      cardTitle: { fontSize: 12, fontWeight: 600, color: MUTED },
      infoRow: { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 12, lineHeight: 1.45 },
      infoLabel: { color: MUTED, minWidth: 40 },
      infoValue: { flex: 1, minWidth: 0 },
      zodiacSign: { fontSize: 16, fontWeight: 600, display: 'flex', alignItems: 'baseline', gap: 8 },
      zodiacElement: { fontSize: 11, color: ACCENT, fontWeight: 500 },
      almanacHead: { display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' },
      almanacDate: { fontSize: 13, fontWeight: 600 },
      almanacMeta: { fontSize: 12, color: MUTED },
      yiJi: { display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', fontSize: 12 },
      yiTag: { color: '#30a46c', fontWeight: 600 },
      jiTag: { color: '#e5484d', fontWeight: 600 },
      pengZu: { fontSize: 11, color: MUTED },
      listBar: { display: 'flex', alignItems: 'baseline', gap: 10, margin: '4px 0 8px', maxWidth: 820 },
      separator: { height: 1, background: BORDER, margin: '22px 0 18px', maxWidth: 860 },
      dayPanel: { marginTop: 12, border: `1px solid ${BORDER}`, borderRadius: 10, padding: '10px 14px', maxWidth: 820 },
      dayHead: { display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 6 },
      dayTitle: { fontSize: 13, fontWeight: 600 },
      dayItem: { display: 'flex', alignItems: 'center', gap: 6, padding: '5px 0', fontSize: 13, borderTop: `1px solid ${BORDER}` },
      doneRow: { opacity: 0.5 },
      doneTitle: { textDecoration: 'line-through' },
      toast: { position: 'fixed', right: 24, bottom: 24, display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderRadius: 8, background: 'var(--dsw-surface, #222)', color: 'var(--dsw-text, #fff)', boxShadow: '0 6px 20px rgba(0,0,0,.25)', fontSize: 12, zIndex: 20 },
      search: { padding: '4px 8px', borderRadius: 6, border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', fontSize: 12, width: 160 },
      cellCompact: { minHeight: 44, padding: '3px 4px' },
      wrapCompact: { padding: '14px 12px 24px' },
      zone: { padding: '4px 6px', borderRadius: 6, border: `1px solid ${BORDER}`, background: 'transparent', color: MUTED, fontSize: 12 },
      listTitle: { fontSize: 13, fontWeight: 600 },
      quickAdd: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '0 0 8px' },
      filterBar: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '0 0 8px' },
      colorBar: { width: 3, height: 14, borderRadius: 2, display: 'inline-block', marginRight: 8, verticalAlign: '-2px' },
    }

    function api(action, payload) {
      return fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({ action }, payload || {})),
      }).then(function (response) {
        return response.json().catch(function () { return null }).then(function (data) {
          if (!data || !data.ok) {
            const message = (data && data.error && data.error.message) || ('HTTP ' + response.status)
            throw new Error(message)
          }
          return data
        })
      })
    }

    function when(row) {
      if (row.inDays === 0) return '今天'
      if (row.inDays > 0) return row.inDays === 1 ? '明天' : row.inDays + ' 天后'
      return '已过 ' + (-row.inDays) + ' 天'
    }

    function weekLabel(weekNo) {
      return weekNo % 2 === 1 ? '单周' : '双周'
    }

    function kindLabel(kind) {
      for (const entry of KIND_OPTIONS) if (entry[0] === kind) return entry[1]
      return kind
    }

    /**
     * 记日列表的筛选：类型（全部 / 纪念日 / 待办 / 备忘）、只看未完成、标签、关键词。
     * 待办页签合并进来后，这里就是原来「待办」视图的筛选能力。
     */
    function filterRows(rows, filters) {
      const options = filters || {}
      const kind = options.kind || 'all'
      const keyword = String(options.keyword || '').trim().toLowerCase()
      return (rows || []).filter(function (row) {
        if (kind !== 'all' && row.kind !== kind) return false
        if (options.openOnly && row.doneNow) return false
        if (options.tag && (row.tags || []).indexOf(options.tag) === -1) return false
        if (!keyword) return true
        if (String(row.title || '').toLowerCase().indexOf(keyword) !== -1) return true
        return (row.tags || []).some(function (item) { return String(item).toLowerCase().indexOf(keyword) !== -1 })
      })
    }

    function emptyForm(today) {
      return {
        title: '', kind: 'anniversary', calendar: 'gregorian', date: today,
        lunarMonth: 1, lunarDay: 1, lunarLeap: false,
        repeat: 'yearly', every: 3, weekdayMask: 0, tags: '', advance: '', remindAt: '',
      }
    }

    function formFromRow(row) {
      return {
        title: row.title, kind: row.kind, calendar: row.calendar,
        date: row.anchor || row.date,
        lunarMonth: row.lunarMonth || 1, lunarDay: row.lunarDay || 1, lunarLeap: row.lunarLeap,
        repeat: row.repeat, every: row.every || 3, weekdayMask: row.weekdayMask || 0,
        tags: (row.tags || []).join(', '),
        advance: (row.advance || []).join(','), remindAt: row.remindAt || '',
      }
    }

    function Field(props) {
      return h('label', { style: styles.field }, [
        h('span', { key: 'label', style: styles.fieldLabel }, props.label),
        props.children,
      ])
    }

    function Form(props) {
      const form = props.form
      const setForm = props.setForm
      const set = (patch) => setForm(Object.assign({}, form, patch))
      const lunar = form.calendar === 'lunar'

      const children = [
        h(Field, { key: 'title', label: '标题' },
          h('input', {
            style: styles.input, value: form.title, autoFocus: true,
            placeholder: '比如：妈妈的生日',
            onChange: (event) => set({ title: event.target.value }),
          })),

        h('div', { key: 'kind', style: styles.row }, [
          h('span', { key: 'l', style: styles.fieldLabel }, '类型'),
          ...KIND_OPTIONS.map((entry) => h('button', {
            key: entry[0],
            type: 'button',
            style: form.kind === entry[0] ? styles.chipOn : styles.chip,
            onClick: () => set({ kind: entry[0], repeat: entry[0] === 'anniversary' ? 'yearly' : form.repeat }),
          }, entry[1])),
        ]),

        h('div', { key: 'calendar', style: styles.row }, [
          h('span', { key: 'l', style: styles.fieldLabel }, '历法'),
          ...['gregorian', 'lunar'].map((value) => h('button', {
            key: value,
            type: 'button',
            style: form.calendar === value ? styles.chipOn : styles.chip,
            onClick: () => set({ calendar: value }),
          }, value === 'lunar' ? '农历' : '公历')),
        ]),
      ]

      if (lunar) {
        const months = Array.from({ length: 12 }, (_, index) => index + 1)
        const days = Array.from({ length: 30 }, (_, index) => index + 1)
        children.push(h('div', { key: 'lunar', style: styles.row }, [
          h('span', { key: 'l', style: styles.fieldLabel }, '农历'),
          h('select', {
            style: styles.input, value: form.lunarMonth,
            onChange: (event) => set({ lunarMonth: Number(event.target.value) }),
          }, months.map((month) => h('option', { key: month, value: month }, month + ' 月'))),
          h('select', {
            style: styles.input, value: form.lunarDay,
            onChange: (event) => set({ lunarDay: Number(event.target.value) }),
          }, days.map((day) => h('option', { key: day, value: day }, day + ' 日'))),
          h('label', { key: 'leap', style: styles.row }, [
            h('input', {
              key: 'c', type: 'checkbox', checked: form.lunarLeap,
              onChange: (event) => set({ lunarLeap: event.target.checked }),
            }),
            h('span', { key: 't', style: styles.fieldLabel }, '闰月'),
          ]),
        ]))
      } else {
        children.push(h('div', { key: 'date', style: styles.row }, [
          h('span', { key: 'l', style: styles.fieldLabel }, '日期'),
          h('input', {
            key: 'd', type: 'date', style: styles.input, value: form.date || '',
            onChange: (event) => set({ date: event.target.value }),
          }),
        ]))
      }

      children.push(h('div', { key: 'repeat', style: styles.row }, [
        h('span', { key: 'l', style: styles.fieldLabel }, '重复'),
        h('select', {
          style: styles.input, value: form.repeat,
          onChange: (event) => set({ repeat: event.target.value }),
        }, REPEAT_OPTIONS.map((entry) => h('option', { key: entry[0], value: entry[0] }, entry[1]))),
        form.repeat === 'customDays'
          ? h('input', {
            key: 'n', type: 'number', min: 2, style: Object.assign({}, styles.input, { width: 70 }),
            value: form.every,
            onChange: (event) => set({ every: Number(event.target.value) }),
          })
          : null,
      ]))

      if (form.repeat === 'weekly') {
        children.push(h('div', { key: 'weekday', style: styles.row }, [
          h('span', { key: 'l', style: styles.fieldLabel }, '每周几'),
          ...WEEKDAYS.map((label, index) => h('button', {
            key: label,
            type: 'button',
            style: (form.weekdayMask >> index) & 1 ? styles.chipOn : styles.chip,
            onClick: () => set({ weekdayMask: form.weekdayMask ^ (1 << index) }),
          }, label)),
        ]))
      }

      children.push(h('div', { key: 'advance', style: styles.row }, [
        h('span', { key: 'l', style: styles.fieldLabel }, '提前提醒'),
        h('input', {
          key: 'n', type: 'text', style: Object.assign({}, styles.input, { width: 90 }),
          placeholder: '7,1',
          value: form.advance, onChange: (event) => set({ advance: event.target.value }),
        }),
        h('span', { key: 'u', style: styles.fieldLabel }, '天前'),
        h('input', {
          key: 't', type: 'time', style: Object.assign({}, styles.input, { width: 110 }),
          value: form.remindAt, title: '提醒时刻，留空用全局设置',
          onChange: (event) => set({ remindAt: event.target.value }),
        }),
        h('span', { key: 'hint', style: styles.fieldLabel }, '（天数可多个；时刻留空用全局）'),
      ]))

      children.push(h('div', { key: 'tags', style: styles.row }, [
        h('span', { key: 'l', style: styles.fieldLabel }, '标签'),
        h('input', {
          style: Object.assign({}, styles.input, { flex: 1 }),
          value: form.tags, placeholder: '逗号分隔，如：家人, 生日',
          onChange: (event) => set({ tags: event.target.value }),
        }),
      ]))

      children.push(h('div', { key: 'actions', style: styles.actions }, [
        h('button', { key: 'cancel', type: 'button', style: styles.button, onClick: props.onCancel }, '取消'),
        h('button', { key: 'save', type: 'button', style: styles.primary, onClick: props.onSubmit },
          props.mode === 'edit' ? '保存' : '添加'),
      ]))

      return h('div', { style: styles.form }, children)
    }

    const GRID_DAYS = ['一', '二', '三', '四', '五', '六', '日']
    const ZONES = ['Asia/Shanghai', 'Asia/Tokyo', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'UTC']

    function CalendarGrid(props) {
      const month = props.month
      if (!month) return h('div', { style: styles.muted }, '加载月历…')

      const lead = typeof month.firstWeekdayMonday === 'number'
        ? month.firstWeekdayMonday
        : (month.firstWeekday + 6) % 7

      const padded = []
      for (let index = 0; index < lead; index += 1) padded.push(null)
      for (const day of month.days) padded.push(day)
      while (padded.length % 7 !== 0) padded.push(null)

      const cells = []
      const headerCells = [h('div', { key: 'dow-empty', style: styles.dow }, '周')]
      for (let index = 0; index < GRID_DAYS.length; index += 1) {
        const label = GRID_DAYS[index]
        headerCells.push(h('div', {
          key: 'dow-' + label,
          style: (index === 5 || index === 6)
            ? Object.assign({}, styles.dow, { color: '#e5484d' })
            : styles.dow,
        }, label))
      }

      for (let row = 0; row * 7 < padded.length; row += 1) {
        const week = padded.slice(row * 7, row * 7 + 7)
        const firstReal = week.find(function (day) { return day !== null })
        const weekNo = firstReal ? (firstReal.weekNo || 1) : 1
        const odd = weekNo % 2 === 1

        cells.push(h('div', {
          key: 'wk-' + row,
          style: Object.assign({}, styles.weekLabel, { color: odd ? '#4f6ef7' : '#8e4ec6' }),
          title: 'ISO 第 ' + weekNo + ' 周',
        }, odd ? '单周' : '双周'))

        for (const day of week) {
          if (day === null) {
            cells.push(h('div', { key: 'blank-' + row + '-' + cells.length }))
            continue
          }
          const date = new Date(day.date + 'T00:00:00Z')
          const weekday = date.getUTCDay()
          const weekend = weekday === 0 || weekday === 6
          const isToday = day.date === month.today
          const isSelected = day.date === props.selected
          const cellStyle = Object.assign({},
            styles.cell,
            props.compact ? styles.cellCompact : {},
            weekend ? styles.cellWeekend : {},
            isToday ? styles.cellToday : {},
            isSelected ? styles.cellSelected : {})

          const marks = day.items.slice(0, 4).map(function (item, index) {
            return h('span', {
              key: index,
              style: Object.assign({}, styles.dot, { background: colorOf(item.id) }),
              title: item.title,
            })
          })

          cells.push(h('div', {
            key: day.date,
            style: cellStyle,
            onClick: function () {
              props.onSelect(day.date === props.selected ? null : day.date)
            },
          }, [
            day.mercuryRetrograde ? h('span', { key: 'rx', style: styles.retroMark, title: '水逆' }, '逆') : null,
            h('div', { key: 'n', style: isToday ? Object.assign({}, styles.dayNum, { color: ACCENT, fontWeight: 700 }) : styles.dayNum }, day.day),
            props.compact
              ? null
              : day.almanac && day.almanac.jieQi
                ? h('div', { key: 'j', style: styles.jieQi }, day.almanac.jieQi)
                : h('div', { key: 'l', style: styles.lunarDay }, day.almanac ? day.almanac.lunarDay : ''),
            h('div', { key: 'd', style: styles.dots }, [
              ...marks,
              day.items.length > 4 ? h('span', { key: 'm', style: styles.more }, '+' + (day.items.length - 4)) : null,
            ]),
          ]))
        }
      }

      return h('div', null, [
        h('div', { key: 'bar', style: styles.calBar }, [
          h('button', { key: 'p', type: 'button', style: styles.button, onClick: props.onPrev }, '‹'),
          h('span', { key: 't', style: styles.calTitle }, month.year + ' 年 ' + month.month + ' 月'),
          h('button', { key: 'n', type: 'button', style: styles.button, onClick: props.onNext }, '›'),
          h('button', { key: 'today', type: 'button', style: styles.button, onClick: props.onToday }, '今天'),
        ]),
        h('div', { key: 'head', style: styles.weekGrid }, headerCells),
        h('div', { key: 'grid', style: props.compact ? Object.assign({}, styles.weekGrid, { maxWidth: '100%' }) : styles.weekGrid }, cells),
      ])
    }

    function Card(props) {
      return h('div', { style: Object.assign({}, styles.card, props.style || {}) }, props.children)
    }

    function InfoRow(props) {
      return h('div', { style: styles.infoRow }, [
        h('span', { key: 'l', style: props.color ? Object.assign({}, styles.infoLabel, { color: props.color }) : styles.infoLabel }, props.label),
        h('span', { key: 'v', style: styles.infoValue }, props.value),
      ])
    }

    function AlmanacCard(props) {
      const [open, setOpen] = React.useState(Boolean(props.defaultOpen))
      const day = props.day
      if (!day || !day.almanac) return null
      const a = day.almanac
      const jiShi = (a.jiShi || []).map(function (slot) { return slot.zhi + ' ' + slot.from })

      return h(Card, null, [
        h('div', { key: 'h', style: styles.cardTitle }, '老黄历'),
        h(InfoRow, { key: 'l', label: '农历', value: a.lunarText + (a.ganzhi ? ' · ' + a.ganzhi : '') }),
        h(InfoRow, { key: 'j', label: '节气', value: a.jieQi || '—' }),
        h(InfoRow, { key: 'z', label: '建除', value: a.zhiXing + '日' }),
        h(InfoRow, { key: 'y', label: '宜', value: a.yi.length ? a.yi.join(' · ') : '—', color: '#30a46c' }),
        h(InfoRow, { key: 'x', label: '忌', value: a.ji.length ? a.ji.join(' · ') : '—', color: '#e5484d' }),
        h(InfoRow, { key: 'c', label: '冲煞', value: (a.chong || '—') + ' · 煞' + (a.sha || '—') }),
        h(InfoRow, { key: 's', label: '值神', value: (a.tianShen || '—') + (a.tianShenType ? ' · ' + a.tianShenType + '日' : '') }),
        h(InfoRow, { key: 'u', label: '星宿', value: (a.xiu || '—') + (a.xiuLuck ? ' · ' + a.xiuLuck : '') }),
        h(InfoRow, { key: 'n', label: '纳音', value: a.naYin || '—' }),
        h(InfoRow, {
          key: 'p', label: '方位',
          value: a.positions ? `喜神 ${a.positions.xi} · 福神 ${a.positions.fu} · 财神 ${a.positions.cai}` : '—',
        }),
        h(InfoRow, { key: 't', label: '吉时', value: jiShi.length ? jiShi.join('、') : '—' }),
        open ? h(InfoRow, { key: 'js', label: '吉神', value: (a.jiShen || []).join(' · ') || '—' }) : null,
        open ? h(InfoRow, { key: 'xs', label: '凶煞', value: (a.xiongSha || []).join(' · ') || '—' }) : null,
        a.pengZu ? h('div', { key: 'pz', style: styles.pengZu }, '彭祖百忌：' + a.pengZu) : null,
        h('button', {
          key: 'toggle', type: 'button',
          style: Object.assign({}, styles.tiny, { justifySelf: 'start' }),
          onClick: function () { setOpen(!open) },
        }, open ? '收起' : '展开'),
      ])
    }

    function ZodiacCard(props) {
      const day = props.day
      if (!day || !day.almanac || !day.almanac.zodiac) return null
      const a = day.almanac
      const z = a.zodiac
      return h(Card, { style: props.grow ? { flex: 1 } : undefined }, [
        h('div', { key: 'h', style: styles.cardTitle }, '星座 · 月相'),
        h('div', { key: 'sign', style: styles.zodiacSign }, [
          z.sign + '座',
          h('span', { key: 'e', style: styles.zodiacElement }, z.element + (z.ruler ? ' · 守护星 ' + z.ruler : '')),
        ]),
        h(InfoRow, { key: 'r', label: '日期', value: day.date + ' 星期' + a.week + (z.range ? ' · ' + z.range : '') }),
        h(InfoRow, { key: 'm', label: '月相', value: a.yueXiang || '—' }),
      ])
    }


    function MercuryStrip(props) {
      const month = props.month
      if (!month) return null
      const today = props.today || month.today
      const ranges = month.retrograde || []
      const current = ranges.find(function (range) { return today >= range.start && today <= range.end })
      const next = ranges.filter(function (range) { return range.start > today }).sort(function (a, b) { return a.start < b.start ? -1 : 1 })[0]

      const gap = function (from, to) {
        return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000)
      }

      let status
      if (current) {
        const left = gap(today, current.end)
        status = '水逆中 · ' + current.start + ' → ' + current.end + (left > 0 ? '（还有 ' + left + ' 天）' : '（最后一天）')
      } else if (next) {
        status = '下次 ' + next.start + ' 开始（' + gap(today, next.start) + ' 天后）'
      } else {
        status = '近期没有'
      }

      return h('div', { style: styles.strip }, [
        h('span', { key: 'tag', style: Object.assign({}, styles.stripTag, current ? { color: '#e5484d' } : {}) }, '水星逆行'),
        h('span', { key: 's', style: { fontSize: 12 } }, status),
        ranges.length
          ? h('span', { key: 'r', style: { fontSize: 11, color: MUTED, marginLeft: 'auto' } },
            ranges.map(function (range) { return range.start.slice(5) + '–' + range.end.slice(5) }).join('、'))
          : null,
      ])
    }

    class Boundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }
      static getDerivedStateFromError(error) { return { error } }
      componentDidCatch(error) { console.error('[dsh-reminder] render failed', error) }
      render() {
        if (this.state.error) {
          return h('div', { style: { padding: 24, fontSize: 13, color: '#e5484d', whiteSpace: 'pre-wrap' } },
            '记日渲染出错：' + String(this.state.error && this.state.error.message ? this.state.error.message : this.state.error))
        }
        return this.props.children
      }
    }

    function PageBoundary(props) {
      return h(Boundary, null, h(Page, props))
    }

    function Page() {
      const [state, setState] = React.useState({ loading: true, rows: [], today: '', error: '' })
      const [month, setMonth] = React.useState(null)
      const [selected, setSelected] = React.useState(null)
      const [editing, setEditing] = React.useState(null)
      const [form, setForm] = React.useState(emptyForm(''))
      const [busy, setBusy] = React.useState(false)
      const [reminder, setReminder] = React.useState({ loading: true, on: false, supported: false })
      const [query, setQuery] = React.useState('')
      const [zone, setZone] = React.useState('')
      const [remindTime, setRemindTime] = React.useState('09:00')
      const [width, setWidth] = React.useState(typeof window === 'undefined' ? 1200 : window.innerWidth)
      const [tag, setTag] = React.useState('')
      const [kindFilter, setKindFilter] = React.useState('all')
      const [openOnly, setOpenOnly] = React.useState(false)
      const [quickTitle, setQuickTitle] = React.useState('')
      const [quickDate, setQuickDate] = React.useState('')
      const [lastDeleted, setLastDeleted] = React.useState(null)
      const formRef = React.useRef(null)
      const fileRef = React.useRef(null)
      const [listHidden, setListHidden] = React.useState(function () {
        try { return window.localStorage.getItem('dsh-reminder:list-hidden') === '1' } catch (error) { return false }
      })

      function toggleList() {
        setListHidden(function (prev) {
          const next = !prev
          try { window.localStorage.setItem('dsh-reminder:list-hidden', next ? '1' : '0') } catch (error) { /* 忽略 */ }
          return next
        })
      }

      function reportError(error) {
        setState(function (prev) { return Object.assign({}, prev, { error: String(error.message || error) }) })
      }

      const loadAll = React.useCallback(function (year, monthNo) {
        return Promise.all([
          api('list'),
          year && monthNo ? api('month', { year, month: monthNo }) : null,
        ]).then(function (results) {
          const list = results[0]
          const monthData = results[1]
          setState({ loading: false, rows: list.rows || [], today: list.today || '', error: '' })
          if (monthData) setMonth(monthData.month)
          return list
        })
      }, [])

      const loadMonthOnly = React.useCallback(function (year, monthNo) {
        return api('month', { year, month: monthNo }).then(function (data) {
          setMonth(data.month)
          return data
        })
      }, [])

      React.useEffect(function () {
        let alive = true
        const today = new Date()
        loadAll(today.getFullYear(), today.getMonth() + 1)
          .catch(function (error) { if (alive) reportError(error) })
        api('settings.get')
          .then(function (data) {
            if (!alive) return
            if (data.timeZone) setZone(data.timeZone)
            if (data.reminderTime) setRemindTime(data.reminderTime)
          })
          .catch(function () { /* 老版本没有这个路由，忽略 */ })
        const onResize = function () { setWidth(window.innerWidth) }
        window.addEventListener('resize', onResize)
        api('remind.status')
          .then(function (data) {
            if (alive) setReminder({ loading: false, on: Boolean(data.reminder), supported: Boolean(data.supported) })
          })
          .catch(function () { if (alive) setReminder({ loading: false, on: false, supported: false }) })
        return function () {
          alive = false
          window.removeEventListener('resize', onResize)
        }
      }, [loadAll])

      function cursor() {
        const base = state.today || ''
        if (month) return { year: month.year, month: month.month }
        const now = new Date()
        return { year: now.getFullYear(), month: now.getMonth() + 1 }
      }

      function shiftMonth(delta) {
        if (!month) return
        let year = month.year
        let monthNo = month.month + delta
        if (monthNo < 1) { monthNo = 12; year -= 1 }
        if (monthNo > 12) { monthNo = 1; year += 1 }
        loadMonthOnly(year, monthNo).catch(reportError)
      }

      function run(action, payload) {
        setBusy(true)
        api(action, payload)
          .then(function (data) {
            if (action === 'delete' && data.removed) setLastDeleted(data.removed)
            setEditing(null)
            const at = cursor()
            return loadAll(at.year, at.month)
          })
          .catch(reportError)
          .then(function () { setBusy(false) })
      }

      function undoDelete() {
        if (!lastDeleted) return
        api('restore', { item: lastDeleted })
          .then(function () { setLastDeleted(null); return refreshAll() })
          .catch(reportError)
      }

      function toggleDone(row) {
        const action = row.doneNow ? 'undone' : 'done'
        api(action, { id: row.id, occurrence: row.date })
          .then(function () { return refreshAll() })
          .catch(reportError)
      }

      function scrollToForm() {
        setTimeout(function () {
          if (formRef.current && formRef.current.scrollIntoView) {
            formRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        }, 0)
      }

      function startNew() {
        setForm(emptyForm(state.today))
        setEditing({ mode: 'new', row: null })
        scrollToForm()
      }

      function startEdit(row) {
        setForm(formFromRow(row))
        setEditing({ mode: 'edit', row })
        scrollToForm()
      }

      function refreshAll() {
        const at = cursor()
        return loadAll(at.year, at.month).catch(reportError)
      }

      function downloadText(filename, text, mime) {
        const blob = new Blob([text], { type: mime || 'text/plain' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = filename
        document.body.appendChild(link)
        link.click()
        link.remove()
        setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
      }

      function exportData(format) {
        api('export', { format })
          .then(function (data) { downloadText(data.filename, data.data, data.mime) })
          .catch(reportError)
      }

      function importFile(event) {
        const picked = event.target.files && event.target.files[0]
        event.target.value = ''
        if (!picked) return
        picked.text()
          .then(function (text) { return api('import', { data: text }) })
          .then(function (data) {
            const extra = data.errors && data.errors.length ? `，${data.errors.length} 条有误` : ''
            window.alert(`导入完成：新增 ${data.added} 条，跳过 ${data.skipped} 条${extra}`)
            return refreshAll()
          })
          .catch(reportError)
      }

      function changeZone(next) {
        api('settings.set', { timeZone: next })
          .then(function (data) { setZone(data.timeZone); return refreshAll() })
          .catch(reportError)
      }

      function changeRemindTime(next) {
        setRemindTime(next)
        api('settings.set', { reminderTime: next })
          .then(function (data) {
            if (data.reminder) setReminder({ loading: false, on: true, supported: true })
          })
          .catch(function (error) {
            setRemindTime(remindTime)
            reportError(error)
          })
      }

      function toggleReminder() {
        api(reminder.on ? 'remind.off' : 'remind.on')
          .then(function (data) {
            setReminder({ loading: false, on: Boolean(data.reminder), supported: true })
          })
          .catch(reportError)
      }

      function submit() {
        if (!form.title.trim()) { reportError(new Error('标题不能为空')); return }
        if (!form.date && form.calendar !== 'lunar') { reportError(new Error('请选择日期')); return }
        if (editing.mode === 'new') run('add', { item: form })
        else run('update', { id: editing.row.id, fields: form })
      }

      /** 快捷加待办：只填标题和日期，写完直接刷新；不打开完整表单。 */
      function quickAddTodo() {
        const value = quickTitle.trim()
        if (!value) { reportError(new Error('先写一句待办内容')); return }
        const date = quickDate || state.today
        if (!date) { reportError(new Error('日期还没加载好，请稍后再试')); return }
        setBusy(true)
        api('add', { item: { title: value, kind: 'todo', date: date, repeat: 'none' } })
          .then(function (data) {
            setQuickTitle('')
            if (data && data.item && data.item.date) setQuickDate(data.item.date)
            return refreshAll()
          })
          .catch(reportError)
          .then(function () { setBusy(false) })
      }

      if (state.loading) return h('div', { style: styles.muted }, '加载中…')

      const dayOf = function (date) {
        if (!month || !date) return null
        return month.days.find(function (day) { return day.date === date }) || null
      }
      const selectedDay = dayOf(selected)
      const todayDay = dayOf(state.today)
      const almanacDay = selectedDay || todayDay
      const allTags = Array.from(new Set(state.rows.reduce(function (acc, row) {
        return acc.concat(row.tags || [])
      }, [])))
      const keyword = query.trim().toLowerCase()
      const listRows = filterRows(state.rows, { kind: kindFilter, openOnly: openOnly, tag: tag, keyword: keyword })
      const filtered = Boolean(keyword) || Boolean(tag) || openOnly || kindFilter !== 'all'
      const openTodoCount = state.rows.filter(function (row) { return row.kind === 'todo' && !row.doneNow }).length
      const listTitle = '已录入的事项'
      const compact = width < 780
      const wide = width >= 1080

      const toast = lastDeleted
        ? h('div', { key: 'toast', style: styles.toast }, [
          h('span', { key: 't' }, '已删除「' + lastDeleted.title + '」'),
          h('button', { key: 'u', type: 'button', style: Object.assign({}, styles.linkButton, { color: ACCENT }), onClick: undoDelete }, '撤销'),
          h('button', { key: 'x', type: 'button', style: styles.linkButton, onClick: function () { setLastDeleted(null) } }, '×'),
        ])
        : null

      return h('div', { style: compact ? Object.assign({}, styles.wrap, styles.wrapCompact) : styles.wrap }, [
        h('div', { key: 'header', style: styles.header }, [
          h('h1', { key: 't', style: styles.title }, '记日'),
          h('button', { key: 'add', type: 'button', style: styles.primary, onClick: startNew, disabled: busy }, '+ 新增'),
          selected
            ? h('button', {
              key: 'clear', type: 'button', style: styles.button,
              onClick: function () { setSelected(null) },
            }, '显示全部')
            : null,
          h('span', { key: 's', style: { fontSize: 12, color: MUTED } }, state.today ? '今天 ' + state.today : ''),
          h('span', { key: 'spacer', style: { flex: 1 } }),
          h('select', {
            key: 'zone',
            style: styles.zone,
            value: zone,
            title: '时区：影响「今天」与农历换算',
            onChange: function (event) { changeZone(event.target.value) },
          }, (zone && ZONES.indexOf(zone) === -1 ? [zone] : []).concat(ZONES).map(function (name) {
            return h('option', { key: name, value: name }, name)
          })),
          h('button', { key: 'exp', type: 'button', style: styles.button, onClick: function () { exportData('json') } }, '导出'),
          h('button', { key: 'imp', type: 'button', style: styles.button, onClick: function () { fileRef.current && fileRef.current.click() } }, '导入'),
          h('input', {
            key: 'file', ref: fileRef, type: 'file', accept: '.json,application/json',
            style: { display: 'none' }, onChange: importFile,
          }),
          h('input', {
            key: 'time', type: 'time', value: remindTime, style: styles.zone,
            title: '每日提醒时间',
            onChange: function (event) { changeRemindTime(event.target.value) },
          }),
          h('button', {
            key: 'rem',
            type: 'button',
            style: reminder.on ? styles.chipOn : styles.button,
            title: reminder.supported ? '每天 09:00 在会话里汇报今天与未来 3 天' : '当前 profile 没有 schedule 服务',
            disabled: reminder.loading || !reminder.supported,
            onClick: toggleReminder,
          }, reminder.on ? '每日提醒 已开' : '每日提醒'),
        ]),

        state.error ? h('div', { key: 'error', style: styles.error }, state.error) : null,

        editing
          ? h('div', { key: 'formWrap', ref: formRef },
            h(Form, { form, setForm, onSubmit: submit, onCancel: () => setEditing(null), mode: editing.mode }))
          : null,

        h('div', { key: 'listSection' }, [
          h('div', { key: 'listBar', style: styles.listBar }, [
            h('span', { key: 't', style: styles.listTitle }, listTitle),
            h('span', { key: 'c', style: { fontSize: 12, color: MUTED } },
              (listRows.length ? listRows.length + ' 条' : '')
              + (listRows.length && openTodoCount ? ' · ' : '')
              + (openTodoCount ? '待办未完成 ' + openTodoCount + ' 条' : '')),
            h('input', {
              key: 'q', style: styles.search, value: query, placeholder: '搜索标题 / 标签',
              onChange: function (event) { setQuery(event.target.value) },
            }),
            h('button', {
              key: 'toggle',
              type: 'button',
              style: Object.assign({}, styles.linkButton, { marginLeft: 'auto' }),
              title: listHidden ? '展开列表' : '收起列表',
              onClick: toggleList,
            }, listHidden ? '显示' : '隐藏'),
          ]),

          h('div', { key: 'quickAdd', style: styles.quickAdd }, [
            h('input', {
              key: 'title',
              style: Object.assign({}, styles.input, { flex: '1 1 240px' }),
              value: quickTitle,
              placeholder: '快速加一条待办，回车保存',
              onChange: function (event) { setQuickTitle(event.target.value) },
              onKeyDown: function (event) { if (event.key === 'Enter') quickAddTodo() },
            }),
            h('input', {
              key: 'date', type: 'date', title: '待办日期',
              style: Object.assign({}, styles.input, { minWidth: 130 }),
              value: quickDate || state.today,
              onChange: function (event) { setQuickDate(event.target.value) },
            }),
            h('button', { key: 'add', type: 'button', style: styles.primary, disabled: busy, onClick: quickAddTodo }, '加待办'),
          ]),

          h('div', { key: 'kindBar', style: styles.filterBar }, [
            h('button', {
              key: 'kind-all', type: 'button',
              style: kindFilter === 'all' ? styles.chipOn : styles.chip,
              onClick: function () { setKindFilter('all') },
            }, '全部'),
            ...KIND_OPTIONS.map(function (pair) {
              return h('button', {
                key: 'kind-' + pair[0], type: 'button',
                style: kindFilter === pair[0] ? styles.chipOn : styles.chip,
                onClick: function () { setKindFilter(pair[0]) },
              }, pair[1])
            }),
            h('span', { key: 'gap', style: { flex: 1 } }),
            h('button', {
              key: 'open', type: 'button',
              style: openOnly ? styles.chipOn : styles.chip,
              onClick: function () { setOpenOnly(function (prev) { return !prev }) },
            }, '只看未完成'),
          ]),

          allTags.length
            ? h('div', { key: 'tags', style: Object.assign({}, styles.row, { margin: '0 0 8px', flexWrap: 'wrap' }) }, [
              h('button', { key: 'all', type: 'button', style: tag ? styles.chip : styles.chipOn, onClick: function () { setTag('') } }, '不限标签'),
              ...allTags.map(function (name) {
                return h('button', {
                  key: name, type: 'button', style: tag === name ? styles.chipOn : styles.chip,
                  onClick: function () { setTag(tag === name ? '' : name) },
                }, name)
              }),
            ])
            : null,

          listHidden
            ? null
            : listRows.length === 0
            ? h('div', { key: 'empty', style: styles.muted }, filtered ? '这个筛选下没有记录。' : '还没有记录。点「+ 新增」，或者在对话里说一句。')
            : h('table', { key: 'table', style: styles.table }, [
              h('thead', { key: 'head' }, h('tr', null, [
                h('th', { key: 'w', style: styles.th }, '单双周'),
                h('th', { key: 'd', style: styles.th }, '日期'),
                h('th', { key: 'wd', style: styles.th }, '星期'),
                compact ? null : h('th', { key: 'i', style: styles.th }, '距今'),
                h('th', { key: 't', style: styles.th }, '事项'),
                h('th', { key: 'a', style: Object.assign({}, styles.th, { textAlign: 'right' }) }, ''),
              ])),
              h('tbody', { key: 'body' }, listRows.map(function (row) {
                const tone = row.overdue ? styles.overdue : row.inDays <= 3 ? styles.soon : undefined
                return h('tr', { key: row.id, style: row.doneNow ? styles.doneRow : undefined }, [
                  h('td', { key: 'w', style: Object.assign({}, styles.td, { color: MUTED, fontSize: 12 }) }, weekLabel(row.weekNo || 1)),
                  h('td', { key: 'd', style: Object.assign({}, styles.td, tone || {}) }, row.date),
                  h('td', { key: 'wd', style: Object.assign({}, styles.td, { color: MUTED, fontSize: 12 }) }, '周' + WEEKDAYS[row.weekday || 0]),
                  compact ? null : h('td', { key: 'i', style: Object.assign({}, styles.td, tone || {}) }, when(row)),
                  h('td', { key: 't', style: styles.td }, [
                    h('span', { key: 'c', style: Object.assign({}, styles.colorBar, { background: colorOf(row.id) }) }),
                    h('span', { key: 'tt', style: row.doneNow ? styles.doneTitle : undefined }, row.title),
                    row.lunar ? h('span', { key: 'l', style: styles.badge }, row.lunar) : null,
                    row.repeat !== 'none' ? h('span', { key: 'r', style: styles.badge }, kindLabel(row.kind)) : null,
                    (row.advance || []).length ? h('span', { key: 'a', style: styles.badge }, '提前' + row.advance.join('/') + '天' + (row.remindAt ? ' · ' + row.remindAt : '')) : null,
                    (row.tags || []).map(function (tag) {
                      return h('span', { key: 'tag-' + tag, style: styles.badge }, tag)
                    }),
                  ]),
                  h('td', { key: 'a', style: Object.assign({}, styles.td, styles.actions) }, [
                    h('button', {
                      key: 'done', type: 'button', style: styles.linkButton, disabled: busy,
                      onClick: function () { toggleDone(row) },
                    }, row.doneNow ? '撤销' : (row.today ? '完成' : '打卡')),
                    h('button', {
                      key: 'edit', type: 'button', style: styles.linkButton,
                      onClick: function () { startEdit(row) },
                    }, '编辑'),
                    h('button', {
                      key: 'del', type: 'button', style: Object.assign({}, styles.linkButton, { color: DANGER }),
                      onClick: function () {
                        if (window.confirm('删除「' + row.title + '」？')) run('delete', { id: row.id })
                      },
                    }, '删除'),
                  ]),
                ])
              })),
            ]),
        ]),

          h('div', { key: 'sep', style: styles.separator }),

          h('div', { key: 'calRow', style: styles.calRow }, [
            h('div', { key: 'calCol', style: styles.calCol }, [
              h(MercuryStrip, { key: 'mercury', month, today: state.today }),
              h(CalendarGrid, {
                key: 'cal',
                month,
                compact,
                selected,
                onSelect: setSelected,
                onPrev: () => shiftMonth(-1),
                onNext: () => shiftMonth(1),
                onToday: () => {
                  const now = new Date()
                  const iso = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0')
                  setSelected(iso)
                  loadMonthOnly(now.getFullYear(), now.getMonth() + 1).catch(reportError)
                },
              }),
            ]),
            h('div', { key: 'sideCol', style: styles.sideCol }, [
              h(AlmanacCard, { key: 'almanac', day: almanacDay }),
              h(ZodiacCard, { key: 'zodiac', day: almanacDay, grow: true }),
            ]),
          ]),


          selectedDay
            ? h('div', { key: 'day', style: styles.dayPanel }, [
              h('div', { key: 'h', style: styles.dayHead }, [
                h('span', { key: 't', style: styles.dayTitle }, selected + ' 的安排'),
                h('span', { key: 'c', style: { fontSize: 12, color: MUTED } }, selectedDay.items.length + ' 条'),
                h('button', {
                  key: 'x', type: 'button', style: Object.assign({}, styles.linkButton, { marginLeft: 'auto' }),
                  onClick: function () { setSelected(null) },
                }, '关闭'),
              ]),
              selectedDay.items.length === 0
                ? h('div', { key: 'e', style: { fontSize: 12, color: MUTED, padding: '4px 0' } }, '这天没有安排。')
                : selectedDay.items.map(function (row) {
                  return h('div', { key: row.id, style: styles.dayItem }, [
                    h('span', { key: 'c', style: Object.assign({}, styles.colorBar, { background: colorOf(row.id) }) }),
                    h('span', { key: 't', style: { flex: 1 } }, row.title),
                    row.lunar ? h('span', { key: 'l', style: styles.badge }, row.lunar) : null,
                    row.repeat !== 'none' ? h('span', { key: 'r', style: styles.badge }, kindLabel(row.kind)) : null,
                    (row.advance || []).length ? h('span', { key: 'a', style: styles.badge }, '提前' + row.advance.join('/') + '天' + (row.remindAt ? ' · ' + row.remindAt : '')) : null,
                    h('button', {
                      key: 'e', type: 'button', style: styles.linkButton,
                      onClick: function () { startEdit(row) },
                    }, '编辑'),
                    h('button', {
                      key: 'd', type: 'button', style: Object.assign({}, styles.linkButton, { color: DANGER }),
                      onClick: function () {
                        if (window.confirm('删除「' + row.title + '」？')) run('delete', { id: row.id })
                      },
                    }, '删除'),
                  ])
                }),
            ])
            : null,

        toast,
      ])
    }

    function CalendarIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 18
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
      }, [
        h('rect', { key: 'r', x: 3, y: 5, width: 18, height: 16, rx: 2 }),
        h('path', { key: 'l1', d: 'M3 10h18' }),
        h('path', { key: 'l2', d: 'M8 3v4M16 3v4' }),
      ])
    }


      return {
        Page: PageBoundary,
        __test: { Page, Form, CalendarGrid, AlmanacCard, ZodiacCard, MercuryStrip, colorOf, when, weekLabel, filterRows },
      }
    })(React)

    // ===== 微信助手 UI（自 @sunr/wechat 迁入，scripts/merge-wechat-ui.mjs 生成）=====
    const WechatUI = (function (React) {
      const h = React.createElement
      const { useState, useEffect, useCallback } = React
    const ROUTE = '/api/wechat/api'
    const ACCENT = 'var(--dsw-accent, #4f6ef7)'
    const BORDER = 'var(--dsw-border, rgba(127,127,127,.25))'
    const MUTED = 'var(--dsw-text-secondary, #888)'
    const DANGER = 'var(--dsw-danger, #d33)'

    const styles = {
      root: { display: 'flex', height: '100%', overflow: 'hidden', boxSizing: 'border-box' },
      colLeft: { width: 260, borderRight: `1px solid ${BORDER}`, display: 'flex', flexDirection: 'column', minWidth: 200 },
      colMid: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 },
      colRight: { width: 280, borderLeft: `1px solid ${BORDER}`, padding: '14px 16px', overflow: 'auto', boxSizing: 'border-box' },
      head: { padding: '12px 14px', borderBottom: `1px solid ${BORDER}`, display: 'flex', alignItems: 'center', gap: 8 },
      title: { margin: 0, fontSize: 15, fontWeight: 600 },
      meta: { color: MUTED, fontSize: 12 },
      session: { padding: '9px 14px', cursor: 'pointer', borderBottom: '1px solid rgba(127,127,127,.12)' },
      sessionActive: { background: 'rgba(79,110,247,.10)' },
      sessionName: { fontSize: 13, display: 'flex', justifyContent: 'space-between', gap: 8 },
      badge: { fontSize: 11, padding: '0 5px', borderRadius: 4, background: 'rgba(127,127,127,.14)', color: MUTED },
      list: { flex: 1, overflow: 'auto' },
      msg: { padding: '8px 16px', display: 'flex', flexDirection: 'column', gap: 3 },
      msgMeta: { fontSize: 11, color: MUTED },
      bubble: { fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      bubbleSelf: { color: ACCENT },
      composer: { borderTop: `1px solid ${BORDER}`, padding: 10, display: 'flex', gap: 8 },
      textarea: { flex: 1, minHeight: 58, resize: 'vertical', border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', borderRadius: 6, padding: 8, fontSize: 13, fontFamily: 'inherit' },
      button: { border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', borderRadius: 6, padding: '4px 10px', fontSize: 12, cursor: 'pointer' },
      primary: { border: 'none', background: ACCENT, color: '#fff', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer' },
      field: { margin: '0 0 12px' },
      label: { display: 'block', fontSize: 12, color: MUTED, marginBottom: 4 },
      input: { width: '100%', boxSizing: 'border-box', border: `1px solid ${BORDER}`, background: 'transparent', color: 'inherit', borderRadius: 6, padding: '5px 8px', fontSize: 12 },
      modes: { display: 'flex', gap: 6, flexWrap: 'wrap' },
      empty: { padding: 18, color: MUTED, fontSize: 13 },
      error: { margin: '0 0 10px', color: DANGER, fontSize: 12 },
    }

    async function call(action, payload) {
      const res = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({ action }, payload || {})),
      })
      const data = await res.json()
      if (!data.ok) {
        const detail = data.error
        const error = new Error(typeof detail === 'string' ? detail : (detail?.message || '请求失败'))
        if (detail && typeof detail === 'object') error.code = detail.code || ''
        throw error
      }
      return data.data
    }

    const MODE_LABEL = { off: '不回', subcheck: '只核对', auto: '自动回' }

    function Icon(props) {
      const size = typeof props.size === 'number' ? props.size : 18
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
      }, [
        h('path', { key: 'a', d: 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5H7l-4 3v-6.2A8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5z' }),
        h('path', { key: 'b', d: 'M8.5 11h.01M12.5 11h.01M16.5 11h.01' }),
      ])
    }

    function Page() {
      const [status, setStatus] = useState(null)
      const [sessions, setSessions] = useState([])
      const [contacts, setContacts] = useState([])
      const [groups, setGroups] = useState([])
      const [tab, setTab] = useState('sessions')
      const [active, setActive] = useState(null)
      const [members, setMembers] = useState([])
      const [selectedAllowed, setSelectedAllowed] = useState([])
      const [messages, setMessages] = useState([])
      const [draft, setDraft] = useState('')
      const [prefix, setPrefix] = useState('')
      const [allowed, setAllowed] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)

      const refresh = useCallback(async () => {
        try {
          const [st, ss] = await Promise.all([call('status'), call('sessions', { limit: 50 })])
          setStatus(st)
          setSessions(ss.sessions || [])
          setError('')
        } catch (e) {
          setError(e.message)
        }
      }, [])

      useEffect(() => { refresh() }, [refresh])

      useEffect(() => {
        if (tab !== 'contacts' || contacts.length) return
        call('contacts', { limit: 300 })
          .then((data) => setContacts(data.contacts || []))
          .catch((e) => setError(e.message))
      }, [tab, contacts.length])

      useEffect(() => {
        if (tab !== 'groups' || groups.length) return
        call('groups')
          .then((data) => setGroups(data.groups || []))
          .catch((e) => setError(e.message))
      }, [tab, groups.length])

      useEffect(() => {
        if (!active || !String(active.username || '').endsWith('@chatroom')) {
          setMembers([])
          return
        }
        call('group_members', { chat: active.username })
          .then((data) => setMembers(data.members || []))
          .catch((e) => setError(e.message))
      }, [active])

      async function open(chat) {
        setActive(chat)
        setPrefix(chat.prefix || '')
        setAllowed((chat.allowedSenders || []).join(','))
        setSelectedAllowed(chat.allowedSenders || [])
        try {
          const data = await call('messages', { chat: chat.username || chat.name, limit: 50 })
          setMessages(data.messages || [])
          setError('')
        } catch (e) {
          setError(e.message)
        }
      }

      async function send() {
        const text = draft.trim()
        if (!text || !active) return
        setBusy(true)
        try {
          await call('send', { chat: active.username || active.name, text })
          setDraft('')
          await open(active)
        } catch (e) {
          setError(e.message)
        } finally {
          setBusy(false)
        }
      }

      async function setMode(mode) {
        if (!active) return
        setBusy(true)
        try {
          const isGroup = String(active.username || '').endsWith('@chatroom')
          await call('policy', {
            chat: active.username || active.name, mode,
            prefix: prefix.trim(),
            allowed: isGroup ? selectedAllowed.join(',') : allowed.trim(),
          })
          await refresh()
          setActive(Object.assign({}, active, { mode, prefix: prefix.trim() }))
          setError('')
        } catch (e) {
          setError(e.message)
        } finally {
          setBusy(false)
        }
      }

      const bridge = status && status.bridge ? status.bridge : {}
      const wechat = status && status.wechat ? status.wechat : {}
      const job = status && status.subcheck ? status.subcheck.lastJob : null
      const listData = tab === 'sessions' ? sessions : tab === 'contacts' ? contacts : groups

      return h('div', { style: styles.root }, [
        h('div', { key: 'left', style: styles.colLeft }, [
          h('div', { key: 'head', style: styles.head }, [
            h(Icon, { key: 'i' }),
            h('h2', { key: 't', style: styles.title }, '微信助手'),
            h('span', { key: 'st', style: styles.meta }, wechat.loggedIn ? wechat.nickName : '未登录'),
          ]),
          h('div', { key: 'status', style: { padding: '8px 14px', borderBottom: `1px solid ${BORDER}` } }, [
            h('div', { key: 'a', style: styles.meta }, bridge.running ? `桥运行中 pid=${bridge.pid}` : '桥未运行'),
            job ? h('div', { key: 'b', style: styles.meta }, `最近核对：${job.time} · ${job.issues} 处`) : null,
          ]),
          error ? h('div', { key: 'err', style: { padding: '8px 14px', color: DANGER, fontSize: 12 } }, error) : null,
          h('div', { key: 'tabs', style: { display: 'flex', gap: 6, padding: '8px 14px', borderBottom: `1px solid ${BORDER}` } },
            [['sessions', '会话'], ['contacts', '好友'], ['groups', '群聊']].map(([key, label]) => h('button', {
              key,
              style: tab === key ? Object.assign({}, styles.button, { borderColor: ACCENT, color: ACCENT }) : styles.button,
              onClick: () => setTab(key),
            }, label))),
          h('div', { key: 'list', style: styles.list },
            listData.length
              ? listData.map((s) => h('div', {
                key: s.username,
                style: Object.assign({}, styles.session, active && active.username === s.username ? styles.sessionActive : null),
                onClick: () => open(s),
              }, [
                h('div', { key: 'n', style: styles.sessionName }, [
                  h('span', { key: 'name' }, (s.kind === 'group' ? '[群] ' : '') + s.name),
                  h('span', { key: 'm', style: styles.badge }, MODE_LABEL[s.mode] || s.mode),
                ]),
                tab === 'sessions'
                  ? h('div', { key: 's', style: Object.assign({}, styles.meta, { marginTop: 3 }) },
                    `${s.lastTimeText || ''} ${String(s.summary || '').slice(0, 28)}`)
                  : h('div', { key: 's', style: Object.assign({}, styles.meta, { marginTop: 3 }) },
                    s.kind === 'group' ? `${s.memberCount} 人` : s.username),
              ]))
              : h('div', { key: 'empty', style: styles.empty },
                tab === 'sessions' ? '没有最近会话' : tab === 'contacts' ? '没有联系人' : '没有群'),
          ),
        ]),
        h('div', { key: 'mid', style: styles.colMid }, [
          h('div', { key: 'head', style: styles.head }, [
            h('h2', { key: 't', style: styles.title }, active ? active.name : '选择左侧会话'),
            active ? h('span', { key: 'm', style: styles.badge }, MODE_LABEL[active.mode] || active.mode) : null,
          ]),
          h('div', { key: 'list', style: styles.list },
            active
              ? messages.map((m, i) => h('div', { key: m.id || i, style: styles.msg }, [
                h('div', { key: 'meta', style: styles.msgMeta }, `${m.timeText}  ${m.self ? '我' : m.from}`),
                h('div', { key: 'b', style: Object.assign({}, styles.bubble, m.self ? styles.bubbleSelf : null) }, m.text),
              ]))
              : h('div', { key: 'empty', style: styles.empty }, '点左边一个会话看消息'),
          ),
          active ? h('div', { key: 'composer', style: styles.composer }, [
            h('textarea', {
              key: 'ta', style: styles.textarea, value: draft, placeholder: '手动发一条…',
              onChange: (e) => setDraft(e.target.value),
            }),
            h('button', { key: 'send', style: styles.primary, disabled: busy, onClick: send }, '发送'),
          ]) : null,
        ]),
        h('div', { key: 'right', style: styles.colRight }, [
          h('h2', { key: 't', style: styles.title }, '回复策略'),
          h('div', { key: 'hint', style: Object.assign({}, styles.meta, { margin: '6px 0 12px' }) },
            '默认「不回」。改完点模式按钮保存，下一轮消息按新策略处理。'),
          h('div', { key: 'modes', style: Object.assign({}, styles.modes, { marginBottom: 14 }) },
            ['off', 'subcheck', 'auto'].map((mode) => h('button', {
              key: mode,
              style: active && active.mode === mode ? Object.assign({}, styles.button, { borderColor: ACCENT, color: ACCENT }) : styles.button,
              disabled: !active || busy,
              onClick: () => setMode(mode),
            }, MODE_LABEL[mode]))),
          h('div', { key: 'prefix', style: styles.field }, [
            h('label', { key: 'l', style: styles.label }, '只处理带这个前缀的消息（群聊用）'),
            h('input', {
              key: 'i', style: styles.input, value: prefix, placeholder: '@bot',
              onChange: (e) => setPrefix(e.target.value),
            }),
          ]),
          active && String(active.username || '').endsWith('@chatroom')
            ? h('div', { key: 'members', style: styles.field }, [
              h('label', { key: 'l', style: styles.label },
                `群成员 ${members.length} 人 — 勾选=只回这些人（不勾=全群）`),
              h('div', {
                key: 'list',
                style: { maxHeight: 280, overflow: 'auto', border: `1px solid ${BORDER}`, borderRadius: 6, padding: 6 },
              }, members.map((m) => h('label', {
                key: m.username,
                style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, padding: '2px 0', cursor: 'pointer' },
              }, [
                h('input', {
                  key: 'c', type: 'checkbox', checked: selectedAllowed.indexOf(m.username) >= 0,
                  onChange: (e) => setSelectedAllowed((prev) => (
                    e.target.checked ? prev.concat(m.username) : prev.filter((x) => x !== m.username)
                  )),
                }),
                h('span', { key: 'n' }, (m.owner ? '👑 ' : '') + m.name),
              ]))),
              h('div', { key: 'hint', style: Object.assign({}, styles.meta, { marginTop: 6 }) }, '勾选后点上方模式按钮保存'),
            ])
            : h('div', { key: 'allowed', style: styles.field }, [
              h('label', { key: 'l', style: styles.label }, '只回这些人（逗号分隔，留空=不限）'),
              h('input', {
                key: 'i', style: styles.input, value: allowed, placeholder: '张三,wxid_xxx',
                onChange: (e) => setAllowed(e.target.value),
              }),
            ]),
          active ? h('div', { key: 'who', style: styles.meta }, `当前：${active.name}（${active.username}）`) : null,
        ]),
      ])
    }


      return { Page }
    })(React)

    /** 主人侧日记：只在这里看，不注入联系人会话、不发微信。 */
    function DiaryTab() {
      const [items, setItems] = useState([])
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState('')
      const [error, setError] = useState('')
      const [filterDate, setFilterDate] = useState('')
      const [filterType, setFilterType] = useState('all')
      const [filterContact, setFilterContact] = useState('')

      const load = useCallback(async function () {
        try {
          setError('')
          const data = await call('diary.list', { limit: 100 })
          setItems(data.items || [])
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setLoading(false)
        }
      }, [])
      useEffect(function () { load() }, [load])

      async function generate(force) {
        setBusy('generate')
        setError('')
        setNotice('')
        try {
          const data = await call('diary.generate', { force: force === true })
          setNotice('生成 ' + (data.generated || 0) + ' 条，跳过 ' + (data.skipped || 0) + ' 条')
          await load()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }
      async function dream() {
        setBusy('dream')
        setError('')
        setNotice('')
        try {
          await call('diary.dream', {})
          setNotice('梦已生成')
          await load()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy('')
        }
      }
      async function remove(id) {
        if (!window.confirm('删除这条日记？')) return
        try {
          await call('diary.delete', { id: id })
          await load()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      const groups = {}
      const filtered = items.filter(function (item) {
        if (filterDate && item.date !== filterDate) return false
        if (filterType === 'diary' && item.type === 'dream') return false
        if (filterType === 'dream' && item.type !== 'dream') return false
        if (filterContact && item.contactName !== filterContact) return false
        return true
      })
      for (const item of filtered) {
        const key = item.date || ''
        if (!groups[key]) groups[key] = []
        groups[key].push(item)
      }
      const dates = Object.keys(groups).sort(function (a, b) { return a < b ? 1 : -1 })
      const contacts = [...new Set(items.map(function (item) { return item.contactName }).filter(Boolean))].sort()

      function download(filename, text, mime) {
        const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = filename
        document.body.appendChild(link)
        link.click()
        link.remove()
        setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
      }

      function exportDiary(format) {
        if (!filtered.length) { setNotice('当前筛选没有可导出的日记'); return }
        const stamp = new Date().toISOString().slice(0, 10)
        if (format === 'json') {
          download('wechat-diary-' + stamp + '.json', JSON.stringify({
            format: 'dsh-memory-wechat-diary',
            exportedAt: new Date().toISOString(),
            count: filtered.length,
            items: filtered,
          }, null, 2), 'application/json')
          setNotice('已导出 JSON（' + filtered.length + ' 条）')
          return
        }
        const lines = ['# 微信日记导出', '', '导出时间：' + new Date().toLocaleString('zh-CN', { hour12: false }) + ' · 共 ' + filtered.length + ' 条', '']
        for (const date of dates) {
          lines.push('## ' + date, '')
          for (const item of groups[date]) {
            lines.push('### ' + (item.contactName || '—') + ' · ' + (item.type === 'dream' ? '梦' : '日记'), '')
            lines.push(item.summary, '')
            if ((item.highlights || []).length) lines.push('- ' + item.highlights.join(' · '), '')
          }
        }
        download('wechat-diary-' + stamp + '.md', lines.join('\n'), 'text/markdown;charset=utf-8')
        setNotice('已导出 Markdown（' + filtered.length + ' 条）')
      }

      return h('div', null, [
        h('div', { key: 'head', style: styles.rowHead }, [
          h('span', { key: 't', style: styles.summary }, '微信日记'),
          h('span', { key: 'm', style: styles.meta }, '只在本机，不会发微信，也不会进联系人上下文'),
          h('span', { key: 'sp', style: { flex: 1 } }),
          h('button', { key: 'g', style: styles.primary, disabled: busy !== '', onClick: function () { generate(false) } }, busy === 'generate' ? '生成中…' : '生成今天'),
          h('button', { key: 'd', style: styles.button, disabled: busy !== '', onClick: dream }, busy === 'dream' ? '做梦中…' : '做梦'),
          h('button', { key: 'r', style: styles.button, onClick: load }, '刷新'),
        ]),
        h('div', { key: 'filters', style: { display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0 4px' } }, [
          h('input', {
            key: 'date', type: 'date', style: styles.select, value: filterDate, title: '按日期筛选',
            onChange: function (e) { setFilterDate(e.target.value) },
          }),
          h('select', {
            key: 'type', style: styles.select, value: filterType,
            onChange: function (e) { setFilterType(e.target.value) },
          }, [
            h('option', { key: 'all', value: 'all' }, '全部类型'),
            h('option', { key: 'diary', value: 'diary' }, '仅日记'),
            h('option', { key: 'dream', value: 'dream' }, '仅梦'),
          ]),
          h('select', {
            key: 'who', style: styles.select, value: filterContact,
            onChange: function (e) { setFilterContact(e.target.value) },
          }, [h('option', { key: 'all', value: '' }, '全部联系人')].concat(
            contacts.map(function (name) { return h('option', { key: name, value: name }, name) }),
          )),
          h('button', { key: 'md', style: styles.button, disabled: !filtered.length, onClick: function () { exportDiary('markdown') } }, '导出 Markdown'),
          h('button', { key: 'js', style: styles.button, disabled: !filtered.length, onClick: function () { exportDiary('json') } }, '导出 JSON'),
          (filterDate || filterType !== 'all' || filterContact)
            ? h('button', {
              key: 'clear', style: styles.button,
              onClick: function () { setFilterDate(''); setFilterType('all'); setFilterContact('') },
            }, '清空筛选')
            : null,
          h('span', { key: 'n', style: styles.meta }, '筛选后 ' + filtered.length + ' / ' + items.length + ' 条'),
        ]),
        error ? h('div', { key: 'e', style: styles.error }, error) : null,
        notice ? h('div', { key: 'n', style: Object.assign({}, styles.meta, { margin: '0 0 10px' }) }, notice) : null,
        loading
          ? h('div', { key: 'loading', style: styles.empty }, '加载中…')
          : dates.length === 0
            ? h('div', { key: 'empty', style: styles.empty },
              items.length ? '当前筛选没有匹配的日记。' : '还没有日记。晚上会自动生成，也可以点「生成今天」。')
            : dates.map(function (date) {
              return h('div', { key: date, style: styles.card }, [
                h('div', { key: 'd', style: Object.assign({}, styles.meta, { fontWeight: 600, marginBottom: 6 }) }, date),
                groups[date].map(function (item) {
                  return h('div', { key: item.id, style: { borderTop: '1px solid ' + BORDER, padding: '8px 0' } }, [
                    h('div', { key: 'h', style: styles.rowHead }, [
                      h('span', { key: 'w', style: { fontSize: 13, fontWeight: 600 } }, item.contactName || '—'),
                      h('span', { key: 't', style: styles.badge }, item.type === 'dream' ? '梦' : '日记'),
                      h('span', { key: 'c', style: styles.meta }, when(item.createdAt)),
                      h('span', { key: 'sp', style: { flex: 1 } }),
                      h('button', { key: 'x', style: styles.danger, onClick: function () { remove(item.id) } }, '删除'),
                    ]),
                    h('div', { key: 's', style: { fontSize: 13, lineHeight: 1.6, marginTop: 4, whiteSpace: 'pre-wrap' } }, item.summary),
                    (item.highlights || []).length
                      ? h('div', { key: 'hl', style: Object.assign({}, styles.meta, { marginTop: 4 }) }, '· ' + item.highlights.join(' · '))
                      : null,
                  ])
                }),
              ])
            }),
      ])
    }

    /** owner 独立主动页：总览、主体状态、候选管理、最近发送结果。 */
    function ProactiveTab(props) {
      const state = (props.state && props.state.proactive) || {}
      const principals = state.principals || []
      const recent = state.recent || []
      const items = props.items || []
      const [statusFilter, setStatusFilter] = useState('all')
      const [principalFilter, setPrincipalFilter] = useState('')
      const [note, setNote] = useState('')
      const modeLabel = { off: '关闭', observe: '只建议', auto: '自动发送' }
      const outcomeLabel = { sent: '已发送', replied: '对方回了', failed: '发送失败', ignored: '未回应', crashed: '发送中断', skipped: '已跳过' }
      const principalLabel = function (principal) {
        const hit = principals.find(function (row) { return row.principal === principal })
        return (hit && hit.label) || principal || '—'
      }
      const filtered = items.filter(function (item) {
        if (statusFilter !== 'all' && item.status !== statusFilter) return false
        if (principalFilter && item.principal !== principalFilter) return false
        return true
      })
      const pending = items.filter(function (item) { return item.status === 'candidate' }).length
      const approved = items.filter(function (item) { return item.status === 'approved' }).length
      function act(action, id, confirmText) {
        if (confirmText && !window.confirm(confirmText)) return
        setNote('')
        Promise.resolve(props.onAction(action, id)).catch(function (err) {
          setNote(String(err && err.message ? err.message : err))
        })
      }
      function generate(principal) {
        setNote('')
        Promise.resolve(props.onGenerate(principal)).catch(function (err) {
          setNote(String(err && err.message ? err.message : err))
        })
      }
      return h('div', null, [
        h('div', { key: 'head', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '主动会话'),
            h('span', { key: 'm', style: styles.meta }, '候选、主体状态与发送结果；开关和微信通道在设置页'),
            h('span', { key: 'sp', style: { flex: 1 } }),
            h('button', { key: 'r', style: styles.button, onClick: props.onReload }, '刷新'),
            h('button', { key: 's', style: styles.button, onClick: props.onOpenSettings }, '去设置'),
          ]),
          h('div', { key: 'stats', style: { display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 8 } }, [
            h('span', { key: 'master', style: styles.meta },
              '总开关：' + (state.master ? '开' : '关') + ' · 微信主动通道：' + (((state.wechat || {}).enabled === true) ? '开' : '关')),
            h('span', { key: 'cand', style: styles.meta }, '候选 ' + pending + ' · 已通过 ' + approved + ' · 全部 ' + items.length),
            h('span', { key: 'owner', style: styles.meta }, '主人助手：' + (modeLabel[(state.owner || {}).mode] || '关闭')),
          ]),
          h('div', { key: 'hint', style: styles.meta },
            '「立即发送」只做排队并唤醒桥；微信总开关、主体开关或桥没开时不会真的发出。群聊永不主动。'),
          note ? h('div', { key: 'note', style: Object.assign({}, styles.meta, { marginTop: 6 }) }, note) : null,
        ]),
        h('div', { key: 'principals', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '主体状态（' + principals.length + '）'),
          principals.length === 0
            ? h('div', { key: 'e', style: styles.empty }, '还没有打开主动的主体；先到设置页打开总开关和主人/联系人开关。')
            : principals.map(function (row) {
              const bits = []
              if (row.blockedLabel) bits.push(row.blockedLabel)
              else if (row.blockedBy) bits.push(row.blockedBy)
              if (row.familiarity != null) bits.push('熟悉度 ' + Math.round(row.familiarity * 100) + '%')
              if (row.budget) bits.push('额度 ' + (row.budget.percent || 0) + '%')
              if (row.lastSentAt) bits.push('上次发送 ' + when(row.lastSentAt))
              if (row.nextEligibleAt && row.nextEligibleAt > Date.now()) bits.push('下次可发 ' + when(row.nextEligibleAt))
              return h('div', { key: row.principal, style: { borderTop: '1px solid ' + BORDER, padding: '8px 0' } }, [
                h('div', { key: 'row', style: styles.rowHead }, [
                  h('span', { key: 'n', style: { fontSize: 13, fontWeight: 600 } }, row.label || row.principal),
                  h(Badge, { key: 'kind' }, row.kind === 'owner' ? '主人' : '联系人'),
                  h(Badge, { key: 'mode' }, modeLabel[row.mode] || row.mode || '关闭'),
                  h('span', { key: 'c', style: styles.meta }, '候选 ' + (row.candidates || 0) + ' · 已通过 ' + (row.approved || 0)),
                  h('span', { key: 'sp', style: { flex: 1 } }),
                  h('button', {
                    key: 'g', style: styles.button,
                    onClick: function () { generate(row.principal) },
                  }, '生成候选'),
                ]),
                h('div', { key: 'meta', style: styles.meta }, bits.length ? bits.join(' · ') : '当前没有阻塞'),
                row.lastOutcome ? h('div', { key: 'o', style: styles.meta }, '最近结果：' + (outcomeLabel[row.lastOutcome] || row.lastOutcome)) : null,
              ])
            }),
        ]),
        h('div', { key: 'candidates', style: styles.card }, [
          h('div', { key: 'h', style: styles.rowHead }, [
            h('span', { key: 't', style: styles.summary }, '候选（' + filtered.length + ' / ' + items.length + '）'),
            h('select', {
              key: 'sf', style: styles.select, value: statusFilter,
              onChange: function (e) { setStatusFilter(e.target.value) },
            }, [
              h('option', { key: 'all', value: 'all' }, '全部状态'),
              h('option', { key: 'candidate', value: 'candidate' }, '待处理'),
              h('option', { key: 'approved', value: 'approved' }, '已通过'),
              h('option', { key: 'skipped', value: 'skipped' }, '已跳过'),
            ]),
            h('select', {
              key: 'pf', style: styles.select, value: principalFilter,
              onChange: function (e) { setPrincipalFilter(e.target.value) },
            }, [h('option', { key: 'all', value: '' }, '全部主体')].concat(
              principals.map(function (row) { return h('option', { key: row.principal, value: row.principal }, row.label || row.principal) }),
            )),
          ]),
          filtered.length === 0
            ? h('div', { key: 'e', style: styles.empty }, items.length ? '当前筛选没有候选。' : '还没有候选；点主体行的「生成候选」或去设置页生成。')
            : filtered.map(function (item) {
              return h('div', { key: item.id, style: { borderTop: '1px solid ' + BORDER, padding: '8px 0' } }, [
                h('div', { key: 'txt', style: { fontSize: 13, fontWeight: 600 } }, item.text || '（空）'),
                h('div', { key: 'meta', style: styles.meta },
                  principalLabel(item.principal) + ' · ' + (item.reason || '无原因') +
                  ' · 分数 ' + Math.round((item.score || 0) * 100) / 100 +
                  ' · ' + (item.status || 'candidate') + ' / ' + (item.mode || 'observe')),
                item.source && item.source.quote
                  ? h('div', { key: 'src', style: styles.meta }, '证据：' + item.source.quote)
                  : null,
                h('div', { key: 'act', style: { display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' } }, [
                  h('button', { key: 'e', style: styles.button, onClick: function () { props.onEdit(item.id, item.text) } }, '编辑'),
                  h('button', {
                    key: 'send', style: styles.button,
                    onClick: function () {
                      act('proactive.candidates.send', item.id, '立即排队并唤醒桥发送这条候选？需要微信通道和对应主体已开启。')
                    },
                  }, '立即发送'),
                  item.status === 'candidate'
                    ? h('button', { key: 'a', style: styles.button, onClick: function () { act('proactive.candidates.approve', item.id) } }, '通过')
                    : null,
                  item.status !== 'skipped'
                    ? h('button', { key: 's', style: styles.button, onClick: function () { act('proactive.candidates.skip', item.id) } }, '跳过')
                    : null,
                ]),
              ])
            }),
        ]),
        h('div', { key: 'recent', style: styles.card }, [
          h('div', { key: 'h', style: styles.summary }, '最近发送结果（' + recent.length + '）'),
          recent.length === 0
            ? h('div', { key: 'e', style: styles.meta }, '还没有发送记录。')
            : recent.slice(0, 20).map(function (row, index) {
              return h('div', { key: String(row.at) + '-' + index, style: { borderTop: '1px solid ' + BORDER, padding: '6px 0' } }, [
                h('span', { key: 'w', style: styles.meta }, when(row.at) + ' · ' + principalLabel(row.principal) + ' · '),
                h('span', { key: 's', style: styles.text }, outcomeLabel[row.status] || row.status || '—'),
                row.blockedBy ? h('span', { key: 'b', style: styles.meta }, '（' + row.blockedBy + '）') : null,
                row.candidateId ? h('span', { key: 'c', style: styles.meta }, ' · ' + row.candidateId) : null,
              ])
            }),
        ]),
      ])
    }

    /** 主 API 之外的微信路由（草稿等桥产物）。 */
    async function wechatCall(action, payload) {
      const res = await fetch('/api/wechat/api', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({ action: action }, payload || {})),
      })
      const data = await res.json().catch(function () { return null })
      if (!res.ok || !data || data.ok === false) {
        throw new Error((data && data.error) || ('wechat api ' + res.status))
      }
      return data.data
    }

    /** 微信总页：助手 / 联系人记忆 / 日记 / 接入四个子页签。 */
    function WechatPage(props) {
      const [view, setView] = useState('assistant')
      const [state, setState] = useState({ loading: true, enabled: false, bridge: {} })
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [budgetCfg, setBudgetCfg] = useState(null)
      const [drafts, setDrafts] = useState([])

      const refresh = useCallback(async function () {
        try {
          const data = await call('wechat.state')
          setState(Object.assign({ loading: false }, data))
          const draftData = await wechatCall('drafts').catch(function () { return { items: [] } })
          setDrafts((draftData && draftData.items) || [])
        } catch (err) {
          setError(String(err.message || err))
          setState({ loading: false, enabled: false, bridge: {} })
        }
      }, [])
      useEffect(function () { refresh() }, [refresh])
      // 桥是异步拉起的：开完总开关后状态要自己变，不能等用户点「刷新状态」。
      useEffect(function () {
        if (!state.enabled) return undefined
        const timer = setInterval(function () { refresh() }, 5000)
        return function () { clearInterval(timer) }
      }, [state.enabled, refresh])
      useEffect(function () {
        if (!state.loading && !state.enabled && view === 'assistant') setView('access')
      }, [state.loading, state.enabled, view])
      useEffect(function () {
        if (view !== 'access') return
        call('settings.get').then(function (data) {
          setBudgetCfg((data.settings && data.settings.wechat && data.settings.wechat.budget) || null)
        }).catch(function () { setBudgetCfg(null) })
      }, [view])

      function saveBudgetCfg(patch) {
        setBudgetCfg(function (prev) { return Object.assign({}, prev || {}, patch) })
        call('settings.set', { wechat: { budget: patch } }).catch(function (err) {
          setError(String(err.message || err))
        })
      }

      async function toggle(enabled) {
        if (enabled && state.supported === false) {
          setError(state.unsupportedReason || '当前平台不支持微信接入（需要 Windows）')
          return
        }
        setBusy(true)
        setError('')
        try {
          const data = await call('wechat.switch', { enabled: enabled })
          setState(Object.assign({ loading: false }, data))
          setView(enabled ? 'assistant' : 'access')
          if (props.onReload) props.onReload()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy(false)
        }
      }

      async function toggleProactive(enabled) {
        if (enabled && !window.confirm('打开后，只有联系人资料里勾选「允许主动」的私聊才会收到主动消息；群聊永不主动。确认打开？')) return
        setBusy(true)
        setError('')
        try {
          await call('settings.set', { proactive: { wechat: { enabled: enabled } } })
          await refresh()
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy(false)
        }
      }

      const bridge = state.bridge || {}
      const subTabs = [
        ['assistant', '助手'],
        ['contacts', '联系人记忆' + ((props.contacts || []).length ? ' ' + props.contacts.length : '')],
        ['diary', '日记'],
        ['access', state.enabled ? '接入 · 已开' : '接入 · 已关'],
      ]

      return h('div', null, [
        h('div', { key: 'head', style: styles.rowHead }, [
          h('span', { key: 't', style: styles.summary }, '微信'),
          h('span', { key: 's', style: styles.meta },
            state.loading ? '检查接入状态…'
              : state.enabled
                ? (bridge.running
                  ? (bridge.wechat && bridge.wechat.ready === false
                    ? '桥运行中 · 微信未就绪'
                    : '已接入 · 桥运行中 pid=' + bridge.pid + (bridge.healthy === false ? '（心跳异常）' : ''))
                  : '已接入 · 桥未运行')
                : '未接入'),
          h('span', { key: 'sp', style: { flex: 1 } }),
          h('button', { key: 'r', style: styles.button, onClick: refresh }, '刷新状态'),
        ]),
        error ? h('div', { key: 'e', style: styles.error }, error) : null,
        h('div', { key: 'tabs', style: styles.tabs }, subTabs.map(function (pair) {
          return h('button', {
            key: pair[0],
            style: Object.assign({}, styles.tab, view === pair[0] ? styles.tabActive : null),
            onClick: function () { setView(pair[0]) },
          }, pair[1])
        })),
        view === 'assistant'
          ? (state.enabled
            ? h('div', { key: 'assistant', style: { height: 'calc(100vh - 190px)' } }, h(WechatUI.Page))
            : h('div', { key: 'off', style: styles.card }, [
              h('div', { key: 't', style: styles.summary }, '微信接入已关闭'),
              h('div', { key: 'm', style: styles.meta }, '打开总开关后才会启动桥、读取会话和自动回复。'),
              h('button', { key: 'b', style: Object.assign({}, styles.primary, { marginTop: 8 }), disabled: busy, onClick: function () { toggle(true) } }, '去开启'),
            ]))
          : null,
        view === 'contacts'
          ? h(WechatContactsTab, {
            contacts: props.contacts,
            personas: props.personas,
            onReload: props.onReload,
            onPersona: props.onPersona,
            onEnabled: props.onEnabled,
            onAutoMemory: props.onAutoMemory,
            onOpenContact: props.onOpenContact,
            onOpenL1: props.onOpenL1,
            onRemove: props.onRemove,
            onPurge: props.onPurge,
            onBackup: props.onBackup,
            onRestore: props.onRestore,
            onManage: props.onManage,
            onSegments: props.onSegments,
          })
          : null,
        view === 'diary'
          ? h(DiaryTab)
          : null,
        view === 'access'
          ? h('div', { key: 'access' }, [
            h('div', { key: 'card', style: styles.card }, [
              h('div', { key: 'h', style: styles.rowHead }, [
                h('span', { key: 't', style: styles.summary }, '微信总开关'),
                h('span', { key: 's', style: Object.assign({}, styles.badge, state.enabled ? { color: '#30a46c' } : null) }, state.enabled ? '已开启' : '已关闭'),
              ]),
              h('div', { key: 'd', style: Object.assign({}, styles.meta, { margin: '6px 0 10px' }) },
                '关闭后：桥停止、自动回复停止、wechat_* 工具拒绝；字幕核对不受影响。'),
              state.supported === false
                ? h('div', {
                  key: 'platform',
                  style: { margin: '6px 0 10px', padding: '8px 10px', border: '1px solid ' + BORDER, borderRadius: 6, color: MUTED, fontSize: 12 },
                }, state.unsupportedReason || '当前平台不支持微信接入（需要 Windows 微信 + UIA）；记忆、记日、归档、字幕核对不受影响。')
                : null,
              h('button', {
                key: 'b',
                style: state.enabled ? styles.danger : styles.primary,
                disabled: busy || state.loading || (state.supported === false && !state.enabled),
                onClick: function () { toggle(!state.enabled) },
              }, state.supported === false
                ? (state.enabled ? '关闭接入' : '当前平台不支持')
                : (busy ? '处理中…' : (state.enabled ? '关闭接入' : '开启接入'))),
            ]),
            h('div', { key: 'info', style: styles.card }, [
              h('div', { key: 'h', style: styles.summary }, '运行信息'),
              h('div', { key: 'a', style: styles.meta },
                '桥：' + (bridge.running
                  ? '运行中 pid=' + bridge.pid + ' · ' + (bridge.healthy === false
                    ? (bridge.stale ? '心跳过期，可能卡死' : '心跳未确认')
                    : '心跳正常')
                  : '未运行')),
              state.enabled && !bridge.running && state.supported !== false
                ? h('div', { key: 'hint', style: styles.meta },
                  '桥没起来：先看 bridgeDir 下 bridge.log 末尾；常见原因是 SDK profile 的 package.json 带 BOM（用「UTF-8 无 BOM」另存）或微信没登录。')
                : null,
              state.enabled && bridge.running && bridge.wechat && bridge.wechat.ready === false
                ? h('div', { key: 'wxhint', style: styles.meta },
                  '微信客户端没就绪：先把微信打开并登录，桥每 10 秒自动重试。')
                : null,
              h('div', { key: 'wxc', style: styles.meta },
                '微信客户端：' + (bridge.wechat && bridge.wechat.ready === true
                  ? '已就绪'
                  : (bridge.wechat && bridge.wechat.error
                    ? '未就绪（' + bridge.wechat.error + '）'
                    : (bridge.running ? '状态未知（旧版桥）' : '—')))),
              h('div', { key: 'sd', style: styles.meta },
                '上次发送：' + (Number(bridge.send && bridge.send.lastMs) > 0
                  ? (Number(bridge.send.lastMs) / 1000).toFixed(1) + ' 秒'
                  : '—') +
                (bridge.send && bridge.send.stalled === true ? ' · 曾卡住' : '') +
                (bridge.send && bridge.send.lastOutcome === 'timeout'
                  ? ' · 超时已放弃（' + (Number(bridge.send.hardTimeoutSec) || 90) + ' 秒上限）'
                  : '') +
                (bridge.send && bridge.send.lastOutcome === 'unknown'
                  ? ' · 结果未确认（可能已发出，未自动重试）'
                  : '') +
                (bridge.send && bridge.send.lastOutcome === 'attempt-timeout' ? ' · 单次超时未重试' : '')),
              h('div', { key: 'hb', style: styles.meta },
                '心跳：' + (Number.isFinite(Number(bridge.heartbeatAgeMs))
                  ? Math.max(0, Math.round(Number(bridge.heartbeatAgeMs) / 1000)) + ' 秒前'
                  : '—') +
                ' · 已处理 ' + (Number(bridge.turns) || 0) + ' 轮' +
                (Number(bridge.restartCount) > 0 ? ' · 自动重启 ' + bridge.restartCount + ' 次' : '')),
              bridge.sdk && bridge.sdk.blocked
                ? h('div', { key: 'sdkblocked', style: Object.assign({}, styles.meta, { color: DANGER }) },
                  '需人工介入：' + (bridge.sdk.reason || 'SDK 重启次数超限') + '。修复后重启桥。')
                : null,
              h('div', { key: 'drafts', style: styles.meta },
                '未发出的草稿：' + drafts.length + ' 条' + (drafts.length ? '（发送失败/未生成回复，只记录不重发）' : '')),
              h('div', { key: 'pa', style: styles.meta },
                '今日主动搭话：' + (bridge.proactive && Number(bridge.proactive.total)
                  ? bridge.proactive.total + ' 条'
                  : '0 条')),
              h('div', { key: 'b', style: styles.meta }, '自动启动：' + (state.autoStart === false ? '否' : '是')),
              h('div', { key: 'c', style: styles.meta }, 'bridgeDir：' + (state.bridgeDir || '—')),
              h('div', { key: 'd', style: styles.meta }, 'python：' + (state.python || '—')),
            ]),
            h('div', { key: 'draftsCard', style: styles.card }, [
              h('div', { key: 'h', style: styles.rowHead }, [
                h('span', { key: 't', style: styles.summary }, '未发出的草稿'),
                h('span', { key: 's', style: styles.badge }, String(drafts.length)),
              ]),
              h('div', { key: 'd', style: styles.meta },
                '发送失败或没生成回复时，桥只记草稿、不自动重发；需要时人工复制发送。'),
              drafts.length
                ? drafts.slice(0, 3).map(function (row) {
                  return h('div', { key: row.id, style: { borderTop: '1px solid ' + BORDER, padding: '6px 0' } }, [
                    h('div', { key: 'm', style: styles.meta },
                      when(row.at) + ' · ' + (row.display || row.username || '—') + ' · ' + (row.reason || 'draft')),
                    h('div', { key: 't2', style: styles.text }, String(row.text || '').slice(0, 200)),
                  ])
                })
                : h('div', { key: 'e', style: styles.meta }, '没有草稿。'),
              drafts.length
                ? h('button', {
                  key: 'clear', style: styles.button,
                  onClick: async function () { await wechatCall('drafts_clear'); refresh() },
                }, '清空草稿')
                : null,
            ]),
            h('div', { key: 'proactive', style: styles.card }, [
              h('div', { key: 'h', style: styles.rowHead }, [
                h('span', { key: 't', style: styles.summary }, '主动搭话（微信通道）'),
                h('span', { key: 's', style: Object.assign({}, styles.badge, (state.proactive && state.proactive.enabled) ? { color: '#30a46c' } : null) },
                  (state.proactive && state.proactive.enabled) ? '已开启' : '已关闭'),
              ]),
              h('div', { key: 'd', style: Object.assign({}, styles.meta, { margin: '6px 0 10px' }) },
                '这里只管微信通道。总开关、主人助手和每个联系人的「只建议/自动」在「设置 → 主动会话」里；群聊永不主动，有安静时段和每日上限。'),
              h('button', {
                key: 'b',
                style: (state.proactive && state.proactive.enabled) ? styles.danger : styles.primary,
                disabled: busy,
                onClick: function () { toggleProactive(!(state.proactive && state.proactive.enabled)) },
              }, busy ? '处理中…' : ((state.proactive && state.proactive.enabled) ? '关闭主动搭话' : '开启主动搭话')),
            ]),
            (function () {
              const cfg = budgetCfg
              if (!cfg) {
                return h('div', { key: 'budget', style: styles.card }, [
                  h('div', { key: 't', style: styles.summary }, '联系人 token 预算（默认值）'),
                  h('div', { key: 'm', style: styles.meta }, '读取中…'),
                ])
              }
              return h('div', { key: 'budget', style: styles.card }, [
                h('div', { key: 'h', style: styles.rowHead }, [
                  h('span', { key: 't', style: styles.summary }, '联系人 token 预算（默认值）'),
                  h('span', { key: 's', style: Object.assign({}, styles.badge, cfg.enabled ? { color: '#30a46c' } : null) },
                    cfg.enabled ? '新联系人默认启用' : '默认不启用'),
                ]),
                h('div', { key: 'd', style: Object.assign({}, styles.meta, { margin: '6px 0 10px' }) },
                  '这里是新联系人的默认额度与提醒文案；单个联系人的额度、重置和手动已用在「联系人记忆 → 资料」里。额度用完只影响该联系人的自动回复与主动，不影响 owner。'),
                h(Toggle, {
                  key: 'en',
                  label: '新联系人默认启用预算',
                  value: cfg.enabled === true,
                  onChange: function (v) { saveBudgetCfg({ enabled: v }) },
                }),
                h('div', { key: 'row', style: { display: 'flex', gap: 10, flexWrap: 'wrap' } }, [
                  h(NumberField, {
                    key: 'limit', label: '默认额度（tokens）', value: cfg.limitTokens,
                    onChange: function (v) { saveBudgetCfg({ limitTokens: v }) },
                  }),
                  h('label', { key: 'period', style: { display: 'grid', gap: 4, fontSize: 12 } }, [
                    h('span', { key: 'l', style: styles.meta }, '默认周期'),
                    h('select', {
                      key: 's', style: styles.select, value: cfg.period,
                      onChange: function (e) { saveBudgetCfg({ period: e.target.value }) },
                    }, [
                      h('option', { key: 'daily', value: 'daily' }, '每天'),
                      h('option', { key: 'weekly', value: 'weekly' }, '每周（周一起）'),
                      h('option', { key: 'monthly', value: 'monthly' }, '每月（1 号起）'),
                      h('option', { key: 'total', value: 'total' }, '累计（不滚动）'),
                    ]),
                  ]),
                ]),
                h(Toggle, {
                  key: 'warn',
                  label: '80% 软提醒（只提醒一次，不断开）',
                  value: cfg.warnEnabled === true,
                  onChange: function (v) { saveBudgetCfg({ warnEnabled: v }) },
                }),
                h(NumberField, {
                  key: 'warnp', label: '软提醒阈值（%）', value: cfg.warnPercent,
                  onChange: function (v) { saveBudgetCfg({ warnPercent: v }) },
                }),
                h('label', { key: 'text', style: { display: 'grid', gap: 4, fontSize: 12, marginTop: 6 } }, [
                  h('span', { key: 'l', style: styles.meta }, '额度用完时发给对方的提醒（不调模型，不计 token）'),
                  h('input', {
                    key: 'i', style: Object.assign({}, styles.input, { width: '100%', boxSizing: 'border-box' }),
                    value: cfg.reminderText,
                    onChange: function (e) { saveBudgetCfg({ reminderText: e.target.value }) },
                  }),
                ]),
                h('label', { key: 'warntext', style: { display: 'grid', gap: 4, fontSize: 12, marginTop: 6 } }, [
                  h('span', { key: 'l', style: styles.meta }, '80% 软提醒文案（可用 {percent}、{used}、{limit}）'),
                  h('input', {
                    key: 'i', style: Object.assign({}, styles.input, { width: '100%', boxSizing: 'border-box' }),
                    value: cfg.warnText || '',
                    onChange: function (e) { saveBudgetCfg({ warnText: e.target.value }) },
                  }),
                ]),
              ])
            })(),
          ])
          : null,
      ])
    }

    const NAV_GROUPS = [
      {
        label: '工作台',
        items: [
          { key: 'overview', label: '概览', icon: 'overview', desc: '一眼看清状态与待办' },
          { key: 'memories', label: '记忆', icon: 'memory', desc: '搜索、写入与治理' },
          { key: 'candidates', label: '待审', icon: 'candidates', desc: '模型提议确认' },
        ],
      },
      {
        label: '工具',
        items: [
          { key: 'jiri', label: '记日', icon: 'jiri', desc: '纪念日、待办与提醒' },
          { key: 'daily', label: '每日记忆', icon: 'clock', desc: '一天一条，按天回看' },
          { key: 'timeline', label: '时间', icon: 'clock', desc: '年轮、漏召回与回收站' },
          { key: 'archive', label: '归档', icon: 'archive', desc: '项目只读快照' },
        ],
      },
      {
        label: '系统',
        items: [
          { key: 'settings', label: '设置', icon: 'settings', desc: '注入、备份与体检' },
        ],
      },
    ]

    // Lite 版：微信 / 人格 / 星图 / 主动入口已移除；防止概览快捷入口再跳过去。
    const LITE_HIDDEN = new Set(['wechat', 'personas', 'graph', 'proactive'])

    const TAB_META = {
      overview: { eyebrow: 'Memory Workbench', title: '总览', sub: '一眼看清记忆、关系、待办与系统状态。' },
      memories: { eyebrow: 'Knowledge Base', title: '记忆库', sub: '写入、检索、分级与治理；展开可见正文、出处和反馈历史。' },
      candidates: { eyebrow: 'Review Queue', title: '待审候选', sub: '模型提议先进候选；确认后才会变成正式记忆。' },
      proactive: { eyebrow: 'Proactive', title: '主动搭话', sub: '候选、观察与发送；默认只观察，不自动打扰。' },
      jiri: { eyebrow: 'Calendar', title: '记日', sub: '纪念日、待办、备忘与每日提醒，支持农历与导出。' },
      daily: { eyebrow: 'Daily Notes', title: '每日记忆', sub: '一天一条，聊过才记；按天回看、补生成与模型设置。' },
      timeline: { eyebrow: 'Timeline', title: '时间', sub: '年轮、漏召回与回收站；按天回看，不靠记忆碰运气。' },
      wechat: { eyebrow: 'Relationships', title: '微信关系', sub: '联系人资料、记忆隔离、助手接入与日记。' },
      graph: { eyebrow: 'Star Map', title: '记忆星图', sub: '按标签与引用关系探索记忆，支持 3D 与平面视图。' },
      archive: { eyebrow: 'Archive', title: '项目归档', sub: '只读快照、历史时间线与恢复；不改源目录。' },
      personas: { eyebrow: 'Persona', title: '人格', sub: '角色内核、联系人/群角色、演化提案与版本回滚。' },
      settings: { eyebrow: 'System', title: '设置', sub: '注入、检索、备份、导出、体检与存储状态。' },
    }

    /** 0.40 总览：一眼看清「有多少、要处理什么、从哪进去」。 */
    function OverviewTab(props) {
      const items = props.items || []
      const candidates = props.candidates || []
      const contacts = props.contacts || []
      const proactiveItems = props.proactiveItems || []
      const counts = props.counts || {}
      const system = props.systemInfo || {}
      const storage = system.storage || null
      const assets = system.assets || null
      const backups = system.backups || null
      const wechatState = props.wechatState || null
      const now = Date.now()
      const memoryCount = Number(counts.all ?? props.total ?? items.length) || 0
      const loading = props.loading || {}
      const memoryLoading = loading.list === true
      const candidatesLoading = loading.candidates === true
      const contactsLoading = loading.contacts === true
      const jiriLoading = loading.jiri === true
      const dailyLoading = loading.daily === true
      const doctorLoading = loading.doctor === true
      const systemLoading = loading.system === true
      const attentionLoading = memoryLoading || candidatesLoading || contactsLoading || doctorLoading || systemLoading
      const expiring = candidates.filter(function (item) {
        const at = Number(item && item.expiresAt) || 0
        return at && at <= now + 3 * DAY_MS
      })
      const pendingProactive = proactiveItems.filter(function (item) { return item.status === 'candidate' })
      const orphans = (props.doctor && props.doctor.orphaned) || []
      const broken = storage && storage.broken ? storage.broken : null
      const lastBackup = backups && backups.items && backups.items[0] ? backups.items[0] : null
      const lastBackupAge = lastBackup ? now - Number(lastBackup.createdAt || 0) : Infinity
      const attention = []
      if (expiring.length) {
        attention.push({
          key: 'cand-exp', tone: 'warn', icon: 'clock',
          title: expiring.length + ' 条候选将在 3 天内过期',
          sub: '过期后自动清掉；现在处理还能留下。',
          tab: 'candidates',
        })
      }
      if (pendingProactive.length) {
        attention.push({
          key: 'pro', tone: 'info', icon: 'proactive',
          title: pendingProactive.length + ' 条主动候选待处理',
          sub: '可以编辑、通过、跳过或立即发送。',
          tab: 'proactive',
        })
      }
      if (orphans.length) {
        attention.push({
          key: 'orphan', tone: 'danger', icon: 'alert',
          title: orphans.length + ' 条记忆没有关联会话',
          sub: '可在设置里一键改为全局，或逐条处理。',
          tab: 'settings',
        })
      }
      if (broken && broken.count) {
        attention.push({
          key: 'broken', tone: 'danger', icon: 'alert',
          title: broken.count + ' 个存储文件损坏',
          sub: '插件已改名为 *.broken-*；先备份，别继续写。',
          tab: 'settings',
        })
      }
      if (!lastBackup || lastBackupAge > 48 * 3_600_000) {
        attention.push({
          key: 'backup', tone: 'warn', icon: 'clock',
          title: lastBackup ? '最近备份已超过 48 小时' : '还没有可用备份',
          sub: '设置页可以立即创建并做恢复演练。',
          tab: 'settings',
        })
      }
      const health = props.health
      const quick = [
        { key: 'memories', icon: 'memory', title: '记忆库', sub: memoryLoading ? '加载中…' : memoryCount + ' 条 · 搜索与治理' },
        { key: 'candidates', icon: 'candidates', title: '待审候选', sub: candidatesLoading ? '加载中…' : candidates.length + ' 条 · 确认后入库' },
        { key: 'jiri', icon: 'jiri', title: '记日', sub: jiriLoading ? '加载中…' : (props.jiriUpcoming || []).length + ' 条近期待办' },
        { key: 'daily', icon: 'clock', title: '每日记忆', sub: dailyLoading ? '加载中…' : (props.dailyCount || 0) + ' 条 · 按天回看' },
        { key: 'archive', icon: 'archive', title: '项目归档', sub: '只读快照与恢复' },
        { key: 'settings', icon: 'settings', title: '设置与体检', sub: '注入、备份、系统状态' },
      ]
      const recent = items.slice().sort(function (left, right) {
        return (Number(right.updatedAt) || 0) - (Number(left.updatedAt) || 0)
      }).slice(0, 6)
      const systemRows = [
        {
          label: '存储',
          value: storage
            ? storageLayoutLabel(storage.layout) + ' · ' + (memoryLoading ? '—' : memoryCount + ' 条')
            : '读取中…',
          dot: broken && broken.count ? 'is-danger' : '',
        },
        {
          label: '数据目录',
          value: storage ? String(storage.path || '') : '读取中…',
          mono: true,
          title: storage ? String(storage.path || '') : '',
        },
        {
          label: '最近备份',
          value: (systemLoading && !props.systemInfo)
            ? '读取中…'
            : lastBackup ? fmtDay(lastBackup.createdAt) + ' · ' + ((lastBackup.counts && lastBackup.counts.files) || 0) + ' 个文件' : '还没有备份',
          dot: lastBackupAge > 48 * 3_600_000 ? 'is-warn' : '',
        },
        {
          label: '内置资产',
          value: assets ? (assets.ok === false ? '校验失败' : '校验通过') : '读取中…',
          dot: assets && assets.ok === false ? 'is-danger' : '',
        },
        {
          label: '体检',
          value: health
            ? '重复 ' + ((health.duplicates && health.duplicates.count) || 0) + ' · 近似 ' + ((health.nearDuplicates && health.nearDuplicates.count) || 0)
            : '还没跑',
          dot: '',
        },
      ]
      return h('div', { className: 'mem-overview' }, [
        h('section', { key: 'hero', className: 'mem-hero' }, [
          h('div', { key: 'copy', className: 'mem-hero-copy' }, [
            h('div', { key: 'e', className: 'mem-eyebrow' }, 'Memory Workbench'),
            h('div', { key: 't', className: 'mem-hero-title' }, '把重要的留下来，把要做的摆出来。'),
            h('div', { key: 'd', className: 'mem-hero-text' },
              '记忆、待办和归档都在一个工作台里。所有数据只在本机；写入前能预览，删除前有确认，改坏了可从备份恢复。'),
            h('div', { key: 'a', className: 'mem-hero-actions' }, [
              h('button', {
                key: 'new', className: 'mem-btn mem-btn-primary',
                onClick: function () { props.onNewMemory() },
              }, [h(UiIcon, { key: 'i', name: 'plus', size: 14 }), '写一条记忆']),
              h('button', {
                key: 'cand', className: 'mem-btn',
                onClick: function () { props.onNavigate('candidates') },
              }, '审候选' + (candidates.length ? ' ' + candidates.length : '')),
              h('button', {
                key: 'health', className: 'mem-btn mem-btn-ghost',
                onClick: function () { props.onHealth() }, disabled: props.healthLoading,
              }, props.healthLoading ? '体检中…' : '记忆体检'),
            ]),
          ]),
          h('div', { key: 'stats', className: 'mem-hero-stats' }, [
            h('div', { key: 'mem', className: 'mem-stat' }, [
              h('div', { key: 'v', className: 'mem-stat-value' }, memoryLoading ? '—' : String(memoryCount)),
              h('div', { key: 'l', className: 'mem-stat-label' }, '条记忆'),
              h('div', { key: 'd', className: 'mem-stat-delta' },
                memoryLoading ? '读取中…' : (counts.active || 0) + ' 条活跃 · ' + (counts.core || 0) + ' 条核心'),
            ]),
            h('div', { key: 'cand', className: 'mem-stat' }, [
              h('div', { key: 'v', className: 'mem-stat-value' }, candidatesLoading ? '—' : String(candidates.length)),
              h('div', { key: 'l', className: 'mem-stat-label' }, '条待审候选'),
              h('div', { key: 'd', className: 'mem-stat-delta' },
                candidatesLoading ? '读取中…' : expiring.length ? expiring.length + ' 条 3 天内过期' : '暂无过期压力'),
            ]),
            h('div', { key: 'jiri', className: 'mem-stat' }, [
              h('div', { key: 'v', className: 'mem-stat-value' }, jiriLoading ? '—' : String((props.jiriUpcoming || []).length)),
              h('div', { key: 'l', className: 'mem-stat-label' }, '条近期记日'),
              h('div', { key: 'd', className: 'mem-stat-delta' },
                jiriLoading ? '读取中…' : (props.moodState && props.moodState.tone) || '待办与纪念日'),
            ]),
          ]),
        ]),
        h('div', { key: 'grid', className: 'mem-grid' }, [
          h('section', { key: 'attention', className: 'mem-list-card' }, [
            h('div', { key: 'h', className: 'mem-list-head' }, [
              h('div', { key: 't', className: 'mem-list-title' }, '需要处理'),
              h('span', { key: 'n', className: 'mem-badge' }, attentionLoading ? '—' : String(attention.length)),
              h('span', { key: 'sp', className: 'mem-spacer' }),
              h('button', { key: 'r', className: 'mem-link', onClick: props.onRefresh }, '刷新'),
            ]),
            h('div', { key: 'b', className: 'mem-list-body' }, attention.length
              ? attention.map(function (row) {
                return h('button', {
                  key: row.key, className: 'mem-attention',
                  onClick: function () { props.onNavigate(row.tab) },
                }, [
                  h('span', {
                    key: 'i',
                    className: 'mem-attention-icon' + (row.tone === 'danger' ? ' is-danger' : row.tone === 'info' ? ' is-info' : ''),
                  }, h(UiIcon, { name: row.icon, size: 14 })),
                  h('span', { key: 't', className: 'mem-attention-text' }, [
                    h('span', { key: 'a', className: 'mem-attention-title' }, row.title),
                    h('span', { key: 'b', className: 'mem-attention-sub' }, row.sub),
                  ]),
                  h('span', { key: 'x', className: 'mem-attention-arrow' }, h(UiIcon, { name: 'chevron', size: 14 })),
                ])
              })
              : attentionLoading
                ? h('div', { key: 'ok', className: 'mem-empty' }, '加载中…')
                : h('div', { key: 'ok', className: 'mem-empty' }, '目前没有需要处理的事项。候选、备份和存储都正常。')),
          ]),
          h('section', { key: 'recent', className: 'mem-list-card' }, [
            h('div', { key: 'h', className: 'mem-list-head' }, [
              h('div', { key: 't', className: 'mem-list-title' }, '最近更新'),
              h('span', { key: 'sp', className: 'mem-spacer' }),
              h('button', { key: 'all', className: 'mem-link', onClick: function () { props.onNavigate('memories') } }, '查看全部'),
            ]),
            h('div', { key: 'b', className: 'mem-list-body' }, recent.length
              ? recent.map(function (item) {
                return h('div', {
                  key: item.id, className: 'mem-recent-row',
                  role: 'button', tabIndex: 0,
                  onClick: function () { props.onNavigate('memories') },
                  onKeyDown: function (event) { if (event.key === 'Enter') props.onNavigate('memories') },
                }, [
                  h('span', { key: 'd', className: 'mem-recent-dot' }),
                  h('span', { key: 's', className: 'mem-recent-summary' }, item.summary || item.text || ''),
                  h('span', { key: 't', className: 'mem-recent-time' }, when(item.updatedAt)),
                ])
              })
              : h('div', { key: 'e', className: 'mem-empty' },
                memoryLoading ? '加载中…' : '还没有记忆。对助手说「记住…」，或点上面的「写一条记忆」。')),
          ]),
        ]),
        h('section', { key: 'quick', className: 'mem-list-card', style: { padding: '13px 16px 16px' } }, [
          h('div', { key: 'h', className: 'mem-list-head', style: { padding: '0 0 10px' } }, [
            h('div', { key: 't', className: 'mem-list-title' }, '快速入口'),
            h('span', { key: 's', className: 'mem-panel-sub' }, '常用功能区都能从左侧导航进入'),
          ]),
          h('div', { key: 'g', className: 'mem-quick' }, quick.map(function (card) {
            return h('button', {
              key: card.key, className: 'mem-quick-card',
              onClick: function () { props.onNavigate(card.key) },
            }, [
              h('span', { key: 'i', className: 'mem-quick-icon' }, h(UiIcon, { name: card.icon, size: 16 })),
              h('span', { key: 't', style: { minWidth: 0 } }, [
                h('span', { key: 'a', className: 'mem-quick-title', style: { display: 'block' } }, card.title),
                h('span', { key: 'b', className: 'mem-quick-sub', style: { display: 'block' } }, card.sub),
              ]),
            ])
          })),
        ]),
        h('section', { key: 'system', className: 'mem-list-card', style: { padding: '13px 16px 16px' } }, [
          h('div', { key: 'h', className: 'mem-list-head', style: { padding: '0 0 10px' } }, [
            h('div', { key: 't', className: 'mem-list-title' }, '系统状态'),
            h('span', { key: 's', className: 'mem-panel-sub' }, '只读检查；改动仍在设置页'),
            h('span', { key: 'sp', className: 'mem-spacer' }),
            h('button', { key: 's', className: 'mem-btn mem-btn-sm', onClick: function () { props.onNavigate('settings') } }, '打开设置'),
          ]),
          h('div', { key: 'grid', className: 'mem-system-grid' }, systemRows.map(function (row) {
            return h('div', { key: row.label, className: 'mem-system-item' }, [
              row.dot !== undefined ? h('span', { key: 'd', className: 'mem-dot ' + (row.dot || '') }) : null,
              h('span', { key: 'l', className: 'mem-system-label' }, row.label),
              h('span', {
                key: 'v',
                className: 'mem-system-value' + (row.mono ? ' mem-mono' : ''),
                title: row.title || String(row.value || ''),
              }, row.value),
            ])
          })),
        ]),
      ])
    }

    function Page() {
      const [tab, setTab] = useState('overview')
      const [newMemoryNonce, setNewMemoryNonce] = useState(0)
      const contentRef = useRef(null)
      const [systemInfo, setSystemInfo] = useState(null)
      const [systemLoading, setSystemLoading] = useState(false)
      const [wechatState, setWechatState] = useState(null)
      const [jiriUpcoming, setJiriUpcoming] = useState([])
      const [dailyCount, setDailyCount] = useState(0)
      const [items, setItems] = useState([])
      const [listTotal, setListTotal] = useState(0)
      const [listHasMore, setListHasMore] = useState(false)
      const [listLoadingMore, setListLoadingMore] = useState(false)
      const [listCounts, setListCounts] = useState(null)
      const [candidates, setCandidates] = useState([])
      const [settings, setSettings] = useState(null)
      const [proactiveState, setProactiveState] = useState({ available: false, proactive: null })
      const [proactiveItems, setProactiveItems] = useState([])
      const [moodState, setMoodState] = useState(null)
      const [doctor, setDoctor] = useState({
        adapter: '', path: '', memories: 0, pinned: 0, candidates: 0,
        sessionScoped: 0, orphaned: [], orphanCheck: 'ok',
      })
      const [query, setQuery] = useState('')
      const [searchRows, setSearchRows] = useState(null)
      const [searching, setSearching] = useState(false)
      const [sessions, setSessions] = useState([])
      const [sessionFilter, setSessionFilter] = useState('')
      const [viewFilter, setViewFilter] = useState('all')
      const [layerFilter, setLayerFilter] = useState('all')
      const [shareFilter, setShareFilter] = useState('all')
      const [timeFilter, setTimeFilter] = useState('all')
      const [gradeFilter, setGradeFilter] = useState('all')
      const [selected, setSelected] = useState([])
      // P2-9：会话/层级/共享/来源/时间筛选下推服务端。ref 让 useCallback([]) 的 load 也读到最新筛选值。
      const listFiltersRef = useRef({ session: '', layer: 'all', share: 'all', time: 'all' })
      listFiltersRef.current = { session: sessionFilter, layer: layerFilter, share: shareFilter, time: timeFilter }
      const listParams = useCallback(function (extra) {
        const f = listFiltersRef.current
        const params = Object.assign({ light: true, limit: 100 }, extra || {})
        if (f.session === '__none__') params.sessionId = '__none__'
        else if (f.session) params.sessionId = f.session
        if (f.layer && f.layer !== 'all') params.layer = f.layer
        if (f.share === 'shared') params.shared = true
        if (f.share === 'wechat') params.originChannel = 'wechat'
        if (f.time && f.time !== 'all') {
          const days = Number(f.time)
          if (days > 0) params.updatedAfter = Date.now() - days * 86_400_000
        }
        return params
      }, [])
      const [personas, setPersonas] = useState({ items: [], active: '', defaultMode: 'normal' })
      const [evolution, setEvolution] = useState({ status: null, items: [] })
      const [evolutionNote, setEvolutionNote] = useState('')
      const [evolutionScope, setEvolutionScope] = useState('owner')
      const [evolutionContact, setEvolutionContact] = useState('')
      const [contactPersonas, setContactPersonas] = useState([])
      const [roomPersonas, setRoomPersonas] = useState([])
      const [personaPresets, setPersonaPresets] = useState([])
      const [session, setSession] = useState({ sessionId: '', title: '', mode: 'normal' })
      const [draft, setDraft] = useState({ id: '', name: '', text: '' })
      const [exportPath, setExportPath] = useState('')
      const [importInfo, setImportInfo] = useState(null)
      const [health, setHealth] = useState(null)
      const [healthExpanded, setHealthExpanded] = useState(false)
      const [healthLoading, setHealthLoading] = useState(false)
      const [preview, setPreview] = useState('')
      const [memoryContext, setMemoryContext] = useState('')
      const [error, setError] = useState('')
      // 成功/中性提示单独一条绿色通知，不再借 setError 渲染成红框（0.37 P2-16）。
      const [notice, setNotice] = useState('')
      const notify = useCallback(function (message) {
        setError('')
        setNotice(String(message || ''))
      }, [])
      const [contacts, setContacts] = useState([])
      const [graph, setGraph] = useState({ nodes: [], edges: [], sharedCount: 0 })
      const [l1, setL1] = useState(null)
      const [l1Detail, setL1Detail] = useState(null)
      const [auditLog, setAuditLog] = useState([])

      // 0.42.0-dev.4：自动刷新 + 保存回执。页面每 8 秒对一次很轻的版本号，变了才整页重载，
      // 这样助手工具、另一个窗口改的东西也能自己出现在页面上。
      const revisionRef = useRef('')
      const loadChainRef = useRef(null)
      const loadPendingRef = useRef(0)
      const [refreshing, setRefreshing] = useState(false)
      const [refreshedAt, setRefreshedAt] = useState(0)
      const [autoAt, setAutoAt] = useState(0)
      const [flashId, setFlashId] = useState('')
      // 首屏/分区加载态：数据首次成功返回前显示占位符，不把空数组或默认 0 当成真实计数。
      const [listLoaded, setListLoaded] = useState(false)
      const [candidatesLoaded, setCandidatesLoaded] = useState(false)
      const [contactsLoaded, setContactsLoaded] = useState(false)
      const [dailyLoaded, setDailyLoaded] = useState(false)
      const [doctorLoaded, setDoctorLoaded] = useState(false)
      const [systemLoaded, setSystemLoaded] = useState(false)
      const [jiriLoaded, setJiriLoaded] = useState(false)
      const primaryReadyRef = useRef(false)
      const loadSeqRef = useRef(0)
      const flashTimerRef = useRef(null)
      const autoTimerRef = useRef(null)

      const flashRow = useCallback(function (id) {
        if (!id) return
        setFlashId(String(id))
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
        flashTimerRef.current = setTimeout(function () { setFlashId('') }, 2600)
      }, [])
      const markAutoRefresh = useCallback(function () {
        setAutoAt(Date.now())
        if (autoTimerRef.current) clearTimeout(autoTimerRef.current)
        autoTimerRef.current = setTimeout(function () { setAutoAt(0) }, 6000)
      }, [])
      useEffect(function () {
        return function () {
          if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
          if (autoTimerRef.current) clearTimeout(autoTimerRef.current)
        }
      }, [])

      /**
       * 重载整页。串行排队：自动刷新和「保存后的重载」撞在一起时，
       * 不能让先发的旧请求最后落地，把刚改的内容盖回去。
       */
      const load = useCallback(function () {
        const run = async function () {
          loadPendingRef.current += 1
          const seq = ++loadSeqRef.current
          const isCurrent = function () { return seq === loadSeqRef.current }
          setRefreshing(true)
          try {
            setError('')
            let listOk = false
            let candidatesOk = false
            const handle = startProgressiveLoad([
              {
                name: 'list',
                run: function () { return call('list', listParams()) },
                apply: function (list) {
                  if (!list || !Array.isArray(list.items)) throw new Error('记忆列表响应格式异常')
                  setItems(list.items)
                  setListTotal(Number(list.total) || list.items.length)
                  setListHasMore(list.hasMore === true)
                  setListCounts(list.counts || null)
                  setListLoaded(true)
                  if (typeof list.revision === 'string') revisionRef.current = list.revision
                  listOk = true
                },
              },
              {
                name: 'candidates',
                run: function () { return call('candidates') },
                apply: function (cands) {
                  if (!cands || !Array.isArray(cands.items)) throw new Error('待审候选响应格式异常')
                  setCandidates(cands.items)
                  setCandidatesLoaded(true)
                  candidatesOk = true
                },
              },
            ], [
              {
                name: 'settings.get',
                run: function () { return call('settings.get') },
                apply: function (sett) {
                  if (!isCurrent()) return
                  if (!sett || !sett.settings) throw new Error('设置响应格式异常')
                  setSettings(sett.settings)
                },
              },
              {
                name: 'doctor',
                run: function () { return call('doctor') },
                apply: function (doc) {
                  if (!isCurrent()) return
                  if (!doc || !doc.doctor) throw new Error('体检响应格式异常')
                  setDoctor(doc.doctor)
                  setDoctorLoaded(true)
                },
              },
              {
                name: 'personas.list',
                run: function () { return call('personas.list') },
                apply: function (people) {
                  if (!isCurrent()) return
                  if (!people || !Array.isArray(people.items)) throw new Error('人格列表响应格式异常')
                  setPersonas(people)
                },
              },
              {
                name: 'session.current',
                run: function () { return call('session.current') },
                apply: function (sess) {
                  if (!isCurrent()) return
                  if (!sess) throw new Error('会话响应格式异常')
                  setSession(sess)
                },
              },
              {
                name: 'sessions',
                run: function () { return call('sessions') },
                apply: function (sessionList) {
                  if (!isCurrent()) return
                  if (!sessionList || !Array.isArray(sessionList.items)) throw new Error('会话列表响应格式异常')
                  setSessions(sessionList.items)
                },
              },
              {
                name: 'contacts.list',
                run: function () { return call('contacts.list') },
                apply: function (peopleList) {
                  if (!isCurrent()) return
                  if (!peopleList || !Array.isArray(peopleList.items)) throw new Error('联系人列表响应格式异常')
                  setContacts(peopleList.items)
                  setContactsLoaded(true)
                },
              },
              {
                name: 'proactive.state',
                run: function () { return call('proactive.state') },
                apply: function (proState) {
                  if (!isCurrent()) return
                  if (!proState) throw new Error('主动状态响应格式异常')
                  setProactiveState(proState)
                },
              },
              {
                name: 'proactive.candidates.list',
                run: function () { return call('proactive.candidates.list', { limit: 50 }) },
                apply: function (proItems) {
                  if (!isCurrent()) return
                  if (!proItems || !Array.isArray(proItems.items)) throw new Error('主动候选响应格式异常')
                  setProactiveItems(proItems.items)
                },
              },
              {
                name: 'mood.get',
                // 心情不是首屏必需：旧后台/未配置时静默降级。
                run: function () { return call('mood.get', { principal: 'owner' }).catch(function () { return null }) },
                apply: function (moodRes) {
                  if (!isCurrent()) return
                  setMoodState(moodRes || null)
                },
              },
              {
                name: 'daily.status',
                // 每日记忆已单独成页；这里只取条数给导航角标和顶部状态条，失败保留「—」。
                run: function () { return call('daily.status').catch(function () { return null }) },
                apply: function (dailyRes) {
                  if (!dailyRes) return
                  if (!isCurrent()) return
                  setDailyCount(Number(dailyRes && dailyRes.status && dailyRes.status.dailyCount) || 0)
                  setDailyLoaded(true)
                },
              },
            ])
            const primary = await handle.primaryDone
            if (isCurrent()) {
              if (listOk && candidatesOk) primaryReadyRef.current = true
              if (primary.failed.length) {
                setError(primary.failed.length === 1
                  ? primary.failed[0].message
                  : '部分数据加载失败：' + primary.failed.map(function (item) {
                    return item.name + '（' + item.message + '）'
                  }).join('；'))
              }
              if (primary.ok) setRefreshedAt(Date.now())
            }
            // secondary 已在后台并发补齐；失败只局部提示，不阻塞主数据返回。
            handle.finished.then(function (settled) {
              if (!isCurrent() || !settled.primary.ok) return
              if (!settled.secondary.failed.length) return
              setError(settled.secondary.failed.length === 1
                ? settled.secondary.failed[0].message
                : '部分数据加载失败：' + settled.secondary.failed.map(function (item) {
                  return item.name + '（' + item.message + '）'
                }).join('；'))
            }, function () { /* 任务已逐个兜底，不会走到这里 */ })
            return primary.ok
          } catch (err) {
            setError(String(err.message || err))
            return false
          } finally {
            loadPendingRef.current = Math.max(0, loadPendingRef.current - 1)
            if (loadPendingRef.current === 0) setRefreshing(false)
          }
        }
        const previous = loadChainRef.current || Promise.resolve()
        const next = previous.then(run, run)
        loadChainRef.current = next.then(function () {}, function () {})
        return next
      }, [])

      /** 和上次重载拿到的版本号比一次；变了才静默重载，平时只花一次很小的读。 */
      const checkRevision = useCallback(async function () {
        if (typeof document !== 'undefined' && document.hidden) return false
        try {
          // 首屏主数据还没成功落地时，不要只记下版本号就走人；借 8 秒 tick 兜底重试。
          if (!primaryReadyRef.current) {
            const loaded = await load()
            if (loaded) markAutoRefresh()
            return loaded
          }
          const res = await call('revision')
          const next = typeof res.revision === 'string' ? res.revision : ''
          if (!next) return false
          if (!revisionRef.current) { revisionRef.current = next; return false }
          if (next === revisionRef.current) return false
          const ok = await load()
          if (ok) markAutoRefresh()
          return ok
        } catch (err) {
          return false
        }
      }, [load, markAutoRefresh])

      /** 总览/设置用的系统状态：存储、备份、内置资产、微信、近期记日。失败只降级不打断页面。 */
      const loadSystem = useCallback(async function () {
        setSystemLoading(true)
        const errors = []
        async function safe(action, payload) {
          try { return await call(action, payload) } catch (error) {
            errors.push(String(error.message || error))
            return null
          }
        }
        async function jiriRows() {
          try {
            const response = await fetch('/api/dsh-reminder/items', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'list' }),
            })
            const data = await response.json()
            if (!data || data.ok === false) throw new Error((data && data.error && data.error.message) || '记日读取失败')
            return { ok: true, rows: Array.isArray(data.rows) ? data.rows : [] }
          } catch (error) {
            errors.push(String(error.message || error))
            return { ok: false, rows: [] }
          }
        }
        const [storage, assets, backups, wx, jiriRes] = await Promise.all([
          safe('storage.status'),
          safe('assets.status', { deep: false }),
          safe('backup.list', { limit: 1 }),
          safe('wechat.state'),
          jiriRows(),
        ])
        setSystemInfo({
          storage: storage ? storage.storage : null,
          assets: assets ? assets.assets : null,
          backups: backups ? { items: backups.items || [], encryption: backups.encryption || null } : null,
          errors: errors,
          at: Date.now(),
        })
        if (wx) setWechatState(wx.available === false ? { enabled: false, available: false } : wx)
        const jiri = jiriRes || { ok: false, rows: [] }
        if (jiri.ok) {
          setJiriUpcoming((jiri.rows || []).filter(function (row) {
            return row && row.doneNow !== true && Number(row.inDays) >= 0
          }).slice(0, 5))
          setJiriLoaded(true)
        }
        setSystemLoaded(true)
        setSystemLoading(false)
      }, [])

      useEffect(function () { loadSystem() }, [loadSystem])
      useEffect(function () {
        if (tab === 'overview' || tab === 'settings') loadSystem()
      }, [tab, loadSystem])

      const loadMore = useCallback(async function () {
        if (listLoadingMore || !listHasMore) return
        setListLoadingMore(true)
        try {
          const res = await call('list', listParams({ offset: items.length }))
          const known = new Set(items.map(function (item) { return item.id }))
          const next = (res.items || []).filter(function (item) { return !known.has(item.id) })
          setItems(function (prev) { return prev.concat(next) })
          setListTotal(Number(res.total) || items.length + next.length)
          setListHasMore(res.hasMore === true)
          setListCounts(res.counts || listCounts)
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setListLoadingMore(false)
        }
      }, [items, listCounts, listHasMore, listLoadingMore, listParams])

      // 筛选一变就回到第 1 页重新向服务端要数据，避免只筛已加载的 100 条。
      const filtersMounted = useRef(false)
      useEffect(function () {
        if (!filtersMounted.current) { filtersMounted.current = true; return }
        setItems([])
        setListLoaded(false)
        setListHasMore(false)
        load()
      }, [sessionFilter, layerFilter, shareFilter, timeFilter, load])

      useEffect(function () {
        // 首轮加载失败按 300/800/1500ms 短间隔退避重试；已成功的数据留在页面上，
        // 不再靠固定 2.5 秒补载一次。之后由 8 秒自动刷新 tick 兜底。
        return scheduleInitialLoad(load, INITIAL_LOAD_RETRY_DELAYS)
      }, [load])
      useEffect(function () { if (tab === 'candidates' || tab === 'settings' || tab === 'proactive') load() }, [tab, load])

      // 自动刷新：页面开着就每 8 秒对一次版本号；切到后台/别的窗口时停，回来先补一次。
      useEffect(function () {
        let stopped = false
        let timer = null
        function schedule() {
          if (stopped) return
          timer = setTimeout(tick, 8000)
        }
        async function tick() {
          if (stopped) return
          await checkRevision()
          schedule()
        }
        schedule()
        return function () {
          stopped = true
          if (timer) clearTimeout(timer)
        }
      }, [checkRevision])
      useEffect(function () {
        function wake() {
          if (typeof document !== 'undefined' && document.hidden) return
          checkRevision()
        }
        window.addEventListener('focus', wake)
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake)
        return function () {
          window.removeEventListener('focus', wake)
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake)
        }
      }, [checkRevision])
      useEffect(function () {
        if (tab !== 'settings') return
        call('audit.list', { limit: 20 }).then(function (res) {
          setAuditLog(res.items || [])
        }).catch(function () { setAuditLog([]) })
      }, [tab])

      const loadEvolution = useCallback(async function (scope, contactSession) {
        try {
          const want = scope || 'owner'
          const [status, list, kept] = await Promise.all([
            call('persona.evolution.status'),
            call('persona.evolution.list', { scope: want }),
            call('persona.evolution.list', { scope: want, status: 'kept' }).catch(function () {
              return { items: [] }
            }),
          ])
          const entry = want === 'contact' && contactSession
            ? contacts.find(function (item) { return item.sessionId === contactSession })
            : null
          const principal = contactPrincipalOf(entry)
          setEvolution({
            status: status,
            items: filterEvolutionForPrincipal(list.items, principal),
            kept: filterEvolutionForPrincipal(kept.items, principal),
          })
        } catch (err) {
          setError(String(err.message || err))
        }
      }, [contacts])

      // 联系人演化默认选第一个联系人，避免「全部联系人提案混在一起」的旧行为。
      useEffect(function () {
        const current = contacts.find(function (item) { return item.sessionId === evolutionContact })
        if (current && current.kind !== 'room') return
        const first = contacts.find(function (item) { return item.sessionId && item.kind !== 'room' })
        if (first) setEvolutionContact(first.sessionId)
      }, [contacts, evolutionContact])

      useEffect(function () {
        if (tab === 'personas') loadEvolution(evolutionScope, evolutionContact)
      }, [tab, evolutionScope, evolutionContact, loadEvolution])

      useEffect(function () {
        setEvolutionNote('')
      }, [evolutionScope, evolutionContact])

      const loadContactPersonas = useCallback(async function () {
        try {
          const [res, rooms, presets] = await Promise.all([
            call('persona.contacts.list'),
            call('persona.rooms.list').catch(function () { return { items: [] } }),
            call('persona.presets').catch(function () { return { items: [] } }),
          ])
          setContactPersonas(res.items || [])
          setRoomPersonas(rooms.items || [])
          setPersonaPresets(presets.items || [])
        } catch {
          setContactPersonas([])
        }
      }, [])
      useEffect(function () {
        if (tab === 'personas') loadContactPersonas()
      }, [tab, loadContactPersonas])

      const loadWechat = useCallback(async function () {
        try {
          const [list, graphData] = await Promise.all([call('contacts.list'), call('graph')])
          setContacts(list.items)
          setGraph(graphData)
        } catch (err) {
          setError(String(err.message || err))
        }
      }, [])
      useEffect(function () { if (tab === 'wechat' || tab === 'graph') loadWechat() }, [tab, loadWechat])

      /** 管理页搜索走后端 API：只有后端知道分级设置与完整记忆池。 */
      useEffect(function () {
        const q = query.trim()
        if (!q || tab !== 'memories') {
          setSearchRows(null)
          setSearching(false)
          return undefined
        }
        let cancelled = false
        setSearchRows(null)
        setSearching(true)
        const timer = setTimeout(function () {
          call('search', { query: q, limit: 50, light: true }).then(function (res) {
            if (cancelled) return
            setSearchRows(res.rows)
            setSearching(false)
          }).catch(function (err) {
            if (cancelled) return
            setSearchRows([])
            setSearching(false)
            setError(String(err.message || err))
          })
        }, 200)
        return function () {
          cancelled = true
          clearTimeout(timer)
        }
      }, [query, items, tab])

      async function update(id, patch) {
        try {
          const res = await call('update', Object.assign({ id: id }, patch))
          const ok = await load()
          if (ok) {
            // 正文/摘要/类型这类「内容」改动给一条回执；置顶、共享这些即时可见的开关只高亮行。
            const content = patch && ['text', 'summary', 'kind', 'tags', 'aliases', 'evidence']
              .some(function (key) { return patch[key] !== undefined })
            flashRow((res && res.item && res.item.id) || id)
            if (content) notify('已保存，列表已刷新')
          }
          return true
        } catch (err) { setError(String(err.message || err)); return false }
      }
      /** 列表只给摘要，展开时按需读全文；返回完整条目给 MemoryRow 合并。 */
      async function readItem(id) {
        const res = await call('read', { id: id })
        return res.item
      }
      async function createMemory(payload) {
        try {
          const res = await call('write', payload)
          const ok = await load()
          if (ok) {
            flashRow(res && res.item && res.item.id)
            notify(res && res.deduped ? '同样的内容已经存在，已定位到原条目。' : '已保存，列表已刷新')
          }
          return true
        } catch (err) { setError(String(err.message || err)); return false }
      }
      async function remove(id) {
        try {
          await call('delete', { id: id })
          const ok = await load()
          if (ok) notify('已删除')
        } catch (err) { setError(String(err.message || err)) }
      }

      async function showMemoryContext(id) {
        try {
          const res = await call('memory.context', { id: id })
          setMemoryContext(res.rendered || '没有可显示的原话')
        } catch (err) {
          setMemoryContext('读取失败：' + String(err.message || err))
        }
      }
      async function feedback(id, kind) {
        try {
          await call('feedback', { id: id, kind: kind })
          const ok = await load()
          if (ok) notify('已记录反馈：' + (FEEDBACK_LABELS[kind] || kind))
        } catch (err) { setError(String(err.message || err)) }
      }
      async function resolve(winnerId, loserId) {
        if (!window.confirm('以这条为准，把另一条标记为失效？')) return
        try {
          await call('resolve', { winnerId: winnerId, loserId: loserId })
          const ok = await load()
          if (ok) notify('已标记以这条为准')
        } catch (err) { setError(String(err.message || err)) }
      }
      async function merge(ids) {
        try {
          const preview = await call('merge', { ids: ids, dryRun: true })
          const losers = preview.losers || []
          const loserLines = losers.map(function (item) {
            return '· #' + item.id + ' ' + String(item.summary || '').slice(0, 30)
          }).join('\n')
          const winner = '#' + preview.winnerId + ' ' + String(preview.winnerSummary || '').slice(0, 40)
          const snippet = preview.winnerText
            ? '\n正文开头：' + String(preview.winnerText).replace(/\s+/g, ' ').slice(0, 120)
            : ''
          const message = '合并到最新一条：\n' + winner + snippet + '\n\n其余 ' + losers.length + ' 条会标为失效（正文不删除、保留互链，仍可用 id 读取）：\n' + loserLines + '\n\n继续？'
          if (!window.confirm(message)) return
          await call('merge', { ids: ids, dryRun: false, confirm: true, reason: '健康检查人工合并重复' })
          setHealth(null); await doHealth(); await load()
        } catch (err) { setError(String(err.message || err)) }
      }
      async function decide(id, decision) {
        try { await call('review', { ids: [id], decision: decision }); await load() } catch (err) { setError(String(err.message || err)) }
      }
      async function bulk(decision) {
        if (decision === 'drop' && !window.confirm('丢弃全部 ' + candidates.length + ' 条候选？此操作不可撤销。')) return
        try { await call('review', { ids: candidates.map(function (c) { return c.id }), decision: decision }); await load() } catch (err) { setError(String(err.message || err)) }
      }
      /** 手动跑一次巩固提炼；没配模型时接口会返回原因，页面只提示不报错。 */
      async function distillCandidates() {
        try {
          const res = await call('distill')
          const result = (res && res.result) || {}
          const added = Number(result.added) || 0
          await load()
          notify(added ? ('提炼完成：新增 ' + added + ' 条候选。') : ('这次没有新候选' + (result.reason ? '：' + result.reason : '。')))
        } catch (err) {
          setError(String(err.message || err))
        }
      }
      async function patch(p) {
        try { const res = await call('settings.set', p); setSettings(res.settings); await load() } catch (err) { setError(String(err.message || err)) }
      }

      /** 星图 HUD 只改 settings.starmap：不回整页 load，避免勾选关系线时整张图重载。 */
      async function patchStarmap(p) {
        try {
          const res = await call('settings.set', { starmap: p })
          setSettings(res.settings)
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      /** 备份加密开关只改 settings.backup：不回整页 load，避免备份卡闪烁。 */
      async function patchBackup(p) {
        try {
          const res = await call('settings.set', { backup: p })
          setSettings(res.settings)
          return true
        } catch (err) {
          setError(String(err.message || err))
          return false
        }
      }

      async function generateProactive(principal) {
        try {
          await call('proactive.candidates.generate', { principal: principal, force: true })
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function editProactive(id, text) {
        const next = window.prompt('修改主动候选（最多 500 字）', text || '')
        if (next === null) return
        const value = next.trim()
        if (!value) { setError('主动候选不能为空'); return }
        try {
          await call('proactive.candidates.update', { id: id, text: value })
          await load()
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      async function setProactiveOwner(owner) {
        try {
          await call('proactive.owner.set', { owner: owner, confirm: owner && owner.mode === 'auto' })
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function actProactive(action, id) {
        try {
          await call(action, { id: id })
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function setMood(payload) {
        try {
          await call('mood.set', Object.assign({ principal: 'owner' }, payload))
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function resetMood() {
        try {
          await call('mood.reset', { principal: 'owner' })
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      function editPersona(item) {
        setDraft({ id: item.id, name: item.name, text: item.text })
      }

      async function savePersona() {
        try {
          if (!draft.text.trim()) { setError('人格正文不能为空'); return }
          if (draft.id) await call('persona.update', { id: draft.id, name: draft.name, text: draft.text })
          else await call('persona.add', { name: draft.name, text: draft.text })
          setDraft({ id: '', name: '', text: '' })
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function activatePersona(id) {
        try { await call('persona.activate', { id: id }); await load() } catch (err) { setError(String(err.message || err)) }
      }

      async function deletePersona(id) {
        try { await call('persona.delete', { id: id }); setDraft({ id: '', name: '', text: '' }); await load() } catch (err) { setError(String(err.message || err)) }
      }

      async function setSessionMode(mode) {
        try { await call('session.set', { mode: mode }); await load() } catch (err) { setError(String(err.message || err)) }
      }

      async function setDefaultMode(mode) {
        try { await call('settings.set', { persona: { defaultMode: mode } }); await load() } catch (err) { setError(String(err.message || err)) }
      }

      /** 人格演化：只出提案，不碰正在注入的人格。 */
      async function runEvolution() {
        const scope = evolutionScope
        const contactSession = scope === 'contact'
          ? (evolutionContact || ((contacts.find(function (item) { return item.kind !== 'room' }) || {}).sessionId || ''))
          : ''
        if (scope === 'contact' && !contactSession) {
          setEvolutionNote('先在下面选择一个联系人，再跑演化。')
          return
        }
        if (scope === 'contact' && contactSession !== evolutionContact) setEvolutionContact(contactSession)
        setEvolutionNote(scope === 'contact' ? '正在从该联系人最近的对话里提炼…' : '正在从最近对话提炼…')
        try {
          const res = await call('persona.evolution.run', {
            force: true,
            scope: scope,
            sessionId: contactSession,
          })
          const result = res.result || {}
          const reasons = {
            disabled: '演化开关关着，先在下面打开',
            'not-ready': '模型 / 会话服务还没就绪',
            'no-model': '没有配置模型（可在设置里配巩固模型，演化会跟着用）',
            busy: '已经有一次在跑',
            'no-new-activity': '最近没有新对话',
            'too-short': '对话太短，提炼不出什么',
            'daily-limit': '今天已经跑过了',
            timeout: '模型调用超时',
            error: '调用失败',
          }
          if (result.ok) {
            const added = Number(result.added) || 0
            const rejected = Number(result.rejected) || 0
            setEvolutionNote(added
              ? ('新增 ' + added + ' 条待审提案' + (rejected ? ('，过滤 ' + rejected + ' 条') : '') + '。采用前不会改人格。')
              : (reasons[result.reason] || '这次没有提案'))
          } else {
            setEvolutionNote('没有跑成：' + (reasons[result.reason] || result.error || result.reason || '未知原因'))
          }
          await loadEvolution(scope, contactSession)
        } catch (err) {
          setEvolutionNote('失败：' + String(err.message || err))
        }
      }

      async function decideEvolution(id, decision) {
        try {
          await call('persona.evolution.decide', { ids: [id], decision: decision })
          await loadEvolution(evolutionScope, evolutionContact)
        } catch (err) { setError(String(err.message || err)) }
      }

      /** 演化提案只改文字，不改来源证据；应用前可以人工润色。 */
      async function editEvolution(id, text) {
        const next = window.prompt('修改这条人格提案（最多 200 字）', text || '')
        if (next === null) return
        const value = next.trim()
        if (!value) { setError('提案不能为空'); return }
        try {
          await call('persona.evolution.edit', { id: id, text: value })
          await loadEvolution(evolutionScope, evolutionContact)
        } catch (err) { setError(String(err.message || err)) }
      }

      async function toggleEvolution() {
        try {
          const enabled = !(evolution.status && evolution.status.enabled)
          const res = await call('persona.evolution.patch', { patch: { enabled: enabled } })
          setEvolutionNote(res.evolution && res.evolution.enabled
            ? '已开启观察：之后会定时产出主人侧提案，但仍不会自动改人格。'
            : '已关闭观察：定时不再跑，仍可手动跑一次。')
          await loadEvolution(evolutionScope, evolutionContact)
        } catch (err) { setError(String(err.message || err)) }
      }

      async function toggleContactAuto() {
        try {
          const enabled = !(evolution.status && evolution.status.contactAuto)
          await call('persona.evolution.patch', { patch: { contactAuto: enabled } })
          setEvolutionNote(enabled
            ? '已开启子助手自动演化：只自动写 语气/关系/习惯/互动，同一类证据第 3 次才升 active，每人每天最多 2 条。'
            : '已关闭子助手自动演化：仍可手动跑一次。')
          await loadEvolution(evolutionScope, evolutionContact)
        } catch (err) { setError(String(err.message || err)) }
      }

      async function applyEvolution() {
        const keptIds = (evolution.kept || []).map(function (item) { return item.id })
        if (!keptIds.length) {
          setEvolutionNote(evolutionScope === 'contact' ? '当前联系人还没有已留下的提案。' : '还没有已留下的提案。')
          return
        }
        try {
          const res = await call('persona.evolution.apply', { ids: keptIds, scope: evolutionScope })
          const where = res.principal === 'owner' ? '当前人格' : '联系人的关系档案'
          setEvolutionNote(res.added
            ? ('已写入 ' + where + '：' + res.added + ' 条规则，生成新版本。')
            : '没有新增规则（可能已经在人格里了）。')
          await load()
          await loadEvolution(evolutionScope, evolutionContact)
          await loadContactPersonas()
        } catch (err) { setError(String(err.message || err)) }
      }

      /** 手改后锁一段时间，自动演化只进候选、不覆盖。 */
      async function lockPersona(id) {
        try {
          const res = await call('persona.lock', { id: id })
          notify('已锁定到 ' + new Date(res.lockedUntil).toLocaleString('zh-CN', { hour12: false }) + '；期间自动演化只进候选。')
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function rollbackPersona(id, index) {
        if (!window.confirm('回滚到这个版本？当前内容会先存成一个新版本。')) return
        try {
          await call('persona.rollback', { id: id, index: index })
          setEvolutionNote('已回滚；当前内容也留了一份版本。')
          await load()
          await loadEvolution(evolutionScope, evolutionContact)
          await loadContactPersonas()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function retireTrait(personaId, traitId) {
        try {
          await call('persona.trait.retire', { personaId: personaId, traitId: traitId })
          await loadContactPersonas()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function restoreTrait(personaId, traitId) {
        try {
          await call('persona.trait.restore', { personaId: personaId, traitId: traitId })
          await loadContactPersonas()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function pinTrait(personaId, traitId, pinned) {
        try {
          await call('persona.trait.pin', { personaId: personaId, traitId: traitId, pinned: pinned })
          await loadContactPersonas()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function editTrait(personaId, trait) {
        const next = window.prompt('改这条人格标签（80 字内）', trait.text)
        if (next === null) return
        if (!next.trim()) { setError('标签不能为空'); return }
        try {
          await call('persona.trait.update', { personaId: personaId, traitId: trait.id, text: next })
          await loadContactPersonas()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      /** 0.27：联系人/群角色按主体开关、换预设卡；不碰记忆。 */
      async function toggleContactPersona(cp) {
        try {
          await call('persona.contact.set', {
            sessionId: cp.sessionId, personaEnabled: cp.personaEnabled === false,
          })
          await loadContactPersonas()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function changeContactPreset(cp, presetId) {
        if (!presetId || presetId === cp.presetId) return
        try {
          await call('persona.contact.set', { sessionId: cp.sessionId, presetId: presetId })
          await loadContactPersonas()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      /** 直接改角色卡名字/正文；手改后 72 小时内自动演化只进候选。 */
      async function editRoleCard(item) {
        if (!item.id) { setError('还没有角色档案，先开启角色内核'); return }
        const name = window.prompt('角色名（显示用，可留空）', item.name || '')
        if (name === null) return
        const text = window.prompt('角色卡正文（逐字注入，别写时间戳）', item.text || item.rendered || '')
        if (text === null) return
        if (!text.trim()) { setError('角色卡正文不能为空'); return }
        try {
          await call('persona.update', { id: item.id, name: name, text: text })
          setEvolutionNote('已更新角色卡；手改后 72 小时内自动演化不会覆盖。')
          await loadContactPersonas()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function toggleRoomPersona(room) {
        try {
          await call('persona.room.set', {
            sessionId: room.sessionId, personaEnabled: room.personaEnabled === false,
          })
          await loadContactPersonas()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function changeRoomPreset(room, presetId) {
        if (!presetId || presetId === room.presetId) return
        try {
          await call('persona.room.set', { sessionId: room.sessionId, presetId: presetId })
          await loadContactPersonas()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function changeScope(id, scope) {
        try {
          await call('update', { id: id, scope: scope })
          const ok = await load()
          if (ok) { flashRow(id); notify('可见范围已更新') }
        } catch (err) { setError(String(err.message || err)) }
      }

      async function setDefaultScope(scope) {
        try { const res = await call('settings.set', { defaultScope: scope }); setSettings(res.settings); await load() } catch (err) { setError(String(err.message || err)) }
      }

      async function doExport(format) {
        try {
          const res = await call('export', { format: format })
          setExportPath(res.export.path)
        } catch (err) { setError(String(err.message || err)) }
      }

      async function doImport(file) {
        try {
          setError('')
          const text = await file.text()
          const res = await call('import', { text: text })
          setImportInfo(res.imported)
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function fixOrphans(ids) {
        const list = Array.isArray(ids) ? ids : []
        if (!list.length) return
        try {
          await call('batch', { ids: list, scope: 'global' })
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function doHealth() {
        setHealthLoading(true)
        try {
          const res = await call('health')
          setHealth(res.health)
          setHealthExpanded(false)
        } catch (err) { setError(String(err.message || err)) } finally {
          setHealthLoading(false)
        }
      }

      async function doPreview() {
        try {
          const res = await call('preview')
          const persona = res.persona ? ('【人格】\n' + res.persona) : '【人格】未注入'
          setPreview(persona + '\n\n【记忆】\n' + (res.memory || '（空）') + (res.todos ? '\n\n' + res.todos : ''))
        } catch (err) { setError(String(err.message || err)) }
      }

      async function setContactPersona(sessionId, personaId) {
        try {
          await call('contacts.upsert', { sessionId: sessionId, personaId: personaId })
          await loadWechat()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function setContactEnabled(sessionId, enabled) {
        try {
          await call('contacts.upsert', { sessionId: sessionId, enabled: enabled })
          await loadWechat()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function setContactAutoMemory(sessionId, enabled) {
        try {
          await call('contacts.upsert', { sessionId: sessionId, autoMemory: enabled })
          await loadWechat()
        } catch (err) { setError(String(err.message || err)) }
      }

      /** 只从注册表移除联系人，保留已有记忆与资料文件；遗忘权用 purgeContact。 */
      async function removeContact(contact) {
        const who = contact.name || contact.wxid || contact.sessionId
        if (!window.confirm('从联系人列表移除「' + who + '」？\\n只移除注册项，已有记忆和资料文件保留；要彻底清空请用「清空数据」。')) return
        try {
          await call('contacts.remove', { sessionId: contact.sessionId })
          notify('已从联系人列表移除「' + who + '」；记忆仍保留。')
          await load()
          await loadWechat()
        } catch (err) { setError(String(err.message || err)) }
      }

      /** 遗忘权：清空该联系人的记忆/候选/提案并移除注册项；专属人格一起删。 */
      async function purgeContact(contact) {
        const who = contact.name || contact.wxid || contact.sessionId
        try {
          const preview = await call('contacts.purge', { sessionId: contact.sessionId, dryRun: true })
          const counts = preview.counts || {}
          const detail = '记忆 ' + (counts.memories || 0) + ' 条、物理记忆 ' + (counts.physicalMemories || 0) +
            ' 条、候选 ' + (counts.candidates || 0) + ' 条、提案 ' + (counts.proposals || 0) +
            ' 条、专属人格 ' + (counts.personas || 0) + ' 个、日记 ' + (counts.diary || 0) + ' 条'
          if (!window.confirm('清空「' + who + '」的全部数据并移除这个联系人？\n' + detail)) return
          if (!window.confirm('再确认一次：不可撤销；如果是该联系人专属的人格，也会一起删除。')) return
          const res = await call('contacts.purge', {
            sessionId: contact.sessionId, dryRun: false, confirm: true, reason: '管理页清空联系人',
          })
          notify('已清空「' + who + '」：记忆 ' + (res.memories || 0) + ' 条、候选 ' + (res.candidates || 0) + ' 条、提案 ' + (res.proposals || 0) + ' 条' + (res.personaRemoved ? '，并删除了专属人格' : '') + '。')
          await load()
          await loadWechat()
        } catch (err) { setError(String(err.message || err)) }
      }

      /** 会话分段：列出当前/历史段；留空输入 = 新开一段，输入 id = 切回旧段。 */
      async function manageSegments(contact) {
        const who = contact.name || contact.wxid || contact.sessionId
        try {
          const res = await call('contacts.segments', { sessionId: contact.sessionId })
          const rows = res.segments || []
          const lines = rows.map(function (row) {
            return (row.active ? '● 当前' : '○ 历史') + ' ' + row.sessionId +
              '（' + row.memories + ' 条' + (row.reason ? ' · ' + row.reason : '') + '）'
          }).join('\n')
          const choice = window.prompt('「' + who + '」的会话分段：\n' + lines +
            '\n\n输入要切回的 sessionId；留空则新开一段。', '')
          if (choice === null) return
          const target = choice.trim()
          if (!target) {
            if (!window.confirm('新开一段？旧段只读保留，记忆仍按该联系人共享。')) return
            const added = await call('contacts.segment.add', { sessionId: contact.sessionId, reason: '管理页手动分段' })
            notify('已为「' + who + '」新开分段：' + (added.item && added.item.activeSessionId))
          } else {
            await call('contacts.segment.activate', { sessionId: contact.sessionId, target: target })
            notify('已把「' + who + '」切回分段：' + target)
          }
          await load()
          await loadWechat()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function backupContact(contact) {
        const who = contact.name || contact.wxid || contact.sessionId
        try {
          const res = await call('contacts.backup', { sessionId: contact.sessionId })
          const count = (res.item && res.item.counts && res.item.counts.memories) || 0
          notify('已备份「' + who + '」：' + count + ' 条。')
          await loadWechat()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function restoreContact(contact) {
        const who = contact.name || contact.wxid || contact.sessionId
        try {
          const listed = await call('contacts.backups', { sessionId: contact.sessionId })
          const items = listed.items || []
          if (!items.length) { notify('「' + who + '」还没有备份。'); return }
          const latest = items[0]
          const when = new Date(latest.createdAt).toLocaleString('zh-CN', { hour12: false })
          if (!window.confirm('用 ' + when + ' 的备份恢复「' + who + '」？当前目录会先改名为 pre-restore 备份。要多选请用「备份列表」。')) return
          const res = await call('contacts.restore', { sessionId: contact.sessionId, id: latest.id, replace: true })
          const restored = res.result || {}
          notify('已恢复「' + who + '」：记忆 ' + (restored.memories || 0) + ' 条' +
            (restored.personas ? '、角色 ' + restored.personas + ' 条' : '') + '。')
          await load()
          await loadWechat()
        } catch (err) { setError(String(err.message || err)) }
      }

      /** 触发一次 JSON 文件下载；失败返回 false。 */
      function downloadJson(name, data) {
        try {
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.download = name
          document.body.appendChild(anchor)
          anchor.click()
          document.body.removeChild(anchor)
          setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
          return true
        } catch {
          return false
        }
      }

      /** 备份列表：输序号恢复，d序号删除；只动 backups/subjects，不碰当前数据。 */
      async function manageBackups(contact) {
        const who = contact.name || contact.wxid || contact.sessionId
        try {
          const listed = await call('contacts.backups', { sessionId: contact.sessionId })
          const items = listed.items || []
          if (!items.length) { notify('「' + who + '」还没有备份。'); return }
          const lines = items.slice(0, 9).map(function (item, index) {
            const at = new Date(item.createdAt).toLocaleString('zh-CN', { hour12: false })
            const counts = item.counts || {}
            return (index + 1) + '. ' + at + '（记忆 ' + (counts.memories || 0) + ' / 角色 ' + (counts.personas || 0) + '）'
          })
          const answer = window.prompt('「' + who + '」的备份：\n' + lines.join('\n') +
            '\n\n输入序号恢复；d序号 删除；e序号 导出 JSON；取消退出。', '')
          if (answer === null) return
          const text = String(answer).trim().toLowerCase()
          const del = text.match(/^d\s*(\d+)$/)
          const exp = text.match(/^e\s*(\d+)$/)
          const pick = text.match(/^(\d+)$/)
          const indexOf = function (value) {
            const index = Number(value) - 1
            return index >= 0 && index < Math.min(items.length, 9) ? index : -1
          }
          if (exp) {
            const index = indexOf(exp[1])
            if (index < 0) { setError('序号不对，已取消。'); return }
            const target = items[index]
            const data = await call('contacts.backup.export', { sessionId: contact.sessionId, id: target.id })
            const payload = data.item || data
            const stamp = new Date(target.createdAt).toISOString().replace(/[:.]/g, '-')
            const name = 'dsh-memory-backup-' + (contact.wxid || contact.sessionId) + '-' + stamp + '.json'
            if (downloadJson(name, payload)) notify('已导出「' + who + '」的备份：' + name)
            else setError('导出失败：浏览器不允许下载。')
            return
          }
          if (del) {
            const index = indexOf(del[1])
            if (index < 0) { setError('序号不对，已取消。'); return }
            const target = items[index]
            const at = new Date(target.createdAt).toLocaleString('zh-CN', { hour12: false })
            if (!window.confirm('删除 ' + at + ' 的备份？只删备份，不影响当前数据。')) return
            const res = await call('contacts.backup.delete', { sessionId: contact.sessionId, id: target.id })
            notify(res.removed ? '已删除「' + who + '」的一份备份。' : '备份不存在或已删除。')
            await loadWechat()
            return
          }
          if (!pick) { notify('没有选择，已取消。'); return }
          const index = indexOf(pick[1])
          if (index < 0) { setError('序号不对，已取消。'); return }
          const target = items[index]
          const at = new Date(target.createdAt).toLocaleString('zh-CN', { hour12: false })
          if (!window.confirm('用 ' + at + ' 的备份恢复「' + who + '」？当前目录会先改名为 pre-restore 备份。')) return
          const res = await call('contacts.restore', { sessionId: contact.sessionId, id: target.id, replace: true })
          const restored = res.result || {}
          notify('已恢复「' + who + '」：记忆 ' + (restored.memories || 0) + ' 条' +
            (restored.personas ? '、角色 ' + restored.personas + ' 条' : '') + '。')
          await load()
          await loadWechat()
        } catch (err) { setError(String(err.message || err)) }
      }

      function openContactMemories(sessionId) {
        setQuery('')
        setGradeFilter('all')
        setViewFilter('all')
        setLayerFilter('all')
        setShareFilter('all')
        setSessionFilter(sessionId)
        setTab('memories')
      }

      async function openL1(sessionId) {
        try {
          const data = await call('graph.l1', { sessionId: sessionId })
          setL1(data)
          setL1Detail(null)
          setTab('graph')
        } catch (err) { setError(String(err.message || err)) }
      }

      async function selectMemoryItem(id) {
        try {
          const res = await call('read', { id: id })
          setL1Detail(res.item)
        } catch (err) { setError(String(err.message || err)) }
      }

      function closeL1() {
        setL1(null)
        setL1Detail(null)
      }

      const baseItems = query.trim() ? (searchRows || []) : items
      const computedLayerCounts = { all: items.length, core: 0, active: 0, archive: 0 }
      for (const item of items) {
        if (computedLayerCounts[item.layer] !== undefined) computedLayerCounts[item.layer] += 1
      }
      const layerCounts = listCounts && !query.trim()
        ? {
          all: Number(listCounts.all) || items.length,
          core: Number(listCounts.core) || 0,
          active: Number(listCounts.active) || 0,
          archive: Number(listCounts.archive) || 0,
        }
        : computedLayerCounts
      const filtered = baseItems.filter(function (item) {
        if (sessionFilter === '__none__') {
          if (item.originSessionId) return false
        } else if (sessionFilter && (item.originSessionId || '') !== sessionFilter) return false
        if (viewFilter === 'snapshot' && !(item.tags || []).includes('snapshot')) return false
        if (viewFilter === 'active' && isExpired(item)) return false
        if (viewFilter === 'expired' && !isExpired(item)) return false
        if (layerFilter !== 'all' && item.layer !== layerFilter) return false
        if (shareFilter === 'shared' && !item.sharedWithContacts) return false
        if (shareFilter === 'wechat' && item.originChannel !== 'wechat') return false
        if (query.trim() && gradeFilter !== 'all' && item.grade?.grade !== gradeFilter) return false
        return true
      })

      function toggleSelect(id) {
        setSelected(function (prev) {
          return prev.indexOf(id) >= 0 ? prev.filter(function (x) { return x !== id }) : prev.concat(id)
        })
      }

      function clearSelection() { setSelected([]) }

      async function batchScope(scope, sessionId) {
        try {
          await call('batch', { ids: selected, scope: scope, sessionId: sessionId || '' })
          clearSelection()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      async function batchPin(pinned) {
        try { await call('batch', { ids: selected, pinned: pinned }); clearSelection(); await load() } catch (err) { setError(String(err.message || err)) }
      }

      async function batchDelete() {
        try {
          for (const id of selected) await call('delete', { id: id })
          clearSelection()
          await load()
        } catch (err) { setError(String(err.message || err)) }
      }

      const navBadge = function (key) {
        if (key === 'memories') return (listCounts && listCounts.all) || listTotal || items.length || 0
        if (key === 'candidates') return candidates.length
        if (key === 'proactive') return proactiveItems.filter(function (item) { return item.status === 'candidate' }).length
        if (key === 'wechat') return contacts.length
        if (key === 'jiri') return jiriUpcoming.length
        if (key === 'daily') return dailyCount
        if (key === 'personas') return personas.items.filter(function (item) { return item.principal === 'owner' }).length
        return 0
      }

      function go(next) {
        if (LITE_HIDDEN.has(next)) return
        setTab(next)
        if (contentRef.current) contentRef.current.scrollTop = 0
        // 切页时顺手对一次版本号：在别的页停了很久，回来不用等下一轮自动刷新。
        checkRevision()
      }

      function openNewMemory() {
        setQuery('')
        setTab('memories')
        setNewMemoryNonce(function (value) { return value + 1 })
        if (contentRef.current) contentRef.current.scrollTop = 0
      }

      const meta = TAB_META[tab] || TAB_META.overview
      const pendingProactive = proactiveItems.filter(function (item) { return item.status === 'candidate' }).length
      const activeCount = (listCounts && listCounts.all) || listTotal || items.length || 0

      return h('div', { className: 'mem-shell' }, [
        h('style', { key: 'css', dangerouslySetInnerHTML: { __html: CSS } }),
        h('aside', { key: 'nav', className: 'mem-nav' }, [
          h('div', { key: 'brand', className: 'mem-brand' }, [
            h('div', { key: 'mark', className: 'mem-brand-mark' }, h(UiIcon, { name: 'memory', size: 18 })),
            h('div', { key: 'name' }, [
              h('div', { key: 'n', className: 'mem-brand-name' }, '记忆工作台'),
              h('div', { key: 's', className: 'mem-brand-sub' }, 'Memory · 本地优先'),
            ]),
          ]),
          h('div', { key: 'scroll', className: 'mem-nav-scroll' }, NAV_GROUPS.map(function (group) {
            return h('div', { key: group.label, className: 'mem-nav-group' }, [
              h('div', { key: 'label', className: 'mem-nav-label' }, group.label),
              group.items.map(function (item) {
                const badge = navBadge(item.key)
                return h('button', {
                  key: item.key,
                  className: 'mem-nav-item' + (tab === item.key ? ' is-active' : ''),
                  title: item.desc,
                  onClick: function () {
                    if (item.key === 'personas' && !draft.id) {
                      const current = personas.items.find(function (entry) { return entry.id === personas.active })
                      if (current) setDraft({ id: current.id, name: current.name, text: current.text })
                      else setDraft({ id: '', name: '', text: '' })
                    }
                    go(item.key)
                  },
                }, [
                  h('span', { key: 'i', className: 'mem-nav-icon' }, h(UiIcon, { name: item.icon, size: 16 })),
                  h('span', { key: 't', className: 'mem-nav-text' }, item.label),
                  badge ? h('span', { key: 'b', className: 'mem-nav-badge' }, String(badge)) : null,
                ])
              }),
            ])
          })),
          h('div', { key: 'foot', className: 'mem-nav-foot' }, [
            h('div', { key: 'row1', className: 'mem-nav-foot-row' }, [
              h('span', {
                key: 'dot',
                className: 'mem-dot' + (systemInfo && systemInfo.storage && systemInfo.storage.broken && systemInfo.storage.broken.count ? ' is-danger' : ''),
              }),
              h('span', { key: 't' }, '本地 JSON 存储'),
            ]),
            h('div', { key: 'row2', className: 'mem-nav-foot-row' }, [
              h('span', {
                key: 'path',
                className: 'mem-nav-foot-path',
                title: (doctor && doctor.path) || '',
              }, doctor && doctor.path ? String(doctor.path) : (doctorLoaded ? '数据目录未知' : '读取中…')),
            ]),
          ]),
        ]),
        h('main', { key: 'main', className: 'mem-main' }, [
          h('header', { key: 'top', className: 'mem-top' }, [
            h('div', { key: 'copy' }, [
              h('div', { key: 'e', className: 'mem-eyebrow' }, meta.eyebrow),
              h('h1', { key: 't', className: 'mem-title' }, meta.title),
              h('div', { key: 's', className: 'mem-sub' }, meta.sub),
            ]),
            h('div', { key: 'actions', className: 'mem-top-actions' }, [
              tab !== 'memories'
                ? h('div', { key: 'search', className: 'mem-search' }, [
                  h(UiIcon, { key: 'i', name: 'search', size: 14 }),
                  h('input', {
                    key: 'q', placeholder: '搜索记忆，回车查看…', value: query,
                    'aria-label': '全局搜索记忆',
                    onChange: function (event) { setQuery(event.target.value) },
                    onKeyDown: function (event) {
                      if (event.key === 'Enter' && tab !== 'memories') {
                        setTab('memories')
                        if (contentRef.current) contentRef.current.scrollTop = 0
                      }
                    },
                  }),
                  query
                    ? h('button', {
                      key: 'x', className: 'mem-link', style: { padding: '0 2px' },
                      title: '清空搜索', onClick: function () { setQuery('') },
                    }, '✕')
                    : null,
                ])
                : null,
              tab !== 'memories'
                ? h('button', { key: 'new', className: 'mem-btn mem-btn-primary', onClick: openNewMemory },
                  [h(UiIcon, { key: 'i', name: 'plus', size: 14 }), '新建记忆'])
                : null,
              h('span', {
                key: 'sync',
                className: 'mem-sync' + (autoAt ? ' is-fresh' : ''),
                title: '页面每 8 秒自动检查一次；助手工具或另一个窗口改了记忆会自动刷新',
              }, refreshing
                ? ((!listLoaded || !candidatesLoaded) ? '加载中…' : '刷新中…')
                : autoAt
                  ? ('已自动更新 ' + clockTime(autoAt))
                  : (refreshedAt ? ('更新于 ' + clockTime(refreshedAt)) : '')),
              h('button', {
                key: 'refresh', className: 'mem-icon-btn',
                title: refreshing ? '正在刷新…' : '刷新数据',
                onClick: function () { load(); loadSystem() },
              }, h(UiIcon, { name: 'refresh', size: 14 })),
            ]),
          ]),
          h('div', { key: 'status', className: 'mem-statusline' }, [
            h('button', { key: 'mem', className: 'mem-chip is-clickable', onClick: function () { go('memories') } },
              ['记忆 ', h('b', { key: 'v' }, listLoaded ? String(activeCount) : '—')]),
            h('button', { key: 'cand', className: 'mem-chip is-clickable', onClick: function () { go('candidates') } },
              ['待审 ', h('b', { key: 'v' }, candidatesLoaded ? String(candidates.length) : '—')]),
            h('button', { key: 'people', className: 'mem-chip is-clickable', onClick: function () { go('wechat') } },
              ['联系人 ', h('b', { key: 'v' }, contactsLoaded ? String(contacts.length) : '—')]),
            h('button', { key: 'jiri', className: 'mem-chip is-clickable', onClick: function () { go('jiri') } },
              ['近期记日 ', h('b', { key: 'v' }, jiriLoaded ? String(jiriUpcoming.length) : '—')]),
            h('button', { key: 'daily', className: 'mem-chip is-clickable', onClick: function () { go('daily') } },
              ['每日记忆 ', h('b', { key: 'v' }, dailyLoaded ? String(dailyCount) : '—')]),
            pendingProactive
              ? h('button', { key: 'pro', className: 'mem-chip is-clickable', onClick: function () { go('proactive') } },
                ['主动候选 ', h('b', { key: 'v' }, String(pendingProactive))])
              : null,
            h('span', { key: 'sp', style: { flex: 1 } }),
            (systemLoading || !systemLoaded) ? h('span', { key: 'load', className: 'mem-chip' }, '状态读取中…') : null,
          ]),
          error ? h('div', { key: 'e', style: Object.assign({}, styles.error, { margin: '10px 26px 0' }) }, error) : null,
          !error && notice ? h('div', { key: 'n', style: Object.assign({}, styles.notice, { margin: '10px 26px 0' }) }, [
            h('span', { key: 't' }, notice),
            h('button', {
              key: 'x',
              style: Object.assign({}, styles.linkButton, { marginLeft: 'auto' }),
              onClick: function () { setNotice('') },
            }, '关闭'),
          ]) : null,
          h('div', { key: 'content', ref: contentRef, className: 'mem-content' }, [
            h('div', { key: 'tabwrap', className: 'mem-tab' }, [
              tab === 'overview'
                ? h(OverviewTab, {
                  key: 'overview',
                  items: items,
                  total: listTotal,
                  counts: listCounts,
                  candidates: candidates,
                  contacts: contacts,
                  proactiveItems: proactiveItems,
                  proactiveState: proactiveState,
                  moodState: moodState,
                  doctor: doctor,
                  settings: settings,
                  systemInfo: systemInfo,
                  wechatState: wechatState,
                  jiriUpcoming: jiriUpcoming,
                  dailyCount: dailyCount,
                  loading: {
                    list: !listLoaded,
                    candidates: !candidatesLoaded,
                    contacts: !contactsLoaded,
                    daily: !dailyLoaded,
                    jiri: !jiriLoaded,
                    doctor: !doctorLoaded,
                    system: !systemLoaded,
                  },
                  health: health,
                  healthLoading: healthLoading,
                  onNavigate: go,
                  onNewMemory: openNewMemory,
                  onHealth: doHealth,
                  onRefresh: function () { load(); loadSystem() },
                })
                : null,
              tab === 'memories'
                ? h(MemoriesTab, {
            key: 'memories',
            items: filtered,
            total: query.trim() ? filtered.length : (listTotal || items.length),
            loaded: items.length,
            hasMore: !query.trim() && listHasMore,
            loadingMore: listLoadingMore,
            loading: !listLoaded,
            onLoadMore: loadMore,
            query: query,
            setQuery: setQuery,
            searching: searching,
            gradingEnabled: settings && settings.grading ? settings.grading.enabled !== false : true,
            sessions: sessions,
            sessionFilter: sessionFilter,
            setSessionFilter: setSessionFilter,
            viewFilter: viewFilter,
            setViewFilter: setViewFilter,
            layerFilter: layerFilter,
            setLayerFilter: setLayerFilter,
            shareFilter: shareFilter,
            setShareFilter: setShareFilter,
            timeFilter: timeFilter,
            setTimeFilter: setTimeFilter,
            layerCounts: layerCounts,
            gradeFilter: gradeFilter,
            setGradeFilter: setGradeFilter,
            selected: selected,
            onToggle: toggleSelect,
            onClear: clearSelection,
            onBatchScope: batchScope,
            onBatchPin: batchPin,
            onBatchDelete: batchDelete,
            onCreate: createMemory,
            onRead: readItem,
            onUpdate: update,
            onDelete: remove,
            onScope: changeScope,
            onFeedback: feedback,
            onResolve: resolve,
            contacts: contacts,
            context: memoryContext,
            onContext: showMemoryContext,
            onCloseContext: function () { setMemoryContext('') },
            newMemoryNonce: newMemoryNonce,
            flashId: flashId,
            onReload: load,
          })
          : null,
        tab === 'candidates'
          ? h(CandidatesTab, { key: 'candidates', items: candidates, loading: !candidatesLoaded, onDecide: decide, onBulk: bulk, onDistill: distillCandidates })
          : null,
        tab === 'proactive'
          ? h(ProactiveTab, {
            key: 'proactive',
            state: proactiveState,
            items: proactiveItems,
            contacts: contacts,
            onGenerate: generateProactive,
            onEdit: editProactive,
            onAction: actProactive,
            onReload: load,
            onOpenSettings: function () { setTab('settings') },
          })
          : null,
        tab === 'daily'
          ? h(DailyTab, { key: 'daily' })
          : null,
        tab === 'timeline'
          ? h(TimelineTab, { key: 'timeline' })
          : null,
        tab === 'jiri'
          ? h('div', { key: 'jiri', className: 'mem-embed' }, h(JiriUI.Page))
          : null,
        tab === 'wechat'
          ? h(WechatPage, {
            key: 'wechat',
            contacts: contacts,
            personas: personas,
            onReload: loadWechat,
            onPersona: setContactPersona,
            onEnabled: setContactEnabled,
            onAutoMemory: setContactAutoMemory,
            onOpenContact: openContactMemories,
            onOpenL1: openL1,
            onRemove: removeContact,
            onPurge: purgeContact,
            onSegments: manageSegments,
            onBackup: backupContact,
            onRestore: restoreContact,
            onManage: manageBackups,
          })
          : null,
        tab === 'graph'
          ? h(GraphTab, {
            key: 'graph',
            graph: graph,
            l1: l1,
            l1Detail: l1Detail,
            settings: settings,
            onStarmap: patchStarmap,
            onOpenL1: openL1,
            onSelectMemory: selectMemoryItem,
            onCloseDetail: function () { setL1Detail(null) },
            onCloseL1: closeL1,
          })
          : null,
        tab === 'archive'
          ? h(ArchiveTab, { key: 'archive', settings: settings, onPatch: patch })
          : null,
        tab === 'personas'
          ? h(PersonasTab, {
            key: 'personas',
            items: personas.items,
            activeId: personas.active,
            defaultMode: personas.defaultMode,
            session: session,
            draft: draft,
            onSelect: editPersona,
            onNew: function () { setDraft({ id: '', name: '', text: '' }) },
            onDraft: function (part) { setDraft(Object.assign({}, draft, part)) },
            onSave: savePersona,
            onActivate: activatePersona,
            onDelete: deletePersona,
            onSession: setSessionMode,
            onDefaultMode: setDefaultMode,
            onPreview: doPreview,
            preview: preview,
            evolution: evolution,
            evolutionNote: evolutionNote,
            evolutionScope: evolutionScope,
            onEvolutionScope: setEvolutionScope,
            evolutionContact: evolutionContact,
            onEvolutionContact: setEvolutionContact,
            contacts: contacts,
            contactPersonas: contactPersonas,
            roomPersonas: roomPersonas,
            personaPresets: personaPresets,
            onReloadContactPersonas: loadContactPersonas,
            onToggleContactPersona: toggleContactPersona,
            onChangeContactPreset: changeContactPreset,
            onToggleRoomPersona: toggleRoomPersona,
            onChangeRoomPreset: changeRoomPreset,
            onEditRoleCard: editRoleCard,
            onRetireTrait: retireTrait,
            onRestoreTrait: restoreTrait,
            onPinTrait: pinTrait,
            onEditTrait: editTrait,
            onRunEvolution: runEvolution,
            onDecideEvolution: decideEvolution,
            onEditEvolution: editEvolution,
            onToggleEvolution: toggleEvolution,
            onToggleContactAuto: toggleContactAuto,
            onApplyEvolution: applyEvolution,
            onLockPersona: lockPersona,
            onRollback: rollbackPersona,
          })
          : null,
        tab === 'settings'
          ? h(SettingsTab, {
            key: 'settings',
            settings: settings,
            doctor: doctor,
            patch: patch,
            onBackupSetting: patchBackup,
            proactiveState: proactiveState,
            proactiveItems: proactiveItems,
            onProactiveGenerate: generateProactive,
            onProactiveEdit: editProactive,
            onProactiveAction: actProactive,
            onProactiveOwner: setProactiveOwner,
            moodState: moodState,
            onMoodSet: setMood,
            onMoodReset: resetMood,
            onExport: doExport,
            exportPath: exportPath,
            onImport: doImport,
            importInfo: importInfo,
            health: health,
            healthLoading: healthLoading,
            healthExpanded: healthExpanded,
            onHealth: doHealth,
            onToggleHealth: function () { setHealthExpanded(function (value) { return !value }) },
            onMerge: merge,
            onFixOrphan: function (id) { fixOrphans([id]) },
            onFixOrphans: function () { fixOrphans((doctor.orphaned || []).map(function (item) { return item.id })) },
            onDefaultScope: setDefaultScope,
            audit: auditLog,
          })
          : null,
            ]),
          ]),
        ]),
      ])
    }

    function PageBoundary() {
      return h('div', { style: { height: '100%' } }, h(Page))
    }

    function MemoryIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 18
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
      }, [
        h('path', { key: 'a', d: 'M12 5c-2-1.5-4-2-6-2v15c2 0 4 .5 6 2 2-1.5 4-2 6-2V3c-2 0-4 .5-6 2z' }),
        h('path', { key: 'b', d: 'M12 5v15' }),
      ])
    }

    module.exports = {
      name: 'dsh-memory',
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('main', function () {
          return ctx.slots.register({ name: 'main', key: 'dsh-memory' }, PageBoundary)
        })
        ctx.slots.inject('sidebar.panellist', function () {
          return ctx.slots.register({
            name: 'sidebar.panellist',
            id: 'dsh-memory',
            order: 70,
            label: function () { return '记忆' },
          }, MemoryIcon)
        })
      },
    }

    function fmtArchiveBytes(value) {
      const bytes = Number(value) || 0
      if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB'
      if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
      if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB'
      return bytes + ' B'
    }

    function fmtArchiveTime(value) {
      const ms = Number(value) || 0
      if (!ms) return '—'
      try {
        return new Date(ms).toLocaleString('zh-CN', { hour12: false })
      } catch {
        return String(ms)
      }
    }

    /** 0.35 归档页：项目列表 / 时间线 / 立即归档 / 打开目录 / 保留策略 / 归档设置。 */
    function ArchiveTab(props) {
      const archive = (props.settings && props.settings.archive) || {}
      const [status, setStatus] = useState(null)
      const [projects, setProjects] = useState([])
      const [selected, setSelected] = useState('')
      const [history, setHistory] = useState([])
      const [source, setSource] = useState('')
      const [reason, setReason] = useState('manual')
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState(false)
      const [rootDraft, setRootDraft] = useState(archive.root || '')
      const [excludesDraft, setExcludesDraft] = useState((archive.excludes || []).join('\n'))
      const [recentDraft, setRecentDraft] = useState(String(archive.retention?.recent ?? 20))
      const [dailyDraft, setDailyDraft] = useState(String(archive.retention?.dailyDays ?? 30))
      const [weeklyDraft, setWeeklyDraft] = useState(String(archive.retention?.weeklyDays ?? 365))
      const [warnDraft, setWarnDraft] = useState(String(archive.diskWarnPercent ?? 90))
      const [sessionEndDraft, setSessionEndDraft] = useState(archive.triggers?.sessionEnd !== false)
      const [dailyDraftOn, setDailyDraftOn] = useState(archive.triggers?.daily !== false)
      const [watchDraft, setWatchDraft] = useState(archive.triggers?.watch === true)
      const [idleDraft, setIdleDraft] = useState(String(archive.triggers?.idleMinutes ?? 15))
      const [sourceModeDraft, setSourceModeDraft] = useState(archive.triggers?.source === 'cwd' ? 'cwd' : 'projects')

      useEffect(function () {
        setRootDraft(archive.root || '')
        setExcludesDraft((archive.excludes || []).join('\n'))
        setRecentDraft(String(archive.retention?.recent ?? 20))
        setDailyDraft(String(archive.retention?.dailyDays ?? 30))
        setWeeklyDraft(String(archive.retention?.weeklyDays ?? 365))
        setWarnDraft(String(archive.diskWarnPercent ?? 90))
        setSessionEndDraft(archive.triggers?.sessionEnd !== false)
        setDailyDraftOn(archive.triggers?.daily !== false)
        setWatchDraft(archive.triggers?.watch === true)
        setIdleDraft(String(archive.triggers?.idleMinutes ?? 15))
        setSourceModeDraft(archive.triggers?.source === 'cwd' ? 'cwd' : 'projects')
      }, [archive.root, archive.excludes, archive.retention?.recent, archive.retention?.dailyDays,
        archive.retention?.weeklyDays, archive.diskWarnPercent,
        archive.triggers?.sessionEnd, archive.triggers?.daily, archive.triggers?.watch,
        archive.triggers?.idleMinutes, archive.triggers?.source])

      async function refresh() {
        const [statusRes, listRes] = await Promise.all([call('archive.status'), call('archive.list')])
        setStatus(statusRes.archive)
        setProjects(listRes.items || [])
      }

      useEffect(function () {
        refresh().catch(function (error) { setNote(String(error.message || error)) })
      }, [])

      async function pick(projectId) {
        setSelected(projectId)
        if (!projectId) { setHistory([]); return }
        try {
          const res = await call('archive.history', { projectId: projectId, limit: 50 })
          setHistory(res.items || [])
        } catch (error) {
          setNote(String(error.message || error))
        }
      }

      async function archiveNow(confirmed) {
        setBusy(true)
        setNote('')
        try {
          const res = await call('archive.create', { source: source, reason: reason || 'manual', confirm: confirmed === true })
          setNote(res.unchanged
            ? `项目没有变化，未新建快照：${res.projectId}`
            : `已归档 ${res.projectId}：${res.counts?.files ?? 0} 个文件 / ${fmtArchiveBytes(res.counts?.bytes)}；新增 ${res.changes?.added ?? 0}、修改 ${res.changes?.modified ?? 0}、删除 ${res.changes?.deleted ?? 0}`)
          await refresh()
          if (res.projectId) await pick(res.projectId)
        } catch (error) {
          if (error.code === 'confirm-required' && confirmed !== true) {
            if (window.confirm('项目较大（超过大小/文件数限制），继续归档？')) {
              await archiveNow(true)
            }
          } else {
            setNote(String(error.message || error))
          }
        } finally {
          setBusy(false)
        }
      }

      async function openDir(projectId, snapshot) {
        try {
          const res = await call('archive.open', { projectId: projectId, snapshot: snapshot || '' })
          setNote('已请求打开：' + res.path)
        } catch (error) {
          setNote(String(error.message || error))
        }
      }

      async function prune(projectId) {
        try {
          const preview = await call('archive.prune', { projectId: projectId, dryRun: true })
          const count = Number(preview.deleted) || 0
          if (!count) { setNote('没有可清理的旧快照（最近 N 份 + 每日/每周保留已覆盖）。'); return }
          if (!window.confirm(`将删除 ${count} 份旧快照（${fmtArchiveBytes(preview.bytes)}），history 保留。继续？`)) return
          const result = await call('archive.prune', {
            projectId: projectId, dryRun: false, confirm: true, reason: '归档页清理旧快照',
          })
          setNote(`已清理 ${result.deleted} 份旧快照，释放 ${fmtArchiveBytes(result.bytes)}。`)
          await refresh()
          if (selected) await pick(selected)
        } catch (error) {
          setNote(String(error.message || error))
        }
      }

      async function saveSettings() {
        setBusy(true)
        setNote('')
        try {
          await props.onPatch({
            archive: {
              root: rootDraft,
              excludes: excludesDraft.split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean),
              retention: {
                recent: Number(recentDraft) || 20,
                dailyDays: Number(dailyDraft) || 30,
                weeklyDays: Number(weeklyDraft) || 365,
              },
              diskWarnPercent: Number(warnDraft) || 90,
              triggers: {
                sessionEnd: sessionEndDraft,
                daily: dailyDraftOn,
                watch: watchDraft,
                idleMinutes: Number(idleDraft) || 15,
                source: sourceModeDraft === 'cwd' ? 'cwd' : 'projects',
              },
            },
          })
          setNote('归档设置已保存。')
          await refresh()
        } catch (error) {
          setNote(String(error.message || error))
        } finally {
          setBusy(false)
        }
      }

      async function restoreProject(project) {
        try {
          const preview = await call('archive.restore', {
            projectId: project.id,
            snapshot: project.lastSnapshot || '',
            dryRun: true,
          })
          if (!window.confirm('从快照 ' + preview.snapshot + ' 恢复到：\n' + preview.target + '\n' +
            preview.files + ' 个文件 / ' + fmtArchiveBytes(preview.bytes) + '，逐文件 sha256 校验。继续？')) return
          const overwrite = preview.needsOverwrite === true
          if (overwrite && !window.confirm('目标已存在，会先改名为：\n' + preview.backup + '\n继续覆盖恢复？')) return
          const res = await call('archive.restore', {
            projectId: project.id,
            snapshot: project.lastSnapshot || '',
            target: preview.target,
            overwrite: overwrite,
            dryRun: false,
            confirm: true,
            reason: '归档页恢复快照',
          })
          setNote(`已恢复到 ${res.target}（${res.files} 个文件 / ${fmtArchiveBytes(res.bytes)}）`)
        } catch (error) {
          setNote(String(error.message || error))
        }
      }

      const totalBytes = (status && status.bytes) || 0
      const disk = status && status.disk
      return h('div', { key: 'archive', style: { display: 'grid', gap: 14 } }, [
        h('div', { key: 'head', style: styles.row }, [
          h('h3', { key: 't', style: { margin: 0, fontSize: 15 } }, '项目归档'),
          h('span', { key: 's', style: { fontSize: 12, color: MUTED } },
            (status ? `${status.projects} 个项目 · ${fmtArchiveBytes(totalBytes)}` : '加载中…')
            + (disk ? ` · 磁盘已用 ${disk.usedPercent}%` : '')),
          h('button', { key: 'r', style: styles.button, onClick: function () { refresh().catch(function (e) { setNote(String(e.message || e)) }) } }, '刷新'),
        ]),
        status && status.warning
          ? h('div', { key: 'warn', style: Object.assign({}, styles.error, { color: '#b45309', borderColor: '#b45309' }) }, status.warning.message)
          : null,
        note ? h('div', { key: 'note', style: styles.error }, note) : null,

        h('div', { key: 'create', style: styles.form }, [
          h('div', { key: 'h', style: { fontSize: 13, fontWeight: 600 } }, '立即归档一个项目'),
          h('div', { key: 'src', style: styles.field }, [
            h('span', { key: 'l', style: styles.fieldLabel }, '源项目绝对路径（只读复制，不改源）'),
            h('input', {
              key: 'i', style: styles.input, value: source, placeholder: 'C:\\work\\foo',
              onChange: function (event) { setSource(event.target.value) },
            }),
          ]),
          h('div', { key: 'reason', style: styles.field }, [
            h('span', { key: 'l', style: styles.fieldLabel }, '原因（写进 history）'),
            h('input', {
              key: 'i', style: styles.input, value: reason, placeholder: 'manual',
              onChange: function (event) { setReason(event.target.value) },
            }),
          ]),
          h('div', { key: 'row', style: styles.row }, [
            h('button', {
              key: 'go', style: styles.primary, disabled: busy || !source.trim(),
              onClick: function () { archiveNow(false) },
            }, busy ? '归档中…' : '立即归档'),
            h('span', { key: 'h', style: { fontSize: 11, color: MUTED } }, '大项目会二次确认；归档根与源目录不能互相包含。'),
          ]),
        ]),

        h('div', { key: 'projects', style: styles.card }, [
          h('div', { key: 'h', style: styles.cardTitle }, '归档项目'),
          projects.length === 0
            ? h('div', { key: 'e', style: styles.muted }, '还没有归档项目。')
            : h('table', { key: 't', style: styles.table }, [
              h('thead', { key: 'h' }, h('tr', {}, [
                h('th', { key: 'n', style: styles.th }, '项目'),
                h('th', { key: 's', style: styles.th }, '源路径'),
                h('th', { key: 'l', style: styles.th }, '最后归档'),
                h('th', { key: 'c', style: styles.th }, '快照'),
                h('th', { key: 'b', style: styles.th }, '大小'),
                h('th', { key: 'a', style: styles.th }, ''),
              ])),
              h('tbody', { key: 'b' }, projects.map(function (project) {
                return h('tr', { key: project.id }, [
                  h('td', { key: 'n', style: styles.td }, [
                    h('div', { key: 't', style: { fontWeight: 600 } }, project.slug || project.id),
                    h('div', { key: 'i', style: { fontSize: 10.5, color: MUTED } }, project.id),
                  ]),
                  h('td', { key: 's', style: Object.assign({}, styles.td, { fontSize: 11.5, wordBreak: 'break-all' }) }, project.source),
                  h('td', { key: 'l', style: styles.td }, fmtArchiveTime(project.lastArchivedAt)),
                  h('td', { key: 'c', style: styles.td }, String(project.snapshots ?? 0)),
                  h('td', { key: 'b', style: styles.td }, fmtArchiveBytes(project.bytes)),
                  h('td', { key: 'a', style: styles.td }, h('div', { key: 'r', style: styles.row }, [
                    h('button', { key: 'h', style: styles.linkButton, onClick: function () { pick(project.id) } }, '历史'),
                    h('button', { key: 'o', style: styles.linkButton, onClick: function () { openDir(project.id, '') } }, '打开'),
                    h('button', { key: 'r', style: styles.linkButton, onClick: function () { restoreProject(project) } }, '恢复'),
                    h('button', { key: 'p', style: styles.linkButton, onClick: function () { prune(project.id) } }, '清理旧快照'),
                  ])),
                ])
              })),
            ]),
        ]),

        selected
          ? h('div', { key: 'history', style: styles.card }, [
            h('div', { key: 'h', style: styles.cardTitle }, '历史：' + selected),
            history.length === 0
              ? h('div', { key: 'e', style: styles.muted }, '还没有历史记录。')
              : history.map(function (row) {
                return h('div', {
                  key: String(row.at) + row.snapshot,
                  style: { fontSize: 12, padding: '6px 0', borderTop: `1px solid ${BORDER}` },
                }, [
                  h('div', { key: 'm', style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' } }, [
                    h('span', { key: 't' }, fmtArchiveTime(row.at)),
                    h('span', { key: 'r', style: styles.badge }, row.reason || 'manual'),
                    h('span', { key: 's', style: { color: MUTED } }, '快照 ' + (row.snapshot || '—')),
                    row.unchanged ? h('span', { key: 'u', style: styles.badge }, '未变化') : null,
                  ]),
                  h('div', { key: 'c', style: { color: MUTED, marginTop: 2 } },
                    `${row.counts?.files ?? 0} 文件 / ${fmtArchiveBytes(row.counts?.bytes)}`
                    + (row.unchanged ? '' : ` · 新增 ${row.changes?.added ?? 0}、修改 ${row.changes?.modified ?? 0}、删除 ${row.changes?.deleted ?? 0}`)),
                ])
              }),
            h('div', { key: 'o', style: styles.row }, [
              h('button', { key: 'd', style: styles.button, onClick: function () { openDir(selected, '') } }, '打开项目目录'),
            ]),
          ])
          : h('div', { key: 'hint', style: styles.muted }, '点项目的「历史」查看时间线；「打开」在资源管理器里查看只读快照。'),

        h('div', { key: 'settings', style: styles.form }, [
          h('div', { key: 'h', style: { fontSize: 13, fontWeight: 600 } }, '归档设置'),
          h('div', { key: 'root', style: styles.field }, [
            h('span', { key: 'l', style: styles.fieldLabel }, '归档根（建议独立于记忆数据目录）'),
            h('input', { key: 'i', style: styles.input, value: rootDraft, onChange: function (e) { setRootDraft(e.target.value) } }),
          ]),
          h('div', { key: 'ex', style: styles.field }, [
            h('span', { key: 'l', style: styles.fieldLabel }, '追加排除规则（每行一个目录名/glob）'),
            h('textarea', {
              key: 'i', style: Object.assign({}, styles.input, { minHeight: 58, resize: 'vertical' }),
              value: excludesDraft, onChange: function (e) { setExcludesDraft(e.target.value) },
            }),
          ]),
          h('div', { key: 'srcMode', style: styles.field }, [
            h('span', { key: 'l', style: styles.fieldLabel }, '自动归档源'),
            h('select', {
              key: 'i', style: Object.assign({}, styles.input, { maxWidth: 280 }),
              value: sourceModeDraft, onChange: function (e) { setSourceModeDraft(e.target.value) },
            }, [
              h('option', { key: 'p', value: 'projects' }, '按项目目录（推荐）'),
              h('option', { key: 'c', value: 'cwd' }, '按会话工作目录（旧行为）'),
            ]),
            h('span', { key: 'h', style: { fontSize: 11, color: MUTED } },
              '按项目目录：只归档本次会话动过的子项目，不会把整个工作区当一个项目收走。'),
          ]),
          h('div', { key: 'triggers', style: Object.assign({}, styles.row, { flexWrap: 'wrap', fontSize: 12 }) }, [
            h('label', { key: 'se', style: styles.row }, [
              h('input', {
                key: 'i', type: 'checkbox', checked: sessionEndDraft,
                onChange: function (e) { setSessionEndDraft(e.target.checked) },
              }),
              h('span', { key: 't' }, '会话结束（空闲'),
              h('input', {
                key: 'n', type: 'number', style: Object.assign({}, styles.input, { width: 58 }), value: idleDraft,
                onChange: function (e) { setIdleDraft(e.target.value) },
              }),
              h('span', { key: 'm' }, '分钟）'),
            ]),
            h('label', { key: 'd', style: styles.row }, [
              h('input', {
                key: 'i', type: 'checkbox', checked: dailyDraftOn,
                onChange: function (e) { setDailyDraftOn(e.target.checked) },
              }),
              h('span', { key: 't' }, '每日扫描'),
            ]),
            h('label', { key: 'w', style: styles.row }, [
              h('input', {
                key: 'i', type: 'checkbox', checked: watchDraft,
                onChange: function (e) { setWatchDraft(e.target.checked) },
              }),
              h('span', { key: 't' }, '实时监视（每 30 秒查一次，10 分钟去抖）'),
            ]),
          ]),
          h('div', { key: 'ret', style: styles.row }, [
            h('label', { key: 'r', style: { fontSize: 12 } }, '最近 ',
              h('input', { key: 'i', type: 'number', style: Object.assign({}, styles.input, { width: 64 }), value: recentDraft, onChange: function (e) { setRecentDraft(e.target.value) } }), ' 份'),
            h('label', { key: 'd', style: { fontSize: 12 } }, '每日 ',
              h('input', { key: 'i', type: 'number', style: Object.assign({}, styles.input, { width: 64 }), value: dailyDraft, onChange: function (e) { setDailyDraft(e.target.value) } }), ' 天'),
            h('label', { key: 'w', style: { fontSize: 12 } }, '每周 ',
              h('input', { key: 'i', type: 'number', style: Object.assign({}, styles.input, { width: 64 }), value: weeklyDraft, onChange: function (e) { setWeeklyDraft(e.target.value) } }), ' 天'),
            h('label', { key: 'p', style: { fontSize: 12 } }, '磁盘告警 ',
              h('input', { key: 'i', type: 'number', style: Object.assign({}, styles.input, { width: 64 }), value: warnDraft, onChange: function (e) { setWarnDraft(e.target.value) } }), '%'),
          ]),
          h('div', { key: 'row', style: styles.row }, [
            h('button', { key: 's', style: styles.primary, disabled: busy, onClick: saveSettings }, '保存设置'),
            h('span', { key: 'n', style: { fontSize: 11, color: MUTED } }, '会话结束时按「自动归档源」解析目标；实时监视默认关，开启后只对已归档项目做去抖快照。'),
          ]),
        ]),
      ])
    }

    // 只给 SSR/渲染测试用；生产环境不挂。
    if (globalThis.__DSH_MEMORY_CLIENT_TEST__ || globalThis.__DSH_JIRI_TEST__) {
      module.exports.__test = Object.assign({
        JiriPage: JiriUI.Page,
        WechatPage: WechatPage,
        WechatAssistantPage: WechatUI.Page,
        WechatContactsTab: WechatContactsTab,
        DiaryTab: DiaryTab,
        ProactiveTab: ProactiveTab,
        MemoryPage: Page,
        MemoryPageBoundary: PageBoundary,
        NAV_GROUPS: NAV_GROUPS,
        startProgressiveLoad: startProgressiveLoad,
        scheduleInitialLoad: scheduleInitialLoad,
        INITIAL_LOAD_RETRY_DELAYS: INITIAL_LOAD_RETRY_DELAYS,
        MemoriesTab: MemoriesTab,
        DailyTab: DailyTab,
        TimelineTab: TimelineTab,
        OverviewTab: OverviewTab,
        PersonasTab: PersonasTab,
        CandidatesTab: CandidatesTab,
        SettingsTab: SettingsTab,
        GraphTab: GraphTab,
        ArchiveTab: ArchiveTab,
        galaxy3d: GALAXY3D,
        backupEncryptionLabel: backupEncryptionLabel,
        retentionOf: retentionOf,
        retentionStateOf: retentionStateOf,
        contactPrincipalOf: contactPrincipalOf,
        filterEvolutionForPrincipal: filterEvolutionForPrincipal,
        familiaritySeries: familiaritySeries,
        moodSeries: moodSeries,
        RelationTemperatureCard: RelationTemperatureCard,
        RuntimeMetricsCard: RuntimeMetricsCard,
        ContactOverviewCard: ContactOverviewCard,
        PersonaTimeline: PersonaTimeline,
      }, JiriUI.__test)
      globalThis.__DSH_MEMORY_CLIENT__ = module.exports
    }

    return module.exports
  },
})
