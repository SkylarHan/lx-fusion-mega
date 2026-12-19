---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 9902376ebe9a245bb2d60c0ae043b80c_a61d1205fbba11f19b6352540072b1e8
    ReservedCode1: 8/eQi42QdgH87uQi2p7g+yS9ZmEtxhr2QoTqDP0mDc/K4MQaNWHh6se7TVwBbM7ciCuX8ggX6jdiHfkF4a0as9aJ+6TVA5OM3koZSIiJM8B2ovDK0EAjWdmAsZBFbIlkXSpy/b2u0UCgQqudlJVmP3JsnoB0XHnW2YnADqZcUtzWDwYI58AaJsAxms0=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 9902376ebe9a245bb2d60c0ae043b80c_a61d1205fbba11f19b6352540072b1e8
    ReservedCode2: 8/eQi42QdgH87uQi2p7g+yS9ZmEtxhr2QoTqDP0mDc/K4MQaNWHh6se7TVwBbM7ciCuX8ggX6jdiHfkF4a0as9aJ+6TVA5OM3koZSIiJM8B2ovDK0EAjWdmAsZBFbIlkXSpy/b2u0UCgQqudlJVmP3JsnoB0XHnW2YnADqZcUtzWDwYI58AaJsAxms0=
---

# 上游接口清单

本项目不含任何密钥，全部依赖第三方公开接口。以下清单按 2026-12-19 实测整理，
可用性随时可能变化，**接口提供方的变更可能导致部分歌曲无法播放**。

## 网易云

| 接口 | 用途 | 实测状态 | 备注 |
| --- | --- | --- | --- |
| `music.163.com/api/search/get/web` | 搜索 | 可用，约 0.37s | 需带 Referer，返回 10 条 |
| `music.163.com/api/cloudsearch/pc` | 搜索备选 | 可用 | 结果在 `result.songs` |
| `api.bileizhen.top/api/netease` | 取流 | 可用，302 到 `*.music.126.net` | 返回完整音轨，链路池第一位 |
| `api.injahow.cn/meting` | 取流 | 可用，但**部分歌曲只返回 30s / 60s 片段** | 因此 v3.4.0 增加长度校验 |
| `metingapi.nanorocky.top` | 取流 | 常返回 418 | 保留但不指望 |
| `musicapi.haitangw.net/wy/wy.php` | 取流 | 时有 502，成功时返回全量 | 链路池第四位 |
| `music.haitangw.cc/wy/wy.php` | 取流 | 时有 502 / 上游 404 / 503 | 链路池末位 |

已确认失效或不可依赖：官方 `song/media/outer/url`（无版权歌返回 `200 + text/html` 404 页面）、
`c.wwwweb.top`、`oiapi`、`wwwweb`（410）、星海 `token.php`（能取 token 但上游 404/503）、
vkeys（部分 404/503）、网易 QQ `musicu`（`purl=""` / `result=104003`）。

## 酷我

| 接口 | 用途 | 实测状态 |
| --- | --- | --- |
| `search.kuwo.cn/r.s` | 搜索 | 可用 |
| `nmobi.kuwo.cn/mobi.s` | 取流 | 可用，约 0.45s |
| `music.nxinxz.com/kw.php` | 取流 | 可用，约 1.10s |
| `www.kuwo.cn` | 详情/兜底 | 可用 |
| `antiserver.kuwo.cn/anti.s` | 取流 | mp3 有效；`format=flac` 返回 `refuse request!` |

## QQ 音乐

| 接口 | 用途 | 实测状态 |
| --- | --- | --- |
| `c.y.qq.com`（`smartbox_new.fcg`） | 搜索 | 可用 |
| `y.qq.com` | 详情页 | **不可作为音源**，v3.3.0 起加入黑名单 |
| `api.vkeys.cn` | 取流 | 部分可用（曾 2/5），音质递降 8→6→4 |
| `api.xunhuisi.store` | 取流 | 可用但慢（5.1s），5/5 |

QQ 官方 `musicu` 接口实测 `purl=""`，不可用。部分歌曲只给 60 秒试听，v3.4.0 会拦截。

## 酷狗 / 咪咕

- 酷狗 `trackercdn` 常见 `status 2`，多数不可用，取不到时走跨平台回退。
- 咪咕常见 `PE参数格式错误`，取不到时走跨平台回退。

两者在本项目中主要作为「源侧」标识参与跨平台回退，实际音频多由网易云 / 酷我提供。

## 声明

以上接口均由第三方提供，本项目仅做适配转发，不对其合法性、稳定性、内容正确性作任何担保。
如接口提供方要求下线，请提交 issue，会及时移除。
*（内容由AI生成，仅供参考）*
