# ReadScope API 说明

服务只监听 `127.0.0.1`。响应编码为 UTF-8 JSON。POST/PATCH 必须带 `Content-Type: application/json` 并提交 JSON 对象。以下路径相对于本地服务根地址。

| 方法 | 路径 | 请求 | 主要返回 |
| --- | --- | --- | --- |
| GET | `/api/articles` | 无 | 文章对象数组，含正文和进度 |
| POST | `/api/articles` | title、body；可选 source、category、level、subtitle | 新文章对象 |
| DELETE | `/api/articles/{id}` | 无 | `{ "ok": true }` |
| POST | `/api/articles/{id}/progress` | progress 整数 0–100，seconds 整数 0–120 | `{ "ok": true }` |
| GET | `/api/lookup?word=urban` | 英文词或短语，最长 60 字符 | found、word、lemma、meaning、phonetic、example、source |
| GET | `/api/words` | 无 | 生词数组 |
| POST | `/api/words` | word、meaning；可选 phonetic、context、article_title | 新增或更新后的词条 |
| PATCH | `/api/words/{id}` | mastery 为 new / learning / mastered | `{ "ok": true }` |
| DELETE | `/api/words/{id}` | 无 | `{ "ok": true }` |
| POST | `/api/words/{id}/review` | rating 为 again / good / easy | ok、due_date、interval_days |
| GET | `/api/stats` | 无 | 学习汇总与每日 activity |
| POST | `/api/checkin` | `{}` | 更新后的学习统计 |
| GET | `/api/export` | 无 | version、exported_at、articles、vocabulary、activity、review_log |

## 数据限制

文章标题为 1–180 个字符，正文最多 100000 个字符且至少 20 个英文单词。source 最长 300 个字符，level 为 auto/B1/B2/C1。自动统计英文词数，不对文本真实性作判断。

词条按小写、忽略大小写唯一。释义最多 1000 个字符，语境最多 2000 个字符。重复收藏更新释义和上下文，保留原先复习次数、日期及掌握度。

进度只增不减，单次时长提交最多 120 秒。时长是前端提交的活动估计，不提供反作弊保证。所有日期按运行服务器的本地日期计算，时间戳包含时区偏移。

## 状态码

- `200`：成功，包括新增成功。
- `400`：字段错误、无效 JSON、未达到打卡条件或非到期词重复评分。
- `403`：Host 不在本机白名单，或浏览器跨站修改请求。
- `404`：接口、静态文件或记录不存在。
- `413`：请求为空或超过 1 MB。
- `415`：写请求不是 JSON 类型。
- `500`：内部异常；响应给出通用提示，详细异常写入本机终端。

错误结构统一为 `{ "error": "中文错误说明" }`。

## 示例

```json
{
  "word": "urban",
  "meaning": "adj. 城市的；与城市有关的",
  "phonetic": "/ˈɜːbən/",
  "context": "Urban nature does not always arrive as a large park.",
  "article_title": "The quiet return of urban nature"
}
```

本机服务不配置 CORS 放行，不具备远程账户与多用户鉴权。Host/Origin 校验用于减少浏览器跨站写入和 DNS rebinding 风险；它不是抵御有本机访问权限者的安全边界。
