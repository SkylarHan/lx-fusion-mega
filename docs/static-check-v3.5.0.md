# 超级聚合音源·融合版 v3.5.0 静态校验结果

## 一、校验环境

| 项目 | 值 |
|---|---|
| 操作系统 | Windows 11 |
| Node.js | v22.12.0 |
| 校验日期 | 2026-12-27 |
| 被检文件 | 超级聚合音源-融合版-v3.5.0.js |
| 文件规模 | 70,243 字符 / 2,172 行 / 76,516 字节 |
| SHA256 | `AC292FED48B4EF4A1117B08C3AB07F8E363ACAF2FFAB52B8EABFF16B8BC03594` |

校验手段分为三层：

1. **语法层**：`node --check` 静态解析，确认无语法错误。
2. **结构层**：在 Node 的 `vm` 沙箱中构造 `globalThis.lx` 桩（`EVENT_NAMES` / `request` / `on` / `send`），真实执行整个音源脚本，捕获 `inited` 事件与 `request` 处理器，从内部读取 `QUALITY_ORDER`、`SUPPORT_SOURCE`、`buildChains()` 等符号。
3. **行为层**：把 `request` 桩设为“回调立即返回网络不可达”，验证断网时歌词、封面、缺参请求的降级行为是否按设计返回而不是抛错崩栈。

## 二、第一层：语法检查

```
node --check 超级聚合音源-融合版-v3.5.0.js
exit=0
```

结论：通过。无重复 `const` 声明、无未闭合块、无保留字误用。

## 三、第二层与第三层：51 项静态能力自检

### 3.1 混淆包与私有配置零引入（9 项）

被扫描的关键字符串：`ynx.de5.net`、`yuafeng`、`molan.guoyue2010.cn`、`SERVER_SCRIPT_CONFIG`、`KEY_VAULT`、`keyvault`、`x-nonce`、`signSalt`、`fingerprint`。

| 检查项 | 结果 |
|---|---|
| 零引入 `ynx.de5.net`（玉宁熙域名） | PASS |
| 零引入 `yuafeng`（玉宁熙关联域名） | PASS |
| 零引入 `molan.guoyue2010.cn`（墨澜域名） | PASS |
| 零引入 `SERVER_SCRIPT_CONFIG`（洛雪独家 V9 远端配置入口） | PASS |
| 零引入 `KEY_VAULT` / `keyvault`（外部密钥库依赖） | PASS |
| 零引入 `x-nonce`（需要签名的私有接口痕迹） | PASS |
| 零引入 `signSalt` / `fingerprint`（远端下发签名材料） | PASS |

结论：三个混淆包与一切依赖私有密钥/远端签名材料的实现均未进入产物。

### 3.2 加载与注册结构（12 项）

| 检查项 | 结果 | 实测值 |
|---|---|---|
| 沙箱加载无异常 | PASS | 无异常栈 |
| `inited` 事件已发送 | PASS | 捕获到 `inited` |
| 注册平台数 = 5 | PASS | `wy, tx, kw, kg, mg` |
| wy `actions` = lyric,musicUrl,pic,search | PASS | 四项齐全 |
| kw `actions` = lyric,musicUrl,pic,search | PASS | 四项齐全 |
| tx `actions` = lyric,musicUrl,pic,search | PASS | 四项齐全 |
| kg `actions` = lyric,musicUrl,pic,search | PASS | 四项齐全 |
| mg `actions` = lyric,musicUrl,pic,search | PASS | 四项齐全 |
| request 处理器已注册 | PASS | 单处理器覆盖四类 action |
| 未知 action 正常拒绝 | PASS | 返回 `action not support: xxx` |
| `musicUrl` 缺歌曲信息时报错 | PASS | 返回 `缺少歌曲信息` |
| 无 `actions: ['musicUrl'],` 残留（假声明清理） | PASS | 0 处命中 |

各平台声明音质（`qualitys`）：

| 平台 | 音质序列 | 含 master |
|---|---|---|
| wy | 128k / 192k / 320k / flac / hires / flac24bit / atmos / atmos_plus / master | PASS |
| kw | 128k / 192k / 320k / flac / hires / flac24bit / atmos / atmos_plus / master | PASS |
| tx | 128k / 320k / flac / hires / flac24bit / atmos / atmos_plus / master | PASS |
| kg | 128k / 320k / flac / hires / flac24bit / atmos / master | PASS |
| mg | 128k / 320k / flac / hires / flac24bit / master | PASS |

### 3.3 密码学与工具函数（3 项）

| 检查项 | 结果 | 实测值 |
|---|---|---|
| `md5("abc")` 符合标准向量 | PASS | `900150983cd24fb0d6963f7d28e17f72` |
| `md5` 支持中文（UTF-8 编码正确） | PASS | `26419380669206de3273daddada360ea`（32 位十六进制） |
| `b64decode` 解码正确 | PASS | `5rSb6Zuq` → `洛雪` |

说明：纯 JS MD5 是酷狗 v5 签名链路的前置依赖，向量校验通过意味着签名输入不会因实现缺陷而失真。

### 3.4 试听双重拦截（8 项）

| 检查项 | 结果 | 实测值 |
|---|---|---|
| URL 特征拦截 `/trial/` | PASS | `https://cdn.x.com/trial/a.mp3` → true |
| URL 特征拦截 `_30` 片段命名 | PASS | `https://cdn.x.com/a_30.mp3` → true |
| 正常直链不被误杀（网易云） | PASS | `https://music.126.net/song/abc.mp3` → false |
| 正常直链不被误杀（QQ） | PASS | `https://ws.stream.qqmusic.qq.com/C400abc.m4a?guid=1` → false |
| 空链接判为拒绝 | PASS | `''` → true |
| 时长校验逻辑仍在（`checkDuration` + `DURATION_TOLERANCE`） | PASS | 命中 |
| `TINY_AUDIO_BYTES` 常量与用法仍在 | PASS | 命中 |
| `measureStream` 内已插入 URL 特征前置拦截 | PASS | 命中 `if (isTrialUrl(url)) return { ok: false, reason: 'URL含试听特征' }` |

说明：v3.4 的“字节数 + 推算时长 + 最低码率”防线完整保留，新增的 URL 特征拦截在其之前执行，形成“先看命名特征、再看实际字节与时长”的双重判定。

### 3.5 链路池（5 项）

| 检查项 | 结果 | 实际链路 |
|---|---|---|
| wy 链路 ≥ 7 | PASS（7 条） | `bileizhen-wy`、`injahow-wy`、`meting-wy`、`haitangnet-wy`、`haitang-wy`、`cenguigui-wy`、`resolve-wy` |
| kw 链路 ≥ 4 | PASS（4 条） | `kuwo-sign`、`nianxin-kw`、`haitang-kw`、`resolve-kw` |
| tx 链路 ≥ 5 | PASS（5 条） | `vkeys-geturl`、`xunhuisi-tx`、`vkeys-link`、`suol-tx`、`resolve-tx` |
| kg 专用链路 ≥ 3 | PASS（3 条） | `kg-v5`、`kg-official`、`kg-resolve` |
| mg 专用链路 ≥ 3 | PASS（3 条） | `mg-v24`、`mg-v30`、`mg-playinfo` |

说明：v3.4 中 kg / mg 在 `buildChains()` 内直接 `return []`，只能走跨平台同名回退；本轮两平台均获得 3 条专用链路，且按音质参数实时构建。链路总数由 11 条（wy 5 / kw 3 / tx 3 / kg 0 / mg 0）增至 22 条（wy 7 / kw 4 / tx 5 / kg 3 / mg 3）。

### 3.6 歌词 / 封面 / 搜索实现（7 项）

| 检查项 | 结果 | 实测值 |
|---|---|---|
| `getLyric` 为函数 | PASS | function |
| `getPic` 为函数 | PASS | function |
| `searchKugou` 为函数 | PASS | function |
| `searchMigu` 为函数 | PASS | function |
| 断网时 `lyric` 返回空歌词对象 | PASS | `{"lyric":"","tlyric":"","rlyric":"","lxlyric":""}` |
| 断网时 `pic`（kg）返回 `null` | PASS | null |
| `@version` = 3.5.0 且 `@compatible` 存在 | PASS | 头部元信息命中 |

### 3.7 域名池（2 项）

| 检查项 | 结果 | 实测值 |
|---|---|---|
| 后端域名数量 ≥ 25 | PASS | 30 个 |
| 相对 v3.4.0 的增量为纯新增（无删除） | PASS | +14 / -0 |

完整域名清单（30 个）：

| 域名 | 所属 |
|---|---|
| `music.163.com` | 网易云（搜索 / 歌词 / 封面 / 取链） |
| `api.bileizhen.top` | 网易云链路 |
| `api.injahow.cn` | 网易云链路 |
| `metingapi.nanorocky.top` | 网易云 Meting 链路 |
| `api.cenguigui.cn` | 网易云备用（新增） |
| `search.kuwo.cn` | 酷我搜索 |
| `nmobi.kuwo.cn` | 酷我取链 |
| `www.kuwo.cn` | 酷我网页端 |
| `m.kuwo.cn` | 酷我移动端歌词/封面（新增） |
| `music.haitangw.cc` | 酷我链路 |
| `musicapi.haitangw.net` | 酷我链路 |
| `music.nxinxz.com` | 酷我念心链路 |
| `c.y.qq.com` | QQ 搜索 / 歌词 / 封面 |
| `y.qq.com` | QQ 网页端 |
| `y.gtimg.cn` | QQ 封面 CDN（新增） |
| `api.vkeys.cn` / `vkeys.cn` | QQ 链路 |
| `api.xunhuisi.store` | QQ 链路 |
| `ws.suol.cc` | QQ 备用（新增） |
| `gateway.kugou.com` | 酷狗 v5 取链（新增） |
| `wwwapi.kugou.com` | 酷狗官方 getdata（新增） |
| `www.kugou.com` | 酷狗网页端（新增） |
| `mobilecdn.kugou.com` | 酷狗移动端搜索（新增） |
| `krcs.kugou.com` | 酷狗歌词检索（新增） |
| `lyrics.kugou.com` | 酷狗歌词下载（新增） |
| `app.c.nf.migu.cn` | 咪咕 listen-url v2.4 / 搜索（新增） |
| `app.c.vip.migu.cn` | 咪咕 listen v1.0（新增） |
| `music.migu.cn` | 咪咕网页端接口（新增） |
| `musicserver.haitangw.cc` | 通用 resolve-url（新增） |
| `github.com` | 项目主页（更新检查类地址） |

## 四、汇总

```
通过 51 / 51，失败 0
退出码 0
```

## 五、校验边界（如实说明）

1. **本轮未做全平台联网实测。** 上述校验在沙箱中把网络层替换为“立即返回不可达”，验证的是脚本自身的结构、签名计算、链路注册、降级与拦截逻辑；上游接口（酷狗 v5 网关、咪咕 listen-url、海棠 resolve、suol 等）的真实可用性随服务方策略变化，需在实际客户端中观察。
2. **会员/付费曲目行为未覆盖。** 无登录态下最高音质与 VIP 曲目可能只返回试听片段，此时双重拦截会判负并逐级降档，最终可能提示“无可播放链路”，属设计内行为，未在联网条件下逐一验证。
3. **酷狗 v5 签名依赖的常量来自公开实现**，若服务方更换密钥或调整参数校验，`kg-v5` 会失败并自动落到 `kg-official` / `kg-resolve`，整体可用性不受单条链路影响。
4. **未改动任何已安装客户端**：全程未写入、未替换客户端目录下的任何文件，产物为独立单文件音源，导入即可使用。
