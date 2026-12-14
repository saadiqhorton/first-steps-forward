// An "old" ADE for local-stop.spec.ts: answers /api/hello without `canShutdown` (no
// POST /api/shutdown), and its page is titled ADE. Named like ADE's own start script, so ADE
// Desktop's port-owner check recognises it as ADE. `node start-local.mjs <port>`.
import http from "node:http";

const port = Number(process.argv[2]);
http
  .createServer((req, res) => {
    if (req.url === "/api/hello") {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ ade: true, name: "old ade", version: "0.1.20", pairing: false, tls: false }));
    }
    if (req.url === "/") {
      res.setHeader("content-type", "text/html");
      return res.end("<!doctype html><title>ADE</title><h1 id=name>old ade</h1>");
    }
    res.statusCode = 404;
    res.end("not found");
  })
  .listen(port, "127.0.0.1", () => console.log(`listening ${port}`));
