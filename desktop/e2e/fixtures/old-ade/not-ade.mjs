// Not ADE, though it answers like an old one: the same server as scripts/start-local.mjs under
// another name, so ADE Desktop must refuse to stop it. `node not-ade.mjs <port>`.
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
