const $ = (sel) => document.querySelector(sel);

async function api(path, opts) {
  const res = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...opts,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);
  return data;
}

async function loadUsage() {
  const u = await api("/api/usage");
  const cap = u.capUsd !== null ? `$${u.capUsd.toFixed(2)} cap` : "no cap set";
  $("#usage-badge").textContent = `Spend this month: $${u.spentUsd.toFixed(4)} (${cap})`;
}

async function loadDeployStatus() {
  const s = await api("/api/site/deploy-status");
  const el = $("#deploy-status-hint");
  if (!s.linked) {
    el.textContent = "Not linked to a Vercel project — run \"npx vercel link\" from the site/ folder once.";
    el.className = "hint";
  } else if (!s.hasToken) {
    el.textContent = "Linked, but no VERCEL_TOKEN set — Deploy will likely fail to authenticate. See README.";
    el.className = "hint";
  } else {
    el.textContent = "Linked and token configured — Deploy should work.";
    el.className = "hint";
  }
}

let orgsCache = [];

async function loadOrgs() {
  orgsCache = await api("/api/orgs");

  const select = $("#org-select");
  select.innerHTML = '<option value="">— onboard a new URL below —</option>';
  for (const org of orgsCache) {
    const opt = document.createElement("option");
    opt.value = org.id;
    opt.textContent = `${org.name} (${org.domain})`;
    select.appendChild(opt);
  }

  const buildSelect = $("#build-org-select");
  buildSelect.innerHTML = '<option value="">All orgs</option>';
  for (const org of orgsCache) {
    const opt = document.createElement("option");
    opt.value = org.id;
    opt.textContent = `${org.name} (${org.domain})`;
    buildSelect.appendChild(opt);
  }

  renderOrgsManageList();
}

function renderOrgsManageList() {
  const el = $("#orgs-manage-list");
  if (!el) return;
  if (orgsCache.length === 0) {
    el.innerHTML = "<p class='hint'>No orgs yet.</p>";
    return;
  }
  el.innerHTML = "";
  for (const org of orgsCache) {
    const row = document.createElement("div");
    row.className = "article-row";
    row.innerHTML = `<div>${escapeHtml(org.name)} (${escapeHtml(org.domain)})</div><div></div>`;
    const btn = document.createElement("button");
    btn.textContent = "Delete";
    btn.onclick = async () => {
      if (!confirm(`Delete "${org.name}" (${org.domain}) and all its articles? This cannot be undone.`)) return;
      btn.disabled = true;
      try {
        await api(`/api/orgs/${org.id}`, { method: "DELETE" });
        await loadOrgs();
        await renderArticles();
      } catch (e) {
        alert(e.message);
        btn.disabled = false;
      }
    };
    row.querySelector("div:last-child").appendChild(btn);
    el.appendChild(row);
  }
}

async function loadAllArticles() {
  const all = [];
  for (const org of orgsCache) {
    const articles = await api(`/api/orgs/${org.id}/articles`);
    for (const a of articles) all.push({ ...a, org });
  }
  all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return all;
}

function statusLabel(status) {
  return status.replace(/_/g, " ");
}

async function renderArticles() {
  const listEl = $("#articles-list");
  listEl.textContent = "loading…";
  const articles = await loadAllArticles();
  if (articles.length === 0) {
    listEl.innerHTML = "<p class='hint'>No articles yet — generate one above.</p>";
    return;
  }
  listEl.innerHTML = "";
  for (const a of articles) {
    const row = document.createElement("div");
    row.className = "article-row";
    row.innerHTML = `
      <div>
        <div class="article-title" data-id="${a.id}">${escapeHtml(a.draft.title)}</div>
        <div class="article-meta">${escapeHtml(a.org.domain)} · ${a.createdAt.slice(0, 10)} · <span class="status status-${a.status}">${statusLabel(a.status)}</span></div>
      </div>
      <div></div>
    `;
    const actionsEl = row.querySelector("div:last-child");
    if (a.status === "qa_passed") {
      const btn = document.createElement("button");
      btn.textContent = "Approve";
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await api(`/api/articles/${a.id}/approve`, { method: "POST" });
          await renderArticles();
        } catch (e) {
          alert(e.message);
          btn.disabled = false;
        }
      };
      actionsEl.appendChild(btn);
    } else if (a.status === "approved") {
      const span = document.createElement("span");
      span.className = "hint";
      span.textContent = "Ready for site build ✓";
      actionsEl.appendChild(span);
    }
    row.querySelector(".article-title").onclick = () => openArticleModal(a.id);
    listEl.appendChild(row);
  }
}

async function openArticleModal(id) {
  const a = await api(`/api/articles/${id}`);
  const qa = a.qaReport;
  const checksHtml = qa
    ? qa.checks
        .map((c) => {
          const cls = c.passed ? "qa-pass" : c.blocking === false ? "qa-skip" : "qa-fail";
          const mark = c.passed ? "PASS" : c.blocking === false ? "SKIP" : "FAIL";
          return `<div class="qa-check ${cls}">[${mark}] ${escapeHtml(c.name)} — ${escapeHtml(c.detail)}</div>`;
        })
        .join("")
    : "<p>No QA report.</p>";

  $("#modal-body").innerHTML = `
    <h2>${escapeHtml(a.draft.title)}</h2>
    <p class="article-meta"><span class="status status-${a.status}">${statusLabel(a.status)}</span> · ${a.id}</p>
    <h3>QA report</h3>
    ${checksHtml}
    <h3>Content</h3>
    <pre>${escapeHtml(a.renderedMarkdown)}</pre>
  `;
  $("#article-modal").classList.remove("hidden");
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

$("#modal-close").onclick = () => $("#article-modal").classList.add("hidden");
$("#article-modal").onclick = (e) => {
  if (e.target.id === "article-modal") $("#article-modal").classList.add("hidden");
};

$("#generate-form").onsubmit = async (e) => {
  e.preventDefault();
  const statusEl = $("#generate-status");
  statusEl.innerHTML = "";
  const orgId = $("#org-select").value;
  const newUrl = $("#new-url").value.trim();
  const keyword = $("#keyword").value.trim();
  const additionalKeywordsRaw = $("#additional-keywords").value.trim();
  const additionalKeywords = additionalKeywordsRaw
    ? additionalKeywordsRaw.split(",").map((s) => s.trim()).filter(Boolean)
    : undefined;
  const titleTag = $("#title-tag").value.trim() || undefined;
  const h1Heading = $("#h1-heading").value.trim() || undefined;
  const contentType = $("#content-type").value || "guide";
  const includeReddit = $("#include-reddit").checked;
  const redditSubreddit = $("#reddit-subreddit").value.trim() || undefined;
  const referenceTitle = $("#reference-title").value.trim();
  const referenceContent = $("#reference-content").value.trim();
  const referenceUrl = $("#reference-url").value.trim() || undefined;
  const referenceSources = referenceTitle && referenceContent
    ? [{ title: referenceTitle, content: referenceContent, sourceUrl: referenceUrl }]
    : undefined;
  const submitBtn = e.target.querySelector("button");
  submitBtn.disabled = true;

  try {
    let resolvedOrgId = orgId;
    if (!resolvedOrgId) {
      if (!newUrl) throw new Error("Pick an existing org or enter a URL to onboard.");
      statusEl.innerHTML = `<div class="notice notice-ok">Onboarding ${newUrl}…</div>`;
      const org = await api("/api/onboard", { method: "POST", body: JSON.stringify({ url: newUrl }) });
      resolvedOrgId = org.id;
      await loadOrgs();
    }
    statusEl.innerHTML = includeReddit
      ? `<div class="notice notice-ok">Searching Reddit for real questions, then building content brief…</div>`
      : `<div class="notice notice-ok">Building content brief…</div>`;
    const brief = await api("/api/brief", {
      method: "POST",
      body: JSON.stringify({
        orgId: resolvedOrgId,
        keyword,
        additionalKeywords,
        titleTag,
        h1Heading,
        contentType,
        includeReddit,
        redditSubreddit,
        referenceSources,
      }),
    });

    statusEl.innerHTML = `<div class="notice notice-ok">Generating article (this can take a while on a real LLM key)…</div>`;
    const article = await api("/api/generate", { method: "POST", body: JSON.stringify({ briefId: brief.id }) });

    statusEl.innerHTML = `<div class="notice notice-ok">Done — status: ${statusLabel(article.status)}. See it in the list below.</div>`;
    $("#keyword").value = "";
    $("#new-url").value = "";
    $("#additional-keywords").value = "";
    $("#title-tag").value = "";
    $("#h1-heading").value = "";
    $("#content-type").value = "guide";
    $("#include-reddit").checked = false;
    $("#reddit-subreddit").value = "";
    $("#reference-title").value = "";
    $("#reference-content").value = "";
    $("#reference-url").value = "";
    await renderArticles();
    await loadUsage();
  } catch (err) {
    statusEl.innerHTML = `<div class="notice notice-err">${escapeHtml(err.message)}</div>`;
  } finally {
    submitBtn.disabled = false;
  }
};

$("#build-form").onsubmit = async (e) => {
  e.preventDefault();
  const statusEl = $("#build-status");
  const baseUrl = $("#base-url").value.trim();
  const orgId = $("#build-org-select").value || undefined;
  try {
    const result = await api("/api/site/build", { method: "POST", body: JSON.stringify({ baseUrl, orgId }) });
    statusEl.innerHTML = `<div class="notice notice-ok">Built ${result.articleCount} article page(s) to ${escapeHtml(result.outDir)}. Skipped ${result.skippedCount} not-yet-approved.</div>`;
  } catch (err) {
    statusEl.innerHTML = `<div class="notice notice-err">${escapeHtml(err.message)}</div>`;
  }
};

$("#deploy-btn").onclick = async () => {
  const statusEl = $("#build-status");
  statusEl.innerHTML = `<div class="notice notice-ok">Deploying…</div>`;
  try {
    const result = await api("/api/site/deploy", { method: "POST" });
    statusEl.innerHTML = `<div class="notice ${result.ok ? "notice-ok" : "notice-err"}">${escapeHtml(result.message)}</div>`;
  } catch (err) {
    statusEl.innerHTML = `<div class="notice notice-err">${escapeHtml(err.message)}</div>`;
  } finally {
    await loadDeployStatus();
  }
};

(async function init() {
  await loadOrgs();
  await renderArticles();
  await loadUsage();
  await loadDeployStatus();
})();
