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
    el.textContent =
      "Linked, but no VERCEL_TOKEN set for this server process — Deploy will fail to authenticate. " +
      "Set it in the terminal before running \"blg ui\" (session-only, cleared when that terminal closes " +
      "and the server restarts), or save it permanently for your Windows user (see README) so you don't " +
      "have to re-set it every session.";
    el.className = "hint";
  } else {
    el.textContent = "Linked and token configured for this session — Deploy should work.";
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

const ARTICLE_LIST_LIMIT = 6;
let articlesExpanded = false;

function renderArticleRows(articles, listEl) {
  for (const a of articles) {
    const row = document.createElement("div");
    row.className = "article-row";
    row.innerHTML = `
      <div>
        <div class="article-title" data-id="${a.id}">${escapeHtml(a.draft.title)}</div>
        <div class="article-meta">${escapeHtml(a.org.domain)} · ${a.createdAt.slice(0, 10)} · <span class="status status-${a.status}">${statusLabel(a.status)}</span>${a.generatedBy === "mock" ? ' <span class="status status-mock" title="Templated placeholder content -- not real research. See QA report.">MOCK</span>' : ""}</div>
      </div>
      <div></div>
    `;
    const actionsEl = row.querySelector("div:last-child");
    actionsEl.style.display = "flex";
    actionsEl.style.gap = "0.5rem";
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
    if (a.status !== "published") {
      const binBtn = document.createElement("button");
      binBtn.className = "danger";
      binBtn.textContent = a.status === "qa_passed" || a.status === "approved" ? "Disapprove" : "Delete";
      binBtn.title = "Permanently delete this article";
      binBtn.onclick = async () => {
        if (!confirm(`Delete "${a.draft.title}"? This cannot be undone.`)) return;
        binBtn.disabled = true;
        try {
          await api(`/api/articles/${a.id}`, { method: "DELETE" });
          await renderArticles();
        } catch (e) {
          alert(e.message);
          binBtn.disabled = false;
        }
      };
      actionsEl.appendChild(binBtn);
    }
    row.querySelector(".article-title").onclick = () => openArticleModal(a.id);
    listEl.appendChild(row);
  }
}

async function renderArticles() {
  const listEl = $("#articles-list");
  listEl.textContent = "loading…";
  const allArticles = await loadAllArticles();
  if (allArticles.length === 0) {
    listEl.innerHTML = "<p class='hint'>No articles yet — generate one above.</p>";
    return;
  }
  // A search term bypasses the recent-6 limit entirely -- searching means
  // "find a specific one regardless of age", not "browse what's new", and
  // the old default-6-with-a-toggle behavior was exactly why older
  // approved articles stopped being reachable once the list passed ~30.
  const searchTerm = ($("#review-search").value || "").trim().toLowerCase();
  const searchMatches = searchTerm ? allArticles.filter((a) => a.draft.title.toLowerCase().includes(searchTerm)) : null;
  if (searchMatches) {
    listEl.innerHTML = "";
    if (searchMatches.length === 0) {
      listEl.innerHTML = "<p class='hint'>No articles match that search.</p>";
      return;
    }
    renderArticleRows(searchMatches, listEl);
    return;
  }
  const articles = articlesExpanded ? allArticles : allArticles.slice(0, ARTICLE_LIST_LIMIT);
  listEl.innerHTML = "";
  renderArticleRows(articles, listEl);

  if (allArticles.length > ARTICLE_LIST_LIMIT) {
    const toggle = document.createElement("button");
    toggle.className = "article-list-toggle";
    toggle.textContent = articlesExpanded
      ? "Show fewer"
      : `Show all ${allArticles.length} articles`;
    toggle.onclick = () => {
      articlesExpanded = !articlesExpanded;
      renderArticles();
    };
    listEl.appendChild(toggle);
  }
}

// Matches markdown links with a real http(s) URL only -- deliberately
// excludes the in-page "#slug" anchor links the Table of Contents and
// heading IDs use (see renderer.ts/render.ts's addHeadingIds), since those
// aren't the kind of link a reviewer is checking for here.
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

function extractLinks(markdown) {
  const links = [];
  let m;
  MARKDOWN_LINK_RE.lastIndex = 0;
  while ((m = MARKDOWN_LINK_RE.exec(markdown))) {
    links.push({ text: m[1], url: m[2] });
  }
  return links;
}

function renderLinksPanel(markdown) {
  const links = extractLinks(markdown);
  if (links.length === 0) {
    return `<p class="hint">No links found in the article body yet.</p>`;
  }
  return links
    .map((l) => {
      let host = l.url;
      try { host = new URL(l.url).hostname; } catch {}
      return `<span class="link-chip" title="${escapeHtml(l.url)}">${escapeHtml(l.text)} <span class="link-chip-host">→ ${escapeHtml(host)}</span></span>`;
    })
    .join(" ");
}

// Matches the exact raw-HTML embed block insertVideo() below writes into
// the markdown -- marked() passes raw HTML blocks through untouched by
// default, so no custom renderer/markdown syntax is needed for these,
// same as any other hand-written HTML already occasionally embedded in
// article bodies. Kept in sync with the template string in insertVideo().
const VIDEO_EMBED_RE = /<div class="video-embed"><iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/([a-zA-Z0-9_-]{11})" title="([^"]*)"[^>]*><\/iframe><\/div>/g;

function extractVideos(markdown) {
  const videos = [];
  let m;
  VIDEO_EMBED_RE.lastIndex = 0;
  while ((m = VIDEO_EMBED_RE.exec(markdown))) {
    videos.push({ id: m[1], title: m[2] });
  }
  return videos;
}

function renderVideosPanel(markdown) {
  const videos = extractVideos(markdown);
  if (videos.length === 0) {
    return `<p class="hint">No videos embedded yet.</p>`;
  }
  return videos
    .map(
      (v) =>
        `<span class="link-chip" title="https://youtu.be/${v.id}">${escapeHtml(v.title)} <span class="link-chip-host">→ youtube.com/${v.id}</span></span>`
    )
    .join(" ");
}

async function openArticleModal(id) {
  const a = await api(`/api/articles/${id}`);
  const brief = await api(`/api/articles/${id}/brief`).catch(() => null);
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

  const editable = a.status !== "published";

  $("#modal-body").innerHTML = `
    <h2>${escapeHtml(a.draft.title)}</h2>
    <p class="article-meta"><span class="status status-${a.status}">${statusLabel(a.status)}</span> · ${a.id}</p>
    <h3>SEO details${editable ? "" : " (read-only)"}</h3>
    <p class="hint">The page title/H1 (above) and its URL aren't editable here on purpose -- the live URL is derived from the H1 at every site build, so changing it on an already-approved or already-deployed article would mint a new URL and orphan whatever's already indexed at the old one. These fields are what actually move without that risk: the SEO title tag, meta description, and the target/secondary keywords used for this site's own "Related reading" and topic categorization.</p>
    <label>Meta title (SEO &lt;title&gt; tag -- falls back to the H1 above if left blank)
      <input id="seo-title-tag" type="text" value="${escapeHtml(a.draft.titleTag || "")}" placeholder="${escapeHtml(a.draft.title)}" ${editable ? "" : "readonly"}>
    </label>
    <label>Meta description (also the on-page opening line)
      <textarea id="seo-bluf" rows="3" ${editable ? "" : "readonly"}>${escapeHtml(a.draft.bluf)}</textarea>
    </label>
    <label>Target keyword
      <input id="seo-target-keyword" type="text" value="${escapeHtml(brief?.targetKeyword || "")}" ${editable && brief ? "" : "readonly"}>
    </label>
    <label>Secondary keywords (comma-separated)
      <input id="seo-secondary-keywords" type="text" value="${escapeHtml((brief?.secondaryKeywords || []).join(", "))}" ${editable && brief ? "" : "readonly"}>
    </label>
    ${!brief ? `<p class="hint">No brief found for this article (${escapeHtml(a.briefId)}) -- keyword fields are read-only.</p>` : ""}
    ${editable ? `
      <div class="button-row">
        <button type="button" id="save-seo-btn">Save SEO details</button>
      </div>
      <p id="seo-save-status" class="hint"></p>
    ` : ""}
    <h3>QA report</h3>
    ${checksHtml}
    <h3>Links in this article</h3>
    <div id="links-panel" class="links-panel">${renderLinksPanel(a.renderedMarkdown)}</div>
    ${editable ? `
      <div class="link-insert-row">
        <input id="link-text-input" type="text" placeholder="Exact text to link (copy from the content below)">
        <input id="link-url-input" type="url" placeholder="https://...">
        <button type="button" id="insert-link-btn" class="secondary">Insert link</button>
      </div>
      <p id="link-insert-status" class="hint"></p>
      <h3>Videos in this article</h3>
      <div id="videos-panel" class="links-panel">${renderVideosPanel(a.renderedMarkdown)}</div>
      <div class="link-insert-row">
        <input id="video-url-input" type="url" placeholder="https://www.youtube.com/watch?v=...">
        <button type="button" id="lookup-video-btn" class="secondary">Look up</button>
        <button type="button" id="insert-video-btn" disabled>Insert video</button>
      </div>
      <p id="video-insert-status" class="hint"></p>
      <h3>Insert a CTA block</h3>
      <p class="hint">Drops a styled, on-brand call-to-action box at the cursor position below -- raw HTML in an on-brand ".article-cta" class already defined in the live site's stylesheet, not hand-pasted styling, so it looks consistent across every article and stays on-brand if the palette ever changes. Same "raw HTML passes straight through" mechanism as the video embed above -- this is the equivalent of dropping an HTML block into a Sitejet section, just scoped to one article's content.</p>
      <div class="link-insert-row">
        <input id="cta-heading-input" type="text" placeholder="Heading (optional)">
      </div>
      <div class="link-insert-row">
        <input id="cta-body-input" type="text" placeholder="Body text, e.g. See how Verity gives you continuous evidence across your stock.">
      </div>
      <div class="link-insert-row">
        <input id="cta-button-label-input" type="text" placeholder="Button text, e.g. Talk to us">
        <input id="cta-url-input" type="url" placeholder="https://tricitylabs.com/contact">
        <button type="button" id="insert-cta-btn" class="secondary">Insert CTA</button>
      </div>
      <p id="cta-insert-status" class="hint"></p>
    ` : `<p class="hint">This article is already published — content edits here won't go live until you rebuild and redeploy the site.</p>`}
    <h3>Content${editable ? " (editable)" : ""}</h3>
    <textarea id="article-content-editor" rows="18" ${editable ? "" : "readonly"}>${escapeHtml(a.renderedMarkdown)}</textarea>
    ${editable ? `
      <div class="button-row" style="margin-top:0.6rem;">
        <button type="button" id="save-content-btn">Save content</button>
      </div>
      <p id="save-content-status" class="hint"></p>
    ` : ""}
    <h3>Share to LinkedIn</h3>
    <p class="hint">Copies the article formatted for LinkedIn's "Write article" editor -- headings, bold, links, and lists all paste correctly (verified directly against LinkedIn's editor). LinkedIn's own editor strips pasted images and does not auto-embed pasted video links, no matter how they're copied -- that's LinkedIn's paste handler, not something this can work around, so any images/video are listed below instead for you to add via LinkedIn's own upload button.</p>
    <div class="button-row">
      <button type="button" id="copy-linkedin-title-btn" class="secondary">Copy title</button>
      <button type="button" id="copy-linkedin-body-btn">Copy formatted article</button>
    </div>
    <p id="linkedin-copy-status" class="hint"></p>
    <div id="linkedin-media-list"></div>
    <h3>LinkedIn carousel (PDF)</h3>
    <p class="hint">Repurposes this article's "Three things to know" and Key Takeaways into a downloadable, square-page PDF -- LinkedIn's "document post" carousel format. Every slide's text comes straight from the article's own content, nothing new is written for it. LinkedIn's document-post API isn't open to this app (it needs Marketing Developer Platform approval), so this produces a file for you to upload yourself via LinkedIn's own "Create a post" -&gt; document option -- nothing here posts on your behalf.</p>
    <div class="button-row">
      <a class="button-link" href="/api/articles/${a.id}/linkedin-carousel.pdf" download="${a.id}-linkedin-carousel.pdf">Download LinkedIn carousel (PDF)</a>
    </div>
  `;
  $("#article-modal").classList.remove("hidden");

  if (editable) {
    $("#save-seo-btn").onclick = async () => {
      const statusEl = $("#seo-save-status");
      const btn = $("#save-seo-btn");
      btn.disabled = true;
      try {
        const secondaryKeywords = $("#seo-secondary-keywords").value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        await api(`/api/articles/${id}/seo`, {
          method: "PATCH",
          body: JSON.stringify({
            titleTag: $("#seo-title-tag").value,
            bluf: $("#seo-bluf").value,
            targetKeyword: $("#seo-target-keyword").value,
            secondaryKeywords,
          }),
        });
        statusEl.textContent = "Saved. Rebuild + redeploy the site for this to show up on the live page.";
      } catch (e) {
        statusEl.textContent = e.message;
      } finally {
        btn.disabled = false;
      }
    };
  }

  $("#copy-linkedin-title-btn").onclick = async () => {
    const statusEl = $("#linkedin-copy-status");
    try {
      const formatted = await api(`/api/articles/${id}/linkedin`);
      await navigator.clipboard.writeText(formatted.title);
      statusEl.textContent = "Title copied — paste into LinkedIn's own \"Title\" field (it's a separate box from the body, so this won't land there via the body paste).";
    } catch (e) {
      statusEl.textContent = e.message;
    }
  };

  $("#copy-linkedin-body-btn").onclick = async () => {
    const statusEl = $("#linkedin-copy-status");
    const mediaListEl = $("#linkedin-media-list");
    try {
      const formatted = await api(`/api/articles/${id}/linkedin`);
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([formatted.html], { type: "text/html" }),
          "text/plain": new Blob([formatted.text], { type: "text/plain" }),
        }),
      ]);
      const mediaItems = [
        ...formatted.images.map(
          (img) =>
            `<li>Image — <a href="${img.url}" target="_blank" rel="noopener noreferrer">${escapeHtml(img.altText || "open image")}</a>: right-click → save, then add via LinkedIn's own image button in this spot.</li>`
        ),
        ...formatted.videos.map(
          (v) =>
            `<li>Video — <a href="${v.watchUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(v.title)}</a>: add manually if you want it in the piece — LinkedIn won't auto-embed a pasted link.</li>`
        ),
      ];
      mediaListEl.innerHTML = mediaItems.length
        ? `<p class="hint">This article has media LinkedIn won't carry over automatically:</p><ul>${mediaItems.join("")}</ul>`
        : "";
      statusEl.textContent = "Formatted article copied — paste into LinkedIn's article body.";
    } catch (e) {
      statusEl.textContent = e.message;
    }
  };

  if (!editable) return;

  const editor = $("#article-content-editor");
  const linksPanel = $("#links-panel");
  editor.addEventListener("input", () => {
    linksPanel.innerHTML = renderLinksPanel(editor.value);
    videosPanel.innerHTML = renderVideosPanel(editor.value);
  });

  // Inserts [exact text](url) around the first plain-text match, so a
  // reviewer doesn't have to hand-write markdown link syntax. Refuses to
  // guess at a fuzzy match -- if the text isn't found verbatim, it's safer
  // to say so than to silently link the wrong words.
  $("#insert-link-btn").onclick = () => {
    const statusEl = $("#link-insert-status");
    const text = $("#link-text-input").value.trim();
    const url = $("#link-url-input").value.trim();
    if (!text || !url) {
      statusEl.textContent = "Enter both the text to link and a URL.";
      return;
    }
    const content = editor.value;
    if (content.includes(`[${text}](`)) {
      statusEl.textContent = `"${text}" is already a link.`;
      return;
    }
    const idx = content.indexOf(text);
    if (idx === -1) {
      statusEl.textContent = `Couldn't find "${text}" verbatim in the content below — copy the exact wording (case-sensitive).`;
      return;
    }
    editor.value = content.slice(0, idx) + `[${text}](${url})` + content.slice(idx + text.length);
    linksPanel.innerHTML = renderLinksPanel(editor.value);
    $("#link-text-input").value = "";
    $("#link-url-input").value = "";
    statusEl.textContent = "Inserted — click \"Save content\" below to persist it.";
  };

  // Verifies the video is real (via the server-side oEmbed check) before
  // enabling Insert -- same refuse-to-guess posture as the link tool
  // above, just checking against YouTube instead of the article's own
  // text. Never inserts a title we didn't get back from YouTube itself.
  const videosPanel = $("#videos-panel");
  let pendingVideo = null;

  $("#lookup-video-btn").onclick = async () => {
    const statusEl = $("#video-insert-status");
    const url = $("#video-url-input").value.trim();
    $("#insert-video-btn").disabled = true;
    pendingVideo = null;
    if (!url) {
      statusEl.textContent = "Paste a YouTube URL first.";
      return;
    }
    statusEl.textContent = "Checking the video exists…";
    try {
      const video = await api(`/api/video/oembed?url=${encodeURIComponent(url)}`);
      pendingVideo = video;
      statusEl.textContent = `Found: "${video.title}" — click "Insert video" to add it.`;
      $("#insert-video-btn").disabled = false;
    } catch (e) {
      statusEl.textContent = e.message;
    }
  };

  // Inserts a raw-HTML responsive embed block at the cursor position in
  // the content textarea -- marked() passes raw HTML through untouched, so
  // no custom markdown syntax is needed (see VIDEO_EMBED_RE above). Uses
  // youtube-nocookie.com specifically so no tracking cookie is set on a
  // reader's browser until they actually press play.
  $("#insert-video-btn").onclick = () => {
    if (!pendingVideo) return;
    const embedHtml = `<div class="video-embed"><iframe src="https://www.youtube-nocookie.com/embed/${pendingVideo.videoId}" title="${escapeHtml(pendingVideo.title)}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`;
    const pos = editor.selectionStart ?? editor.value.length;
    const before = editor.value.slice(0, pos);
    const after = editor.value.slice(pos);
    const lead = before.length === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const trail = after.length === 0 || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    editor.value = before + lead + embedHtml + trail + after;
    videosPanel.innerHTML = renderVideosPanel(editor.value);
    $("#video-url-input").value = "";
    $("#insert-video-btn").disabled = true;
    pendingVideo = null;
    $("#video-insert-status").textContent = "Inserted — click \"Save content\" below to persist it.";
  };

  // Same insert-at-cursor mechanism as the video embed above -- raw HTML in
  // markdown, passed through untouched by marked() (see render.ts's
  // .article-cta CSS). Body text and button URL are the only required
  // fields; heading is optional and simply omitted (not left as an empty
  // <h3></h3>) when left blank.
  $("#insert-cta-btn").onclick = () => {
    const statusEl = $("#cta-insert-status");
    const heading = $("#cta-heading-input").value.trim();
    const body = $("#cta-body-input").value.trim();
    const buttonLabel = $("#cta-button-label-input").value.trim();
    const url = $("#cta-url-input").value.trim();
    if (!body || !buttonLabel || !url) {
      statusEl.textContent = "Body text, button text, and a URL are all required.";
      return;
    }
    const headingHtml = heading ? `<h3>${escapeHtml(heading)}</h3>` : "";
    const ctaHtml = `<div class="article-cta">${headingHtml}<p>${escapeHtml(body)}</p><a class="article-cta-btn" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(buttonLabel)}</a></div>`;
    const pos = editor.selectionStart ?? editor.value.length;
    const before = editor.value.slice(0, pos);
    const after = editor.value.slice(pos);
    const lead = before.length === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const trail = after.length === 0 || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    editor.value = before + lead + ctaHtml + trail + after;
    $("#cta-heading-input").value = "";
    $("#cta-body-input").value = "";
    $("#cta-button-label-input").value = "";
    $("#cta-url-input").value = "";
    statusEl.textContent = "Inserted — click \"Save content\" below to persist it.";
  };

  $("#save-content-btn").onclick = async () => {
    const statusEl = $("#save-content-status");
    const btn = $("#save-content-btn");
    btn.disabled = true;
    statusEl.textContent = "Saving…";
    try {
      await api(`/api/articles/${id}/content`, {
        method: "PATCH",
        body: JSON.stringify({ renderedMarkdown: editor.value }),
      });
      statusEl.textContent = "Saved. Note: the QA report's link counts above reflect the original generation, not this edit.";
    } catch (e) {
      statusEl.textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  };
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

$("#modal-close").onclick = () => $("#article-modal").classList.add("hidden");
$("#article-modal").onclick = (e) => {
  if (e.target.id === "article-modal") $("#article-modal").classList.add("hidden");
};

// Non-blocking -- a keyword field with 2+ commas almost always means the
// user pasted a list of terms rather than one phrase, which every section
// template then repeats verbatim ("What is X, Y, Z, and why it matters
// for X, Y, Z..."). Caught directly by a user who tried "measurements,
// reporting, welsh housing" and got exactly that. Doesn't block
// submission -- some real phrases legitimately have a comma -- just warns.
$("#keyword").addEventListener("input", () => {
  const commaCount = ($("#keyword").value.match(/,/g) || []).length;
  $("#keyword-comma-warning").style.display = commaCount >= 1 ? "block" : "none";
});

// "Fetch from a URL" for the reference-material section -- a user asked
// why there was no way to point at a source on the internet without
// manually pasting its text. There is a real reason manual paste was the
// only path (see urlFetchSource.ts: LinkedIn/Facebook/Instagram/X/TikTok/
// Threads all prohibit automated fetching in their own terms, even of your
// own posts), but that reason doesn't apply to most of the internet --
// your own site included, which is the actually-useful case here. Fetched
// text still lands in the normal editable fields, never auto-submitted.
$("#fetch-url-btn").onclick = async () => {
  const url = $("#fetch-url").value.trim();
  const statusEl = $("#fetch-url-status");
  if (!url) {
    statusEl.textContent = "Enter a URL first.";
    return;
  }
  statusEl.textContent = "Fetching…";
  $("#fetch-url-btn").disabled = true;
  try {
    const result = await api("/api/reference/fetch-url", {
      method: "POST",
      body: JSON.stringify({ url }),
    });
    $("#reference-title").value = result.title;
    $("#reference-content").value = result.content;
    $("#reference-url").value = url;
    statusEl.textContent = `Fetched ${result.content.length.toLocaleString()} characters — review below before generating.`;
  } catch (e) {
    statusEl.textContent = e.message;
  } finally {
    $("#fetch-url-btn").disabled = false;
  }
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
  const contentType = $("#content-type").value || "guide";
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
    statusEl.innerHTML = `<div class="notice notice-ok">Building content brief…</div>`;
    const brief = await api("/api/brief", {
      method: "POST",
      body: JSON.stringify({
        orgId: resolvedOrgId,
        keyword,
        additionalKeywords,
        contentType,
        referenceSources,
      }),
    });

    statusEl.innerHTML = `<div class="notice notice-ok">Generating article (this can take a while on a real LLM key)…</div>`;
    const article = await api("/api/generate", { method: "POST", body: JSON.stringify({ briefId: brief.id }) });

    statusEl.innerHTML = `<div class="notice notice-ok">Done — status: ${statusLabel(article.status)}. See it in the list below.</div>`;
    $("#keyword").value = "";
    $("#new-url").value = "";
    $("#additional-keywords").value = "";
    $("#content-type").value = "guide";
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

// Formats the "not configured yet" case distinctly from a real API error --
// SearchConsoleNotConfiguredError comes back from the server as a 409 with
// notConfigured: true (see server.ts), so this reads as "finish setup"
// rather than "something's broken."
function searchConsoleErrorHtml(err) {
  const notConfigured = err && err.notConfigured;
  const cls = notConfigured ? "notice-warn" : "notice-err";
  return `<div class="notice ${cls}">${escapeHtml(err.message)}</div>`;
}

$("#indexing-check-form").onsubmit = async (e) => {
  e.preventDefault();
  const resultEl = $("#indexing-check-result");
  const url = $("#indexing-check-url").value.trim();
  resultEl.innerHTML = `<div class="notice notice-ok">Checking…</div>`;
  try {
    const r = await api(`/api/searchconsole/status?url=${encodeURIComponent(url)}`);
    const indexedLabel = r.indexed ? "Indexed" : "Not indexed";
    resultEl.innerHTML = `<div class="notice ${r.indexed ? "notice-ok" : "notice-warn"}">
      <strong>${indexedLabel}</strong> -- ${escapeHtml(r.coverageState)}<br>
      Verdict: ${escapeHtml(r.verdict)} · Last crawled: ${r.lastCrawlTime ? escapeHtml(r.lastCrawlTime) : "never"}<br>
      Checked just now against Google's live index.
    </div>`;
  } catch (err) {
    resultEl.innerHTML = searchConsoleErrorHtml(err);
  }
};

$("#load-performance-btn").onclick = async () => {
  const resultEl = $("#performance-result");
  resultEl.innerHTML = `<div class="notice notice-ok">Loading…</div>`;
  try {
    const rows = await api("/api/searchconsole/performance?days=28");
    if (!rows.length) {
      resultEl.innerHTML = `<div class="notice notice-warn">Zero pages recorded any clicks or impressions in the last 28 days. This is Google's real data -- not an error, just nothing found yet.</div>`;
      return;
    }
    const rowsHtml = rows
      .map((r) => {
        // Prefer the article's real title (matched server-side by slug) so
        // every row doesn't repeat the same long
        // https://articles.tricitylabs.com/articles/... prefix -- the full
        // URL is still there as a link and a hover tooltip, just not the
        // thing you have to read past to tell rows apart. Falls back to
        // the raw URL for any page that isn't a matched article (the
        // index page, methodology page, or one no longer in the store).
        const label = r.title ? escapeHtml(r.title) : escapeHtml(r.page);
        return `<tr><td title="${escapeHtml(r.page)}"><a href="${escapeHtml(r.page)}" target="_blank" rel="noopener">${label}</a></td><td>${r.clicks}</td><td>${r.impressions}</td><td>${(r.ctr * 100).toFixed(1)}%</td><td>${r.position.toFixed(1)}</td></tr>`;
      })
      .join("");
    resultEl.innerHTML = `<table class="performance-table"><thead><tr><th>Page</th><th>Clicks</th><th>Impressions</th><th>CTR</th><th>Avg. position</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
  } catch (err) {
    resultEl.innerHTML = searchConsoleErrorHtml(err);
  }
};

$("#review-search").addEventListener("input", () => renderArticles());

(async function init() {
  await loadOrgs();
  await renderArticles();
  await loadUsage();
  await loadDeployStatus();
})();
