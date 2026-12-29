import {
  applyLive,
  clearSettings,
  loadSettings,
  pageState,
  validSettings,
  writeSettings,
} from "./settings.mjs";

export const PREFIX = "/dsh-bili-humanism/settings";
const BODY_LIMIT = 4096;

function send(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

async function readJson(req) {
  if (
    req.headers?.["content-type"]?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    return null;
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) return null;
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {
    // A malformed request must not mutate the overlay or the running service.
  }
  return null;
}

export function registerSettingsRoutes(scope, file, config, service) {
  const webServer = scope.get("webServer");
  if (typeof webServer?.register !== "function") return;

  function route(method, path, handle) {
    scope.effect(() =>
      webServer.register({
        kind: "exact",
        path: PREFIX + path,
        handler: async (req, res) => {
          try {
            if (req.method !== method)
              return send(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" });
            const body = method === "POST" ? await readJson(req) : {};
            const result = body && handle(body);
            if (!result)
              return send(res, 400, { ok: false, error: "SETTINGS_INVALID" });
            send(res, 200, result);
          } catch {
            send(res, 500, { ok: false, error: "SETTINGS_ROUTE_FAILED" });
          }
        },
      }),
    );
  }

  route("GET", "/state", () => pageState(config, loadSettings(file), service));
  route("POST", "/save", (body) => {
    if (Object.keys(body).length !== 1 || !validSettings(body.values))
      return null;
    const next = { ...loadSettings(file).values, ...body.values };
    writeSettings(file, next);
    applyLive(service, config, next);
    return { ok: true };
  });
  route("POST", "/clear", (body) => {
    if (Object.keys(body).length) return null;
    const cleared = clearSettings(file);
    applyLive(service, config, {});
    return { ok: true, cleared };
  });
}
