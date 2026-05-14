# Stream Dream

一个单仓库、逻辑三端的桌面直播 Demo，当前使用 SRS 做 WebRTC 媒体服务。

## 结构

- `apps/web/public`：H5 页面，包含主播端和播放端。
- `apps/api`：Node API，提供静态页面、状态接口、SRS WHIP/WHEP 同源代理。
- `infra/srs`：SRS Docker Compose 配置。

## 本地运行

启动 SRS：

```bash
npm run srs:up
```

启动 API/Web：

```bash
npm run dev
```

打开：

- 首页：http://127.0.0.1:3000
- 主播端：http://127.0.0.1:3000/broadcast/desktop
- 播放端：http://127.0.0.1:3000/watch/desktop

## 房间

`desktop` 是默认流名。可以换成任意简单房间名：

```text
/broadcast/demo-room
/watch/demo-room
```

## 部署提示

部署到云服务器时，设置 SRS 对外 WebRTC candidate：

```bash
SRS_RTC_EIP=你的公网IP npm run srs:up
```

同时放行：

- TCP `80/443`：页面和 API
- UDP `8000`：SRS WebRTC
- TCP `1985`：建议只给 API/Nginx 内部访问，不要裸露公网

生产环境建议由 Nginx 终止 HTTPS，再反代到 `apps/api` 和 SRS。
