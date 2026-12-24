import http from "node:http";
import https from "node:https";
import { loadDashboard } from "@/lib/config";
import { getCurrentUser } from "@/lib/users";
import { canAccess } from "@/lib/user-home";

export type StatusResult = {
  up: boolean;
  authPortal?: boolean;
  status?: number;
  latency?: number;
  error?: string;
};

const BODY_LIMIT = 8192;

function isAutheliaPortal(body: string) {
  return /SPDX-FileCopyrightText:[^\n]{0,40}Authelia/i.test(body);
}

// Forward-auth (Traefik, Nginx) answers an anonymous request with a redirect to the portal: https://auth.x/?rd=<original>.
function isPortalRedirect(status: number, location: string | undefined) {
  if (status < 300 || status >= 400 || !location) return false;
  try {
    return new URL(location, "http://x").searchParams.has("rd");
  } catch {
    return false;
  }
}

// GET, not HEAD. Authelia's deny page is HTTP 200 HTML, so the status code is not enough.
function probe(url: string, timeoutMs = 8000): Promise<StatusResult> {
  return new Promise((resolve) => {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      resolve({ up: false, error: "Invalid URL" });
      return;
    }
    const client = target.protocol === "https:" ? https : target.protocol === "http:" ? http : null;
    if (!client) {
      resolve({ up: false, error: "Unsupported protocol" });
      return;
    }

    const start = performance.now();
    let settled = false;
    const done = (result: StatusResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const req = client.request(
      target,
      {
        method: "GET",
        timeout: timeoutMs,
        rejectUnauthorized: false,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; HomepageStatus/1.0)",
          accept: "*/*",
          // Plain bytes, so BODY_LIMIT really caps the download and the portal check sees text.
          "accept-encoding": "identity",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const latency = Math.round(performance.now() - start);
        if (isPortalRedirect(status, res.headers.location)) {
          done({ up: false, authPortal: true, status, latency });
          res.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let received = 0;

        const finish = () => {
          if (settled) return;
          const text = Buffer.concat(chunks).toString("utf8");
          done(
            isAutheliaPortal(text)
              ? { up: false, authPortal: true, status, latency }
              : { up: status > 0 && status < 500, status, latency },
          );
          res.destroy();
        };

        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          received += chunk.length;
          if (received >= BODY_LIMIT) finish();
        });
        res.on("end", finish);
        res.on("error", (err) => done({ up: false, error: err.message }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("Timeout")));
    req.on("error", (err) => done({ up: false, error: err.message }));
    req.end();
  });
}

// One call for every service this user can see, so N dots cost one request and one config read.
export async function GET() {
  const { groups, settings, users } = await loadDashboard();
  const user = await getCurrentUser(settings.auth, users, settings.singleUser);
  const services = groups.flatMap((g) => g.services).filter((s) => s.ping && canAccess(s, user));
  const results = await Promise.all(services.map((s) => probe(s.ping!)));
  return Response.json(Object.fromEntries(services.map((s, i) => [s.id, results[i]])), {
    headers: { "cache-control": "no-store" },
  });
}
