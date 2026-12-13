import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { DEFAULT_REPO_ROOT as REPO_ROOT, manifestPathSet } from "./build/fetch-public-crops.mjs";

const PAPER2NOTES_ROOT = join(REPO_ROOT, "paper2notes");

function parseDockerfile(text) {
  const instructions = [];
  let buffer = "";
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*#/.test(raw) || !raw.trim()) continue;
    const continued = /\\\s*$/.test(raw);
    buffer += (buffer ? " " : "") + raw.replace(/\\\s*$/, "").trim();
    if (continued) continue;
    const m = buffer.match(/^([A-Za-z]+)\s+([\s\S]*)$/);
    if (!m) throw new Error(`Unparsed Dockerfile instruction: ${buffer}`);
    instructions.push({ cmd: m[1].toUpperCase(), args: m[2].trim() });
    buffer = "";
  }
  const stages = [];
  for (const instruction of instructions) {
    if (instruction.cmd === "FROM") stages.push({ base: instruction.args, instructions: [] });
    else stages[stages.length - 1].instructions.push(instruction);
  }
  return stages;
}

test("Cloud Run image copies the crop manifest into the build and one notes tree into nginx", () => {
  const stages = parseDockerfile(readFileSync(join(PAPER2NOTES_ROOT, "deploy/cloudrun/Dockerfile"), "utf8"));
  assert.ok(stages.length >= 2, "Dockerfile must keep a build stage and a runtime stage");

  const copies = stage => stage.instructions.filter(i => i.cmd === "COPY").flatMap(i => {
    const args = i.args.split(/\s+/).filter(arg => !arg.startsWith("--"));
    const destination = args.pop().replace(/\/$/, "");
    return args.map(source => ({ source: source.replace(/\/$/, ""), destination }));
  });
  assert.ok(copies(stages[0]).some(copy => copy.source === "paper2notes/assets/public-crops.manifest.json"));
  const runtime = copies(stages.at(-1));
  assert.deepEqual(runtime.filter(copy => copy.destination === "/usr/share/nginx/html"), [
    { source: "/site/notes", destination: "/usr/share/nginx/html" },
  ]);
  assert.ok(runtime.every(copy => !copy.source.split("/").includes("dse") && !copy.destination.split("/").includes("dse")));
});

function tokenizeNginx(text) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|([{};])|([^\s{};]+)/g;
  const stripped = text.replace(/(^|\s)#.*$/gm, "$1");
  let m;
  while ((m = re.exec(stripped))) tokens.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
  return tokens;
}

function parseNginxBlock(tokens, start = 0) {
  const nodes = [];
  let words = [];
  let i = start;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === ";") {
      nodes.push({ directive: words, children: null });
      words = [];
      i += 1;
    } else if (token === "{") {
      const inner = parseNginxBlock(tokens, i + 1);
      nodes.push({ directive: words, children: inner.nodes });
      words = [];
      i = inner.next;
    } else if (token === "}") {
      return { nodes, next: i + 1 };
    } else {
      words.push(token);
      i += 1;
    }
  }
  return { nodes, next: i };
}

function nginxLocations(confText) {
  const { nodes } = parseNginxBlock(tokenizeNginx(confText));
  const server = nodes.find((n) => n.directive[0] === "server" && n.children);
  assert.ok(server, "nginx.conf must define a server block");
  return server.children
    .filter((n) => n.directive[0] === "location")
    .map((node) => {
      const [, ...rest] = node.directive;
      const mod = rest.length > 1 ? rest[0] : null;
      const pattern = rest.length > 1 ? rest[1] : rest[0];
      const location = { mod, pattern, re: null, isPrefix: true, directives: node.children ?? [] };
      if (mod === "~" || mod === "~*") {
        location.re = new RegExp(pattern, mod === "~*" ? "i" : "");
        location.isPrefix = false;
      }
      return location;
    });
}

function matchNginxLocation(locations, uri) {
  let best = null;
  for (const loc of locations) {
    if (loc.mod === "=" && loc.pattern === uri) return loc;
    if (loc.isPrefix && (loc.mod === null || loc.mod === "^~") && uri.startsWith(loc.pattern)) {
      if (!best || loc.pattern.length > best.pattern.length) best = loc;
    }
  }
  if (best && best.mod === "^~") return best;
  for (const loc of locations) {
    if (loc.re && loc.re.test(uri)) return loc;
  }
  return best;
}

const IGNORED_NGINX_DIRECTIVES = new Set([
  "absolute_redirect",
  "expires",
  "gzip",
  "gzip_min_length",
  "gzip_types",
  "index",
  "listen",
  "root",
  "server_name",
]);

function resolveNginxRequest(locations, uri, depth = 0) {
  assert.ok(depth < 8, `nginx rewrite loop while resolving ${uri}`);
  const location = matchNginxLocation(locations, uri);
  assert.ok(location, `nginx.conf has no location matching ${uri}`);
  const headers = {};
  for (const node of location.directives) {
    const [name, ...args] = node.directive;
    if (name === "rewrite") {
      const [pattern, replacement, flag] = args;
      const re = new RegExp(pattern);
      if (re.test(uri)) {
        const target = uri.replace(re, replacement);
        if (flag === "last" || flag === "break") return resolveNginxRequest(locations, target, depth + 1);
        return { location, uri: target, headers };
      }
    } else if (name === "add_header") {
      headers[args[0]] = args[1];
    } else if (name !== "try_files" && !IGNORED_NGINX_DIRECTIVES.has(name)) {
      assert.fail(`unsupported nginx directive ${name} in ${location.pattern}`);
    }
  }
  return { location, uri, headers };
}

function collectServedCropUrls(notesDir) {
  const urls = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "_local" || entry.name === "_source") continue;
        walk(full);
      } else if (entry.name.endsWith(".html")) {
        const pageUrl = `/${relative(notesDir, full).split(/[\\/]/).join("/")}`;
        const html = readFileSync(full, "utf8");
        for (const m of html.matchAll(/(?:\.\.\/)*(?:book\d+\/)?_local\/dse\/[^"'\s)>#?]+/g)) {
          urls.add(new URL(m[0], `http://site${pageUrl}`).pathname);
        }
      }
    }
  };
  walk(notesDir);
  return urls;
}

test("nginx.conf rewrites every published page crop URL onto the single dse tree and caches only assets", () => {
  const locations = nginxLocations(readFileSync(join(PAPER2NOTES_ROOT, "deploy/cloudrun/nginx.conf"), "utf8"));
  const manifestPaths = manifestPathSet(REPO_ROOT);
  const servedUrls = collectServedCropUrls(join(PAPER2NOTES_ROOT, "notes"));
  assert.ok(servedUrls.size >= 500, `expected the books to reference crops, found ${servedUrls.size}`);

  let manifestBacked = 0;
  for (const url of servedUrls) {
    const resolved = resolveNginxRequest(locations, url);
    const expected = `/dse/${url.replace(/^\/(?:book\d+\/)?_local\/dse\//, "")}`;
    assert.equal(resolved.uri, expected, `${url} must be served from the dse tree`);
    if (!manifestPaths.has(`paper2notes/notes${resolved.uri}`)) continue;
    manifestBacked += 1;
    assert.equal(resolved.headers["Cache-Control"], "public, max-age=604800", `cache header for ${resolved.uri}`);
  }
  assert.ok(manifestBacked >= 400, `expected most published crops to resolve, got ${manifestBacked}`);

  const canonical = resolveNginxRequest(locations, "/dse/mc/01/2026_q2.png");
  assert.equal(canonical.uri, "/dse/mc/01/2026_q2.png");
  assert.equal(canonical.headers["Cache-Control"], "public, max-age=604800");
  assert.ok(manifestPaths.has("paper2notes/notes/dse/mc/01/2026_q2.png"));

  const qbCrop = resolveNginxRequest(locations, "/qb/crops/dse-mc/2012_q1.webp");
  assert.equal(qbCrop.headers["Cache-Control"], "public, max-age=604800");
  assert.ok(manifestPaths.has("paper2notes/notes/qb/crops/dse-mc/2012_q1.webp"));

  const availability = resolveNginxRequest(locations, "/dse/availability.json");
  assert.equal(availability.headers["Cache-Control"], undefined);
  assert.ok(existsSync(join(PAPER2NOTES_ROOT, "notes/dse/availability.json")));

  const qbIndex = resolveNginxRequest(locations, "/qb/index.html");
  assert.equal(qbIndex.headers["Cache-Control"], undefined);
  assert.ok(existsSync(join(PAPER2NOTES_ROOT, "notes/qb/index.html")));
});
