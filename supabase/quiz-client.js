/*
 * AI 测评产品矩阵 · 通用前端接入脚本
 * ============================================================
 * 所有测评 HTML 共用这个脚本，新增测评产品时无需改动本文件。
 *
 * 使用方式（在每个 HTML 里）：
 *   1. <head> 引入 SDK 和本脚本
 *   2. 定义 window.QUIZ_CONFIG（含 supabaseUrl / supabaseAnonKey / productId / mode）
 *   3. 页面加载时调用 QuizClient.verifyAccess(token, password) 解锁
 *   4. 生成报告：await QuizClient.generateReport(answers, localFallback)
 *   5. 分享埋点：trackShare()
 *
 * 访问凭证：
 *   - 链接带 ?k=TOKEN，密码由发放者单独发给用户
 *   - 凭证存在 sessionStorage，仅当前标签页有效
 *   - 次数由服务端原子扣减；次数耗尽时 generateReport 抛出 ACCESS_DENIED，
 *     绝不会降级到本地计算（否则限制可被绕过）
 */

(function (global) {
  'use strict'

  function getConfig() {
    return global.QUIZ_CONFIG || {}
  }

  function getSessionId() {
    const key = 'quiz_session_id_' + (getConfig().productId || 'default')
    let id = null
    try { id = localStorage.getItem(key) } catch (e) { /* 隐私模式下不可用 */ }
    if (!id) {
      id = (global.crypto && crypto.randomUUID) ? crypto.randomUUID()
         : 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
      try { localStorage.setItem(key, id) } catch (e) { /* ignore */ }
    }
    return id
  }

  function accessKey(productId) {
    return 'quiz_access_' + (productId || getConfig().productId || 'default')
  }

  function getAccess(productId) {
    try {
      const raw = sessionStorage.getItem(accessKey(productId))
      return raw ? JSON.parse(raw) : null
    } catch (e) {
      return null
    }
  }

  function saveAccess(productId, token, password) {
    try {
      sessionStorage.setItem(accessKey(productId), JSON.stringify({ token, password }))
    } catch (e) { /* 隐私模式下不可用 */ }
  }

  function clearAccess(productId) {
    try { sessionStorage.removeItem(accessKey(productId)) } catch (e) { /* ignore */ }
  }

  function client() {
    const cfg = getConfig()
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || !global.supabase) return null
    return global.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey)
  }

  /** 校验访问凭证（只读，不扣次） */
  async function verifyAccess(token, password) {
    const sb = client()
    if (!sb) return { ok: false, reason: 'unavailable' }
    try {
      const { data, error } = await sb.functions.invoke('verify-access', {
        body: { token: String(token || '').trim(), password: String(password || '') },
      })
      if (error) throw error
      return data || { ok: false, reason: 'invalid' }
    } catch (err) {
      console.warn('[quiz-client] 凭证验证失败：', err)
      return { ok: false, reason: 'error' }
    }
  }

  /**
   * 生成报告：优先走 Supabase Edge Function，失败自动降级到本地函数
   * 唯一例外：访问凭证错误/次数耗尽时抛 ACCESS_DENIED，绝不降级
   */
  async function generateReport(answers, localFallback) {
    const cfg = getConfig()
    const access = getAccess(cfg.productId || 'default')

    if (cfg.requireAccess !== false && (!access || !access.token || !access.password)) {
      const e = new Error('access required')
      e.code = 'ACCESS_DENIED'
      e.reason = 'missing'
      throw e
    }

    const sb = client()
    if (!sb) return localFallback()

    try {
      // 从页面的 CONFIG 取测评配置：兼容 const 声明与 window.CONFIG 两种写法
      const quiz = global.CONFIG || (typeof CONFIG !== 'undefined' ? CONFIG : {})
      const engineConfig = {
        mode: cfg.mode || 'mbti',
        tags: (quiz.questions || []).map(q => q.tags || []),
        types: cfg.mode === 'riasec' ? (quiz.riasecTypes || {}) : (quiz.mbtiTypes || {}),
        dimensions: quiz.dimensions || [],
        personas: quiz.personas || [],
        scoreRange: quiz.scoreRange || [78, 99],
        shareLbl: (quiz.brand || {}).shareLbl || '',
      }

      const { data, error } = await sb.functions.invoke('generate-report', {
        body: {
          product_id: cfg.productId || 'unknown',
          session_id: getSessionId(),
          answers: answers,
          config: engineConfig,
          access_token: access ? access.token : '',
          access_password: access ? access.password : '',
        },
      })
      if (error) throw error
      if (data && data.accessError) {
        const e = new Error('access denied')
        e.code = 'ACCESS_DENIED'
        e.reason = data.accessError
        throw e
      }
      if (!data || !data.total) throw new Error('empty result')
      return data
    } catch (err) {
      if (err && err.code === 'ACCESS_DENIED') throw err
      console.warn('[quiz-client] 后端不可用，降级到本地计算：', err)
      return localFallback()
    }
  }

  /** 分享埋点：失败静默，绝不影响用户分享 */
  async function trackShare() {
    const sb = client()
    if (!sb) return
    try {
      const cfg = getConfig()
      await sb.functions.invoke('track-share', {
        body: {
          product_id: cfg.productId || 'unknown',
          session_id: getSessionId(),
        },
      })
    } catch (err) {
      console.warn('[quiz-client] 分享埋点失败：', err)
    }
  }

  global.QuizClient = {
    generateReport,
    trackShare,
    verifyAccess,
    getAccess,
    saveAccess,
    clearAccess,
    getSessionId,
  }
})(window)
