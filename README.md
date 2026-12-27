# 1258Movie

基于 [LibreTV](https://github.com/LibreSpark/LibreTV) 的影视搜索和播放工具。首页提供影院精选、继续观看、口碑佳片和豆瓣热门。可通过顶部太阳或月亮按钮快速切换**影院黑**和**暖瓷白**，也可在设置里选择外观。当前浏览器会记住选择，并在多个标签页间同步。

## 使用

- 首页精选有 8 部影片，可点击圆点、左右箭头或在触摸屏上左右滑动切换。电影和剧集的分类列表按屏幕宽度整排展示，点「换一批」会接着显示后面的条目。
- 点击影片可查看详情、选择片源和选集。在精选区点「立即播放」会按片名和年份匹配片源，匹配失败后可手动选择其他版本。
- 按 `/` 聚焦搜索框。多个来源分批返回，按来源筛选或翻页查看结果。需要继续查询时点「加载更多」。
- 点击「＋」加入片单。播放期间会在本机记录进度，首页显示未看完的影片。设置支持导出或导入带校验值的 JSON 配置文件，请保管好其中的观看记录和自定义地址。
- 播放失败时点「换源播放」，也可以随时点播放器下方的「换源」。会在已启用的其他来源中查找同名、已知年份相符且包含当前集的播放地址。切换后会尝试续播，若没有其他地址，可进入「片源设置」或「搜索其他版本」。
- 播放器支持空格暂停或播放、左右键快退或快进 5 秒、上下键调节音量、`M` 静音、`F` 全屏，`Alt + ← / →` 切换剧集。在触摸屏上，播放时长按画面可临时以 3 倍速播放。

## 本地运行与测试

使用 Node.js 22 或以上版本。在项目根目录执行以下命令。

```sh
npm ci
npm test
npm run build
npm start
```

默认端口为 8080。用 `npm run dev` 启用 Node 的文件监视。可复制 `.env.example` 为 `.env` 后自定义本地配置。纯静态文件服务器无法提供登录、搜索转发和 HLS 代理。

`npm test` 用 Node 内置测试框架验证分类查询与整排分页、搜索分页和并发、片源解析与切换、会话、HLS 清单、代理响应、历史记录与续播等行为。测试数据均为本地样例，无需真实片源或线上密码。

## Cloudflare Pages

1. 项目根目录包含 `functions/` 与共享的 `server/` 代码。构建命令为 `npm run build`，静态资源输出目录为 `dist`。构建会重新生成该目录，只复制前端页面、脚本、样式、图标、字体、图片和路由配置。
2. 在项目的生产环境设置 `PASSWORD` 并使用 HTTPS。预览环境的变量独立配置。没有设置密码时任何访客都能使用搜索和转发服务。
3. 在根目录运行 `npx wrangler pages dev dist` 进行本地验证。本地 Pages 变量可放在 `.dev.vars`。发布时使用项目现有 Git 集成，或通过已授权的 Wrangler 在项目根目录运行下面的命令，将静态资源和 Functions 一起上传。把参数替换成真实的项目名与现有生产分支。

```sh
npx wrangler pages deploy dist --project-name <project> --branch <production-branch>
```

用浏览器检查首页和播放器的登录状态、`/VERSION.txt` 版本及主题切换。仅上传静态文件会缺少服务端功能。

### 运行时配置

| 配置 | 用途 |
| --- | --- |
| `PASSWORD` | 可选的访问密码。在 Pages 与 Node 环境中由服务端验证，登录状态保存在最长 90 天的 HttpOnly Cookie 中。升级后需重新验证一次，可通过设置退出登录。 |
| `REQUEST_TIMEOUT` | 获取上游响应的超时时间，默认 8000 毫秒。 |
| `LIBRETV_PROXY_KV` | 可选的 Pages KV 绑定，用于缓存 JSON 响应。未配置时无需创建。 |
| `CACHE_TTL` | JSON 响应缓存时间，默认 600 秒。 |
| `BLOCKED_HOSTS`、`BLOCKED_IP_PREFIXES` | 用英文逗号分隔的附加禁用主机和 IP 前缀。 |
| `HOST`、`PORT`、`CACHE_MAX_AGE` | Node 服务监听地址、端口和部分静态资源的缓存时间。 |

可从设置添加兼容苹果 CMS V10 的接口，例如 `https://example.com/api.php/provide/vod`。只添加可信来源。来源可用性及播放授权取决于第三方服务。
仓库保留 Vercel 和 Netlify 的旧适配器，本版的服务端会话与代理测试覆盖 Cloudflare Pages 和 Node。部署到其他环境前请单独核对访问控制。

## 开发与许可

前端使用原生 JavaScript 模块、CSS 变量、[ArtPlayer](https://github.com/zhw2590582/ArtPlayer) 和 [hls.js](https://github.com/video-dev/hls.js)。首页精选使用项目内的 WebP 配图和预设影片信息，评分为编辑时的参考值。豆瓣热门通过接口更新。字体许可见 [Barlow](fonts/OFL-Barlow.txt) 和 [Noto Sans](fonts/OFL-Noto.txt)。

项目沿用上游 [Apache-2.0 许可](LICENSE)，感谢 [LibreTV](https://github.com/LibreSpark/LibreTV)、[bestK/tv](https://github.com/bestK/tv) 和所有贡献者。上游赞助方包括 [YXVM](https://yxvm.com) 和 [ZMTO/VTEXS](https://zmto.com)。合并上游更新时请先检查差异，以免覆盖本分支的定制。

项目仅供学习和个人使用，提供搜索与播放工具，不存储或上传视频。请遵守所在地的法律法规，仅访问有权观看的内容。第三方广告与本项目无关，请勿向陌生人转账或安装来历不明的软件。

[支持无国界医生](https://www.msf.hk/zh-hant/donate/general?type=one-off)
