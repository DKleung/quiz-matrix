/*
 * AI 测评产品矩阵 · 通用前端接入脚本
 * ============================================================
 * 所有测评 HTML 共用这个脚本，新增测评产品时无需改动本文件。
 *
 * 使用方式（在每个 HTML 里）：
 *   1. <head> 引入 SDK 和本脚本：
 *      <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
 *      <script src="./supabase/quiz-client.js"></script>
 *   2. 定义全局配置（在调用前）：
 *      window.QUIZ_CONFIG = {
 *        supabaseUrl: 'https://xxx.supabase.co',   // 留空 = 本地降级模式
 *        supabaseAnonKey: 'eyJ...',                 // 留空 = 本地降级模式
 *        productId: 'jinli',                        // 产品唯一标识
 *        mode: 'mbti',                              // 'mbti' | 'riasec'
 *      };
 *   3. 生成报告：await generateReport(answers, localFallback)
 *   4. 分享埋点：trackShare()  （在 openShare 里调用）
 *
 * 设计要点：
 *   - supabaseUrl/AnonKey 留空时自动降级到本地计算，原型可直接打开体验
 *   - 后端不可达时也自动降级，用户永远不会被卡在加载页
 *   - session_id 存 localStorage，刷新不丢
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

  function client() {
    const cfg = getConfig()
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || !global.supabase) return null
    return global.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey)
  }

  /**
   * 生成报告：优先走 Supabase Edge Function，失败自动降级到本地函数
   * @param {number[]} answers 各题答案索引
   * @param {Function} localFallback 本地计算函数 () => result
   * @returns {Promise<object>} 报告结果
   */
  async function generateReport(answers, localFallback) {
    const sb = client()
    if (!sb) return localFallback()

    try {
      const cfg = getConfig()
      // 从页面的 CONFIG 取测评配置：兼容 const 声明（全局词法作用域，不挂 window）与 window.CONFIG 两种写法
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
        },
      })
      if (error) throw error
      if (!data || !data.total) throw new Error('empty result')
      return data
    } catch (err) {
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

  global.QuizClient = { generateReport, trackShare, getSessionId }
})(window);
