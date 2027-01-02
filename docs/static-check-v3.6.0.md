# v3.6.0 静态校验结果

被测文件：`超级聚合音源-融合版-v3.6.0.js`（与 `src/lx-fusion-mega.js`、`releases/lx-fusion-mega-v3.6.0.js` 字节一致）

| 指标 | 值 |
| --- | --- |
| 字节数 | 95,246 |
| 字符数 | 84,929 |
| 行数 | 2,607 |
| SHA256 | `31E250C81A114B70212967398F3CA8F7C9309DC87BD6F7BD17C9B0084C771D60` |
| 换行 | LF（与 3.5.0 一致，无 BOM） |
| 运行时 | Node.js v24.15.0 |

---

## 一、语法校验

| 项 | 方法 | 结果 |
| --- | --- | --- |
| 语法正确性 | `node --check` | **PASS**（退出码 0） |
| 基线对照 | 对 3.5.0 基线同样执行 `node --check` | PASS（排除环境问题） |

---

## 二、离线 mock 运行时校验（17 项，全部 PASS）

在无网络环境下用桩对象模拟洛雪 `lx` 接口（`request` / `on` / `send`），执行真实脚本并触发真实请求链路：
上游接口返回构造好的 JSON，音频直链按不同形态返回，验证五平台取链与三类防线。

| # | 校验项 | 期望 | 实际 |
| --- | --- | --- | --- |
| 1 | `send(inited)` 调用次数 | 1 | 1 |
| 2 | `inited.status` | `true` | `true` |
| 3 | `sources` 列表 | wy/tx/kw/kg/mg | `["wy","tx","kw","kg","mg"]` |
| 4 | wy 的 `actions` | musicUrl/search/lyric/pic | 一致 |
| 5 | wy 的 `qualitys` | 9 档（含 master/atmos_plus/atmos/hires） | 一致 |
| 6 | 是否声明 `qs` source | 否 | `false` |
| 7 | wy `musicUrl` 取链 | 返回合法 URL | PASS |
| 8 | tx `musicUrl` 取链 | 返回合法 URL | PASS |
| 9 | kw `musicUrl` 取链 | 返回合法 URL | PASS |
| 10 | kg `musicUrl` 取链 | 返回合法 URL | PASS |
| 11 | mg `musicUrl` 取链 | 返回合法 URL | PASS |
| 12 | 未知 action | 拒绝 | `action not support: zzz` |
| 13 | 请求总数（可观测） | > 0 | 35 |
| 14 | 全部上游返回 HTML（谎报 `audio/mpeg`） | 全部被拒，不返回链接 | PASS（音频头校验拦下） |
| 15 | 全部上游 URL 含 `/trial/` | 全部被拒，不发探测 | PASS（试听特征拦下） |
| 16 | 全部上游只有 60 万字节 | 全部被拒 | PASS（完整时长拦下） |
| 17 | 正常形态回归 | 返回合法 URL | PASS |

> 14~16 项三种「坏形态」下最终均不返回任何直链，回退到跨平台同名匹配并按阈值失败，
> 说明三道防线都在生效、且没有把坏链接透传给播放器。

---

## 三、内部函数与链路池校验（32 项，全部 PASS）

经沙箱取回内部函数后逐项断言（`PASS_UNIT=32`，`FAILED_COUNT=0`）：

### 3.1 音频头魔数（9 项）

`magic_id3`、`magic_flac`、`magic_mp4`、`magic_ogg`、`magic_unknown_pass` —— 正常封装放行；
`magic_html_reject`（`非音频文件头(HTML)`）、`magic_json_reject`（`非音频文件头(JSON)`）、
`magic_obj_reject`（已解析成对象的 JSON）、`magic_errtext_reject`（`error: no copyright`）—— 全部拦下。

### 3.2 试听特征（7 项）

`trial_path`、`trial_30s`、`trial_clip`、`trial_sample`、`trial_flag` 命中；
`trial_normal_pass`（`/320k/abc.mp3`）、`trial_kbps_pass`（`/v1/320/abc.mp3`）不误杀。

### 3.3 完整时长（3 项）

`dur_ok`（8.8MB / 3分30秒 → 通过）、`dur_tiny_reject`（60 万字节 → `疑似试听片段(最长75s)`）、
`dur_unknown_len`（拿不到总长度 → 放行，交给上层判定）。

### 3.4 链路池统计与唯一性（2 项）

```
CHAINS wy=10 tx=9 kw=6 kg=7 mg=5 total=37
chain_id_unique  PASS（37 条链路 ID 无重复）
```

v3.5.0 为 22 条，新增 15 条。

### 3.5 打分择优（2 项）

- `score_prefers_trusted_complete`：可信 + 大体积 + 略慢（57.2）> 不可信 + 小体积 + 极快（44.8）
- `score_prefers_pool_order`：同条件下链路池头部（57.4）> 尾部（33.4）
  → 证明「先到」不再自动胜出，优先级与完整性参与决策。

### 3.6 平台 ID 归一（4 项）

`id_wy`（`1901371647`）、`id_tx_mid`（`0039MnYb0qxYhV`）、
`id_kw_strip`（`MUSIC_228908` → `228908`）、`id_kg_hash`（`HASH1`）。

### 3.7 URL 构造与无凭据（5 项）

逐条断言构造出的 URL **以 `https://` 开头且不含 `key=` / `token=` / `apikey`**：

```
https://music-api.gdstudio.xyz/api.php?types=url&source=netease&id=1901371647&br=320
https://api.qijieya.cn/meting/?server=tencent&type=url&id=0039MnYb0qxYhV&br=740
https://api.bugpk.com/api/163_music?type=json&ids=1901371647&level=exhigh
https://music.nxinxz.com/kgqq/kg.php?id=HASH1&level=exhigh&type=mp3
https://music.haitangw.cc/kgqq1/kg.php?type=mp3&id=HASH1&level=exhigh
```

### 3.8 分档字段顺序（1 项）

`tang_fields_order`：flac 请求优先 `song_play_url_sq` > `pq` > `hq`。

---

## 四、脱敏扫描（无命中）

| 关键词 / 模式 | 命中 |
| --- | --- |
| 本地绝对路径（含盘符的完整路径） | 0 |
| 用户漫游配置目录关键字 | 0 |
| 会话工作目录名 | 0 |
| 客户端外壳 / 引擎内部标识 | 0 |
| 用户名目录关键字 | 0 |

作者署名 `SkylarHan`、主页 `https://github.com/SkylarHan` 保留（与 3.5.0 一致）。文件末尾无调试输出残留、
`DEV_ENABLE` 为 `false`。

---

## 五、安全红线扫描

| 项 | 结果 |
| --- | --- |
| 9 个混淆 / 服务端下发脚本是否被引用 | **零引用**：其名称仅出现在说明性注释中，代码、请求路径、域名一律未出现 |
| 硬编码密钥 / 签名盐 / 设备指纹常量 | **0 处**（除既有酷狗 v5 公开算法常量与一个空值占位字段 `token: ''` 外无密钥类字符串） |
| 打码 / 验证码识别令牌 | 0 |
| 请求头密钥（`X-Api-Key` / `X-Card-Key` 等） | 0 |
| 需要注册网关或授权码的域名 | 0 |
| IP 直连（`https://<ip>`） | **0 处** |
| 是否把 `qs` 声明为 source | **否**（`sources` 仅 5 个平台） |
| 是否新增客户端不支持的 action | 否（仍为 musicUrl/search/lyric/pic） |
| 是否含 `app.asar` 或音频文件 | 否（单文件脚本，无二进制） |

---

## 六、域名与后端统计

| 项 | v3.5.0 | v3.6.0 |
| --- | --- | --- |
| 唯一域名 | 30 | **35** |
| 后端链路 | 22 | **37** |
| wy | 7 | 10 |
| tx | 5 | 9 |
| kw | 4 | 6 |
| kg | 3 | 7 |
| mg | 3 | 5 |

新增域名（5 个，无删除）：

```
music-api.gdstudio.xyz
api.qijieya.cn
api.bugpk.com
tang.api.s01s.cn
music.lzmhhh.com
```

---

## 七、结论

- 语法、五平台取链、source/action 注册、三道试听与可播性防线、链路池唯一性、打分择优、ID 归一、
  URL 无凭据、脱敏与红线扫描：**全部通过**。
- 新增后端为静态审计结论，未做联网出声验证；但其输出必须通过六道校验，最坏结果是「该链路被淘汰」，
  不会把错误音频交给播放器。
- 未发布 `app.asar`，未触碰任何音频文件。
