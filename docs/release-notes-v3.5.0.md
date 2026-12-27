# 超级聚合音源·融合版 v3.5.0 改造说明

## 一、产物信息

| 项目 | 内容 |
|---|---|
| 音源显示名 | 超级聚合音源·融合版 |
| 脚本内 `@name` | 超级聚合音源·融合版 |
| 脚本内 `@id` | `lx-fusion-mega-v3`（沿用 v3.4.0，保证更新覆盖同一音源） |
| 版本号 | 3.5.0 |
| `@author` / `@homepage` | SkylarHan / https://github.com/SkylarHan |
| 文件 | 超级聚合音源-融合版-v3.5.0.js（单文件，无外部依赖、无内置密钥） |
| 规模 | 70,243 字符 / 2,172 行 / 76,516 字节 |
| SHA256 | `AC292FED48B4EF4A1117B08C3AB07F8E363ACAF2FFAB52B8EABFF16B8BC03594` |
| 升级基线 | 超级聚合音源-融合版-v3.4.0.js（47,910 字节，SHA256 `210DAED8…27E83B`） |
| 语法检查 | `node --check` 通过（node v22.12.0，exit=0） |
| 静态自检 | 51 项全部通过（详见《超级聚合音源-融合版-v3.5.0-静态校验结果.md》） |

本轮只产出音源脚本，未改动任何已安装客户端目录与文件。

## 二、升级目标与完成情况

对照《小霖子音源合集-只读盘点与融合对比报告》给出的优先级建议，逐条落地情况如下。

| 优先级 | 建议项 | 状态 | 落地方式 |
|---|---|---|---|
| P0 | `actions` 中开启 `search` | 已完成 | 5 平台 `actions` 统一声明 `['musicUrl','search','lyric','pic']`；原先 `handleSearch` 已实现但未声明，导致前端搜索不可用，本轮修正 |
| P0 | 为 kg / mg 补专用链路 | 已完成 | 新增 kg 三条、mg 三条专用链路，不再完全依赖跨平台同名回退 |
| P0 | 扩展可用音质上限 | 已完成 | `QUALITY_ORDER` 与 `SUPPORT_SOURCE` 上探 `master` / `atmos_plus` / `atmos` / `hires`，并补齐各平台音质到上游参数的映射 |
| P1 | 补充 `lyric` 接口 | 已完成 | 5 平台歌词实现 + 失败降级为空歌词对象，不打断播放 |
| P1 | 补充 `pic` 接口 | 已完成 | 5 平台封面实现 + 失败返回 `null` |
| P1 | 叠加 URL 特征试听拦截 | 已完成 | 新增 `isTrialUrl` 特征库，在 `measureStream` 与竞速执行体前置拦截，与 v3.4 的字节/时长校验形成双重防线 |
| P1 | 扩充后端域名池 | 已完成 | 域名数 16 → 30（新增 14 个），链路总数 11 → 22（新增 11 条） |
| P2 | 不接入混淆包 | 已完成 | 玉宁熙 V1.2.2、墨澜 v2.4.0、洛雪独家 V9 三个包零代码、零域名、零配置引入 |
| P2 | 删除/修正假声明能力 | 已完成 | 清除“声明了 lyric/pic 却没有实现”的形态，`actions` 与实际 handler 一一对应 |
| P2 | 显式声明兼容洛雪版本范围 | 已完成 | 头部新增 `@compatible` 行，明确适用洛雪音乐助手 2.x（含 2.12.x 实测环境）自定义音源规范 |
| — | 不修改已安装客户端 | 遵守 | 全程只读原客户端目录，未写入、未替换 asar |

## 三、逐项改造明细

### 3.1 搜索能力正式开启

- 5 个平台注册项的 `actions` 由 `['musicUrl']` 改为 `['musicUrl','search','lyric','pic']`。
- `handleSearch` 在原有 `wy` / `kw` / `tx` 分支基础上新增 `kg` / `mg` 分支：
  - `searchKugou`：走 `mobilecdn.kugou.com` 移动端搜索接口，解析 `hash` / `album_id` / `album_audio_id` / 时长。
  - `searchMigu`：走 `app.c.nf.migu.cn` 搜索接口（`search_all.do`），解析 `copyrightId` / `songId` / 封面 / 时长。
  - 两者失败时回退网易云搜索，保证任何平台都能给出搜索结果，不出现空列表。
- 搜索结果继续经过 `rankByKeyword` 相关性排序（关键词命中、歌名包含、版本标签罚分），返回结构保持 `{ code:0, sourcelist, total, page, limit, source, isEnd }`。

### 3.2 酷狗（kg）专用链路

| 链路 id | 说明 |
|---|---|
| `kg-v5` | 官方 v5 网关 `gateway.kugou.com/v5/url`，本地计算签名：`key = md5(hash + seed + appid + mid + userid)`，`signature = md5(SIGN_A + 按键名排序后的参数串 + SIGN_A)`；携带 Android 端 UA、`KG-THash`、`KG-FAKE`、`x-router` 等头。`status=2` 视为会员/付费限制并抛错交由下一链路 |
| `kg-official` | `wwwapi.kugou.com/yy/index.php?r=play/getdata`，优先 `play_backup_url`，其次 `play_url`；带 `kg_mid` Cookie |
| `kg-resolve` | 海棠聚合 `musicserver.haitangw.cc/v1/music/resolve-url`，`source=kg`，按 hash 取链 |

为使签名可用，脚本内新增**纯 JavaScript MD5 实现**（无第三方库、无 Node 专有模块），已用标准向量 `md5('abc') = 900150983cd24fb0d6963f7d28e17f72` 与中文用例校验通过。

### 3.3 咪咕（mg）专用链路

| 链路 id | 说明 |
|---|---|
| `mg-v24` | `app.c.nf.migu.cn/MIGUM2.0/strategy/listen-url/v2.4`，`toneFlag` 由音质映射（PQ/HQ/SQ/ZQ） |
| `mg-v30` | `app.c.vip.migu.cn/MIGUM3.0/strategy/pc/listen/v1.0`，用于 v2.4 无直链时二次尝试 |
| `mg-playinfo` | `music.migu.cn/v3/api/music/audioPlayer/getPlayInfo`，网页端接口兜底 |

咪咕 id 兼容 `copyrightId` / `copyright_id` / `songId` / `contentId` / `resId` / `id` 多种字段，按顺序逐个尝试，任一取到直链即返回。

### 3.4 音质上限扩展

`QUALITY_ORDER`（降级顺序，从高到低）：

| 平台 | 可用音质 |
|---|---|
| wy / kw | `master` → `atmos_plus` → `atmos` → `hires` → `flac24bit` → `flac` → `320k` → `192k` → `128k` |
| tx | `master` → `atmos_plus` → `atmos` → `hires` → `flac24bit` → `flac` → `320k` → `128k` |
| kg | `master` → `atmos` → `hires` → `flac24bit` → `flac` → `320k` → `128k` |
| mg | `master` → `hires` → `flac24bit` → `flac` → `320k` → `128k` |

各平台音质到上游参数的映射：

- 酷狗 v5：`128k→128`、`192k/320k→320`、`flac` 及以上 `→flac`。
- 咪咕：`128k→PQ`、`192k/320k→HQ`、`flac/hires/atmos→SQ`、`master→ZQ`。
- 网易云聚合：`128k→standard`、`192k/320k→exhigh`、`flac→lossless`、`hires/atmos/master→hires`。
- QQ 聚合：`128k→128`、`192k/320k→320`、`flac/hires/atmos→flac`。
- 海棠 resolve：统一 `standard / exhigh / lossless / hires / atmos / clear` 分级。

`degradeQuality` 仍按“最多降 3 档”策略，避免高音质请求把首播时间拖长。

### 3.5 歌词与封面接口

| 平台 | 歌词来源 | 封面来源 |
|---|---|---|
| wy | `music.163.com/api/song/lyric`（`lv/kv/tv` 同取） | `music.163.com/api/song/detail` → `al.picUrl` |
| kw | `m.kuwo.cn/newh5/singles/songinfoandlrc`（`MUSIC_` 前缀自动剥离） | 同上 → `songinfo.pic` |
| tx | `c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg`（`nobase64=1`） | `c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg` → `y.gtimg.cn` 500×500 |
| kg | `krcs.kugou.com/search` 取 `id/accesskey` → `lyrics.kugou.com/download` | `wwwapi.kugou.com/yy/index.php?r=play/getdata` → `data.img` |
| mg | `music.migu.cn/v3/api/music/audioPlayer/getLyric` | `music.migu.cn/v3/api/music/audioPlayer/getSongInfo` → `songPic` |

返回结构遵循洛雪规范：歌词 `{ lyric, tlyric, rlyric, lxlyric }`（无翻译/罗马音时为空字符串），封面为图片直链字符串。任一平台失败时歌词返回空对象、封面返回 `null`，绝不抛错打断播放。

### 3.6 双重试听片段拦截

v3.4 的“按字节数 + 时长推算”防线全部保留（`TINY_AUDIO_BYTES=512KB`、`TINY_AUDIO_SEC=45`、`UNKNOWN_MIN_BYTES=1200KB`、`MIN_BITRATE_BPS=64000`、`DURATION_TOLERANCE=0.85`），本轮在其前面叠加一层**URL 特征拦截**：

- 命中 `/trial`、`试听`、`audition`、`preview`、`free.?trial` 等路径或查询词即判定为试听片段。
- 命中 `_30.mp3` / `_60.flac` / `30s` 等片段命名规则即判定为试听片段。
- 命中特定“试听专用 CDN”特征即判定为试听片段。
- 空串、非法协议、明显是页面而非音频的链接直接判负。

拦截点有两处：`measureStream` 入口（首字节测速前）与竞速执行体 `chain.run` 之后（拿到直链即拦）。被拦截的链路会在日志中标记为 `audition rejected`，不写入 `lengthStore` / `speedStore`，避免污染缓存导致“整首歌永远是试听片段”的连锁问题。

判定原则是“宁可多拒一条链路，也不把试听片段交给播放器”，同时用正常直链做反向验证，确认不会误杀网易云与 QQ 的常规音频地址。

### 3.7 后端域名池扩充

域名数由 16 增至 30，新增 14 个（全部来自可审计的公开实现，无混淆、无私有密钥）：

| 域名 | 用途 |
|---|---|
| `gateway.kugou.com` | 酷狗 v5 取链 |
| `wwwapi.kugou.com` | 酷狗官方 `play/getdata`（取链 + 封面） |
| `www.kugou.com`、`mobilecdn.kugou.com` | 酷狗页面 Referer 与移动端搜索 |
| `krcs.kugou.com`、`lyrics.kugou.com` | 酷狗歌词检索与下载 |
| `app.c.nf.migu.cn` | 咪咕 listen-url v2.4 与搜索 |
| `app.c.vip.migu.cn` | 咪咕 listen v1.0 |
| `music.migu.cn` | 咪咕网页端 getPlayInfo / getLyric / getSongInfo |
| `musicserver.haitangw.cc` | 海棠通用 resolve-url（wy/kw/tx/kg/mg） |
| `api.cenguigui.cn` | 网易云备用取链 |
| `ws.suol.cc` | QQ 备用取链 |
| `m.kuwo.cn` | 酷我移动端歌词/封面 |
| `y.gtimg.cn` | QQ 封面 CDN |

链路池最终规模：wy 7 条、kw 4 条、tx 5 条、kg 3 条、mg 3 条（合计 22 条，v3.4.0 为 11 条）。每条链路均带独立超时（9s–13s），失败进入 90s 冷却（`COOLDOWN_MS`），连续命中 3 次失败后降权，避免反复拖慢首播。

### 3.8 假声明清理与版本兼容声明

- 清理“`actions` 里写了 `lyric`/`pic` 但 handler 只接受 `musicUrl`”的形态：现在 `actions` 声明的四项能力都有真实实现，未实现的能力不声明。
- 头部元信息新增：

```
 * @compatible 洛雪音乐助手桌面端 2.x（需支持自定义音源 sources 注册与 musicUrl/search/lyric/pic 四类请求；已在 2.12.x 验证，低于此版本的客户端可能不支持 search/lyric/pic 三类 action）
```

- `@description` 与 `@tag` 同步更新，不再出现“仅跨平台回退”的旧描述，改为如实描述 kg/mg 专用链路、歌词封面、双重试听拦截。

### 3.9 未接入清单及原因

| 对象 | 不接入原因 |
|---|---|
| 玉宁熙 V1.2.2 | 字符串数组 + 十六进制拼接，关键逻辑不可审计；依赖自建服务域名 |
| 墨澜 v2.4.0 | 阿拉伯字母标识符 + 字符串表反查，控制流可读性丧失，无法确认取链行为 |
| 洛雪独家 V9 | 重度控制流平坦化，运行期由 `SERVER_SCRIPT_CONFIG` 下发 `apiUrl` / `apiKey` / `signSalt` / `fingerprint`，等于把取链行为完全交给远端，安全与可维护性均不可控 |
| 依赖 `apikey` / `token` / 自建服务的接口（如 `api.nki.pw`、`cyapi.top`、`api.canxiang.cn`、部分咪咕 H5 token 方案） | 需要用户自行申请密钥或搭建服务，默认内置会直接失效，且属于把凭据写进公开脚本，违反最小权限原则 |

以上均已做零引入校验（关键字扫描通过）。

## 四、兼容性与已知限制

1. **洛雪版本**：按 2.x 自定义音源规范编写，`EVENT_NAMES.request` / `send(EVENT_NAMES.inited)` 用法与官方模板一致；已在 2.12.x 环境校验结构。更低版本（1.x）不支持 `search` 与 `pic` 能力，仅 `musicUrl` 可用。
2. **联网实测范围**：本轮完成的是语法检查与静态能力自检（沙箱内真实加载脚本、模拟断网，验证注册结构、链路池、签名、试听拦截、降级行为）。上游接口的实际可用性随服务方策略变化，未在本轮做全平台联网实测。
3. **会员/付费曲**：无登录态下，`master` / `atmos_plus` 等最高音质与部分 VIP 曲目可能只返回试听片段。此时双重拦截会主动判负并逐级降档，最终可能返回“无可播放链路”，这是预期行为，不会输出 30/60 秒片段。
4. **酷狗签名**：v5 签名常量与算法来自公开实现，服务方若调整密钥或参数校验，`kg-v5` 会失败并自动落到 `kg-official` / `kg-resolve`，不影响整体可用性。
5. **咪咕接口**：`getSongInfo` 等网页端接口若下线，封面会降级为 `null`（洛雪显示默认封面），不影响播放。

## 五、使用方式

1. 打开洛雪音乐助手的“自定义源”管理界面。
2. 导入单文件 `超级聚合音源-融合版-v3.5.0.js`。
3. 列表中音源名称显示为 **超级聚合音源·融合版**，版本 3.5.0。
4. 启用后即可在搜索页选择该音源搜索（5 平台），播放时可查看歌词与封面，音质可在设置中选择到最高档。

> 同一 `@id`（`lx-fusion-mega-v3`）会覆盖旧版，无需手动删除 v3.4.0，导入即完成升级。

## 六、变更摘要（相对 v3.4.0）

| 类别 | 变更 |
|---|---|
| 能力声明 | `actions` 由 1 项扩展为 4 项（`musicUrl` / `search` / `lyric` / `pic`） |
| 新增链路 | 11 条（kg +3、mg +3、wy +2、tx +2、kw +1）；链路总数 11 → 22 |
| 新增平台直取 | 酷狗、咪咕从“跨平台同名回退”升级为“专用链路优先 + 回退兜底” |
| 音质 | 5 平台上探至 `master`，映射表全部补齐 |
| 试听拦截 | URL 特征库 + 原有字节/时长校验，双点位前置拦截 |
| 域名池 | 16 → 30 |
| 代码量 | 47,910 B → 76,516 B（+59.7%） |
| 元信息 | 新增 `@compatible`，`@description` / `@tag` 同步更新 |
| 不引入 | 三个混淆包、全部依赖密钥的接口 |
