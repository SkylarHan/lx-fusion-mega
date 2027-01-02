---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 9902376ebe9a245bb2d60c0ae043b80c_9fcf8db7fbba11f1b7a2525400f8a581
    ReservedCode1: ai3v/ZWZh53Oc3QKR05ra5YfIVVsLXXdOH7iWv9L0m3Rba1Kp13k+HwQfs6wlFPS4Y0rVfIyni1yANfyoHWxcdHOKnAzj9dkJfBxideLpl4cFv9AbcekNOfBmA9+1BvS0lKoWX1TmtH0trJMYrwUwrEPd9MQMQ6vIPJilLEXVC3YB/bsBQEoCwv7U9Q=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 9902376ebe9a245bb2d60c0ae043b80c_9fcf8db7fbba11f1b7a2525400f8a581
    ReservedCode2: ai3v/ZWZh53Oc3QKR05ra5YfIVVsLXXdOH7iWv9L0m3Rba1Kp13k+HwQfs6wlFPS4Y0rVfIyni1yANfyoHWxcdHOKnAzj9dkJfBxideLpl4cFv9AbcekNOfBmA9+1BvS0lKoWX1TmtH0trJMYrwUwrEPd9MQMQ6vIPJilLEXVC3YB/bsBQEoCwv7U9Q=
---

# lx-fusion-mega · 洛雪音乐助手聚合音源（融合版）

把多个民间公开音源包（共三份）里实测可用的取流链路合并成一个音源：
网易云、酷我、QQ、酷狗、咪咕原生直取，取不到时跨平台同名回退，并在下发前校验音频是不是完整整首歌。

当前版本：**v3.6.0**

作者：[SkylarHan](https://github.com/SkylarHan)

## 特性

| 能力 | 说明 |
| --- | --- |
| 多链并发竞速 | 同平台多条上游同时请求，谁先返回**完整音轨**用谁，单条失效不影响整体；37 条链路覆盖五平台 |
| 窗口打分择优（v3.6.0） | 首个成功后仍等 240ms 收集候选，按「池位置 / 可信标记 / 首字节耗时 / 音频总字节数 / 健康评分」五项加权取最优，避免先到但档位低的链路顶掉更可信链路 |
| 真实首字节测速 | 不信任接口自报速度，用 `Range` 请求实测首字节，避免"接口秒回、播放器卡住" |
| 完整时长校验（v3.4.0） | 读取 `Content-Range` 拿音频总字节数，折算时长不足原曲 85% 判为试听片段并淘汰 |
| 双重试听拦截（v3.5.0） | 在字节/时长校验前再加一层 `isTrialUrl` URL 特征库，两个点位前置拦截，宁可多拒一条链也不把试听片段交给播放器 |
| 音频头魔数校验（v3.6.0） | 探测时取回真实首字节，识别 `ID3/fLaC/OggS/RIFF/ftyp/MPEG` 等封装；Content-Type 被上游谎报成 `audio/mpeg` 时也能拒掉 HTML/JSON 错误页 |
| 五平台搜索（v3.5.0） | `wy` / `tx` / `kw` / `kg` / `mg` 均实现搜索并按关键词相关性重排，酷狗咪咕失败时回退网易云 |
| 歌词与封面（v3.5.0） | 5 平台歌词（含翻译/罗马音结构）与封面直链，失败降级为空歌词与 `null`，不打断播放 |
| 酷狗咪咕专用链路（v3.5.0） | 酷狗 3 条（含本地 MD5 签名的 v5 网关）、咪咕 3 条（listen-url v2.4 / v3.0 / 网页端），不再只靠跨平台回退 |
| 跨平台同名回退 | 本平台无版权或全链路失效时，按「歌名 + 歌手 + 时长」打分改投其他平台 |
| 严格匹配防错版 | 分词打分 + 版本标签降权（伴奏、翻唱、DJ 版自动扣分），默认阈值 0.68 |
| 内置网易云搜索 | 不依赖上游排序，脚本侧按关键词相关性重排 |
| 多级缓存 | 直链 45 分钟（含 20 分钟验活）、搜索结果 10 分钟、跨平台映射 12 小时 |
| 失败冷却 | 单链路连续失败 3 次冷却 90 秒；另有健康评分实时降权，连败未达阈值的链路当波就被挤出第一波 |

## 下载与发行版

正式版本统一通过 GitHub Releases 发布，建议从最新发行版页面获取，按版本号取对应脚本资产：

| 入口 | 地址 |
| --- | --- |
| 最新发行版 | https://github.com/SkylarHan/lx-fusion-mega/releases/latest |
| v3.6.0 脚本直链 | https://github.com/SkylarHan/lx-fusion-mega/releases/download/v3.6.0/lx-fusion-mega-v3.6.0.js |

配套文档：

- 发行说明（v3.6.0）：[docs/release-notes-v3.6.0.md](docs/release-notes-v3.6.0.md)，含 15 条新增后端与逐条采纳依据、明确不引入的清单及理由。
- 静态校验结果（v3.6.0）：[docs/static-check-v3.6.0.md](docs/static-check-v3.6.0.md)，含语法检查、32 项内部函数自检、17 项离线 mock 运行时验证与脱敏/红线扫描。
- 发行说明（v3.5.0）：[docs/release-notes-v3.5.0.md](docs/release-notes-v3.5.0.md)，含该轮改造项、逐条落地情况、兼容范围与已知限制。
- 静态校验结果（v3.5.0）：[docs/static-check-v3.5.0.md](docs/static-check-v3.5.0.md)，含语法检查与 51 项静态能力自检。
- 发行说明（v3.4.0）：[docs/release-notes-v3.4.0.md](docs/release-notes-v3.4.0.md)，含该版本的核心修复与回归实测结果。
- 版本历史：[CHANGELOG.md](CHANGELOG.md)，按版本记录全部变更与设计取舍。

三步导入：

1. **下载脚本**：从上面 v3.6.0 直链（或发行版页面的 Assets）下载 `lx-fusion-mega-v3.6.0.js`，本地保存后**不要重命名为 `.txt`**。
2. **导入自定义源**：打开洛雪音乐助手 → 设置 → 自定义源 → 导入该 `.js` 文件，并只启用这一个源（不要与其他聚合音源同时勾选，否则多个脚本会抢答同一次请求）。
3. **验证可播**：随机播放几首热门歌曲（含一首无版权需跨平台的歌），确认能正常出声；升级后清理一次歌曲缓存，旧直链可能仍是上一版留下的短片段。

## 安装

1. 下载 [src/lx-fusion-mega.js](src/lx-fusion-mega.js)。
2. 洛雪音乐助手 → 设置 → 自定义源 → 导入该 `.js` 文件。
3. 只启用这一个源，不要与其他聚合音源同时勾选（会造成多个脚本抢答同一次请求）。
4. 升级后请清理一次歌曲缓存，旧直链可能是上一版留下的短片段。

## 目录结构

```
lx-fusion-mega.js        当前发布版脚本（可直接导入洛雪）
src/lx-fusion-mega.js    开发主干（与根目录同步）
releases/                历史版本归档
docs/使用说明.md          面向使用者的说明与实测数据
docs/upstream-apis.md    依赖的上游接口清单与可用性记录
docs/release-notes-v3.6.0.md   当前版本改造说明（逐项落地情况与不引入清单）
docs/static-check-v3.6.0.md    当前版本静态校验结果
CHANGELOG.md             版本演进
DISCLAIMER.md            免责声明（使用前必读）
```

## 实测数据（v3.4.0）

下表是 v3.4.0 的联网回归数据。v3.5.0 / v3.6.0 保留同一套取流与校验逻辑（v3.6.0 只增加候选链路与择优逻辑，
成功判据一项未放宽），因此仍可作为取流部分的参考。
需要明确：v3.6.0 新增的 15 条后端只做了静态契约审计，未做联网出声验证，实际可用性请以客户端中的表现与上游服务状态为准；
它们全部要通过 URL 合法性、试听特征、HTTP 状态、Content-Type、音频头魔数与完整时长六道校验才会被下发。

判定标准不是「能不能播」，而是跟随重定向后取音频总字节数，按 128kbps 折算时长是否达到原曲时长。

| 用例 | 结果 | 耗时 | 命中链路 | 音频体积 |
| --- | --- | --- | --- | --- |
| 网易云《多余的解释》 | 通过 | 626ms | bileizhen | 10.52MB |
| 网易云《我想念》 | 通过 | 357ms | bileizhen | 8.57MB |
| 网易云《晴天》（版权受限） | 通过 | 1075ms | 回退酷我 | 10.29MB |
| 网易云《孤勇者》 | 通过 | 291ms | bileizhen | 9.77MB |
| 网易云《起风了》 | 通过 | 382ms | injahow | 12.43MB |
| 网易云《江南》 | 通过 | 1542ms | 回退酷我 | 10.19MB |
| 酷我《多余的解释》 | 通过 | 145ms | 原生 | 10.29MB |
| QQ《多余的解释》 | 通过 | 5381ms | vkeys | 10.29MB |
| 酷狗《多余的解释》 | 通过 | 465ms | 回退 | 10.52MB |
| 咪咕《孤勇者》 | 通过 | 634ms | 回退 | 9.77MB |

10/10 均为完整音轨。修复前后同一批接口的对照见 [docs/使用说明.md](docs/使用说明.md)。

## 设计取舍

- **宁可跳过，不放试听**：某首歌所有链路都只给 30 秒片段时，脚本判定不可用并切下一首，而不是把片段交给播放器。
- **不内置任何密钥**：全部走第三方公开接口，项目内不含 `apikey` / `token` / `cookie` 等凭据，也不需要用户填卡密。
- **慢链路留时间**：竞速判据变成「完整出声才算成功」后，慢链路需要时间接手，因此单链路超时放宽到 8～15 秒，单首歌最坏 5～8 秒出结果。

## 已知边界

- 网易云缺版权的歌（如周杰伦大量作品）本平台确实取不到原版，回退命中的是其他平台版本，音质与专辑信息可能不完全一致。
- 冷门曲、纯音乐可能匹配到翻唱版本。
- 所有上游均为第三方公开接口，随时可能限流、变更或下线，脚本内置冷却但无法保证长期可用。

## 免责声明

本项目仅供个人学习与技术研究，不存储、不托管、不转码任何音频内容，也不提供任何破解手段。
使用前请阅读 [DISCLAIMER.md](DISCLAIMER.md)。若你是版权方并认为本项目存在问题，请提交 issue，会尽快处理。

## License

[MIT](LICENSE)
*（内容由AI生成，仅供参考）*
