import * as http from "node:http";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Zero-dependency static file server, for local preview only — not
 * something to run in production. Deploy the built `site/` directory to
 * a real static host instead (see README). Useful for eyeballing the
 * output and for pointing `blg audit` at a URL before anything goes
 * near a real domain.
 */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
};

export function servePreview(dir: string, port: number): http.Server {
  const server = http.createServer((req, res) => {
    let urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
    if (urlPath === "/") urlPath = "/index.html";
    let filePath = path.join(dir, urlPath);

    if (!filePath.startsWith(path.resolve(dir))) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if (!fs.existsSync(filePath) && fs.existsSync(filePath + ".html")) filePath += ".html";

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("404 Not Found");
      return;
    }

    const ext = path.extname(filePath);
    res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });

  server.listen(port);
  return server;
}
