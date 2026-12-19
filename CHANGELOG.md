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
