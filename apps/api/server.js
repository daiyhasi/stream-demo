import { appendFileSync, createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const apiDir = fileURLToPath(new URL(".", import.meta.url));
const rootDir = resolve(apiDir, "../..");
const publicDir = resolve(rootDir, process.env.WEB_PUBLIC_DIR || "apps/web/public");
const logDir = resolve(rootDir, ".temp");
const logFile = join(logDir, "main.log");

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
const srsApiHost = process.env.SRS_API_HOST || "127.0.0.1";
const srsApiPort = Number(process.env.SRS_API_PORT || 1985);
const srsRtcEip = process.env.SRS_RTC_EIP || process.env.PUBLIC_IP || "127.0.0.1";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

mkdirSync(logDir, { recursive: true });
logEvent("api.boot", { port, host, publicDir, srsApiHost, srsApiPort, srsRtcEip });

const server = createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);

  if (url.pathname === "/api/status") {
    sendJson(res, {
      ok: true,
      service: "stream-dream-api",
      srs: {
        apiHost: srsApiHost,
        apiPort: srsApiPort,
        rtcEip: srsRtcEip
      }
    });
    return;
  }

  if (url.pathname === "/srs/whip" || url.pathname === "/srs/whep") {
    const sessionType = url.pathname.endsWith("whip") ? "whip" : "whep";
    proxySrsSession(req, res, sessionType, url.searchParams);
    return;
  }

  if (url.pathname === "/srs/resource") {
    proxySrsResourceDelete(req, res, url.searchParams);
    return;
  }

  serveStatic(req, res, url);
});

server.on("error", (error) => {
  logEvent("api.error", { code: error.code, message: error.message });
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${port} is already in use. Try: PORT=${port + 1} npm run dev`);
    process.exit(1);
  }
  throw error;
});

server.listen(port, host, () => {
  const baseUrl = `http://${host}:${port}`;
  logEvent("api.listen", { url: baseUrl });
  console.log(`Stream Dream API/Web running at ${baseUrl}`);
  console.log(`Broadcaster: ${baseUrl}/broadcast/desktop`);
  console.log(`Viewer:      ${baseUrl}/watch/desktop`);
});

function serveStatic(req, res, url) {
  const routeFile = routeToStaticFile(url.pathname);
  const safePath = normalize(decodeURIComponent(routeFile)).replace(/^(\.\.[/\\])+/, "");
  const filePath = resolve(publicDir, safePath.replace(/^[/\\]/, ""));

  if (!filePath.startsWith(publicDir) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  res.writeHead(200, { "content-type": mimeTypes[extname(filePath)] || "application/octet-stream" });
  createReadStream(filePath).pipe(res);
}

function routeToStaticFile(pathname) {
  if (pathname === "/") return "/index.html";
  if (pathname === "/broadcast" || pathname.startsWith("/broadcast/")) return "/broadcaster.html";
  if (pathname === "/watch" || pathname.startsWith("/watch/")) return "/viewer.html";
  return pathname;
}

function sendJson(res, payload) {
  res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload, null, 2));
}

function proxySrsSession(req, res, sessionType, searchParams) {
  if (req.method !== "POST") {
    res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
    res.end("Method not allowed");
    return;
  }

  const params = new URLSearchParams(searchParams);
  if (!params.has("app")) params.set("app", "live");
  if (!params.has("stream")) params.set("stream", "desktop");
  if (!params.has("eip")) params.set("eip", srsRtcEip);

  let body = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    const path = `/rtc/v1/${sessionType}/?${params.toString()}`;
    logEvent("srs.proxy", { sessionType, path, bodyLength: body.length });

    const proxyReq = httpRequest({
      host: srsApiHost,
      port: srsApiPort,
      path,
      method: "POST",
      headers: {
        "content-type": "application/sdp",
        "content-length": Buffer.byteLength(body)
      }
    }, (proxyRes) => {
      let answer = "";
      proxyRes.setEncoding("utf8");
      proxyRes.on("data", (chunk) => {
        answer += chunk;
      });
      proxyRes.on("end", () => {
        const headers = { "content-type": "application/sdp" };
        const location = proxyRes.headers.location;
        if (location) {
          headers.location = `/srs/resource?url=${encodeURIComponent(location)}`;
        }
        logEvent("srs.response", {
          sessionType,
          statusCode: proxyRes.statusCode,
          answerLength: answer.length,
          hasLocation: Boolean(location)
        });
        res.writeHead(proxyRes.statusCode || 502, headers);
        res.end(answer);
      });
    });

    proxyReq.on("error", (error) => {
      logEvent("srs.error", { sessionType, message: error.message });
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end(error.message);
    });

    proxyReq.end(body);
  });
}

function proxySrsResourceDelete(req, res, searchParams) {
  if (req.method !== "DELETE") {
    res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
    res.end("Method not allowed");
    return;
  }

  const rawUrl = searchParams.get("url");
  if (!rawUrl) {
    res.writeHead(204);
    res.end();
    return;
  }

  const target = new URL(rawUrl, `http://${srsApiHost}:${srsApiPort}`);
  const proxyReq = httpRequest({
    host: srsApiHost,
    port: srsApiPort,
    path: `${target.pathname}${target.search}`,
    method: "DELETE"
  }, (proxyRes) => {
    proxyRes.resume();
    proxyRes.on("end", () => {
      logEvent("srs.delete", { statusCode: proxyRes.statusCode, path: target.pathname });
      res.writeHead(proxyRes.statusCode || 204);
      res.end();
    });
  });

  proxyReq.on("error", (error) => {
    logEvent("srs.delete-error", { message: error.message });
    res.writeHead(204);
    res.end();
  });
  proxyReq.end();
}

function logEvent(event, data = {}) {
  const entry = {
    time: new Date().toISOString(),
    event,
    ...data
  };

  try {
    appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
  } catch (error) {
    console.error(`Failed to write ${logFile}:`, error);
  }
}
