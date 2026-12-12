(() => {
"use strict";
const C = window.SITE_CONFIG || {};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeUrl = u => { try { const x = new URL(u, location.href); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch (e) { return ""; } };
const fmt = (d, o) => new Date(d).toLocaleDateString("en-IN", o || {day:"numeric", month:"short", year:"numeric"});
const isPlaceholder = u => !u || /YOUR-/i.test(u);

/* 10-minute cache, so GitHub's rate limit is rarely hit; stale data is used if a fetch fails */
async function cached(key, fn) {
  let hit = null;
  try { hit = JSON.parse(localStorage.getItem(key)); } catch (e) {}
  if (hit && Date.now() - hit.t < 600000) return hit.v;
  try {
    const v = await fn();
    try { localStorage.setItem(key, JSON.stringify({t: Date.now(), v})); } catch (e) {}
    return v;
  } catch (e) { if (hit) return hit.v; throw e; }
}
const getJson = async url => { const r = await fetch(url); if (!r.ok) throw new Error(r.status); return r.json(); };

$("#yr").textContent = new Date().getFullYear();

/* profile photo */
(() => {
  const img = $("#me"), u = safeUrl(C.profilePhoto);
  if (!u) { img.hidden = true; return; }
  img.addEventListener("error", () => { img.hidden = true; });
  img.src = u;
})();

/* ---------- Tools (GitHub repos + featured list) ---------- */
let repos = [], loadFailed = false;
async function loadRepos() {
  try {
    repos = await cached("repos2:" + C.githubUser, async () =>
      (await getJson(`https://api.github.com/users/${encodeURIComponent(C.githubUser)}/repos?per_page=100&sort=updated`))
        .filter(r => !r.fork && !r.archived && !(C.excludeRepos || []).includes(r.name) && (!C.requireTopic || (r.topics || []).includes(C.requireTopic)))
        .map(r => ({name: r.name, description: r.description, homepage: r.homepage, language: r.language,
                    stars: r.stargazers_count, pushed: r.pushed_at, url: r.html_url, pages: r.has_pages})));
  } catch (e) { loadFailed = true; }
  renderRepos();
}
function renderRepos() {
  const q = $("#q").value.toLowerCase().trim(), s = $("#sort").value;
  const match = r => `${r.name} ${r.description || ""} ${r.language || ""}`.toLowerCase().includes(q);
  const manual = (C.featuredTools || []).map(t => ({name: t.name || "Tool", description: t.description, homepage: t.url, download: t.download, downloadName: t.downloadName, language: t.tag, stars: null, pushed: null, url: t.code || "", pages: false}));
  const names = manual.map(m => m.name.toLowerCase());
  const auto = repos.filter(r => !(C.excludeRepos || []).includes(r.name) && !names.includes(r.name.toLowerCase()) && match(r));
  auto.sort((a, b) => s === "name" ? a.name.localeCompare(b.name) : s === "stars" ? b.stars - a.stars : new Date(b.pushed) - new Date(a.pushed));
  const list = [...manual.filter(match), ...auto];
  const user = encodeURIComponent(C.githubUser);
  let html = list.map(r => {
    const live = safeUrl(r.homepage) || (r.pages ? `https://${C.githubUser}.github.io/${encodeURIComponent(r.name)}/` : "");
    const download = safeUrl(r.download);
    const code = safeUrl(r.url);
    return `<article class="card"><h3>${esc(r.name.replace(/[-_]/g, " "))}</h3>
      <p>${esc(r.description || "A tool from my GitHub.")}</p>
      <div class="meta">${r.language ? `<span class="tag">${esc(r.language)}</span>` : ""}${r.stars !== null ? `<span>★ ${r.stars}</span>` : ""}${r.pushed ? `<span>Updated ${fmt(r.pushed, {month:"short", year:"numeric"})}</span>` : ""}</div>
      <div class="links">${download ? `<a href="${esc(download)}" data-download="${esc(download)}" data-filename="${esc(r.downloadName || r.name + ".html")}" aria-live="polite">Download tool ↓</a>` : live ? `<a href="${esc(live)}" target="_blank" rel="noopener">Open tool ↗</a>` : ""}${code ? `<a href="${esc(code)}" target="_blank" rel="noopener">Code</a>` : ""}</div></article>`;
  }).join("");
  if (loadFailed) html += `<div class="note">Couldn't load the full list from GitHub right now. <a href="https://github.com/${user}?tab=repositories">View all my repositories on GitHub ↗</a></div>`;
  else if (!list.length) html = `<div class="note">${q ? "No tools match your search." : "No public tools found yet. Check that your repositories are public and that githubUser in config.js is correct."}</div>`;
  $("#toolGrid").innerHTML = html;
}
$("#q").addEventListener("input", renderRepos);
$("#sort").addEventListener("change", renderRepos);
$("#toolGrid").addEventListener("click", async e => {
  const link = e.target.closest("a[data-download]");
  if (!link) return;
  e.preventDefault();
  const label = link.textContent;
  link.textContent = "Preparing download…";
  link.setAttribute("aria-busy", "true");
  try {
    const response = await fetch(link.dataset.download);
    if (!response.ok) throw new Error(`Download failed with status ${response.status}`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const file = document.createElement("a");
    file.href = objectUrl;
    file.download = link.dataset.filename;
    file.hidden = true;
    document.body.append(file);
    file.click();
    file.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    link.textContent = "Downloaded ✓";
  } catch (e) {
    console.error("Tool download failed:", e);
    link.textContent = "Download failed — try again";
  } finally {
    link.removeAttribute("aria-busy");
    setTimeout(() => { if (link.isConnected) link.textContent = label; }, 2500);
  }
});

/* ---------- Blog: own posts + Blogger ---------- */
let own = [];
async function getOwnPosts() {
  try {
    return await cached("posts:" + C.siteRepo, async () => {
      const files = (await getJson(`https://api.github.com/repos/${encodeURIComponent(C.githubUser)}/${encodeURIComponent(C.siteRepo)}/contents/${C.postsPath}`)).filter(f => /\.md$/i.test(f.name));
      return Promise.all(files.map(async f => {
        const res = await fetch(`${C.postsPath}/${encodeURIComponent(f.name)}`);
        if (!res.ok) throw new Error(res.status);
        const t = await res.text(), fm = {};
        const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
        let body = t;
        if (m) { body = m[2]; m[1].split(/\r?\n/).forEach(l => { const i = l.indexOf(":"); if (i > 0) fm[l.slice(0, i).trim()] = l.slice(i + 1).trim().replace(/^(["'])(.*)\1$/, "$2"); }); }
        const d = (f.name.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || fm.date;
        return {own: true, title: fm.title || f.name.replace(/\.md$/i, ""), date: d || new Date().toISOString(), img: fm.image || "", body,
                excerpt: body.replace(/[#*_>`\[\]!()-]/g, "").replace(/\s+/g, " ").trim().slice(0, 150)};
      }));
    });
  } catch (e) { return []; }
}
function jsonp(url, ms) {
  return new Promise((resolve, reject) => {
    const cb = "__blogger" + Date.now(), el = document.createElement("script");
    const done = () => { clearTimeout(timer); delete window[cb]; el.remove(); };
    const timer = setTimeout(() => { done(); reject(new Error("timeout")); }, ms || 10000);
    window[cb] = d => { done(); resolve(d); };
    el.onerror = () => { done(); reject(new Error("load failed")); };
    el.src = `${url}${url.includes("?") ? "&" : "?"}alt=json-in-script&callback=${cb}`;
    document.head.appendChild(el);
  });
}
async function getBlogger() {
  try {
    return await cached("blogger2:" + C.blogUrl, async () => {
      const d = await jsonp(`${C.blogUrl}/feeds/posts/default?max-results=6`);
      return (d.feed.entry || []).map(e => {
        const html = (e.content && e.content.$t) || "";
        return {own: false, title: e.title.$t, date: e.published.$t,
          link: (e.link.find(l => l.rel === "alternate") || {}).href || C.blogUrl,
          img: (html.match(/<img[^>]+src="([^"]+)"/) || [])[1] || "",
          excerpt: new DOMParser().parseFromString(html, "text/html").body.textContent.replace(/\s+/g, " ").trim().slice(0, 150)};
      });
    });
  } catch (e) { return []; }
}
async function loadBlog() {
  $("#blogAll").href = safeUrl(C.blogUrl) || "#";
  const [o, b] = await Promise.all([getOwnPosts(), getBlogger()]);
  own = o.sort((x, y) => new Date(y.date) - new Date(x.date));
  const all = [...own, ...b].sort((x, y) => new Date(y.date) - new Date(x.date));
  $("#blogGrid").innerHTML = all.length ? all.map(p => {
    const act = p.own ? `<a href="#" data-post="${own.indexOf(p)}">Read here</a>`
                      : `<a href="${esc(safeUrl(p.link))}" target="_blank" rel="noopener">Read on Blogger ↗</a>`;
    return `<article class="card">${p.img ? `<div class="thumb" data-img="${esc(p.img)}"></div>` : ""}
      <div class="meta">${p.own ? '<span class="tag">On this site</span>' : ""}<span>${fmt(p.date)}</span></div>
      <h3>${esc(p.title)}</h3><p>${esc(p.excerpt)}…</p><div class="links">${act}</div></article>`;
  }).join("") : `<div class="note">Couldn't load posts right now. <a href="${esc(safeUrl(C.blogUrl))}">Visit the blog ↗</a></div>`;
  document.querySelectorAll(".thumb[data-img]").forEach(el => { const u = safeUrl(el.dataset.img); if (u) el.style.backgroundImage = `url(${JSON.stringify(u)})`; });
}

/* ---------- Post reader ---------- */
let lastFocus = null;
const modal = $("#modal");
if (window.DOMPurify) DOMPurify.addHook("afterSanitizeAttributes", n => { if (n.tagName === "A") { n.setAttribute("target", "_blank"); n.setAttribute("rel", "noopener noreferrer"); } });
function openPost(i) {
  const p = own[i]; if (!p || !window.marked || !window.DOMPurify) return;
  const html = DOMPurify.sanitize(marked.parse(p.body));
  $("#postBody").innerHTML = `<h2>${esc(p.title)}</h2><div class="meta">${fmt(p.date, {day:"numeric", month:"long", year:"numeric"})}</div>` + html;
  lastFocus = document.activeElement;
  modal.classList.add("open"); document.body.style.overflow = "hidden"; $("#closeBtn").focus();
}
function closePost() { modal.classList.remove("open"); document.body.style.overflow = ""; if (lastFocus) lastFocus.focus(); }
$("#blogGrid").addEventListener("click", e => { const a = e.target.closest("[data-post]"); if (a) { e.preventDefault(); openPost(+a.dataset.post); } });
$("#closeBtn").addEventListener("click", closePost);
modal.addEventListener("click", e => { if (e.target === modal) closePost(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && modal.classList.contains("open")) closePost(); });

/* ---------- Social ---------- */
function loadSocial() {
  const profiles = [
    {name: "LinkedIn", value: C.linkedinProfile, host: /^(www\.)?linkedin\.com$/, path: /^\/in\/([^/]+)/},
    {name: "Instagram", value: C.instagramProfile, host: /^(www\.)?instagram\.com$/, path: /^\/([^/]+)/, prefix: "@"}
  ].flatMap(profile => {
    const href = safeUrl(profile.value);
    if (isPlaceholder(profile.value) || !href) return [];
    const url = new URL(href);
    const match = url.pathname.match(profile.path);
    if (!profile.host.test(url.hostname) || !match) return [];
    return [{name: profile.name, href, handle: `${profile.prefix || ""}${match[1]}`}];
  });
  $("#socialGrid").innerHTML = profiles.length ? profiles.map(profile =>
    `<article class="card"><div class="eyebrow">Social profile</div><h3>${esc(profile.name)}</h3>
      <p>${esc(profile.handle)}</p><div class="links"><a href="${esc(profile.href)}" target="_blank" rel="noopener">View profile ↗</a></div></article>`
  ).join("") : `<div class="note">Add your social profile links in config.js to display them here.</div>`;
}

/* ---------- Tech background ---------- */
(function () {
  const c = $("#net"), x = c && c.getContext && c.getContext("2d"); if (!x) return;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let w, h, pts = [];
  function size() {
    w = c.width = c.offsetWidth; h = c.height = c.offsetHeight;
    pts = Array.from({length: Math.min(90, Math.round(w / 16))}, () => ({x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - .5) * .35, vy: (Math.random() - .5) * .35}));
  }
  function draw() {
    x.clearRect(0, 0, w, h);
    for (const p of pts) {
      if (!calm) { p.x += p.vx; p.y += p.vy; if (p.x < 0 || p.x > w) p.vx *= -1; if (p.y < 0 || p.y > h) p.vy *= -1; }
      x.fillStyle = "rgba(123,224,164,.8)"; x.beginPath(); x.arc(p.x, p.y, 1.8, 0, 7); x.fill();
    }
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
      if (d < 120) { x.strokeStyle = `rgba(140,190,255,${.28 * (1 - d / 120)})`; x.beginPath(); x.moveTo(pts[i].x, pts[i].y); x.lineTo(pts[j].x, pts[j].y); x.stroke(); }
    }
    if (!calm) requestAnimationFrame(draw);
  }
  size(); draw();
  addEventListener("resize", () => { size(); if (calm) draw(); });
})();

/* ---------- Contact ---------- */
(function () {
  const mail = C.email || "";
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) {
    $("#mailBtn").href = "mailto:" + mail + "?subject=" + encodeURIComponent("Hello from your website");
    $("#mailText").textContent = mail;
    $("#copyMail").addEventListener("click", async () => {
      const b = $("#copyMail");
      try { await navigator.clipboard.writeText(mail); b.textContent = "Copied ✓"; }
      catch (e) { b.textContent = "Select and copy above"; }
      setTimeout(() => { b.textContent = "Copy email"; }, 2000);
    });
  } else { $("#mailBtn").hidden = true; $("#copyMail").hidden = true; }
  const links = [["LinkedIn", C.linkedinProfile], ["Instagram", C.instagramProfile], ["GitHub", `https://github.com/${C.githubUser}`], ["Blog", C.blogUrl]];
  $("#contactLinks").innerHTML = links.filter(([, u]) => !isPlaceholder(u) && safeUrl(u))
    .map(([n, u]) => `<a class="btn" href="${esc(safeUrl(u))}" target="_blank" rel="noopener">${n} ↗</a>`).join("");
})();

loadRepos(); loadBlog(); loadSocial();
})();
