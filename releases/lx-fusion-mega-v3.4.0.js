/*!
 * 超级聚合音源 [融合版]
 * @id lx-fusion-mega-v3
 * @name 超级聚合音源·融合版
 * @description 融合多个公开音源包实测可用链路：网易云·酷我·QQ 原生直取，酷狗·咪咕智能跨平台同名回退。真实音频首字节测速智能选路、多上游并发竞速、严格打分防错版、完整时长校验(拦截30/60秒试听片段)、内置网易云搜索(相关性排序)与映射缓存
 * @version 3.4.0
 * @author SkylarHan
 * @homepage https://github.com/SkylarHan
 * @tag 聚合 融合 竞速 网易云搜索 精准匹配 快速加载 链接时效校验 完整时长校验 拦截试听片段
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

/* ============ 音质映射 ============ */
const QUALITY_ORDER = {
  wy: ['flac24bit', 'flac', '320k', '192k', '128k'],
  kw: ['flac24bit', 'flac', '320k', '128k'],
  tx: ['flac', '320k', '128k'],
  kg: ['flac', '320k', '128k'],
  mg: ['flac', '320k', '128k'],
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

/* 跟随重定向直达真实音频，一次请求同时得到「真实首字节耗时」与「音频总长度」 */
async function measureStream(url, expectMs) {
  if (!isValidUrl(url)) return { ok: false, reason: '链接非法' }
  const origin = url
  let cur = url
  const t0 = Date.now()
  for (let hop = 0; hop <= MAX_REDIRECT; hop++) {
    const res = await rawRequest(cur, {
      headers: {
        'User-Agent': UA,
        Referer: 'https://music.163.com/',
        Range: 'bytes=0-1',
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
    ]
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
    ]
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
    ]
  }
  return []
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

/* 先成功者优先：并发探测各链路真实首字节，谁先「完整出声」用谁。
 * v3.4.0 起「成功」的定义从「读到音频字节」升级为「读到音频且长度够整首歌」，
 * 只放试听片段的链路会被淘汰，让竞速继续等真正完整的链路。 */
function raceByTtfb(source, chains, musicInfo, quality) {
  return new Promise((resolve, reject) => {
    let settled = false
    let pending = chains.length
    const errors = []
    const expectMs = pickDurationMs(musicInfo)

    chains.forEach((chain) => {
      const step = async () => {
        const url = await chain.run(musicInfo, quality)
        if (!isValidUrl(url)) throw new Error('链接非法')
        const probe = await measureStream(url, expectMs)
        if (!probe.ok) throw new Error(probe.reason || '探测失败')
        return { url: url, chain: chain.id, ttfb: probe.ttfb, total: probe.total }
      }
      let p
      try { p = step() } catch (e) { p = Promise.reject(e) }
      withTimeout(p, chain.timeout || PROBE_TIMEOUT * 2 + 800, chain.id)
        .then((hit) => {
          speedStore.set(speedKey(source, hit.chain, quality), { v: hit.ttfb })
          markHealth(source, hit.chain, true)
          log('ttfb', hit.chain, hit.ttfb + 'ms', 'bytes=' + hit.total)
          if (settled) return
          settled = true
          resolve(hit)
        })
        .catch((e) => {
          const msg = (e && e.message) || String(e)
          markHealth(source, chain.id, false)
          errors.push(chain.id + ':' + msg)
          /* 试听片段属于「该链对该歌不可用」，在日志中单独标记，便于排查同类问题 */
          if (msg.indexOf('试听') > -1) log('audition rejected', chain.id, msg)
          pending -= 1
          if (pending === 0 && !settled) reject(new Error(errors.join(' | ')))
        })
    })
  })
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

function raceGroup(source, chains, musicInfo, quality) {
  return new Promise((resolve, reject) => {
    if (!chains.length) return reject(new Error('无可执行链路'))
    let finished = false
    let pending = chains.length
    const errors = []
    const expectMs = pickDurationMs(musicInfo)

    chains.forEach((chain) => {
      const exec = async () => {
        const url = await chain.run(musicInfo, quality)
        if (!isValidUrl(url)) throw new Error('返回链接非法')
        /* 与网易云同一套标准：必须能读到音频，且长度够整首歌，试听片段一律淘汰 */
        const probe = await measureStream(url, expectMs)
        if (!probe.ok) throw new Error(probe.reason || '探测不可播')
        return url
      }
      let p
      try {
        p = exec()
      } catch (e) {
        p = Promise.reject(e)
      }
      withTimeout(p, chain.timeout || PROBE_TIMEOUT * 2 + 800, chain.id)
        .then((url) => {
          if (finished) return
          finished = true
          markHealth(source, chain.id, true)
          resolve({ url: url, chain: chain.id })
        })
        .catch((e) => {
          markHealth(source, chain.id, false)
          errors.push(chain.id + ':' + ((e && e.message) || e))
          pending -= 1
          if (pending === 0 && !finished) {
            reject(new Error(errors.join(' | ')))
          }
        })
    })
  })
}

async function runChains(source, chains, musicInfo, quality) {
  const alive = chains.filter((c) => !isCooling(source, c.id))
  const cooling = chains.filter((c) => isCooling(source, c.id))
  const ordered = alive.concat(cooling)
  if (!ordered.length) throw new Error('无可用链路')

  const first = ordered.slice(0, Math.max(RACE_COUNT, 2))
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
  } else {
    list = await searchNetease(keyword, limit)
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


/* ============ 洛雪注册 ============ */
const SUPPORT_SOURCE = {
  wy: { name: '网易云', qualitys: ['128k', '192k', '320k', 'flac', 'flac24bit'] },
  tx: { name: 'QQ音乐', qualitys: ['128k', '320k', 'flac'] },
  kw: { name: '酷我音乐', qualitys: ['128k', '320k', 'flac', 'flac24bit'] },
  kg: { name: '酷狗音乐', qualitys: ['128k', '320k', 'flac'] },
  mg: { name: '咪咕音乐', qualitys: ['128k', '320k', 'flac'] },
}

const sources = {}
Object.keys(SUPPORT_SOURCE).forEach((key) => {
  sources[key] = {
    name: SUPPORT_SOURCE[key].name,
    type: 'music',
    actions: ['musicUrl'],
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
  return Promise.reject(new Error('action not support: ' + action))
})

send(EVENT_NAMES.inited, {
  status: true,
  openDevTools: DEV_ENABLE,
  sources: sources,
})
