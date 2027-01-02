# 超级聚合音源·融合版 v3.6.0 改造说明

| 项目 | v3.5.0（基线） | v3.6.0 |
| --- | --- | --- |
| 版本 | 3.5.0 | **3.6.0** |
| 字节数 | 76,516 | **95,246** |
| 字符数 | 70,243 | **84,929** |
| 行数 | 2,171 | **2,607** |
| SHA256 | AC292FED…BC03594 | **31E250C81A114B70212967398F3CA8F7C9309DC87BD6F7BD17C9B0084C771D60** |
| 平台数 | 5（wy/tx/kw/kg/mg） | 5（未变） |
| action | musicUrl/search/lyric/pic | 4 类（未变） |
| 后端链路 | 22 | **37**（新增 15） |
| 域名 | 30 | **35**（新增 5，无删除） |
| 作者 | SkylarHan | SkylarHan |

---

## 一、改造目标

在**不改变客户端契约**（source 白名单、action 类别、音质档位）的前提下，吸收同批 27 个第三方音源中「可静态审计、契约明文、无密钥、无 IP 直连」的部分：

1. 扩充每个平台的备用后端，降低单一网关失效导致的「加载出错」；
2. 把竞速判据从「谁先返回」升级为「谁在窗口内综合得分最高」，减少「先到但音质档位低 / 体积偏小」的链路顶掉更可信链路；
3. 在 URL 特征与完整时长两道防线之外，补一道**音频头魔数校验**，拦截 Content-Type 谎报的 HTML/JSON 错误响应。

---

## 二、新增后端（15 条，逐条列出契约与依据）

新增后端全部挂在既有五个平台下，**未新增任何 source**，全部为「平台 ID → 直链」明文契约，无一携带密钥。

### 2.1 网易云（wy，10 条，新增 3）

| 链路 ID | 接口契约 | 采纳依据 |
| --- | --- | --- |
| `gdstudio-wy` | `music-api.gdstudio.xyz/api.php?types=url&source=netease&id=&br=`，返回 `{url}` | 非常刀 v5、宇宙音源 v1.0.3、杰翔 2.5.0、屿溪终章修复V1 均调用同一接口，参数全明文、无签名、无密钥 |
| `qijieya-wy` | `api.qijieya.cn/meting/?server=netease&type=url&id=&br=`，标准 Meting 契约 | 宇宙音源 v1.0.3、屿溪终章修复V1、轻量音源 2.1.0 使用；Meting 是公开稳定契约 |
| `bugpk-wy` | `api.bugpk.com/api/163_music?type=json&ids=&level=`，返回带 `url` 的 JSON | 宇宙音源 v1.0.3、杰翔 2.5.0、星尘 V1.1.0、栖弦 Dev1.1.2 使用；`level` 语义与既有 `PHP_LEVEL` 一致 |

### 2.2 QQ 音乐（tx，9 条，新增 4）

| 链路 ID | 接口契约 | 采纳依据 |
| --- | --- | --- |
| `gdstudio-tx` | `types=url&source=tencent&id=<songmid>&br=` | 同上 GD Studio 契约，songmid 直取 |
| `qijieya-tx` | `server=tencent&type=url&id=<songmid>&br=` | 同上 Meting 契约 |
| `tang-tx` | `tang.api.s01s.cn/music_open_api.php?mid=<songmid>`，返回体按 `song_play_url_pq/sq/hq/standard` 分档 | 星尘 V1.1.0、栖弦 Dev1.1.2 使用。**分档字段名即音质档位**，可避免「请求 320k 却拿到 128k」；实现按音质偏好顺序取字段，取不到再回落到 `url` 字段 |
| `lzmhhh-tx` | `music.lzmhhh.com/api/music/url`，POST **表单** `{id, type:'qq'}`，返回 `{url}` | 星尘 V1.1.0、栖弦 Dev1.1.2、轻量音源 2.1.0 使用。该接口只接受 `application/x-www-form-urlencoded`，用 JSON 体会返回无直链，因此新增 `httpPostForm` 配套 |

### 2.3 酷我（kw，6 条，新增 2）

| 链路 ID | 接口契约 | 采纳依据 |
| --- | --- | --- |
| `gdstudio-kw` | `source=kuwo&id=<纯数字 rid>&br=` | 同上；实现中 `plainIdOf` 会剥掉客户端可能带的 `MUSIC_` 前缀，其余链路不认该前缀 |
| `qijieya-kw` | `server=kuwo&type=url&id=<rid>&br=` | 同上 Meting 契约 |

### 2.4 酷狗（kg，7 条，新增 4）

| 链路 ID | 接口契约 | 采纳依据 |
| --- | --- | --- |
| `nianxin-kg` | `music.nxinxz.com/kgqq/kg.php?id=<hash>&level=&type=mp3` | 杰翔 2.5.0 使用；`level` 与 `PHP_LEVEL` 同义，hash 直取 |
| `haitangsvip-kg` | `music.haitangw.cc/kgqq1/kg.php?type=mp3&id=<hash>&level=` | 裤佬 SVIP v3.1.0 / 杰翔 2.5.0 使用的另一套网关。与上一条不同域名，**两条不共享冷却状态** |
| `gdstudio-kg` | `source=kugou&id=<hash>&br=` | 同上 GD Studio 契约，酷狗侧认 hash |
| `qijieya-kg` | `server=kugou&type=url&id=<hash>&br=` | 同上 Meting 契约 |

### 2.5 咪咕（mg，5 条，新增 2）

| 链路 ID | 接口契约 | 采纳依据 |
| --- | --- | --- |
| `gdstudio-mg` | `source=migu&id=<copyrightId>&br=` | 同上 GD Studio 契约 |
| `qijieya-mg` | `server=migu&type=url&id=<copyrightId>&br=` | 同上 Meting 契约 |

> 新增后端均**未设 `trust` 标记**，只按链路池末尾的低信任档参与竞速；打分公式里 `trust` 缺席会少 6 分，因此除非前面所有链路都失败，新后端不会抢到主位置。

---

## 三、新增能力（5 项）

### 3.1 音频头魔数校验（第三道防线）

- 位置：`sniffAudioHead`（探测流程内）、`measureStream`
- 逻辑：探测请求的 `Range` 由 `bytes=0-1` 扩到 `bytes=0-63`，取回真实首字节后识别
  `ID3` / `fLaC` / `OggS` / `RIFF` / `ADIF` / `ADTS` / `ftyp`（mp4 系） / MPEG 帧同步（`0xFF` + `0xE0` 掩码）。
- **只拒绝「确证不是音频」的响应**：HTML（`<` 开头）、JSON（`{` / `[` 开头或已被解析成对象）、
  `error|refuse|fail|forbidden|not found|unauthorized` 开头的错误文本。
- 认不出封装时返回 `unknown` 并放行，避免把少见但正常的音轨误杀。
- 依据：同批音源中普遍存在「上游 502/无版权时返回 HTML 页面或 JSON 错误体」的路径，而这类响应
  字节数很短，旧版若拿不到 `Content-Range`，时长校验会直接判 `unknown` 放过，最终表现为播放器
  「音频加载出错」。Content-Type 可被上游谎报（实测部分 PHP 网关固定回 `audio/mpeg`），因此必须看真实字节。

### 3.2 采集窗口综合打分择优（竞速内核改造）

- 位置：`scoreCandidate` + `raceScored`（`raceByTtfb` / `raceGroup` 改为薄封装）
- 逻辑：首个链路成功后不立刻结算，在 `RACE_GATHER_MS = 240ms` 窗口内继续收集候选；
  窗口结束或所有链路都给出结论时立即结算，按五项加权取最高分：
  1. 链路池位置（`(20 - index) * 2`，越靠前越可信）
  2. `trust` 标记（+6）
  3. 真实首字节耗时（`max(0, 6 - ttfb/500)`）
  4. 探测到的音频总字节数（`min(6, total/3MB*6)`，越大越可能完整）
  5. 链路健康评分 `rating`（×2，连续失败会掉分）
- **不放宽任何成功判据**：URL 合法、无试听特征、HTTP 200/206、Content-Type 非 JSON/HTML、
  音频头魔数正常、长度够整首歌，全部保留。
- 依据：候选后端扩容到 37 条后，「第一个回话的」与「最该用的」相关性进一步下降；240ms 的窗口小于
  人耳可感知的加载延迟阈值，但足以让优先级更高的链路反超。

### 3.3 首波链路按健康评分排序

- 位置：`runChains`
- 逻辑：在「未冷却」集合内部按 `rating` 降序做**稳定排序**（同分保持链路池原顺序），再取前
  `RACE_WAVE = 3` 条并发（旧版 2 条）。
- 依据：旧版只有「失败 3 次触发 90s 冷却」一档降级，链路是「断崖式」失效的；排序后连败 1~2 次的
  链路当波就被挤出，不必等冷却阈值，同时并发档位从 2 提到 3 抵消候选变多带来的波次变深。

### 3.4 试听特征表扩容

- 位置：`TRIAL_URL_PATTERNS`
- 新增：`/clip/`、`/sample/`、`/partial/`、`?trial=1|true|yes`、`?audition=…`、`?preview=…`、`/试听/`。
- 依据：候选源里出现过上述片段命名。**刻意不收**裸 `30` / `60` 这类纯数字特征——`320k` 等正常标记
  会被误判，误杀完整音轨比漏放片段更伤体验（漏放的还有时长校验兜底）。

### 3.5 表单编码 POST 支持

- 位置：`httpPostForm`
- 依据：`lzmhhh-tx` 只接受 `application/x-www-form-urlencoded`；JSON 请求体会被当成空参返回无直链。

---

## 四、明确保留（v3.5.0 已验证的核心优势，一项未删）

| 能力 | 实现位置 | 状态 |
| --- | --- | --- |
| 真实音频首字节测速选路 | `measureStream` / `speedStore` / `wyFastUrl` | 保留，`Range` 由 2 字节扩到 64 字节 |
| 多上游并发竞速 | `raceScored` / `runChains` | 保留，改为窗口打分择优 |
| 严格打分防错版 | `bestMatch` / `MATCH_THRESHOLD 0.68` / `LOOSE_THRESHOLD 0.45` | 原样保留 |
| URL 特征 + 完整时长双重试听拦截（30/60 秒） | `isTrialUrl` / `checkDuration`（`DURATION_TOLERANCE 0.85`、`MIN_BITRATE_BPS 64000`） | 原样保留并加固 |
| 五平台搜索相关性排序 | `rankByKeyword` / `handleSearch` / `searchKugou` / `searchMigu` | 原样保留 |
| 歌词与封面接口 | `getLyric` / `getPic` | 原样保留 |
| 映射缓存 | `mapStore`（`MAP_TTL_MS 12h`） | 原样保留 |
| 链接时效校验 | `CACHE_TTL_MS 45min` / `CACHE_VERIFY_MS 20min` / `lengthStore` | 原样保留 |
| 酷狗 v5 参数签名 | `KG_V5_SIGN_A` / `KG_V5_KEY_SEED` / `kgV5Url` | 原样保留（既有公开算法常量，非新增凭据） |
| 酷我签名链 | `kwSign`（`convert_url_with_sign`） | 原样保留 |
| 咪咕 listen-url v2.4 / v3.0 / playinfo | `mgListenV24` / `mgListenV22` / `mgPlayInfo` | 原样保留 |
| 跨平台同名回退 | `crossPlatformUrl` | 原样保留 |
| 音质降级 | `degradeQuality` | 原样保留 |

---

## 五、不引入 / 未采纳（逐条说明依据）

### 5.1 混淆或服务端下发脚本：零引用（9 个）

`fish_music`、`墨澜`、`六源合`、`独家音源v9`、`玉宁熙`、`aya`、`小Q`、`念心`、`三音源融合V9.9.9`。

依据：这 9 个脚本的真实取流地址与凭据在运行时才由混淆载荷 / 远程配置解出（`_0x` 标识符数量级从
163 到 69,198 不等，部分含 8~27 段 base64 密文载荷或阿拉伯字符标识符），静态审计无法确认行为、
无法确认是否会外发设备信息，也无法确认其凭据来源。本文件不含它们的任何域名、路径或字段。

### 5.2 需要密钥 / 令牌 / 注册网关

依据：违反「零凭据」红线，且这类线路自身有调用上限与 429/502 历史，接进来只会把失败率带进主路径。
本文件内**不存在任何密钥常量**（仅酷狗 v5 的公开算法常量与既有空值占位字段保留）。

### 5.3 IP 直连后端

依据：无域名即无法做来源判别、健康度归因与冷却隔离，证书链也不受控；即使响应是明文，
也不满足「可审计」要求。

### 5.4 汽水（qs）/ 抖音 / 火山车机

**结论：不引入，且不把 qs 声明为 source。**

依据：
1. 洛雪客户端对自定义源 `source` 有硬编码白名单（`wy/tx/kw/kg/mg/local`），`qs` 会被客户端直接丢弃，
   声明它只会让客户端出现一个永远取不到流的面板。
2. 汽水 / 抖音侧按 `track_id`（int64）工作，与 wy 的 `songId`、tx 的 `songmid` 之间没有稳定映射，
   换算只能靠搜索，一旦搜错就是把别的歌交给播放器，与「严格打分防错版」正面冲突。
3. 汽水线路对非客户端请求返回风控码（`status_code 1000062`），历史实测取流成功率接近 0，
   属于「必然失败」而不是「偶发失败」。
4. 火山车机只有搜索端点能拿到 `track_id`，没有可用取流端点。

代码中以注释形式记录了上述 `songmid` 语义差异与失败风险（见「新增补充后端」段头的决策记录）。

### 5.5 「歌名搜索再取流」型接口

依据：返回不带可信 ID，只能靠歌名撞，等于把错版风险交给上游。本版坚持只接「平台 ID → 直链」，
跨平台同名回退仍走 v3.5.0 的严格打分路径。

### 5.6 档位参数语义不明的接口

依据：参数含义无法从调用方代码确证（例如成对出现但档位取值冲突），猜参数等于制造静默失败，
宁可不接。

### 5.7 域名级冷却（考虑过，本期未实现）

依据：现有「按 `chain.id` 冷却 + 健康评分排序」已经能隔离失效网关；再叠一层按域名的冷却会连带
封掉同域下仍然健康的链路（例如同一网关同时服务 kg 与 kw），收益不确定而风险明确，故不做。
此条如实记录，避免后续误以为已实现。

---

## 六、兼容性与已知限制

- **客户端契约未变**：`sources` 仍为 wy/tx/kw/kg/mg 五个，`actions` 仍为
  `['musicUrl','search','lyric','pic']`，音质档位沿用 v3.5.0 的 master/atmos_plus/atmos/hires 上探，
  目标版本 2.12.x 及以上的客户端行为不变。
- **新增后端为静态审计结论，未做联网出声验证**。它们全部经过「URL 合法性 + 试听特征 + HTTP 状态 +
  Content-Type + 音频头魔数 + 完整时长」六道校验才会被交给播放器，因此即便某条网关返回垃圾，
  结果也只是被淘汰，不会输出错误音频。
- 网易云快选（`wyFastUrl`）现在并发 10 条链路，每条只请求 64 字节，但仍属并发数上升；
  若观察到上游限流，可下调 `RACE_WAVE` 或在 `buildChains('wy')` 末尾裁剪。
- `RACE_GATHER_MS = 240ms` 是「多等一点换更好音质」的权衡；追求极限首响可调到 120ms 以内。

---

## 七、校验结论摘要

- `node --check`：通过
- 内部函数与链路池校验：32 项全部 PASS
- 离线 mock 运行时校验：17 项全部 PASS（五平台取链、source/action 注册、未知 action 拒绝、
  音频头 / 试听特征 / 片段长度三类防线）
- 脱敏与红线静态扫描：无命中（无本地路径、无会话目录名、无凭据、无 IP 直连、无 qs source）
- 详见 `docs/static-check-v3.6.0.md`
