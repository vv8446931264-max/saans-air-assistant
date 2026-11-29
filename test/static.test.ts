import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { loadAssets, serveAsset } from "../src/static.ts";

let dir: string;
let assets: ReturnType<typeof loadAssets>;

before(() => {
  dir = mkdtempSync(join(tmpdir(), "saans-static-"));
  mkdirSync(join(dir, "js", "deep"), { recursive: true });
  writeFileSync(join(dir, "index.html"), "<h1>home</h1>".repeat(50));
  writeFileSync(join(dir, "styles.css"), "body{margin:0}");
  writeFileSync(join(dir, "same.css"), "body{margin:0}");
  writeFileSync(join(dir, "js", "a.js"), "export const a = 1;");
  writeFileSync(join(dir, "js", "deep", "b.js"), "export const b = 2;");
  writeFileSync(join(dir, "icon.svg"), "<svg/>");
  writeFileSync(join(dir, "data.json"), "{}");
  writeFileSync(join(dir, ".env"), "SECRET=1");
  writeFileSync(join(dir, "js", "a.js.map"), "{}");
  assets = loadAssets(pathToFileURL(`${dir}/`));
});
after(() => rmSync(dir, { recursive: true, force: true }));

function fakeRes() {
  const state = { status: 0, headers: {} as Record<string, string | number>, body: undefined as Buffer | undefined };
  const res = {
    setHeader(name: string, value: string | number) {
      state.headers[name] = value;
    },
    writeHead(status: number, headers: Record<string, string | number> = {}) {
      state.status = status;
      Object.assign(state.headers, headers);
      return res;
    },
    end(body?: Buffer) {
      state.body = body;
      return res;
    },
  };
  return { res: res as unknown as ServerResponse, state };
}
const req = (headers: Record<string, string> = {}) => ({ headers }) as unknown as IncomingMessage;

describe("loadAssets", () => {
  it("routes nested files and serves index.html at /", () => {
    assert.deepEqual([...assets.keys()].sort(), [
      "/",
      "/data.json",
      "/icon.svg",
      "/index.html",
      "/js/a.js",
      "/js/deep/b.js",
      "/same.css",
      "/styles.css",
    ]);
    assert.equal(assets.get("/"), assets.get("/index.html"));
  });

  it("skips files with unknown extensions", () => {
    assert.equal(assets.has("/.env"), false);
    assert.equal(assets.has("/js/a.js.map"), false);
  });

  it("assigns content types", () => {
    assert.equal(assets.get("/js/a.js")?.type, "text/javascript; charset=utf-8");
    assert.equal(assets.get("/icon.svg")?.type, "image/svg+xml");
    assert.equal(assets.get("/data.json")?.type, "application/json; charset=utf-8");
  });

  it("derives stable etags from content", () => {
    assert.equal(assets.get("/styles.css")?.etag, assets.get("/same.css")?.etag);
    assert.notEqual(assets.get("/styles.css")?.etag, assets.get("/js/a.js")?.etag);
    assert.equal(loadAssets(pathToFileURL(`${dir}/`)).get("/js/a.js")?.etag, assets.get("/js/a.js")?.etag);
  });

  it("pre-compresses losslessly", () => {
    const asset = assets.get("/index.html");
    assert.ok(asset, "expected index.html asset");
    assert.deepEqual(brotliDecompressSync(asset.br), asset.raw);
    assert.deepEqual(gunzipSync(asset.gzip), asset.raw);
  });
});

describe("serveAsset", () => {
  const asset = () => {
    const found = assets.get("/index.html");
    assert.ok(found, "expected index.html asset");
    return found;
  };

  it("sends raw bytes when no compression is accepted", () => {
    const { res, state } = fakeRes();
    serveAsset(req(), res, asset());
    assert.equal(state.status, 200);
    assert.equal(state.headers["content-type"], "text/html; charset=utf-8");
    assert.equal(state.headers["content-encoding"], undefined);
    assert.equal(state.headers.etag, asset().etag);
    assert.match(String(state.headers["cache-control"]), /must-revalidate/);
    assert.deepEqual(state.body, asset().raw);
  });

  it("sends brotli when accepted, gzip otherwise", () => {
    const br = fakeRes();
    serveAsset(req({ "accept-encoding": "gzip, br" }), br.res, asset());
    assert.equal(br.state.headers["content-encoding"], "br");
    assert.deepEqual(br.state.body, asset().br);
    assert.equal(br.state.headers["content-length"], asset().br.length);

    const gz = fakeRes();
    serveAsset(req({ "accept-encoding": "gzip" }), gz.res, asset());
    assert.equal(gz.state.headers["content-encoding"], "gzip");
    assert.deepEqual(gz.state.body, asset().gzip);
  });

  it("answers 304 with no body on a matching If-None-Match", () => {
    const { res, state } = fakeRes();
    serveAsset(req({ "if-none-match": asset().etag }), res, asset());
    assert.equal(state.status, 304);
    assert.equal(state.body, undefined);
  });

  it("serves 200 when If-None-Match is stale", () => {
    const { res, state } = fakeRes();
    serveAsset(req({ "if-none-match": '"stale"' }), res, asset());
    assert.equal(state.status, 200);
  });
});
