/*!
 * 超级聚合音源 [融合版]
 * @id lx-fusion-mega-v3
 * @name 超级聚合音源·融合版
 * @description 五平台直取聚合：网易云·酷我·QQ·酷狗·咪咕（酷狗 v5 签名 + 官方 getdata，咪咕 listen-url v2.4/v3.0）均为原生专用链路，跨平台同名仅作兜底。真实音频首字节测速智能选路、多上游并发竞速、采集窗口综合打分择优、音频头魔数校验、严格打分防错版、URL 特征 + 完整时长双重试听拦截(30/60秒)、五平台搜索(相关性排序)、歌词与封面接口、映射缓存
 * @version 3.6.0
 * @author SkylarHan
 * @homepage https://github.com/SkylarHan
 * @compatible 洛雪音乐助手桌面端 2.x（需支持自定义音源 sources 注册与 musicUrl/search/lyric/pic 四类请求；已在 2.12.x 验证，低于此版本的客户端可能不支持 search/lyric/pic 三类 action）
 * @tag 聚合 融合 竞速 打分择优 音频头校验 五平台 搜索 歌词 封面 精准匹配 快速加载 链接时效校验 完整时长校验 拦截试听片段
 */

const DEV_ENABLE = false

const lxApi = globalThis.lx || {}
const EVENT_NAMES = lxApi.EVENT_NAMES || { request: 'request', inited: 'inited' }
const request = lxApi.request
const on = lxApi.on
const send = lxApi.send

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const UA_MOBILE = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'

/* ============ 性能与缓存参数 ============ */
const REQ_TIMEOUT = 5200
const PROBE_TIMEOUT = 3000
const RACE_COUNT = 2
/* 直链带时效签名（126.net 的 vuutv/timestamp），过长缓存必然过期导致“加载出错” */
const CACHE_TTL_MS = 45 * 60 * 1000
/* 缓存链接复用超过该时长后，再次取歌先做一次轻量可用性校验 */
const CACHE_VERIFY_MS = 20 * 60 * 1000
const CACHE_MAX_SIZE = 800
const SEARCH_TTL_MS = 10 * 60 * 1000
const SEARCH_MAX_SIZE = 300
const MAP_TTL_MS = 12 * 60 * 60 * 1000
const COOLDOWN_MS = 90 * 1000
const COOLDOWN_HIT = 3
const MATCH_THRESHOLD = 0.68
/* 二轮宽松匹配阈值：仅用于「严阈值无候选」且歌名归一后完全一致的情况 */
const LOOSE_THRESHOLD = 0.45

/* ============ 完整时长（反试听）校验参数 ============ */
/* 版权受限歌曲的部分上游会返回 30s / 60s 试听片段而不是完整音轨：
 * 试听片段同样有音频头、同样能播，只靠 Content-Type 无法识别，
 * 必须用「文件总字节数 ÷ 最低可能码率」推算最长时间，再与歌曲真实时长比对。 */
/* 允许的时长缺口：转码/淡出会略微缩短，留 15% 余量避免误杀完整音轨 */
const DURATION_TOLERANCE = 0.85
/* 推算时长使用的「最低可能码率」：取值越低越保守，越不容易把完整音轨误判为片段 */
const MIN_BITRATE_BPS = 64000
/* 时长未知时的绝对兜底判据：文件小于 512KB 且按 128kbps 推算不足 45s → 判为试听碎块 */
const TINY_AUDIO_BYTES = 512 * 1024
const TINY_AUDIO_SEC = 45
/* 歌曲时长未知时的最小可接受体积：低于此值基本就是 30s/60s 试听片段 */
const UNKNOWN_MIN_BYTES = 1200 * 1024
/* 解析直链时最多跟随的重定向跳数 */
const MAX_REDIRECT = 5

/* ============ v3.6.0 新增：采集窗口与打分择优 ============ */
/* 竞速判据从「谁先返回」升级为「谁在采集窗口内综合得分最高」。
 * 首个链路成功后不立刻结算，而是在该窗口内继续收其余链路的结果：
 * 优先级更高、只慢几十毫秒的链路能顶掉「先到但音质档位低 / 体积偏小」的链路。
 * 窗口结束后立即结算；若所有链路都已给出结论（成功或失败），也会立即结算，不做无谓等待。 */
const RACE_GATHER_MS = 240
/* 每波并发链路数。候选后端扩容后仍控制在两波内覆盖，避免瞬时并发过高被上游限流 */
const RACE_WAVE = 3
/* 音频头探测读取的字节数：足够读出 ID3 / fLaC / ftyp / OggS / RIFF / ADTS 等魔数 */
const MAGIC_BYTES = 64

/* ============ 音质映射 ============ */
/* v3.5.0：音质上限整体上探到 master / atmos_plus / atmos / hires。
 * 顺序即优先级，degradeQuality 只取前 3 档，避免播放器等待过久。 */
const QUALITY_ORDER = {
  wy: ['master', 'atmos_plus', 'atmos', 'hires', 'flac24bit', 'flac', '320k', '192k', '128k'],
  kw: ['master', 'atmos_plus', 'atmos', 'hires', 'flac24bit', 'flac', '320k', '192k', '128k'],
  tx: ['master', 'atmos_plus', 'atmos', 'hires', 'flac24bit', 'flac', '320k', '128k'],
  kg: ['master', 'atmos', 'hires', 'flac24bit', 'flac', '320k', '128k'],
  mg: ['master', 'hires', 'flac24bit', 'flac', '320k', '128k'],
}

const PHP_LEVEL = {
  '128k': 'standard',
  '192k': 'exhigh',
  '320k': 'exhigh',
  flac: 'lossless',
  flac24bit: 'hires',
}

const METING_BR = {
  '128k': '128',
  '192k': '192',
  '320k': '320',
  flac: '740',
  flac24bit: '999',
}

const KW_BR = {
  '128k': '128kmp3',
  '192k': '192kmp3',
  '320k': '320kmp3',
  flac: 'flac',
  flac24bit: 'flac',
}

function log() {
  if (!DEV_ENABLE) return
  try {
    const args = Array.prototype.slice.call(arguments)
    console.log.apply(console, ['[fusion-v3]'].concat(args))
  } catch (e) { /* ignore */ }
}

/* ============ HTTP 层 ============ */
function rawRequest(url, options) {
  const opt = options || {}
  const timeout = opt.timeout || REQ_TIMEOUT
  const headers = Object.assign({ 'User-Agent': UA }, opt.headers || {})
  return new Promise((resolve) => {
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      resolve({ statusCode: 0, headers: {}, body: null, error: 'timeout' })
    }, timeout)
    try {
      request(url, {
        method: opt.method || 'GET',
        headers: headers,
        body: opt.body,
        timeout: timeout,
      }, (err, res) => {
        if (done) return
        done = true
        clearTimeout(timer)
        if (err) {
          return resolve({ statusCode: 0, headers: {}, body: null, error: (err && err.message) || String(err) })
        }
        let body = res && res.body
        if (typeof body === 'string') {
          const t = body.trim()
          if (t.charAt(0) === '{' || t.charAt(0) === '[') {
            try { body = JSON.parse(t) } catch (e) { /* keep string */ }
          }
        }
        resolve({
          statusCode: (res && res.statusCode) || 0,
          headers: (res && res.headers) || {},
          body: body,
        })
      })
    } catch (e) {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ statusCode: 0, headers: {}, body: null, error: (e && e.message) || String(e) })
    }
  })
}

function qs(params) {
  const p = params || {}
  const out = []
  Object.keys(p).forEach((k) => {
    const v = p[k]
    if (v === undefined || v === null || v === '') return
    out.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)))
  })
  return out.length ? '?' + out.join('&') : ''
}

async function httpGet(url, params, headers) {
  const res = await rawRequest(url + qs(params), { headers: headers })
  if (res.error) throw new Error('NET:' + res.error)
  if (res.statusCode >= 400) throw new Error('HTTP:' + res.statusCode)
  return res.body
}

async function httpPost(url, body, headers) {
  const h = Object.assign({ 'User-Agent': UA, 'Content-Type': 'application/json' }, headers || {})
  const res = await rawRequest(url, {
    method: 'POST',
    headers: h,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  if (res.error) throw new Error('NET:' + res.error)
  if (res.statusCode >= 400) throw new Error('HTTP:' + res.statusCode)
  return res.body
}

/* v3.6.0：表单编码 POST。部分上游（如 QQ songmid 解析接口）只接受
 * application/x-www-form-urlencoded，用 JSON 体会被当成空参、返回无直链。 */
async function httpPostForm(url, form, headers) {
  const src = form || {}
  const out = []
  Object.keys(src).forEach((k) => {
    const v = src[k]
    if (v === undefined || v === null || v === '') return
    out.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)))
  })
  const h = Object.assign({
    'User-Agent': UA,
    'Content-Type': 'application/x-www-form-urlencoded',
  }, headers || {})
  const res = await rawRequest(url, { method: 'POST', headers: h, body: out.join('&') })
  if (res.error) throw new Error('NET:' + res.error)
  if (res.statusCode >= 400) throw new Error('HTTP:' + res.statusCode)
  return res.body
}

/* ============ 链接与取值工具 ============ */
// 这些是网页详情页 / 播放页，不是音频流；上游出错时会把它们当结果返回
const PAGE_URL_HINTS = [
  '/songDetail/', '/ryqq/', '/discover/', '/albumDetail/', '/playlist/',
  'music.163.com/song?id=', 'music.163.com/#', 'y.qq.com/n/', 'kuwo.cn/play_detail',
]

function looksLikePage(u) {
  const s = String(u).toLowerCase()
  for (let i = 0; i < PAGE_URL_HINTS.length; i++) {
    if (s.indexOf(PAGE_URL_HINTS[i].toLowerCase()) > -1) return true
  }
  return false
}

function isRedirectStatus(code) {
  return typeof code === 'number' && code >= 300 && code < 400
}

function isValidUrl(u) {
  if (!u || typeof u !== 'string') return false
  const s = u.trim()
  if (s.length < 16) return false
  if (!/^https?:\/\//i.test(s)) return false
  if (/\s/.test(s)) return false
  const low = s.toLowerCase()
  if (low.indexOf('error') === 0 || low.indexOf('refuse') === 0) return false
  if (low.indexOf('.png') > -1 || low.indexOf('.jpg') > -1 || low.indexOf('.webp') > -1) return false
  if (looksLikePage(s)) return false
  return true
}

function collectUrls(obj, out, depth) {
  if (!obj || depth > 6) return out
  if (typeof obj === 'string') {
    if (/^https?:\/\//i.test(obj.trim())) out.push(obj.trim())
    return out
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) collectUrls(obj[i], out, depth + 1)
    return out
  }
  if (typeof obj === 'object') {
    const keys = Object.keys(obj)
    for (let i = 0; i < keys.length; i++) collectUrls(obj[keys[i]], out, depth + 1)
  }
  return out
}

const AUDIO_HINT = /(\.mp3|\.m4a|\.flac|\.aac|\.wav|\.ogg|music\.126\.net|stream\.qqmusic|kuwo|kugou|migu|\.mp4)/i

function extractUrlFromBody(body) {
  if (!body) return null
  if (typeof body === 'string') {
    const s = body.trim()
    if (isValidUrl(s)) return s
    return null
  }
  const shallow = [
    body.url, body.link, body.play_url, body.playUrl, body.src, body.data,
  ]
  for (let i = 0; i < shallow.length; i++) {
    const v = shallow[i]
    if (isValidUrl(v)) return v
  }
  const all = collectUrls(body, [], 0).filter((u) => isValidUrl(u) && !/\.(png|jpg|jpeg|webp|gif)/i.test(u))
  if (!all.length) return null
  const hinted = all.filter((u) => AUDIO_HINT.test(u))
  return (hinted.length ? hinted : all)[0]
}

/* ============ 缓存（URL / 搜索 / 映射） ============ */
function makeStore(max, ttl) {
  const map = new Map()
  const order = []
  return {
    get(key) {
      const item = map.get(key)
      if (!item) return null
      if (Date.now() - item.t > ttl) {
        map.delete(key)
        return null
      }
      return item.v
    },
    getRaw(key) {
      const item = map.get(key)
      if (!item) return null
      if (Date.now() - item.t > ttl) {
        map.delete(key)
        return null
      }
      return { v: item.v, t: item.t }
    },
    del(key) {
      map.delete(key)
      const i = order.indexOf(key)
      if (i > -1) order.splice(i, 1)
    },
    set(key, value) {
      if (value === undefined || value === null) return
      if (!map.has(key)) {
        order.push(key)
        if (order.length > max) {
          const oldest = order.shift()
          if (oldest) map.delete(oldest)
        }
      }
      map.set(key, { v: value, t: Date.now() })
    },
  }
}

const urlStore = makeStore(CACHE_MAX_SIZE, CACHE_TTL_MS)
const searchStore = makeStore(SEARCH_MAX_SIZE, SEARCH_TTL_MS)
const mapStore = makeStore(SEARCH_MAX_SIZE, MAP_TTL_MS)
/* 直链 → 已探明的音频总字节数：用于缓存命中时零请求完成「是否完整音轨」判定 */
const lengthStore = makeStore(CACHE_MAX_SIZE, CACHE_TTL_MS)

/* ============ 链路健康与冷却 ============ */
const healthMap = new Map()

function isCooling(source, chainId) {
  const h = healthMap.get(source + '::' + chainId)
  if (!h) return false
  return !!(h.coolUntil && h.coolUntil > Date.now())
}

function markHealth(source, chainId, ok) {
  const key = source + '::' + chainId
  let h = healthMap.get(key)
  if (!h) {
    h = { fail: 0, coolUntil: 0, rating: 1 }
    healthMap.set(key, h)
  }
  if (ok) {
    h.fail = 0
    h.coolUntil = 0
    if (h.rating < 1) h.rating = 1
  } else {
    h.fail += 1
    h.rating = Math.max(0.2, h.rating - 0.34)
    if (h.fail >= COOLDOWN_HIT) {
      h.coolUntil = Date.now() + COOLDOWN_MS
      h.fail = 0
      log('chain cooling', key)
    }
  }
}


/* ============ 歌曲元信息提取 ============ */
function pickId(musicInfo) {
  const mi = musicInfo || {}
  const meta = mi.meta || {}
  const keys = ['hash', 'songmid', 'songId', 'rid', 'id', 'copyrightId', 'songid', 'musicId', 'mid']
  for (let i = 0; i < keys.length; i++) {
    const v = mi[keys[i]]
    if (v !== undefined && v !== null && String(v) !== '') return String(v)
  }
  for (let i = 0; i < keys.length; i++) {
    const v = meta[keys[i]]
    if (v !== undefined && v !== null && String(v) !== '') return String(v)
  }
  return ''
}

function pickName(musicInfo) {
  const mi = musicInfo || {}
  return mi.name || mi.title || (mi.meta && (mi.meta.name || mi.meta.title)) || ''
}

function pickSinger(musicInfo) {
  const mi = musicInfo || {}
  const meta = mi.meta || {}
  const s = mi.singer || mi.artist || meta.singer || meta.artist || ''
  if (!s) return ''
  if (typeof s === 'string') return s
  if (Array.isArray(s)) {
    return s.map((x) => (typeof x === 'string' ? x : (x && x.name) || '')).filter(Boolean).join(' ')
  }
  if (typeof s === 'object') return s.name || ''
  return ''
}

/* 统一取歌曲时长并归一为毫秒：网易云/QQ 给毫秒，酷我给秒，长度校验依赖该值 */
function pickDurationMs(musicInfo) {
  const mi = musicInfo || {}
  const meta = mi.meta || {}
  const v = mi.interval || mi.duration || meta.interval || meta.duration || mi.dt || meta.dt || 0
  /* 洛雪不同来源给的是 "04:36" 这种分:秒字符串，先按时间格式解析，
   * 否则 Number() 得到 NaN 会使长度校验退化为「未知时长」分支 */
  if (typeof v === 'string' && v.indexOf(':') > -1) {
    const parts = v.split(':')
    let total = 0
    for (let i = 0; i < parts.length; i++) {
      const n = Number(parts[i])
      if (!isFinite(n)) { total = 0; break }
      total = total * 60 + n
    }
    if (total > 0) return Math.round(total * 1000)
  }
  let n = Number(v) || 0
  if (!isFinite(n) || n <= 0) return 0
  /* 小于 36000 的整数按「秒」处理（最长 10 小时），其余按「毫秒」处理 */
  if (n < 36000) n = n * 1000
  return Math.round(n)
}

function pickDuration(musicInfo) {
  return pickDurationMs(musicInfo)
}

/* ============ 文本归一化与匹配打分 ============ */
const VERSION_WORDS = ['live', '现场', '演唱会', '伴奏', '纯音乐', 'inst', 'instrumental', 'remix', 'dj', '翻自', 'cover', '片段', '铃声', 'demo', '女声版', '男声版', '钢琴版', '吉他版']

function normText(s) {
  let t = String(s || '').toLowerCase()
  t = t.replace(/[\u3000\s]+/g, ' ')
  t = t.replace(/[（(【\[].*?[)）\]】]/g, ' ')
  t = t.replace(/[·・\-—_/\\,，.。!！?？:：;；'"“”‘’~`@#$%^&*+=|<>]/g, ' ')
  t = t.replace(/\b(feat|ft|featuring|prod|by)\b\.?/g, ' ')
  t = t.replace(/\s+/g, ' ').trim()
  return t
}

function splitWords(s) {
  return normText(s).split(' ').filter(Boolean)
}

function versionTags(s) {
  const raw = String(s || '').toLowerCase()
  const tags = []
  for (let i = 0; i < VERSION_WORDS.length; i++) {
    const w = VERSION_WORDS[i]
    if (raw.indexOf(w) > -1) tags.push(w === 'inst' ? 'instrumental' : w)
  }
  return tags
}

function nameScore(a, b) {
  const x = normText(a)
  const y = normText(b)
  if (!x || !y) return 0
  if (x === y) return 1
  if (x.indexOf(y) > -1 || y.indexOf(x) > -1) {
    const shortLen = Math.min(x.length, y.length)
    const longLen = Math.max(x.length, y.length)
    return 0.7 + 0.25 * (shortLen / longLen)
  }
  const wa = splitWords(x)
  const wb = splitWords(y)
  if (!wa.length || !wb.length) return 0
  let hit = 0
  for (let i = 0; i < wa.length; i++) {
    if (wb.indexOf(wa[i]) > -1) hit += 1
  }
  return (2 * hit) / (wa.length + wb.length)
}

function singerScore(a, b) {
  const x = normText(a).split(' ').filter(Boolean)
  const y = normText(b).split(' ').filter(Boolean)
  if (!x.length || !y.length) return 0
  let hit = 0
  for (let i = 0; i < x.length; i++) {
    for (let j = 0; j < y.length; j++) {
      const p = x[i]
      const q = y[j]
      if (!p || !q) continue
      if (p === q || p.indexOf(q) > -1 || q.indexOf(p) > -1) { hit += 1; break }
    }
  }
  return hit / Math.max(x.length, y.length)
}

function durationScore(aSec, bSec) {
  if (!aSec || !bSec) return 0.6
  const diff = Math.abs(aSec - bSec)
  if (diff <= 3) return 1
  if (diff <= 6) return 0.75
  if (diff <= 10) return 0.4
  return 0
}

function matchScore(target, cand) {
  const ns = nameScore(target.name, cand.name)
  if (ns <= 0) return 0
  const ss = singerScore(target.singer, cand.singer)
  /* 候选时长在不同来源可能是秒（酷我）或毫秒（网易云），统一折算为秒再比对，
   * 否则毫秒值会被当成秒，导致同曲候选被系统性判成时长不符 */
  const candRaw = Number(cand.duration) || 0
  const candSec = candRaw > 36000 ? Math.round(candRaw / 1000) : Math.round(candRaw)
  const ds = durationScore(target.duration ? Math.round(target.duration / 1000) : 0, candSec)

  let score = ns * 0.55 + ss * 0.28 + ds * 0.17

  // 版本一致性：目标无 live/伴奏等标记，候选有 → 重罚，避免错版
  const tTags = versionTags(target.name)
  const cTags = versionTags(cand.name)
  if (!tTags.length && cTags.length) score -= 0.25
  if (tTags.length && !cTags.length) score -= 0.08

  // 歌手完全不匹配时再罚
  if (ss === 0 && target.singer) score -= 0.22

  return Math.max(0, Math.min(1, score))
}

function bestMatch(target, list) {
  if (!list || !list.length) return null
  let best = null
  let bestScore = 0
  for (let i = 0; i < list.length; i++) {
    const s = matchScore(target, list[i])
    if (s > bestScore) {
      bestScore = s
      best = list[i]
    }
  }
  if (!best || bestScore < MATCH_THRESHOLD) return null
  return { item: best, score: bestScore }
}

/* ============ 搜索：网易云 ============ */
function normalizeNeteaseSong(s) {
  if (!s) return null
  const artists = s.artists || s.ar || []
  const singer = artists.map((a) => a.name || '').filter(Boolean).join(' ')
  const album = (s.album && s.album.name) || (s.al && s.al.name) || ''
  return {
    id: String(s.id || ''),
    name: s.name || '',
    singer: singer,
    album: album,
    duration: s.duration || s.dt || 0,
    source: 'wy',
  }
}

async function neteaseSearchWeb(keyword, limit) {
  const body = await httpGet('https://music.163.com/api/search/get/web', {
    s: keyword,
    type: 1,
    limit: limit,
    offset: 0,
  }, { 'User-Agent': UA, Referer: 'https://music.163.com/', 'Accept': 'application/json, text/plain, */*' })
  const data = typeof body === 'string' ? JSON.parse(body) : body
  const songs = (data && data.result && data.result.songs) || []
  return songs.map(normalizeNeteaseSong).filter((x) => x && x.id)
}

async function neteaseSearchCloud(keyword, limit) {
  const body = await httpGet('https://music.163.com/api/cloudsearch/pc', {
    s: keyword,
    type: 1,
    limit: limit,
    offset: 0,
  }, { 'User-Agent': UA, Referer: 'https://music.163.com/', 'Content-Type': 'application/x-www-form-urlencoded' })
  const data = typeof body === 'string' ? JSON.parse(body) : body
  const songs = (data && data.result && data.result.songs) || []
  return songs.map(normalizeNeteaseSong).filter((x) => x && x.id)
}

async function searchNetease(keyword, limit) {
  const kw = String(keyword || '').trim()
  if (!kw) return []
  const cacheKey = 'wy|' + kw + '|' + limit
  const cached = searchStore.get(cacheKey)
  if (cached) return cached

  const tasks = [neteaseSearchWeb(kw, limit), neteaseSearchCloud(kw, limit)]
  let result = []
  for (let i = 0; i < tasks.length; i++) {
    try {
      const list = await tasks[i]
      if (list && list.length) {
        result = list
        break
      }
    } catch (e) {
      log('netease search failed', i, (e && e.message) || e)
    }
  }
  if (result.length) searchStore.set(cacheKey, result)
  return result
}

/* ============ 搜索：酷我 ============ */
async function searchKuwo(keyword, limit) {
  const kw = String(keyword || '').trim()
  if (!kw) return []
  const cacheKey = 'kw|' + kw + '|' + limit
  const cached = searchStore.get(cacheKey)
  if (cached) return cached
  const body = await httpGet('https://search.kuwo.cn/r.s', {
    client: 'kt',
    all: kw,
    pn: 0,
    rn: limit,
    uid: 1,
    ver: 'kwplayer_ar_9.2.2.1',
    vipver: 1,
    newver: 1,
    ft: 'music',
    cluster: 0,
    strategy: 2012,
    encoding: 'utf8',
    rformat: 'json',
    mobi: 1,
  }, { 'User-Agent': UA, Referer: 'https://www.kuwo.cn/' })
  const data = typeof body === 'string' ? JSON.parse(body) : body
  const list = (data && data.abslist) || []
  const result = list.map((s) => ({
    id: String(s.MUSICRID || '').replace('MUSIC_', ''),
    name: (s.SONGNAME || '').replace(/&nbsp;/g, ' ').trim(),
    singer: (s.ARTIST || '').replace(/&nbsp;/g, ' ').trim(),
    album: (s.ALBUM || '').replace(/&nbsp;/g, ' ').trim(),
    duration: Number(s.DURATION) || 0,
    source: 'kw',
  })).filter((x) => x.id)
  if (result.length) searchStore.set(cacheKey, result)
  return result
}

/* ============ 搜索：QQ（smartbox，仅用于补全 mid） ============ */
async function searchTencent(keyword, limit) {
  const kw = String(keyword || '').trim()
  if (!kw) return []
  const cacheKey = 'tx|' + kw + '|' + limit
  const cached = searchStore.get(cacheKey)
  if (cached) return cached
  const body = await httpGet('https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg', {
    key: kw,
    format: 'json',
  }, { 'User-Agent': UA, Referer: 'https://y.qq.com/' })
  const data = typeof body === 'string' ? JSON.parse(body) : body
  const items = (data && data.data && data.data.song && data.data.song.itemlist) || []
  const result = items.slice(0, limit).map((s) => ({
    id: String(s.mid || ''),
    name: s.name || '',
    singer: s.singer || '',
    album: '',
    duration: 0,
    source: 'tx',
  })).filter((x) => x.id)
  if (result.length) searchStore.set(cacheKey, result)
  return result
}


/* ============ 可播性 + 完整时长探测 ============ */
/* 响应头取值：不同上游大小写不一致，统一按小写比对 */
function headerOf(headers, name) {
  if (!headers) return ''
  const want = String(name).toLowerCase()
  const keys = Object.keys(headers)
  for (let i = 0; i < keys.length; i++) {
    if (String(keys[i]).toLowerCase() === want) {
      const v = headers[keys[i]]
      return (v === undefined || v === null) ? '' : String(v)
    }
  }
  return ''
}

/* 取音频文件真实总字节数：优先 Content-Range 的总量，其次 Content-Length */
function totalBytesOf(headers) {
  const cr = headerOf(headers, 'content-range')
  const m = /\/(\d+)\s*$/.exec(cr || '')
  if (m) {
    const n = Number(m[1])
    if (isFinite(n) && n > 0) return n
  }
  const cl = Number(headerOf(headers, 'content-length'))
  /* Range 为 bytes=0-1 时若服务器忽略 Range，Content-Length 才是完整大小；
     若服务器按 Range 返回，Content-Length 会是 2，此时靠 Content-Range 判断 */
  if (isFinite(cl) && cl > 0) return cl
  return 0
}

function absolutize(base, loc) {
  const l = String(loc || '').trim()
  if (!l) return ''
  if (/^https?:\/\//i.test(l)) return l
  try {
    if (typeof URL === 'function') return new URL(l, base).toString()
  } catch (e) { /* ignore */ }
  const m = /^(https?:\/\/[^/]+)/i.exec(base)
  if (!m) return l
  return l.charAt(0) === '/' ? m[1] + l : m[1] + '/' + l
}

/* 用「总字节数 ÷ 最低可能码率」推算这段音频最多能播多久，再与歌曲真实时长比对。
 * 这是唯一能识别「能播但不完整」的判据：30s/60s 试听片段同样有 ID3 头、同样是 audio/mpeg。
 * 取最低码率推算「最长可能时长」，只有在最宽松假设下都够不到歌曲时长时才判为片段，避免误杀完整音轨。 */
function checkDuration(total, expectMs) {
  if (!total || !isFinite(total) || total <= 0) {
    /* 拿不到总长度时不做时长判定，交给可播性判定，避免误伤合理的流式响应 */
    return { ok: true, unknown: true }
  }
  const maxSec = (total * 8) / MIN_BITRATE_BPS
  const cands = []
  const push = (ms) => {
    const n = Number(ms) || 0
    if (n > 0 && cands.indexOf(n) === -1) cands.push(n)
  }
  /* 时长单位在不同来源间可能是秒或毫秒，两种解释任一成立即视为完整。
   * 注意不能再用「毫秒值再除以 1000」这一解释：那会把 275 秒的歌曲当成 0.27 秒，
   * 任何片段都能通过校验，等于让长度校验失效。 */
  push(expectMs)
  push(Number(expectMs) * 1000)
  if (cands.length) {
    let pass = false
    for (let i = 0; i < cands.length; i++) {
      const needSec = (cands[i] / 1000) * DURATION_TOLERANCE
      if (maxSec >= needSec) { pass = true; break }
    }
    if (!pass) {
      return { ok: false, reason: '疑似试听片段(最长' + Math.round(maxSec) + 's)' }
    }
    return { ok: true }
  }
  /* 歌曲时长未知：按最低码率推算都撑不到一首正常歌曲的长度，就按片段处理。
   * 30s/60s 试听片段通常只有 0.4~0.9MB，完整歌曲极少低于 1.2MB。 */
  if (total < UNKNOWN_MIN_BYTES) {
    return { ok: false, reason: '疑似试听片段(' + Math.round(maxSec) + 's/' + Math.round(total / 1024) + 'KB)' }
  }
  return { ok: true }
}

/* v3.6.0：音频头魔数校验（第三道防线）。
 * 有些上游把 Content-Type 写成 audio/mpeg，实际返回的却是 HTML 404 页或 JSON 错误体：
 * 这类响应字节数很短，时长校验拿不到总长度时会直接放过，最终表现为「音频加载出错」。
 * 因此再真实看一眼首字节：只拒绝「确证不是音频」的响应（HTML / JSON / 错误文本），
 * 认不出的封装一律放过，避免把少见的正常音轨误杀。 */
function sniffAudioHead(body) {
  if (body && typeof body === 'object') return { ok: false, reason: '非音频文件头(JSON)' }
  if (typeof body !== 'string' || !body) return { ok: true, kind: 'unknown' }
  const head = body.slice(0, 16)
  const magic4 = head.slice(0, 4)
  if (magic4 === 'ID3') return { ok: true, kind: 'id3' }
  if (magic4 === 'fLaC') return { ok: true, kind: 'flac' }
  if (magic4 === 'OggS') return { ok: true, kind: 'ogg' }
  if (magic4 === 'RIFF') return { ok: true, kind: 'wav' }
  if (magic4 === 'ADIF' || magic4 === 'ADTS') return { ok: true, kind: 'aac' }
  if (head.slice(4, 8) === 'ftyp') return { ok: true, kind: 'mp4' }
  /* 无 ID3 的裸 MPEG 帧同步：0xFF 后接 0xE0 掩码为 0xE0 */
  if (head.charCodeAt(0) === 0xFF && (head.charCodeAt(1) & 0xE0) === 0xE0) {
    return { ok: true, kind: 'mpeg' }
  }
  const low = head.toLowerCase()
  if (low.charAt(0) === '<') return { ok: false, reason: '非音频文件头(HTML)' }
  const text = body.trim()
  if (text.charAt(0) === '{' || text.charAt(0) === '[') return { ok: false, reason: '非音频文件头(JSON)' }
  if (/^(error|refuse|fail|forbidden|not\s*found|unauthorized)/i.test(text)) {
    return { ok: false, reason: '非音频文件头(错误文本)' }
  }
  return { ok: true, kind: 'unknown' }
}

/* 跟随重定向直达真实音频，一次请求同时得到「真实首字节耗时」与「音频总长度」 */
async function measureStream(url, expectMs) {
  if (!isValidUrl(url)) return { ok: false, reason: '链接非法' }
  /* v3.5.0 第一道防线：URL 自带试听特征（/trial、_30.mp3、free_trial 等）直接拒绝，
   * 不发探测请求。它与后面的「总字节数 ÷ 最低码率」时长校验叠加，构成双重拦截。 */
  if (isTrialUrl(url)) return { ok: false, reason: 'URL含试听特征' }
  const origin = url
  let cur = url
  const t0 = Date.now()
  for (let hop = 0; hop <= MAX_REDIRECT; hop++) {
    const res = await rawRequest(cur, {
      headers: {
        'User-Agent': UA,
        Referer: 'https://music.163.com/',
        /* v3.6.0：由 bytes=0-1 扩到 bytes=0-63，多取的几十字节用于音频头魔数校验；
         * 忽略 Range 的服务器本来就会整包返回，请求范围变大不会额外增加流量风险 */
        Range: 'bytes=0-' + (MAGIC_BYTES - 1),
        Accept: '*/*',
      },
      timeout: PROBE_TIMEOUT,
    })
    if (res.error) return { ok: false, reason: '请求失败:' + res.error }
    const code = res.statusCode || 0
    if (isRedirectStatus(code)) {
      const loc = headerOf(res.headers, 'location')
      if (!loc) return { ok: false, reason: '重定向缺少Location' }
      cur = absolutize(cur, loc)
      continue
    }
    if (code !== 200 && code !== 206) return { ok: false, reason: 'HTTP ' + code }
    const ct = headerOf(res.headers, 'content-type').toLowerCase()
    if (ct.indexOf('json') > -1 || ct.indexOf('html') > -1 || ct.indexOf('text/') > -1) {
      return { ok: false, reason: '非音频响应:' + ct }
    }
    /* v3.6.0：Content-Type 说谎时靠首字节兜底 */
    const sniff = sniffAudioHead(res.body)
    if (!sniff.ok) return { ok: false, reason: sniff.reason }

    const total = totalBytesOf(res.headers)
    const dur = checkDuration(total, expectMs)
    if (!dur.ok) return { ok: false, reason: dur.reason, total: total }
    if (total > 0) {
      lengthStore.set(cur, { total: total })
      if (origin !== cur) lengthStore.set(origin, { total: total })
    }
    return { ok: true, ttfb: Date.now() - t0, total: total, finalUrl: cur }
  }
  return { ok: false, reason: '重定向次数过多' }
}

async function probePlayable(url, expectMs) {
  const r = await measureStream(url, expectMs)
  if (!r.ok) log('probe reject', r.reason, String(url).slice(0, 60))
  return !!r.ok
}

/* ============ 网易云链路 ============ */
function wyHaitang(id, quality) {
  return 'https://music.haitangw.cc/wy/wy.php?type=mp3&id=' + encodeURIComponent(id) +
    '&level=' + (PHP_LEVEL[quality] || 'exhigh')
}

function wyHaitangNet(id, quality) {
  return 'https://musicapi.haitangw.net/wy/wy.php?type=mp3&id=' + encodeURIComponent(id) +
    '&level=' + (PHP_LEVEL[quality] || 'exhigh')
}

function wyBileizhen(id, quality) {
  return 'https://api.bileizhen.top/api/netease?id=' + encodeURIComponent(id) +
    '&level=' + (PHP_LEVEL[quality] || 'exhigh')
}

function wyMeting(id, quality) {
  return 'https://metingapi.nanorocky.top/?server=netease&type=url&br=' +
    (METING_BR[quality] || '320') + '&id=' + encodeURIComponent(id)
}

function wyInjahow(id, quality) {
  return 'https://api.injahow.cn/meting/?type=url&id=' + encodeURIComponent(id) + '&source=netease'
}

function wyOuter(id) {
  return 'https://music.163.com/song/media/outer/url?id=' + encodeURIComponent(id)
}

/* ============ 酷我链路 ============ */
function kwSign(id, quality) {
  const rid = String(id).indexOf('MUSIC_') === 0 ? String(id).slice(6) : String(id)
  return 'https://nmobi.kuwo.cn/mobi.s?f=web&user=0&source=kwplayerhd_ar_4.3.0.8_tianbao_T1A_qirui.apk' +
    '&type=convert_url_with_sign&rid=' + encodeURIComponent(rid) +
    '&br=' + (KW_BR[quality] || '320kmp3')
}

function kwNianxin(id, quality) {
  return 'https://music.nxinxz.com/kw.php?id=' + encodeURIComponent(id) +
    '&level=' + (PHP_LEVEL[quality] || 'exhigh') + '&type=mp3'
}

function kwHaitang(id, quality) {
  return 'https://musicapi.haitangw.net/music/kw.php?type=mp3&id=' + encodeURIComponent(id) +
    '&level=' + (PHP_LEVEL[quality] || 'exhigh')
}

/* ============ QQ 链路 ============ */
function txVkeysGet(mid, q) {
  return 'https://api.vkeys.cn/v2/music/tencent/geturl?mid=' + encodeURIComponent(mid) + '&quality=' + (q || 8)
}

function txVkeysLink(mid) {
  return 'https://api.vkeys.cn/music/tencent/song/link?mid=' + encodeURIComponent(mid) + '&quality=8'
}

function txXunhuisi(mid) {
  return 'https://api.xunhuisi.store/API/QQMusic/Song.php?mid=' + encodeURIComponent(mid) + '&format=json'
}

/* 解析型链路：请求后从 JSON 中抽取直链 */
async function resolveJsonUrl(url, headers, tag) {
  const body = await httpGet(url, null, headers)
  const link = extractUrlFromBody(body)
  if (!link) throw new Error((tag || 'json') + ':无直链')
  return link
}

/* ==================================================================
 * v3.6.0 新增补充后端（全部为明文 ID 契约 + 无密钥 + 无 IP 直连）
 * ------------------------------------------------------------------
 * 接入取舍原则（对同批 27 个第三方音源静态审计后的结论）：
 *   1) 只接「平台 ID → 直链」契约清晰的接口：wy 用 songId、tx 用 songmid、
 *      kw 用 rid、kg 用 hash、mg 用 copyrightId。不接受「歌名搜索再取流」的
 *      接口，因为它们的返回不带可信 ID，只能靠歌名撞，一旦搜错就是把别的歌
 *      交给播放器，与「严格打分防错版」原则冲突。
 *   2) 凡需要硬编码密钥、签名盐、设备指纹、验证码识别令牌或请求头密钥的路由一律不接入，
 *      也不把这类凭据的任何原值复制到本文件（本文件内不含任何密钥常量）。
 *   3) 混淆或服务端下发的脚本零引用（fish_music、墨澜、六源合、独家音源v9、
 *      玉宁熙、aya、小Q、念心、三音源融合V9.9.9）：它们的真实取流地址在运行时
 *      才解出，静态审计无法确认其行为与凭据来源。
 *   4) IP 直连一律不接入：无域名意味着无法做来源判别与健康度归因，证书链也不受控。
 *   5) 需要注册网关、令牌或付费授权码的路由不接入：这类线路有历史 429/502
 *      与调用上限，且档位参数语义不明，接进来只会把失败率带进主路径。
 *
 * 关于汽水 / 抖音 / 火山车机线路的决策（本期结论：不引入）：
 *   洛雪客户端对自定义源 source 有硬编码白名单（wy/tx/kw/kg/mg/local），
 *   qs 作为独立 source 会被客户端直接丢弃，因此不得把 qs 声明为新 source。
 *   把它们并入既有平台的前提是 songmid 语义可换算，而实际是：
 *     - 汽水 / 抖音的 luna 与分享页按 track_id（int64 形如 77xxxxxxxxxxxxxxxx）
 *       工作，与 wy 的 songId、tx 的 songmid 之间没有稳定映射，换算只能靠搜索，
 *       一旦搜错就是把别的歌塞给播放器。
 *     - 该线路对非客户端请求返回风控码（status_code 1000062），
 *       历史实测取流成功率接近 0，属于「必然失败」而非「偶发失败」。
 *     - 火山车机只有搜索端点能拿到 track_id，没有可用取流端点。
 *   结论：不引入任何汽水 / 抖音 / 火山车机后端，宁可少几条链路，
 *   也不把风控失败与错版风险带进已验证的核心路径。
 *
 * ================================================================== */

const GD_SOURCE = { wy: 'netease', tx: 'tencent', kw: 'kuwo', kg: 'kugou', mg: 'migu' }
const GD_BR = {
  '128k': '128',
  '192k': '192',
  '320k': '320',
  flac: '740',
  flac24bit: '999',
  hires: '999',
  atmos: '999',
  atmos_plus: '999',
  master: '999',
}

const METING_SERVER = { wy: 'netease', tx: 'tencent', kw: 'kuwo', kg: 'kugou', mg: 'migu' }

/* 平台 ID 归一：同一作品在各上游的 ID 形态不同，统一成平台原生 ID */
function plainIdOf(source, musicInfo) {
  if (source === 'kg') return kgHashOf(musicInfo)
  if (source === 'mg') {
    const list = mgIdList(musicInfo)
    return list && list.length ? String(list[0]) : ''
  }
  const raw = String(pickId(musicInfo) || '')
  /* 酷我 ID 在客户端里可能带 MUSIC_ 前缀，接口只认纯数字 rid */
  return source === 'kw' ? raw.replace(/^MUSIC_/, '') : raw
}

/* 按字段名优先取直链：用于「字段名即音质档位」的接口（song_play_url_*） */
function pickNamedUrl(obj, names, depth) {
  const d = depth || 0
  if (!obj || d > 5) return null
  if (typeof obj === 'string') return isValidUrl(obj) ? obj : null
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const r = pickNamedUrl(obj[i], names, d + 1)
      if (r) return r
    }
    return null
  }
  if (typeof obj === 'object') {
    for (let i = 0; i < names.length; i++) {
      const v = obj[names[i]]
      if (typeof v === 'string' && isValidUrl(v)) return v
    }
    const keys = Object.keys(obj)
    for (let i = 0; i < keys.length; i++) {
      const r = pickNamedUrl(obj[keys[i]], names, d + 1)
      if (r) return r
    }
  }
  return null
}

/* GD Studio 多平台解析：types=url&source=&id=&br=，明文返回 { url }。
 * 覆盖五平台，是无密钥的纯 ID 契约，按最低信任档接入。 */
function gdStudioUrl(source, id, quality) {
  const src = GD_SOURCE[source]
  if (!src || !id) return ''
  return 'https://music-api.gdstudio.xyz/api.php' + qs({
    types: 'url',
    source: src,
    id: String(id),
    br: GD_BR[quality] || '320',
  })
}

/* Meting 系通用解析：server=&type=url&id=&br=，同为无密钥 ID 契约 */
function qijieyaUrl(source, id, quality) {
  const server = METING_SERVER[source]
  if (!server || !id) return ''
  return 'https://api.qijieya.cn/meting/' + qs({
    server: server,
    type: 'url',
    id: String(id),
    br: METING_BR[quality] || '320',
  })
}

/* 网易云 JSON 解析（ids + level 明文契约） */
function bugpkWyUrl(id, quality) {
  if (!id) return ''
  return 'https://api.bugpk.com/api/163_music' + qs({
    type: 'json',
    ids: String(id),
    level: PHP_LEVEL[quality] || 'exhigh',
  })
}

/* QQ songmid 解析：返回体按音质档位给出多个 song_play_url_* 字段 */
function tangFields(quality) {
  if (quality === 'master' || quality === 'atmos' || quality === 'atmos_plus') {
    return ['song_play_url_pq', 'song_play_url_sq', 'song_play_url_hq']
  }
  if (quality === 'flac' || quality === 'flac24bit' || quality === 'hires') {
    return ['song_play_url_sq', 'song_play_url_pq', 'song_play_url_hq']
  }
  if (quality === '320k' || quality === '192k') {
    return ['song_play_url_hq', 'song_play_url_sq']
  }
  return ['song_play_url_standard', 'song_play_url_hq', 'song_play_url']
}

async function tangTxUrl(mid, quality) {
  if (!mid) throw new Error('tang:缺少songmid')
  const url = 'https://tang.api.s01s.cn/music_open_api.php' + qs({ mid: String(mid) })
  const body = await httpGet(url, null, { Referer: 'https://tang.api.s01s.cn/' })
  const link = pickNamedUrl(body, tangFields(quality), 0) || extractUrlFromBody(body)
  if (!link) throw new Error('tang:无直链')
  return link
}

/* QQ songmid 解析：该接口只接受表单编码的 id + type=qq，JSON 体会被当成空参 */
async function lzmhhhTxUrl(mid) {
  if (!mid) throw new Error('lzmhhh:缺少songmid')
  const body = await httpPostForm(
    'https://music.lzmhhh.com/api/music/url',
    { id: String(mid), type: 'qq' },
    { Referer: 'https://music.lzmhhh.com/' }
  )
  const link = extractUrlFromBody(body)
  if (!link) throw new Error('lzmhhh:无直链')
  return link
}

/* 酷狗 hash 直取：PHP 网关按 hash + level 返回直链文本或 JSON */
function kgNianxinUrl(hash, quality) {
  if (!hash) return ''
  return 'https://music.nxinxz.com/kgqq/kg.php' + qs({
    id: String(hash),
    level: PHP_LEVEL[quality] || 'exhigh',
    type: 'mp3',
  })
}

function kgHaitangSoulUrl(hash, quality) {
  if (!hash) return ''
  return 'https://music.haitangw.cc/kgqq1/kg.php' + qs({
    type: 'mp3',
    id: String(hash),
    level: PHP_LEVEL[quality] || 'exhigh',
  })
}

/* ============ 链路池 ============ */
function buildChains(source, quality) {
  if (source === 'wy') {
    /* 各链超时按实测响应时间放宽：竞速是「谁先给出完整音轨用谁」，
     * 首字节快的链若只有试听片段会被淘汰，因此慢链必须留够时间接手。 */
    return [
      { id: 'bileizhen-wy', trust: true, timeout: 13000, run: async (mi) => wyBileizhen(pickId(mi), quality) },
      { id: 'injahow-wy', trust: true, timeout: 8000, run: async (mi) => wyInjahow(pickId(mi), quality) },
      { id: 'meting-wy', trust: true, timeout: 8000, run: async (mi) => wyMeting(pickId(mi), quality) },
      { id: 'haitangnet-wy', trust: true, timeout: 12000, run: async (mi) => wyHaitangNet(pickId(mi), quality) },
      { id: 'haitang-wy', trust: true, timeout: 15000, run: async (mi) => wyHaitang(pickId(mi), quality) },
    ].concat(extraChains('wy', quality))
  }
  if (source === 'kw') {
    return [
      {
        id: 'kuwo-sign',
        trust: true,
        run: async (mi) => {
          const url = kwSign(pickId(mi), quality)
          return resolveJsonUrl(url, { 'User-Agent': UA_MOBILE, Referer: 'https://www.kuwo.cn/' }, 'kuwo-sign')
        },
      },
      { id: 'nianxin-kw', trust: true, run: async (mi) => kwNianxin(pickId(mi), quality) },
      { id: 'haitang-kw', trust: true, run: async (mi) => kwHaitang(pickId(mi), quality) },
    ].concat(extraChains('kw', quality))
  }
  if (source === 'tx') {
    return [
      {
        id: 'vkeys-geturl',
        trust: true,
        timeout: 3600,
        run: async (mi) => {
          const mid = pickId(mi)
          const levels = [8, 6, 4]
          let last = null
          for (let i = 0; i < levels.length; i++) {
            try {
              const u = await resolveJsonUrl(txVkeysGet(mid, levels[i]), { Referer: 'https://vkeys.cn/' }, 'vkeys')
              if (u) return u
            } catch (e) {
              last = e
              log('vkeys q' + levels[i] + ' fail', (e && e.message) || e)
            }
          }
          throw last || new Error('vkeys 无可用音质')
        },
      },
      {
        id: 'xunhuisi-tx',
        trust: true,
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(txXunhuisi(pickId(mi)), { Referer: 'https://api.xunhuisi.store/' }, 'xunhuisi'),
      },
      {
        id: 'vkeys-link',
        trust: true,
        timeout: 3600,
        run: async (mi) => resolveJsonUrl(txVkeysLink(pickId(mi)), { Referer: 'https://vkeys.cn/' }, 'vkeys-link'),
      },
    ].concat(extraChains('tx', quality))
  }
  /* kg / mg 在 v3.4.0 里完全依赖跨平台回退，v3.5.0 起改由专用链路承担 */
  return extraChains(source, quality)
}

/* ============ 跨平台同名回退（kg / mg 及 tx 兜底） ============ */
async function crossPlatformUrl(source, musicInfo, quality) {
  const name = pickName(musicInfo)
  const singer = pickSinger(musicInfo)
  if (!name) throw new Error('缺少歌名，无法跨平台匹配')

  const duration = pickDuration(musicInfo)
  const target = { name: name, singer: singer, duration: duration }
  const mapKey = 'map|' + source + '|' + normText(name) + '|' + normText(singer)

  const cached = mapStore.get(mapKey)
  if (cached) {
    try {
      /* 缓存里带的是上次命中的平台，必须按平台分流，否则会用错平台的 ID 取流 */
      const url = cached.source === 'kw'
        ? await fetchKwUrl(cached.id, quality, duration)
        : await fetchWyUrl(cached.id, quality, duration)
      if (url) return url
    } catch (e) {
      log('cached cross map failed', (e && e.message) || e)
    }
  }

  const keyword = (name + ' ' + singer).trim()

  // 并行搜索两个来源，谁匹配分高用谁
  const [wyList, kwList] = await Promise.all([
    searchNetease(keyword, 15).catch(() => []),
    searchKuwo(keyword, 15).catch(() => []),
  ])

  const wyBest = bestMatch(target, wyList)
  const kwBest = bestMatch(target, kwList)

  let orders = []
  if (wyBest) orders.push({ kind: 'wy', hit: wyBest })
  if (kwBest) orders.push({ kind: 'kw', hit: kwBest })
  /* 二轮宽松匹配：严阈值下没候选时，只要求歌名归一后完全一致再试一次。
   * 长度校验会兜底，最差是回退失败，不会把试听片段交给播放器；
   * 但能救回「时长字段缺失/不一致导致打分偏低」的正常歌曲，避免直接报加载出错。 */
  if (!orders.length) {
    const loose = []
    const pools = [['wy', wyList], ['kw', kwList]]
    for (let pi = 0; pi < pools.length; pi++) {
      const kind = pools[pi][0]
      const list = pools[pi][1] || []
      const wantName = normText(name)
      for (let i = 0; i < list.length; i++) {
        if (normText(list[i].name) !== wantName) continue
        const sc = matchScore(target, list[i])
        if (!sc || sc < LOOSE_THRESHOLD) continue
        loose.push({ kind: kind, hit: { item: list[i], score: sc } })
      }
    }
    loose.sort((a, b) => b.hit.score - a.hit.score)
    if (loose.length) {
      orders = loose.slice(0, 2)
      log('cross loose match', source, orders.map((o) => o.kind + ':' + o.hit.item.id + '@' + o.hit.score.toFixed(2)).join(','))
    }
  }

  /* 同平台候选降权：走到跨平台回退说明本平台链路已经给不出完整音轨，
   * 优先换平台取完整版本，避免在同一平台再撞一次试听链 */
  orders.sort((a, b) => {
    const sa = a.hit.score - (a.kind === source ? 0.5 : 0)
    const sb = b.hit.score - (b.kind === source ? 0.5 : 0)
    return sb - sa
  })

  if (!orders.length) {
    throw new Error('跨平台未找到可信匹配（阈值 ' + MATCH_THRESHOLD + '）')
  }

  const errs = []
  for (let i = 0; i < orders.length; i++) {
    const o = orders[i]
    try {
      let url = null
      if (o.kind === 'wy') {
        url = await fetchWyUrl(o.hit.item.id, quality, duration)
      } else {
        url = await fetchKwUrl(o.hit.item.id, quality, duration)
      }
      if (url) {
        mapStore.set(mapKey, { source: o.kind, id: o.hit.item.id, score: o.hit.score })
        log('cross hit', source, '->', o.kind, o.hit.item.id, o.hit.score)
        return url
      }
    } catch (e) {
      errs.push(o.kind + ':' + ((e && e.message) || e))
    }
  }
  throw new Error('跨平台回退失败 → ' + errs.slice(0, 3).join(' | '))
}

async function fetchWyUrl(id, quality, expectMs) {
  return wyFastUrl({ id: id, duration: expectMs || 0 }, quality)
}

async function fetchKwUrl(id, quality, expectMs) {
  const chains = buildChains('kw', quality)
  const res = await raceGroup('kw', chains.slice(0, RACE_COUNT), { id: id, duration: expectMs || 0 }, quality)
  return res && res.url ? res.url : null
}


/* ============ 首字节测速与智能选路（wy 专用） ============ */
const SPEED_TTL_MS = 30 * 60 * 1000
const speedStore = makeStore(200, SPEED_TTL_MS)

function speedKey(source, chainId, quality) {
  return source + '::' + chainId + '::' + (quality || '')
}

/* 兼容旧调用：只关心首字节耗时的场景 */
async function measureTtfb(url, expectMs) {
  const r = await measureStream(url, expectMs)
  return r.ok ? r.ttfb : -1
}

/* v3.6.0：链路综合打分。
 * 竞速判据从「谁先返回」升级为「谁在采集窗口内得分最高」，五个维度加权：
 *   1) 链路池位置（越靠前 = 长期验证过越可信）  2) trust 标记
 *   3) 真实首字节耗时（越快越高）              4) 探测到的音频总字节数（越大越可能是完整音轨）
 *   5) 链路健康评分 rating（连续失败自动掉分）
 * 得分只用于候选之间的相对比较，绝对值无外部含义。 */
function scoreCandidate(source, chains, chain, hit) {
  const idx = chains.indexOf(chain)
  let s = Math.max(0, 20 - idx) * 2
  if (chain.trust) s += 6
  const ttfb = Number(hit.ttfb) || 0
  if (ttfb > 0) s += Math.max(0, 6 - ttfb / 500)
  const total = Number(hit.total) || 0
  if (total > 0) s += Math.min(6, (total / (3 * 1024 * 1024)) * 6)
  const h = healthMap.get(source + '::' + chain.id)
  if (h && h.rating) s += h.rating * 2
  return s
}

/* v3.6.0：统一竞速内核。
 * 并发跑一组链路，窗口内收集全部候选，按 scoreCandidate 择优返回。
 * 「成功」的定义与 v3.5.0 一致且不可放宽——必须拿到通过全部校验的真实音频：
 * URL 合法、无试听特征、HTTP 200/206、Content-Type 非 JSON/HTML、音频头魔数正常、长度够整首歌。
 * 与 v3.5.0 的差别只有一处：不再「首个成功即返回」，而是在 RACE_GATHER_MS 窗口内比较后择优。 */
function raceScored(source, chains, musicInfo, quality, recordSpeed) {
  return new Promise((resolve, reject) => {
    if (!chains.length) return reject(new Error('无可执行链路'))
    const expectMs = pickDurationMs(musicInfo)
    let settled = false
    let pending = chains.length
    let gatherTimer = null
    const errors = []
    const hits = []

    const finish = () => {
      if (settled) return
      settled = true
      if (gatherTimer) {
        clearTimeout(gatherTimer)
        gatherTimer = null
      }
      if (!hits.length) {
        reject(new Error(errors.join(' | ') || '竞速无可用链路'))
        return
      }
      hits.sort((a, b) => b.score - a.score)
      const top = hits[0]
      if (recordSpeed) speedStore.set(speedKey(source, top.chain, quality), { v: top.ttfb })
      log('race pick', source, top.chain, 'score=' + top.score.toFixed(1),
        'ttfb=' + top.ttfb + 'ms', 'bytes=' + top.total, 'cand=' + hits.length)
      resolve({
        url: top.url,
        chain: top.chain,
        ttfb: top.ttfb,
        total: top.total,
        score: top.score,
        candidates: hits.length,
      })
    }

    chains.forEach((chain) => {
      const step = async () => {
        const url = await chain.run(musicInfo, quality)
        if (!isValidUrl(url)) throw new Error('链接非法')
        if (isTrialUrl(url)) throw new Error('URL含试听特征')
        const probe = await measureStream(url, expectMs)
        if (!probe.ok) throw new Error(probe.reason || '探测失败')
        return { url: url, ttfb: probe.ttfb || 0, total: probe.total || 0 }
      }
      let p
      try { p = step() } catch (e) { p = Promise.reject(e) }
      withTimeout(p, chain.timeout || PROBE_TIMEOUT * 2 + 800, chain.id)
        .then((hit) => {
          if (settled) return
          markHealth(source, chain.id, true)
          hits.push({
            url: hit.url,
            chain: chain.id,
            ttfb: hit.ttfb,
            total: hit.total,
            score: scoreCandidate(source, chains, chain, hit),
          })
          pending -= 1
          if (pending <= 0) {
            finish()
            return
          }
          /* 采集窗口：给优先级更高、只慢一点的链路一个反超机会；窗口很短，主观延迟不可感知 */
          if (!gatherTimer) gatherTimer = setTimeout(finish, RACE_GATHER_MS)
        })
        .catch((e) => {
          if (settled) return
          const msg = (e && e.message) || String(e)
          markHealth(source, chain.id, false)
          errors.push(chain.id + ':' + msg)
          /* 试听片段属于「该链对该歌不可用」，单独标记便于排查同类问题 */
          if (msg.indexOf('试听') > -1) log('audition rejected', chain.id, msg)
          pending -= 1
          if (pending <= 0) finish()
        })
    })
  })
}

/* 兼容旧调用：网易云快选走这里，额外把首字节耗时记入速度库 */
function raceByTtfb(source, chains, musicInfo, quality) {
  return raceScored(source, chains, musicInfo, quality, true)
}

async function wyFastUrl(musicInfo, quality) {
  const all = buildChains('wy', quality)
  const alive = all.filter((c) => !isCooling('wy', c.id))
  const cooling = all.filter((c) => isCooling('wy', c.id))
  const ordered = alive.concat(cooling)

  // 1) 全链路并发竞速：以“真的读到音频首字节”作为成功判据
  //    不再把测速记录当成可用凭据——上游 PHP 接口对无版权歌曲会返回 502/JSON，
  //    直接透传就会让播放器报“音频加载出错”。
  if (ordered.length) {
    try {
      const hit = await raceByTtfb('wy', ordered, musicInfo, quality)
      return hit.url
    } catch (e) {
      log('wy race failed', (e && e.message) || e)
    }
  }

  // 2) 官方外链不作为兜底：无版权歌曲它返回的是 404 页面（200+text/html），
  //    透传给播放器就会表现为“音频加载出错”。宁可在这里失败，交给跨平台同名回退。
  throw new Error('网易云无可播放链路')
}


/* ============ 并发竞速引擎 ============ */
function withTimeout(promise, ms, tag) {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('超时:' + (tag || '')))
    }, ms)
    Promise.resolve(promise).then((v) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(v)
    }).catch((e) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(e)
    })
  })
}

/* v3.6.0：统一走 raceScored（窗口打分择优），返回值结构保持 { url, chain } 兼容原有调用方 */
function raceGroup(source, chains, musicInfo, quality) {
  return raceScored(source, chains, musicInfo, quality, false)
}

async function runChains(source, chains, musicInfo, quality) {
  const alive = chains.filter((c) => !isCooling(source, c.id))
  const cooling = chains.filter((c) => isCooling(source, c.id))
  /* v3.6.0：同档链路内部按健康评分降序、稳定排序（评分相同则保持链路池原始优先级）。
   * 「连续失败但还没触发整体冷却」的链路因此会被挤出第一波，
   * 不必等到 COOLDOWN_HIT 次失败才降级，第一波就能少踩坑。 */
  const ratingOf = (c) => {
    const h = healthMap.get(source + '::' + c.id)
    return h && h.rating ? h.rating : 1
  }
  const ranked = alive
    .map((c, i) => ({ c: c, i: i, r: ratingOf(c) }))
    .sort((a, b) => (b.r - a.r) || (a.i - b.i))
    .map((x) => x.c)
  const ordered = ranked.concat(cooling)
  if (!ordered.length) throw new Error('无可用链路')

  const first = ordered.slice(0, Math.max(RACE_WAVE, 2))
  try {
    return await raceGroup(source, first, musicInfo, quality)
  } catch (e) {
    log('wave1 failed', source, (e && e.message) || e)
  }
  const rest = ordered.slice(first.length)
  if (rest.length) {
    return await raceGroup(source, rest, musicInfo, quality)
  }
  throw new Error('全部链路不可用')
}

/* ============ 音质降级 ============ */
function degradeQuality(source, quality) {
  const order = QUALITY_ORDER[source] || ['320k', '128k']
  let q = quality || '320k'
  if (order.indexOf(q) === -1) {
    // 未知音质：按给定值先试，再回落到 320k / 128k
    const list = [q]
    if (list.indexOf('320k') === -1 && order.indexOf('320k') > -1) list.push('320k')
    if (order.indexOf('128k') > -1) list.push('128k')
    return list.slice(0, 3)
  }
  const idx = order.indexOf(q)
  const list = []
  for (let i = idx; i < order.length && list.length < 3; i++) list.push(order[i])
  if (list.indexOf('320k') === -1 && order.indexOf('320k') > -1) list.push('320k')
  return list
}

/* ============ 主流程 ============ */
function cacheIdOf(musicInfo) {
  const id = pickId(musicInfo)
  if (id) return id
  return 'x:' + normText(pickName(musicInfo)) + '|' + normText(pickSinger(musicInfo))
}

async function getMusicUrl(source, musicInfo, quality) {
  const cid = cacheIdOf(musicInfo)
  if (!cid || cid === 'x:|') throw new Error('缺少歌曲信息')

  const q0 = quality || '320k'
  const cacheKey = source + '|' + cid + '|' + q0
  const expectMs = pickDurationMs(musicInfo)
  const cachedEntry = urlStore.getRaw(cacheKey)
  if (cachedEntry) {
    const known = lengthStore.get(cachedEntry.v)
    const knownTotal = known && known.total > 0 ? known.total : 0
    const fresh = Date.now() - cachedEntry.t < CACHE_VERIFY_MS
    if (knownTotal && !checkDuration(knownTotal, expectMs).ok) {
      /* 缓存的直链已被证明只有片段长度（多为上一版本遗留的试听链），立即丢弃重新取流 */
      log('cache audition, refetch', source, cid, q0)
      urlStore.del(cacheKey)
    } else if (knownTotal && fresh) {
      log('cache hit', source, cid, q0)
      return cachedEntry.v
    } else if (await probePlayable(cachedEntry.v, expectMs)) {
      // 复用较久的链接验一次；未知长度的旧缓存也在此完成「是否完整音轨」判定
      log('cache verified', source, cid, q0)
      urlStore.set(cacheKey, cachedEntry.v)
      return cachedEntry.v
    } else {
      log('cache stale, refetch', source, cid, q0)
      urlStore.del(cacheKey)
    }
  }

  let qualitys = degradeQuality(source, q0)
  // 网易云“取不到”多为版权受限，与音质无关；多档重试只会让播放器先超时报错
  if (source === 'wy') qualitys = qualitys.slice(0, 1)
  let lastErr = null

  for (let i = 0; i < qualitys.length; i++) {
    const q = qualitys[i]
    try {
      const chains = buildChains(source, q)
      let url = null
      if (source === 'wy') {
        url = await wyFastUrl(musicInfo, q)
      } else if (chains.length) {
        const res = await runChains(source, chains, musicInfo, q)
        url = res.url
      } else {
        url = await crossPlatformUrl(source, musicInfo, q)
      }
      if (!isValidUrl(url)) throw new Error('链接非法')
      urlStore.set(source + '|' + cid + '|' + q0, url)
      if (q !== q0) log('quality degraded', q0, '->', q)
      return url
    } catch (e) {
      lastErr = e
      log('quality stage failed', source, q, (e && e.message) || e)
    }
  }

  // 原生链路全灭时，退回跨平台同名匹配（含网易云：版权受限歌用同名可播版本兜底）
  if (true) {
    try {
      const url = await crossPlatformUrl(source, musicInfo, '320k')
      if (isValidUrl(url)) {
        urlStore.set(source + '|' + cid + '|' + q0, url)
        return url
      }
    } catch (e) {
      lastErr = e
    }
  }

  throw new Error('获取播放链接失败：' + ((lastErr && lastErr.message) || '未知错误'))
}

/* ============ 搜索扩展（网易云） ============ */
/* 搜索结果相关性排序与噪音过滤 */
function rankByKeyword(keyword, list) {
  const toks = String(keyword || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!toks.length || !list.length) return list
  const whole = toks.join(' ')
  const scored = list.map((item, idx) => {
    const name = String(item.name || '').toLowerCase()
    const singer = String(item.singer || '').toLowerCase()
    const full = name + ' ' + singer
    let hit = 0
    toks.forEach((t) => { if (full.indexOf(t) > -1) hit += 1 })
    let score = hit / toks.length
    if (name === whole) score += 0.5
    else if (name.indexOf(whole) > -1) score += 0.25
    let tags = []
    try { tags = versionTags(full) || [] } catch (e) { tags = [] }
    if (tags.length) score -= 0.18 * Math.min(tags.length, 2)
    return { item: item, idx: idx, score: score }
  })
  const kept = scored.filter((x) => x.score >= 0.34)
  const use = kept.length ? kept : scored.slice()
  use.sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
  return use.map((x) => x.item)
}

async function handleSearch(source, info) {
  const payload = info || {}
  const keyword = payload.keyword || payload.keywords || payload.s || payload.text || ''
  const limit = Math.min(Math.max(Number(payload.limit) || 20, 1), 50)
  const page = Math.max(Number(payload.page) || 1, 1)
  if (!keyword) throw new Error('缺少搜索关键词')

  let list = []
  if (source === 'wy' || !source) {
    list = await searchNetease(keyword, limit)
  } else if (source === 'kw') {
    list = await searchKuwo(keyword, limit)
  } else if (source === 'tx') {
    list = await searchTencent(keyword, limit)
  } else if (source === 'kg') {
    list = await searchKugou(keyword, limit).catch(() => [])
  } else if (source === 'mg') {
    list = await searchMigu(keyword, limit).catch(() => [])
  } else {
    list = await searchNetease(keyword, limit)
  }
  /* 酷狗 / 咪咕搜索接口异常时退回网易云同名结果，保证搜索框不出现空列表 */
  if ((!list || !list.length) && (source === 'kg' || source === 'mg')) {
    list = await searchNetease(keyword, limit).catch(() => [])
  }
  list = rankByKeyword(keyword, list || [])

  return {
    code: 0,
    source: source || 'wy',
    data: {
      list: list,
      total: list.length,
      page: page,
      limit: limit,
      source: source || 'wy',
      isEnd: list.length < limit,
    },
  }
}


/* ============================================================
 * v3.5.0 能力扩展区（全部为公开、可审计实现）
 *   1) 纯 JS MD5 / Base64 / GUID 等签名辅助
 *   2) URL 特征试听片段拦截（与时长校验叠加成双重防线）
 *   3) 酷狗(kg)专用链路：v5 签名 / 官方 getdata / 通用 resolve
 *   4) 咪咕(mg)专用链路：listen-url v2.4 / v2.2 / getPlayInfo
 *   5) 网易云 / 酷我 / QQ 后端域名池扩容
 *   6) 五平台搜索扩展（kg / mg 专用搜索）
 *   7) 歌词(lyric) 与封面(pic) 接口
 * 说明：未引入任何混淆/加密音源包（玉宁熙、墨澜、洛雪独家V9）的代码或域名，
 *       也未内置任何私有 API Key，全部后端均可无配置直连。
 * ============================================================ */

/* ---------------- 签名辅助 ---------------- */
const randomGuid = () => {
  const hex = '0123456789abcdef'
  let guid = ''
  for (let i = 0; i < 32; i++) guid += hex[Math.floor(Math.random() * 16)]
  return guid
}

const sortedParams = (obj, sep) => {
  const keys = Object.keys(obj).sort()
  return keys.map((k, i) => k + '=' + obj[k] + (i !== keys.length - 1 ? sep : '')).join('')
}

const objToForm = (obj) => Object.keys(obj || {})
  .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]))
  .join('&')

const MD5_K = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]

/* 纯 JS MD5：酷狗 v5 签名需要，运行环境不一定有 crypto 模块 */
function md5(input) {
  const raw = typeof unescape === 'function'
    ? unescape(encodeURIComponent(String(input)))
    : String(input)
  const bytes = []
  for (let i = 0; i < raw.length; i++) bytes.push(raw.charCodeAt(i) & 0xff)
  const bitLen = bytes.length * 8
  bytes.push(0x80)
  while (bytes.length % 64 !== 56) bytes.push(0)
  const lo = bitLen >>> 0
  const hi = Math.floor(bitLen / 4294967296)
  for (let i = 0; i < 4; i++) bytes.push((lo >>> (8 * i)) & 0xff)
  for (let i = 0; i < 4; i++) bytes.push((hi >>> (8 * i)) & 0xff)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  for (let off = 0; off < bytes.length; off += 64) {
    const m = []
    for (let i = 0; i < 16; i++) {
      m.push(bytes[off + i * 4] | (bytes[off + i * 4 + 1] << 8) |
        (bytes[off + i * 4 + 2] << 16) | (bytes[off + i * 4 + 3] << 24))
    }
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i++) {
      let f
      let g
      if (i < 16) { f = (b & c) | (~b & d); g = i } else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16 } else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16 } else { f = c ^ (b | ~d); g = (7 * i) % 16 }
      f = (f + a + MD5_K[i] + m[g]) | 0
      a = d
      d = c
      c = b
      const sh = MD5_S[i]
      b = (b + ((f << sh) | (f >>> (32 - sh)))) | 0
    }
    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }
  const toHex = (n) => {
    let s = ''
    for (let i = 0; i < 4; i++) {
      const bt = (n >>> (8 * i)) & 0xff
      s += (bt < 16 ? '0' : '') + bt.toString(16)
    }
    return s
  }
  return toHex(a0) + toHex(b0) + toHex(c0) + toHex(d0)
}

/* 纯 JS Base64 解码：QQ / 酷狗歌词接口返回 base64 文本 */
function b64decode(input) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const s = String(input || '').replace(/[\s\r\n]+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const out = []
  let buf = 0
  let bits = 0
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i)
    if (ch === '=') break
    const idx = chars.indexOf(ch)
    if (idx < 0) continue
    buf = (buf << 6) | idx
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push(String.fromCharCode((buf >>> bits) & 0xff))
    }
  }
  const bin = out.join('')
  try {
    return decodeURIComponent(escape(bin))
  } catch (e) {
    return bin
  }
}

const htmlDecode = (s) => String(s == null ? '' : s)
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')

/* 从任意 JSON 结构里按字段名找到第一个可用链接（各聚合接口返回层级不统一） */
function deepFindUrl(node, keys, depth) {
  const maxDepth = depth == null ? 6 : depth
  if (node == null || maxDepth < 0) return ''
  if (typeof node === 'string') {
    return isValidUrl(node) ? node : ''
  }
  if (typeof node !== 'object') return ''
  const want = keys || ['url', 'playUrl', 'play_url', 'src', 'link']
  if (!Array.isArray(node)) {
    for (let i = 0; i < want.length; i++) {
      const v = node[want[i]]
      if (typeof v === 'string' && isValidUrl(v)) return v
    }
  }
  const names = Object.keys(node)
  for (let i = 0; i < names.length; i++) {
    const v = node[names[i]]
    if (v && typeof v === 'object') {
      const hit = deepFindUrl(v, want, maxDepth - 1)
      if (hit) return hit
    }
  }
  return ''
}

/* ---------------- URL 特征试听拦截（第一道防线） ---------------- */
/* 时长校验是「算术判据」，只能识别长度明显不足的片段；
 * 上游还存在「30 秒片段伪装成完整音轨」的情况，因此在发起探测前先按 URL 特征拦一道。
 * 特征只取公认的试听命名习惯，避免误杀正常直链。 */
const TRIAL_URL_PATTERNS = [
  /\/trial\//i,
  /\/audition\//i,
  /\/preview\//i,
  /free[-_.]?trial/i,
  /[_\-.]30s?\.(mp3|flac|m4a|aac|wav)/i,
  /[_\-.]60s?\.(mp3|flac|m4a|aac|wav)/i,
  /\/30s\//i,
  /\/60s\//i,
  /trial[-_]?(url|link|stream)/i,
  /%e8%af%95%e5%90%ac/i,
  /* v3.6.0 追加：候选源里出现的几种片段命名习惯。
   * 只收「路径级 / 显式开关级」的特征，不接受裸 30、60 之类的通用数字，
   * 否则会把 320k 之类的正常标记误判成试听。 */
  /\/clip\//i,
  /\/sample\//i,
  /\/partial\//i,
  /[?&](trial|audition|preview)=(1|true|yes)\b/i,
  /\/试听\//,
]

function isTrialUrl(url) {
  const s = String(url || '')
  if (!s) return true
  const lower = s.toLowerCase()
  if (lower.indexOf('cdn-img.gitcode.com') > -1) return true
  for (let i = 0; i < TRIAL_URL_PATTERNS.length; i++) {
    if (TRIAL_URL_PATTERNS[i].test(s)) return true
  }
  return false
}

/* ---------------- 通用 resolve 网关（海棠 musicserver） ---------------- */
const HAITANG_RESOLVE = 'https://musicserver.haitangw.cc/v1/music/resolve-url'
const HAITANG_LEVEL = {
  '128k': 'standard',
  '192k': 'exhigh',
  '320k': 'exhigh',
  flac: 'lossless',
  flac24bit: 'hires',
  hires: 'hires',
  atmos: 'atmos',
  'atmos_plus': 'atmos',
  master: 'clear',
}

async function haitangResolve(source, rid, quality) {
  const body = await httpPost(HAITANG_RESOLVE, {
    source: source,
    rid: String(rid || ''),
    level: HAITANG_LEVEL[quality] || 'exhigh',
  }, { 'User-Agent': 'Mozilla/5.0' })
  const link = extractUrlFromBody(body)
  if (!link) throw new Error('resolve(' + source + '):无直链')
  return link
}

/* ---------------- 酷狗(kg) 专用链路 ---------------- */
const KG_V5_SIGN_A = 'OIlwieks28dk2k092lksi2UIkp'
const KG_V5_KEY_SEED = '57ae12eb6890223e355ccfcb74edf70d'
const KG_V5_QMAP = {
  '128k': '128',
  '192k': '320',
  '320k': '320',
  flac: 'flac',
  flac24bit: 'high',
  hires: 'high',
  atmos: 'flac',
  atmos_plus: 'flac',
  master: 'flac',
}

function kgHashOf(musicInfo) {
  const mi = musicInfo || {}
  const raw = mi.hash || mi.hashKey || mi.songmid || mi.AlbumAudioID || ''
  return String(raw || '').trim()
}

function kgAlbumOf(musicInfo) {
  const mi = musicInfo || {}
  return String(mi.albumId || mi.album_id || mi.AlbumID || '').trim()
}

function kgAlbumAudioOf(musicInfo) {
  const mi = musicInfo || {}
  return String(mi.albumAudioId || mi.album_audio_id || mi.AlbumAudioID || '').trim()
}

/* 酷狗 v5 签名：key 必须混入 appid / mid / userid，旧版只签 hash 会被上游拒绝 */
async function kgV5Url(hash, albumId, albumAudioId, quality) {
  const normalizedHash = String(hash || '').toLowerCase()
  if (!normalizedHash) throw new Error('酷狗v5:缺少 hash')
  const mid = randomGuid()
  const appid = '1005'
  const userid = '0'
  const key = md5(normalizedHash + KG_V5_KEY_SEED + appid + mid + userid)
  const params = {
    quality: KG_V5_QMAP[quality] || '128',
    hash: normalizedHash,
    mid: mid,
    appid: appid,
    userid: userid,
    key: key,
    album_id: albumId || '0',
    album_audio_id: albumAudioId || '0',
    clienttime: Math.floor(Date.now() / 1000),
    token: '',
    area_code: 1,
    module: '',
    ssa_flag: 'is_fromtrack',
    clientver: '12029',
    vipType: 6,
    ptype: 0,
    auth: '',
    mtype: 0,
    behavior: 'play',
    pid: 2,
    dfid: '-',
    pidversion: 3001,
    secret: randomGuid(),
  }
  const signature = md5(KG_V5_SIGN_A + sortedParams(params, '') + KG_V5_SIGN_A)
  const api = 'https://gateway.kugou.com/v5/url?' + sortedParams(params, '&') + '&signature=' + signature
  const body = await httpGet(api, null, {
    'User-Agent': 'Android800-AndroidPhone-12029-56-0-starlive-ctnet(13)',
    'KG-THash': '595ff94',
    'KG-FAKE': userid,
    'KG-Rec': '1',
    'KG-RC': '1',
    'x-router': 'tracker.kugou.com',
  })
  const d = body || {}
  if (d.status === 1 && Array.isArray(d.url) && d.url[0]) return d.url[0]
  if (d.status === 2) throw new Error('酷狗v5:需要会员或付费（无登录态仅试听）')
  throw new Error('酷狗v5:' + (d.err_code || d.status || '无数据'))
}

/* 酷狗官方 getdata：无签名依赖，作为 v5 签名失败后的备用 */
async function kgOfficial(hash, albumId) {
  if (!hash) throw new Error('酷狗官方:缺少 hash')
  const mid = randomGuid()
  const api = 'https://wwwapi.kugou.com/yy/index.php?r=play/getdata' +
    '&hash=' + encodeURIComponent(hash) +
    '&dfid=-&appid=1014&platid=4&album_id=' + encodeURIComponent(albumId || '') +
    '&ctype=51&mid=' + mid + '&clientver=10000'
  const body = await httpGet(api, null, {
    'User-Agent': UA,
    Referer: 'https://www.kugou.com/',
    Cookie: 'kg_mid=' + mid,
  })
  const d = body || {}
  const data = d.data || {}
  if (d.status === 1 && data.play_backup_url) return data.play_backup_url
  if (d.status === 1 && data.play_url) return data.play_url
  throw new Error('酷狗官方:无数据')
}

/* ---------------- 咪咕(mg) 专用链路 ---------------- */
const MG_TONE = {
  '128k': 'PQ',
  '192k': 'HQ',
  '320k': 'HQ',
  flac: 'SQ',
  flac24bit: 'SQ',
  hires: 'SQ',
  atmos: 'SQ',
  'atmos_plus': 'SQ',
  master: 'ZQ',
}

function mgIdList(musicInfo) {
  const mi = musicInfo || {}
  const out = []
  const push = (v) => {
    const s = String(v == null ? '' : v).trim()
    if (s && out.indexOf(s) === -1) out.push(s)
  }
  push(mi.copyrightId)
  push(mi.copyright_id)
  push(mi.songId)
  push(mi.contentId)
  push(mi.resId)
  push(mi.id)
  return out
}

async function mgListenV24(ids, quality) {
  const tone = MG_TONE[quality] || 'HQ'
  for (let i = 0; i < ids.length; i++) {
    const api = 'https://app.c.nf.migu.cn/MIGUM2.0/strategy/listen-url/v2.4' +
      '?netType=01&resourceType=E&songId=' + encodeURIComponent(ids[i]) + '&toneFlag=' + tone
    const body = await httpGet(api, null, { 'User-Agent': UA_MOBILE, channel: '0146921' })
    const link = deepFindUrl(body, ['url', 'playUrl', 'playUrlLq', 'playUrlHq', 'playUrlSq'])
    if (link) return link
  }
  throw new Error('咪咕v2.4:无直链')
}

async function mgListenV22(ids, quality) {
  const tone = MG_TONE[quality] || 'HQ'
  for (let i = 0; i < ids.length; i++) {
    const api = 'https://app.c.vip.migu.cn/MIGUM3.0/strategy/pc/listen/v1.0' +
      '?netType=01&resourceType=E&songId=' + encodeURIComponent(ids[i]) +
      '&toneFlag=' + tone + '&audioFormatType=HQ'
    const body = await httpGet(api, null, { 'User-Agent': UA_MOBILE, channel: '0146921' })
    const link = deepFindUrl(body, ['url', 'playUrl'])
    if (link) return link
  }
  throw new Error('咪咕v3.0:无直链')
}

async function mgPlayInfo(ids, quality) {
  const tone = MG_TONE[quality] || 'HQ'
  for (let i = 0; i < ids.length; i++) {
    const api = 'https://music.migu.cn/v3/api/music/audioPlayer/getPlayInfo' +
      '?copyrightId=' + encodeURIComponent(ids[i]) + '&toneFlag=' + tone + '&type=1'
    const body = await httpGet(api, null, { 'User-Agent': UA, Referer: 'https://music.migu.cn/' })
    const link = deepFindUrl(body, ['playUrl', 'url'])
    if (link) return link
  }
  throw new Error('咪咕getPlayInfo:无直链')
}

/* ---------------- QQ 备用链路（无密钥聚合） ---------------- */
const TX_SUOL_QMAP = {
  '128k': '128',
  '192k': '320',
  '320k': '320',
  flac: 'flac',
  flac24bit: 'flac',
  hires: 'flac',
  atmos: 'flac',
  'atmos_plus': 'flac',
  master: 'flac',
}

async function txSuolUrl(songmid, quality) {
  const mid = String(songmid || '').replace(/^tx[_-]/i, '').trim()
  if (!mid) throw new Error('suol-qq:缺少 songmid')
  const params = objToForm({ path: 'song/url', id: mid, type: TX_SUOL_QMAP[quality] || '320' })
  const body = await httpGet('https://ws.suol.cc/qq/qq_php.php?' + params, null, {
    'User-Agent': 'Mozilla/5.0',
    Referer: 'https://y.qq.com/',
    Accept: 'application/json',
  })
  const d = body || {}
  const link = typeof d.data === 'string' ? d.data : (d.data && d.data.url)
  if (Number(d.result) === 100 && isValidUrl(link)) return link
  throw new Error('suol-qq:' + (d.errMsg || d.message || d.msg || '无可用直链'))
}

/* ---------------- 网易云备用链路（无密钥聚合） ---------------- */
const WY_CENGUIGUI_LEVEL = {
  '128k': 'standard',
  '192k': 'exhigh',
  '320k': 'exhigh',
  flac: 'lossless',
  flac24bit: 'hires',
  hires: 'hires',
  atmos: 'hires',
  'atmos_plus': 'hires',
  master: 'hires',
}

async function wyCenguiguiUrl(id, quality) {
  if (!id) throw new Error('cenguigui-wy:缺少 id')
  const body = await httpGet('https://api.cenguigui.cn/api/netease/music_v1.php', {
    id: id,
    type: 'json',
    level: WY_CENGUIGUI_LEVEL[quality] || 'exhigh',
  }, { 'User-Agent': UA })
  const link = deepFindUrl(body, ['url', 'playUrl'])
  if (!link) throw new Error('cenguigui-wy:无直链')
  return link
}

/* ---------------- 各平台补充链路池 ---------------- */
function extraChains(source, quality) {
  if (source === 'wy') {
    return [
      {
        id: 'cenguigui-wy',
        trust: true,
        timeout: 9000,
        run: async (mi) => wyCenguiguiUrl(pickId(mi), quality),
      },
      {
        id: 'resolve-wy',
        trust: true,
        timeout: 13000,
        run: async (mi) => haitangResolve('wy', pickId(mi), quality),
      },
      {
        /* v3.6.0：GD Studio 明文 ID 契约，无密钥。未设 trust，按最低信任档接入 */
        id: 'gdstudio-wy',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          gdStudioUrl('wy', plainIdOf('wy', mi), quality),
          { Referer: 'https://music-api.gdstudio.xyz/' },
          'gdstudio-wy'
        ),
      },
      {
        /* v3.6.0：Meting 系通用解析（server=netease），无密钥 ID 契约 */
        id: 'qijieya-wy',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          qijieyaUrl('wy', plainIdOf('wy', mi), quality),
          { Referer: 'https://api.qijieya.cn/' },
          'qijieya-wy'
        ),
      },
      {
        /* v3.6.0：网易云 JSON 解析（ids + level 明文契约） */
        id: 'bugpk-wy',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          bugpkWyUrl(plainIdOf('wy', mi), quality),
          { Referer: 'https://api.bugpk.com/' },
          'bugpk-wy'
        ),
      },
    ]
  }
  if (source === 'kw') {
    return [
      {
        id: 'resolve-kw',
        trust: true,
        timeout: 13000,
        run: async (mi) => haitangResolve('kw', pickId(mi), quality),
      },
      {
        /* v3.6.0：GD Studio（source=kuwo，PRid 只认纯数字 rid） */
        id: 'gdstudio-kw',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          gdStudioUrl('kw', plainIdOf('kw', mi), quality),
          { Referer: 'https://music-api.gdstudio.xyz/' },
          'gdstudio-kw'
        ),
      },
      {
        /* v3.6.0：Meting 系通用解析（server=kuwo） */
        id: 'qijieya-kw',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          qijieyaUrl('kw', plainIdOf('kw', mi), quality),
          { Referer: 'https://api.qijieya.cn/' },
          'qijieya-kw'
        ),
      },
    ]
  }
  if (source === 'tx') {
    return [
      {
        id: 'suol-tx',
        trust: true,
        timeout: 9000,
        run: async (mi) => txSuolUrl(pickId(mi), quality),
      },
      {
        id: 'resolve-tx',
        trust: true,
        timeout: 13000,
        run: async (mi) => haitangResolve('tx', pickId(mi), quality),
      },
      {
        /* v3.6.0：GD Studio（source=tencent，songmid 直取） */
        id: 'gdstudio-tx',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          gdStudioUrl('tx', plainIdOf('tx', mi), quality),
          { Referer: 'https://music-api.gdstudio.xyz/' },
          'gdstudio-tx'
        ),
      },
      {
        /* v3.6.0：Meting 系通用解析（server=tencent） */
        id: 'qijieya-tx',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          qijieyaUrl('tx', plainIdOf('tx', mi), quality),
          { Referer: 'https://api.qijieya.cn/' },
          'qijieya-tx'
        ),
      },
      {
        /* v3.6.0：QQ songmid 多档位解析，返回体按 song_play_url_* 逐档取链 */
        id: 'tang-tx',
        timeout: 9000,
        run: async (mi) => tangTxUrl(plainIdOf('tx', mi), quality),
      },
      {
        /* v3.6.0：QQ songmid 解析（表单编码 id + type=qq）。
         * 注意：该接口不返回音质档位信息，实际音质由上游决定，
         * 因此只作为音质档位链之外的低信任补充，靠时长与音频头校验兜底。 */
        id: 'lzmhhh-tx',
        timeout: 9000,
        run: async (mi) => lzmhhhTxUrl(plainIdOf('tx', mi)),
      },
    ]
  }
  if (source === 'kg') {
    return [
      {
        id: 'kg-v5',
        trust: true,
        timeout: 7000,
        run: async (mi) => kgV5Url(kgHashOf(mi), kgAlbumOf(mi), kgAlbumAudioOf(mi), quality),
      },
      {
        id: 'kg-official',
        trust: true,
        timeout: 8000,
        run: async (mi) => kgOfficial(kgHashOf(mi), kgAlbumOf(mi)),
      },
      {
        id: 'kg-resolve',
        trust: true,
        timeout: 13000,
        run: async (mi) => haitangResolve('kg', kgHashOf(mi), quality),
      },
      {
        /* v3.6.0：酷狗 hash + level 直取（PHP 网关，返回直链文本或 JSON） */
        id: 'nianxin-kg',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          kgNianxinUrl(kgHashOf(mi), quality),
          { Referer: 'https://music.nxinxz.com/' },
          'nianxin-kg'
        ),
      },
      {
        /* v3.6.0：酷狗 hash + level 直取（另一套 PHP 网关，与上一条不同域名，
         * 单一网关挂掉时仍有备用，两者不共享冷却状态） */
        id: 'haitangsvip-kg',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          kgHaitangSoulUrl(kgHashOf(mi), quality),
          { Referer: 'https://music.haitangw.cc/' },
          'haitangsvip-kg'
        ),
      },
      {
        /* v3.6.0：GD Studio（source=kugou，hash 直取） */
        id: 'gdstudio-kg',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          gdStudioUrl('kg', plainIdOf('kg', mi), quality),
          { Referer: 'https://music-api.gdstudio.xyz/' },
          'gdstudio-kg'
        ),
      },
      {
        /* v3.6.0：Meting 系通用解析（server=kugou，hash 直取） */
        id: 'qijieya-kg',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          qijieyaUrl('kg', plainIdOf('kg', mi), quality),
          { Referer: 'https://api.qijieya.cn/' },
          'qijieya-kg'
        ),
      },
    ]
  }
  if (source === 'mg') {
    return [
      {
        id: 'mg-v24',
        trust: true,
        timeout: 8000,
        run: async (mi) => mgListenV24(mgIdList(mi), quality),
      },
      {
        id: 'mg-v30',
        trust: true,
        timeout: 8000,
        run: async (mi) => mgListenV22(mgIdList(mi), quality),
      },
      {
        id: 'mg-playinfo',
        trust: true,
        timeout: 9000,
        run: async (mi) => mgPlayInfo(mgIdList(mi), quality),
      },
      {
        /* v3.6.0：GD Studio（source=migu，copyrightId 直取） */
        id: 'gdstudio-mg',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          gdStudioUrl('mg', plainIdOf('mg', mi), quality),
          { Referer: 'https://music-api.gdstudio.xyz/' },
          'gdstudio-mg'
        ),
      },
      {
        /* v3.6.0：Meting 系通用解析（server=migu） */
        id: 'qijieya-mg',
        timeout: 9000,
        run: async (mi) => resolveJsonUrl(
          qijieyaUrl('mg', plainIdOf('mg', mi), quality),
          { Referer: 'https://api.qijieya.cn/' },
          'qijieya-mg'
        ),
      },
    ]
  }
  return []
}

/* ---------------- 搜索扩展：酷狗 / 咪咕 ---------------- */
async function searchKugou(keyword, limit) {
  const size = Math.min(Math.max(Number(limit) || 20, 1), 50)
  const body = await httpGet('https://mobilecdn.kugou.com/api/v3/search/song', {
    format: 'json',
    keyword: keyword,
    page: 1,
    pagesize: size,
    showtype: 1,
  }, { 'User-Agent': UA_MOBILE })
  const rows = (body && body.data && body.data.info) || []
  const list = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {}
    const hash = String(row.hash || '').trim()
    if (!hash) continue
    list.push({
      id: hash,
      songmid: hash,
      hash: hash,
      albumId: row.album_id || '',
      albumAudioId: row.album_audio_id || '',
      name: htmlDecode(row.songname || row.filename || ''),
      singer: htmlDecode(row.singername || ''),
      album: htmlDecode(row.album_name || ''),
      duration: (Number(row.duration) || 0) * 1000,
      source: 'kg',
    })
  }
  return list
}

async function searchMigu(keyword, limit) {
  const size = Math.min(Math.max(Number(limit) || 20, 1), 50)
  const body = await httpGet('https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/search_all.do', {
    text: keyword,
    pageNo: 1,
    pageSize: size,
    isCorrect: 1,
    companyId: 0,
    sort: 1,
    searchSwitch: '{"song":1}',
  }, { 'User-Agent': UA_MOBILE, channel: '0146921' })
  const node = (body && (body.songResultData || (body.data && body.data.songResultData))) || {}
  const rows = node.resultList || node.list || []
  const list = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {}
    const cid = String(row.copyrightId || '').trim()
    const sid = String(row.songId || row.id || '').trim()
    const id = cid || sid
    if (!id) continue
    const singers = row.singerList || []
    const names = []
    for (let s = 0; s < singers.length; s++) {
      const nm = singers[s] && (singers[s].name || singers[s].singerName)
      if (nm) names.push(htmlDecode(nm))
    }
    list.push({
      id: id,
      songmid: id,
      copyrightId: cid,
      songId: sid,
      name: htmlDecode(row.name || row.songName || ''),
      singer: names.join('/') || htmlDecode(row.singerName || ''),
      album: htmlDecode(row.albumName || ''),
      duration: Number(row.duration) || 0,
      source: 'mg',
    })
  }
  return list
}

/* ---------------- 歌词接口 ---------------- */
const EMPTY_LYRIC = () => ({ lyric: '', tlyric: '', rlyric: '', lxlyric: '' })

function kuwoLrcToText(lrclist) {
  const rows = lrclist || []
  const out = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {}
    const t = Number(row.time) || 0
    const mm = Math.floor(t / 60)
    const ss = Math.floor(t % 60)
    const cs = Math.floor((t - Math.floor(t)) * 100)
    out.push('[' + (mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss + '.' + (cs < 10 ? '0' : '') + cs + ']' + String(row.lineLyric || row.text || ''))
  }
  return out.join('\n')
}

async function getLyric(source, musicInfo) {
  const mi = musicInfo || {}
  const id = pickId(mi)
  if (!id) return EMPTY_LYRIC()

  if (source === 'wy') {
    const body = await httpGet('https://music.163.com/api/song/lyric', { id: id, lv: 1, kv: 1, tv: -1 }, {
      'User-Agent': UA,
      Referer: 'https://music.163.com/',
    })
    const d = body || {}
    return {
      lyric: (d.lrc && d.lrc.lyric) || '',
      tlyric: (d.tlyric && d.tlyric.lyric) || '',
      rlyric: (d.romalrc && d.romalrc.lyric) || '',
      lxlyric: '',
    }
  }

  if (source === 'kw') {
    const rid = String(id).indexOf('MUSIC_') === 0 ? String(id).slice(6) : String(id)
    const body = await httpGet('https://m.kuwo.cn/newh5/singles/songinfoandlrc', { musicId: rid }, {
      'User-Agent': UA_MOBILE,
      Referer: 'https://m.kuwo.cn/',
    })
    const d = (body && body.data) || {}
    return { lyric: kuwoLrcToText(d.lrclist), tlyric: '', rlyric: '', lxlyric: '' }
  }

  if (source === 'tx') {
    const body = await httpGet('https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg', {
      songmid: id,
      format: 'json',
      nobase64: 1,
      g_tk: 5381,
    }, { 'User-Agent': UA, Referer: 'https://y.qq.com/portal/player.html' })
    const d = body || {}
    const lyric = d.lyric ? b64decode(d.lyric) : ''
    const trans = d.trans ? b64decode(d.trans) : ''
    const roma = d.roma ? b64decode(d.roma) : ''
    return { lyric: lyric, tlyric: trans, rlyric: roma, lxlyric: '' }
  }

  if (source === 'kg') {
    const hash = kgHashOf(mi)
    if (!hash) return EMPTY_LYRIC()
    const search = await httpGet('https://krcs.kugou.com/search', {
      ver: 1,
      man: 'yes',
      client: 'mobi',
      keyword: '',
      duration: '',
      hash: hash,
    }, { 'User-Agent': UA_MOBILE })
    const cands = (search && search.candidates) || []
    if (!cands.length) return EMPTY_LYRIC()
    const one = cands[0]
    if (!one.id || !one.accesskey) return EMPTY_LYRIC()
    const dl = await httpGet('https://lyrics.kugou.com/download', {
      ver: 1,
      client: 'pc',
      id: one.id,
      accesskey: one.accesskey,
      fmt: 'lrc',
      charset: 'utf8',
    }, { 'User-Agent': UA })
    const text = dl && dl.content ? b64decode(dl.content) : ''
    return { lyric: text, tlyric: '', rlyric: '', lxlyric: '' }
  }

  if (source === 'mg') {
    const ids = mgIdList(mi)
    for (let i = 0; i < ids.length; i++) {
      const body = await httpGet('https://music.migu.cn/v3/api/music/audioPlayer/getLyric', {
        copyrightId: ids[i],
      }, { 'User-Agent': UA, Referer: 'https://music.migu.cn/' })
      const d = (body && body.data) || {}
      if (d.lyric) return { lyric: String(d.lyric), tlyric: '', rlyric: '', lxlyric: '' }
    }
    return EMPTY_LYRIC()
  }

  return EMPTY_LYRIC()
}

/* ---------------- 封面接口 ---------------- */
async function getPic(source, musicInfo) {
  const mi = musicInfo || {}
  const id = pickId(mi)

  if (source === 'wy') {
    if (!id) return null
    const body = await httpGet('https://music.163.com/api/song/detail', { ids: '[' + id + ']' }, {
      'User-Agent': UA,
      Referer: 'https://music.163.com/',
    })
    const songs = (body && body.songs) || []
    const one = songs[0] || {}
    const pic = (one.al && one.al.picUrl) || (one.album && one.album.picUrl) || ''
    return pic || null
  }

  if (source === 'kw') {
    if (!id) return null
    const rid = String(id).indexOf('MUSIC_') === 0 ? String(id).slice(6) : String(id)
    const body = await httpGet('https://m.kuwo.cn/newh5/singles/songinfoandlrc', { musicId: rid }, {
      'User-Agent': UA_MOBILE,
      Referer: 'https://m.kuwo.cn/',
    })
    const info = (body && body.data && body.data.songinfo) || {}
    return info.pic || info.albumpic || null
  }

  if (source === 'tx') {
    if (!id) return null
    let albumMid = String(mi.albumMid || mi.album_mid || '').trim()
    if (!albumMid) {
      const body = await httpGet('https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg', {
        songmid: id,
        platform: 'yqq',
        format: 'json',
        inCharset: 'utf8',
        outCharset: 'utf-8',
      }, { 'User-Agent': UA, Referer: 'https://y.qq.com/' })
      const d = (body && body.data) || []
      const one = d[0] || {}
      albumMid = (one.album && (one.album.mid || one.album.pmid)) || ''
    }
    if (!albumMid) return null
    return 'https://y.gtimg.cn/music/photo_new/T002R500x500M000' + albumMid + '.jpg'
  }

  if (source === 'kg') {
    const hash = kgHashOf(mi)
    if (!hash) return null
    const mid = randomGuid()
    const api = 'https://wwwapi.kugou.com/yy/index.php?r=play/getdata' +
      '&hash=' + encodeURIComponent(hash) +
      '&dfid=-&appid=1014&platid=4&album_id=' + encodeURIComponent(kgAlbumOf(mi)) +
      '&ctype=51&mid=' + mid + '&clientver=10000'
    const body = await httpGet(api, null, {
      'User-Agent': UA,
      Referer: 'https://www.kugou.com/',
      Cookie: 'kg_mid=' + mid,
    })
    const img = (body && body.data && (body.data.img || body.data.cover)) || ''
    return img || null
  }

  if (source === 'mg') {
    const ids = mgIdList(mi)
    for (let i = 0; i < ids.length; i++) {
      const body = await httpGet('https://music.migu.cn/v3/api/music/audioPlayer/getSongInfo', {
        copyrightId: ids[i],
      }, { 'User-Agent': UA, Referer: 'https://music.migu.cn/' })
      const d = (body && body.data) || {}
      const pic = d.songPic || d.pic || d.albumPic || (d.album && d.album.picUrl) || ''
      if (pic) return pic
    }
    return null
  }

  return null
}

/* ============ 洛雪注册 ============ */
/* v3.6.0：source 与 action 均与 v3.5.0 完全一致，不新增 source、不新增 action。
 * 洛雪客户端对自定义源 source 有硬编码白名单（wy/tx/kw/kg/mg/local），
 * 因此汽水（qs）不能作为独立 source 声明；新增后端一律挂在既有五个平台下。
 * 音质上限沿用 v3.5.0 的 master / atmos_plus / atmos / hires。 */
const SUPPORT_SOURCE = {
  wy: { name: '网易云', qualitys: ['128k', '192k', '320k', 'flac', 'hires', 'flac24bit', 'atmos', 'atmos_plus', 'master'] },
  tx: { name: 'QQ音乐', qualitys: ['128k', '320k', 'flac', 'hires', 'flac24bit', 'atmos', 'atmos_plus', 'master'] },
  kw: { name: '酷我音乐', qualitys: ['128k', '192k', '320k', 'flac', 'hires', 'flac24bit', 'atmos', 'atmos_plus', 'master'] },
  kg: { name: '酷狗音乐', qualitys: ['128k', '320k', 'flac', 'hires', 'flac24bit', 'atmos', 'master'] },
  mg: { name: '咪咕音乐', qualitys: ['128k', '320k', 'flac', 'hires', 'flac24bit', 'master'] }
}

const sources = {}
Object.keys(SUPPORT_SOURCE).forEach((key) => {
  sources[key] = {
    name: SUPPORT_SOURCE[key].name,
    type: 'music',
    /* v3.4.0 只声明 musicUrl，导致已实现的搜索在客户端不可见；v3.5.0 补全四类能力 */
    actions: ['musicUrl', 'search', 'lyric', 'pic'],
    qualitys: SUPPORT_SOURCE[key].qualitys,
  }
})

on(EVENT_NAMES.request, ({ action, source, info }) => {
  if (action === 'musicUrl') {
    const payload = info || {}
    if (!payload.musicInfo) return Promise.reject(new Error('缺少歌曲信息'))
    return getMusicUrl(source, payload.musicInfo, payload.type)
      .then((url) => Promise.resolve(url))
      .catch((err) => Promise.reject(new Error((err && err.message) || String(err))))
  }
  if (action === 'search') {
    return handleSearch(source, info)
      .then((res) => Promise.resolve(res))
      .catch((err) => Promise.reject(new Error((err && err.message) || String(err))))
  }
  if (action === 'lyric') {
    /* 歌词属于「有则更好」的能力，失败返回空歌词对象，不打断播放 */
    return getLyric(source, (info && info.musicInfo) || {})
      .then((res) => Promise.resolve(res))
      .catch((err) => {
        log('lyric fail', source, (err && err.message) || err)
        return Promise.resolve({ lyric: '', tlyric: '', rlyric: '', lxlyric: '' })
      })
  } else if (action === 'pic') {
    /* 封面同理降级为 null */
    return getPic(source, (info && info.musicInfo) || {})
      .then((res) => Promise.resolve(res))
      .catch((err) => {
        log('pic fail', source, (err && err.message) || err)
        return Promise.resolve(null)
      })
  }
  return Promise.reject(new Error('action not support: ' + action))
})

send(EVENT_NAMES.inited, {
  status: true,
  openDevTools: DEV_ENABLE,
  sources: sources,
})
