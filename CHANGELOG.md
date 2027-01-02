---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 9902376ebe9a245bb2d60c0ae043b80c_a4a159d1fbba11f19b6352540072b1e8
    ReservedCode1: b3gjnBPDj1NLHkeexuzgqsqNfCHifEBytqCKKYEzoM9Ke+5oMZTpuxgwy/cLjP9ynON6xB5IpBsr0WaomXB7CwcJhU3j1Lgvzri82SNYnsZe2xK+YhhDZoUyy7oWwBOXlpJIrNIeqeL8I1p3ps7TCJjvEHl8QHGMVC7kvZyLV8bG8itAV/VDWuJ8YeM=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 9902376ebe9a245bb2d60c0ae043b80c_a4a159d1fbba11f19b6352540072b1e8
    ReservedCode2: b3gjnBPDj1NLHkeexuzgqsqNfCHifEBytqCKKYEzoM9Ke+5oMZTpuxgwy/cLjP9ynON6xB5IpBsr0WaomXB7CwcJhU3j1Lgvzri82SNYnsZe2xK+YhhDZoUyy7oWwBOXlpJIrNIeqeL8I1p3ps7TCJjvEHl8QHGMVC7kvZyLV8bG8itAV/VDWuJ8YeM=
---

# 更新日志

## v3.6.0（2027-01-02）

从「多上游竞速」扩到「多上游 + 择优」，并给可播性判定补上第三道防线。source、action、音质档位与 3.5.0 完全一致。

- 新增 15 条补充后端：`gdstudio-*`（五平台）、`qijieya-*`（五平台）、`bugpk-wy`、`tang-tx`、`lzmhhh-tx`、`nianxin-kg`、`haitangsvip-kg`；全部为明文 ID 契约、无密钥、无 IP 直连，不设 `trust` 只按低信任档参与竞速
- 新增 `sniffAudioHead` 音频头魔数校验：探测 `Range` 由 2 字节扩到 64 字节，识别 `ID3/fLaC/OggS/RIFF/ADIF/ADTS/ftyp/MPEG` 帧同步，只拒绝「确证非音频」的 HTML / JSON / 错误文本，认不出则放行
- 新增 `scoreCandidate` + `raceScored`：竞速由「首个成功即返回」改为「240ms 采集窗口内五项加权择优」（池位置、trust、首字节耗时、音频总字节数、健康评分），成功判据一项未放宽
- `runChains` 首波改为按健康评分稳定排序后取 3 条并发，连败未达冷却阈值的链路当波即被挤出
- 试听特征表追加 `/clip/`、`/sample/`、`/partial/`、`?trial=1`、`?audition=`、`?preview=`、`/试听/`；刻意不收裸 `30`/`60` 数字，避免误杀 `320k` 标记
- 新增 `httpPostForm`：支持只接受表单编码的解析接口（`lzmhhh-tx`）
- 域名池 30 → 35，链路总数 22 → 37（wy 10 / tx 9 / kw 6 / kg 7 / mg 5）
- 明确不引入混淆包（fish_music、墨澜、六源合、独家音源v9、玉宁熙、aya、小Q、念心、三音源融合V9.9.9）、需密钥或注册网关的线路、IP 直连后端
- 汽水（qs）不作为 source 声明：客户端 source 白名单硬编码，qs 会被丢弃；汽水/抖音按 track_id 工作、与 songmid 无可换算映射且返回风控码，故不引入，决策写入代码注释
- 校验：`node --check` 通过，50 项自检全部通过（语法 1 + 内部函数与链路池 32 + 离线 mock 运行时 17，详见 [docs/static-check-v3.6.0.md](docs/static-check-v3.6.0.md)）
- 改造依据逐条见 [docs/release-notes-v3.6.0.md](docs/release-notes-v3.6.0.md)

## v3.5.0（2026-12-27）

从「取流能用」扩到「搜索 / 歌词 / 封面 / 音质全通」，并把酷狗、咪咕从跨平台回退升级为专用链路。

- `actions` 由 `['musicUrl']` 扩为 `['musicUrl','search','lyric','pic']`，5 平台统一声明，声明与实现一一对应
- `handleSearch` 补 `kg` / `mg` 分支（酷狗移动端搜索、咪咕 `search_all.do`），失败回退网易云搜索
- 新增酷狗专用链路 3 条：`kg-v5`（本地 MD5 计算签名）、`kg-official`、`kg-resolve`；脚本内置纯 JS MD5，无第三方依赖
- 新增咪咕专用链路 3 条：`mg-v24`、`mg-v30`、`mg-playinfo`，id 兼容 6 种字段形态
- 音质上探 `master` / `atmos_plus` / `atmos` / `hires`，补齐 5 平台音质到上游参数的映射
- 新增 5 平台歌词（含翻译/罗马音结构）与封面接口，失败降级为空歌词与 `null` 封面，不打断播放
- 新增 `isTrialUrl` URL 特征拦截库，在 `measureStream` 与竞速执行体双点位前置拦截，与 v3.4 的字节/时长校验形成双重防线
- 域名池 16 → 30，链路总数 11 → 22（wy 7 / kw 4 / tx 5 / kg 3 / mg 3），单链路超时 9～13s，失败冷却 90s
- 头部新增 `@compatible` 声明适用客户端范围，`@description` / `@tag` 同步改为如实描述
- 未引入玉宁熙、墨澜、洛雪独家 V9 三个混淆包，未内置任何 `apikey` / `token` / 远端签名材料
- 校验：`node --check` 通过，51 项静态能力自检全部通过（详见 [docs/static-check-v3.5.0.md](docs/static-check-v3.5.0.md)）

## v3.4.0（2026-12-19）

修复「歌能播，但只播 30 秒 / 60 秒」的问题。根因是可播判据只看 Content-Type，
试听片段与完整音轨在响应头上完全一致，且试听片段首字节更快，稳定赢下竞速并被缓存。

- 新增 `measureStream`：`Range: bytes=0-1` + 跟随最多 5 跳重定向，从 `Content-Range` 取音频总字节数
- 新增 `checkDuration`：按最低码率 64kbps 推算音频最长时长，不足原曲 85% 判为试听片段
- 竞速判据由「读到任意音频字节」改为「读到完整音轨」，试听链淘汰后继续等完整链
- 新增 `lengthStore`：缓存命中先查真实字节数，判定为片段立即删缓存重新取流
- 时长未知时以 1.2MB 为下限拦截片段（30s/60s 片段通常 0.4～0.9MB）
- 时长单位统一归一到毫秒，兼容 `04:36` 形式的分:秒字符串
- 跨平台严阈值（0.68）无候选时增加二轮宽松匹配（阈值 0.45，要求歌名归一后完全一致）
- 跨平台缓存按平台分流（wy / kw），并对同平台候选降权 0.5，优先换平台取完整版
- 各链路超时放宽：bileizhen 13s、injahow 8s、meting 8s、haitangnet 12s、haitang 15s

回归：10/10 全部为完整音轨（8.5MB～12.4MB）。

## v3.3.0（2026-12-19）

修复「音频加载出错，5 秒后切换下一首」。

- 首字节探测补齐 `User-Agent` / `Referer`，避免可用链被误判失败
- 探测与可播校验接受 302 中转链（bileizhen / injahow / 酷我 PHP 均为 302 跳真实音频）
- 移除网易云官方外链兜底（无版权歌返回 `200 + text/html` 404 页面）
- 直链有效性检查加入页面路径黑名单，拦截 `y.qq.com/n/ryqq/songDetail/...` 这类详情页
- 直链缓存降到 45 分钟，超过 20 分钟先验活再用；`CACHE_VERIFY_MS` 新增
- 网易云只试 1 档音质，失败直接回退，避免 9 秒以上空转
- 新增 `wyInjahow` 链路，网易云链路池重排为 bileizhen → injahow → meting → haitangnet → haitang

回归：12/12 可播。

## v3.2.0（2026-12-19）

三目录融合版，加入测速与搜索排序。

- 三份公开音源包全量扫描，提取可用搜索与取流接口
- 新增 `measureTtfb` 首字节测速、`raceByTtfb` 并发竞速、`rankByKeyword` 搜索结果重排
- 新增网易云搜索（不依赖 GD Studio，规避 Cloudflare 429）
- 严格同名匹配 + 版本标签降权，默认阈值 0.68

## v2.0.0（2026-12-19）

基于一份大型公开音源包（68 个 js + 解压 250 个 js）的融合版。

- 新增 cyapi、海棠、念心、忆音、Meting 链路
- 新增并发竞速与 `probePlayable` 真实可播探测

## v1.0.0（2026-12-19）

基于另一份公开音源包（26 个 js，14 个一般 + 12 个优质）的首版聚合。

- 网易云 / 酷我 / QQ / 酷狗 / 咪咕原生取流
- 缓存、失败冷却、严格匹配、翻唱兜底
*（内容由AI生成，仅供参考）*
