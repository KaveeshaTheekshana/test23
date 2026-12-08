function normalizeRepo(raw) {
  return String(raw || "")
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
}

function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/push") {
      if (request.method !== "POST") {
        return Response.json({ ok: false, error: "Method not allowed" }, { status: 405 });
      }

      try {
        const body = await request.json();
        const repo = normalizeRepo(body.repo);
        const branch = String(body.branch || "main").trim() || "main";
        const token = String(body.token || "").replace(/[\r\n\s]+/g, "");
        const config = String(body.config || "").trim();
        const updatedAt = Number(body.updatedAt) || Date.now();

        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
          return Response.json(
            { ok: false, error: "Invalid GitHub repo format. Use username/repo" },
            { status: 400 }
          );
        }
        if (!token) {
          return Response.json({ ok: false, error: "Missing GitHub token" }, { status: 400 });
        }
        if (!config) {
          return Response.json({ ok: false, error: "Empty VPN config" }, { status: 400 });
        }

        const apiUrl = `https://api.github.com/repos/${repo}/contents/public/config.json`;
        const ghHeaders = {
          "Accept": "application/vnd.github+json",
          "Authorization": `Bearer ${token}`,
          "User-Agent": "KaveezCloud-Worker",
          "X-GitHub-Api-Version": "2022-11-28"
        };

        const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}&_=${Date.now()}`, {
          method: "GET",
          headers: ghHeaders
        });

        let sha = null;
        if (getRes.status === 200) {
          const existing = await getRes.json();
          if (existing && existing.sha) sha = existing.sha;
        } else if (getRes.status !== 404) {
          const errData = await getRes.json().catch(() => ({}));
          return Response.json(
            { ok: false, error: errData.message || `GitHub read failed (${getRes.status})` },
            { status: getRes.status }
          );
        }

        const payloadObj = { config, updatedAt };
        const putBody = {
          message: "Update VPN config",
          content: toBase64Utf8(JSON.stringify(payloadObj, null, 2) + "\n"),
          branch
        };
        if (sha) putBody.sha = sha;

        const putRes = await fetch(apiUrl, {
          method: "PUT",
          headers: {
            ...ghHeaders,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(putBody)
        });

        if (!putRes.ok) {
          const errData = await putRes.json().catch(() => ({}));
          return Response.json(
            { ok: false, error: errData.message || `GitHub push failed (${putRes.status})` },
            { status: putRes.status }
          );
        }

        return Response.json(
          { ok: true },
          {
            headers: {
              "Cache-Control": "no-store, no-cache, must-revalidate"
            }
          }
        );
      } catch (err) {
        return Response.json(
          { ok: false, error: err && err.message ? err.message : "Worker push failed" },
          { status: 500 }
        );
      }
    }

    return env.ASSETS.fetch(request);
  }
};
