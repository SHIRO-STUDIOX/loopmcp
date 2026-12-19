export function renderAdminPage(): Response {
  const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>مدیریت فایل‌های مرجع حقیقت — Health MCP</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif;
      background: radial-gradient(circle at top right, #12243b 0%, #090d14 60%);
      color: #e8eef7;
      padding: 24px 16px 48px;
    }
    .container { max-width: 980px; margin: 0 auto; }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      margin-bottom: 20px;
    }
    h1 { margin: 0; font-size: 22px; }
    .subtitle { margin: 4px 0 0; font-size: 13px; color: #9db0c8; }
    .card {
      background: rgba(17, 25, 39, 0.92);
      border: 1px solid rgba(148, 163, 184, 0.18);
      border-radius: 16px;
      padding: 20px;
      margin-bottom: 18px;
      box-shadow: 0 18px 45px rgba(0, 0, 0, 0.35);
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
      margin-bottom: 12px;
    }
    label {
      display: block;
      font-size: 12px;
      color: #b7c7dc;
      margin-bottom: 6px;
      font-weight: 600;
    }
    input[type="text"], input[type="password"], select, textarea {
      width: 100%;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid rgba(148, 163, 184, 0.28);
      background: #0b1220;
      color: #f8fafc;
      font-size: 14px;
      outline: none;
    }
    input:focus, select:focus, textarea:focus {
      border-color: #38bdf8;
      box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.16);
    }
    textarea {
      min-height: 280px;
      resize: vertical;
      font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
      line-height: 1.65;
    }
    .dropzone {
      border: 2px dashed rgba(56, 189, 248, 0.45);
      border-radius: 12px;
      padding: 18px;
      text-align: center;
      margin-bottom: 14px;
      background: rgba(14, 116, 144, 0.08);
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .dropzone.drag { background: rgba(56, 189, 248, 0.18); border-color: #7dd3fc; }
    .dropzone p { margin: 0; font-size: 13px; color: #bae6fd; }
    .actions {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      align-items: center;
      margin-top: 12px;
    }
    button {
      border: 0;
      border-radius: 10px;
      padding: 10px 16px;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    .btn-primary { background: linear-gradient(135deg, #10b981, #059669); color: #052e16; }
    .btn-secondary { background: rgba(148, 163, 184, 0.18); color: #e2e8f0; }
    .btn-danger { background: rgba(239, 68, 68, 0.2); color: #fca5a5; }
    .btn-sm { padding: 6px 10px; font-size: 12px; }
    .hidden { display: none !important; }
    .status {
      padding: 10px 12px;
      border-radius: 10px;
      font-size: 13px;
      margin-bottom: 14px;
    }
    .status.ok { background: rgba(16, 185, 129, 0.14); color: #6ee7b7; border: 1px solid rgba(52, 211, 153, 0.35); }
    .status.err { background: rgba(239, 68, 68, 0.14); color: #fca5a5; border: 1px solid rgba(248, 113, 113, 0.35); }
    .doc-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      padding: 12px;
      border-radius: 12px;
      background: rgba(15, 23, 42, 0.72);
      border: 1px solid rgba(148, 163, 184, 0.14);
      margin-bottom: 10px;
    }
    .doc-meta { font-size: 12px; color: #9db0c8; margin-top: 4px; }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      background: rgba(56, 189, 248, 0.16);
      color: #7dd3fc;
      margin-inline-start: 6px;
    }
    .badge.inactive { background: rgba(148, 163, 184, 0.2); color: #cbd5e1; }
    .checkbox-label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      margin: 0;
      cursor: pointer;
    }
    .ltr { direction: ltr; text-align: left; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>فایل‌های مرجع حقیقت (Source of Truth)</h1>
        <p class="subtitle">فایل‌های Markdown رژیم، برنامه تمرین و قوانین شخصی خود را آپلود کنید تا هوش مصنوعی همیشه به نسخه دقیق دسترسی داشته باشد.</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
        <button id="backupBtn" class="btn-secondary hidden">دانلود بکاپ کامل (JSON)</button>
        <button id="logoutBtn" class="btn-secondary hidden">خروج</button>
      </div>
    </header>

    <div id="statusBox" class="status hidden"></div>

    <section id="loginCard" class="card">
      <label for="tokenInput">ورود با کلید دسترسی (MCP_API_KEY)</label>
      <div class="actions">
        <input id="tokenInput" type="password" class="ltr" placeholder="Paste your MCP_API_KEY" style="flex:1; min-width:220px;" />
        <button id="loginBtn" class="btn-primary">ورود</button>
      </div>
      <p class="subtitle" style="margin-top:10px;">کلید فقط در حافظه موقت همین تب مرورگر (` + "`sessionStorage`" + `) نگه داشته می‌شود.</p>
    </section>

    <main id="appArea" class="hidden">
      <section class="card">
        <div id="dropzone" class="dropzone">
          <p>📄 فایل <strong>.md</strong> یا <strong>.txt</strong> را اینجا بکشید و رها کنید یا برای انتخاب کلیک کنید</p>
          <input id="fileInput" type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" class="hidden" />
        </div>

        <div class="grid">
          <div>
            <label for="slugInput">شناسه یکتا (Slug انگلیسی)</label>
            <input id="slugInput" type="text" class="ltr" placeholder="main-diet-plan" />
          </div>
          <div>
            <label for="titleInput">عنوان</label>
            <input id="titleInput" type="text" placeholder="رژیم اصلی و جدول جایگزین‌ها" />
          </div>
          <div>
            <label for="typeSelect">نوع سند</label>
            <select id="typeSelect">
              <option value="diet_plan">برنامه رژیم غذایی (diet_plan)</option>
              <option value="training_plan">برنامه تمرین (training_plan)</option>
              <option value="rules">قوانین و محدودیت‌ها (rules)</option>
              <option value="medical">اطلاعات پزشکی/مصدومیت (medical)</option>
              <option value="general">عمومی (general)</option>
            </select>
          </div>
        </div>

        <label for="contentInput">متن کامل Markdown</label>
        <textarea id="contentInput" dir="auto" placeholder="# رژیم غذایی اصلی..."></textarea>

        <div class="actions">
          <button id="saveBtn" class="btn-primary">ذخیره در دیتابیس D1</button>
          <button id="clearBtn" class="btn-secondary">پاک کردن فرم</button>
          <label class="checkbox-label">
            <input id="activeCheck" type="checkbox" checked />
            سند فعال باشد
          </label>
        </div>
      </section>

      <section class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
          <h2 style="margin:0; font-size:17px;">اسناد ذخیره‌شده</h2>
          <button id="refreshBtn" class="btn-secondary btn-sm">بروزرسانی لیست</button>
        </div>
        <div id="docsList"><p class="subtitle">در حال بارگذاری...</p></div>
      </section>
    </main>
  </div>

  <script>
    const TOKEN_KEY = "hmcp_admin_token";
    const el = (id) => document.getElementById(id);

    function showStatus(msg, ok = true) {
      const box = el("statusBox");
      box.textContent = msg;
      box.className = "status " + (ok ? "ok" : "err");
    }

    function clearStatus() {
      el("statusBox").className = "status hidden";
    }

    function getToken() {
      return sessionStorage.getItem(TOKEN_KEY) || "";
    }

    function slugify(name) {
      return name
        .replace(/\.(md|markdown|txt)$/i, "")
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80) || "reference-doc";
    }

    async function apiFetch(path, options = {}) {
      const headers = new Headers(options.headers || {});
      headers.set("Authorization", "Bearer " + getToken());
      if (options.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      const res = await fetch(path, { ...options, headers });
      if (res.status === 401) {
        sessionStorage.removeItem(TOKEN_KEY);
        updateAuthUi();
        throw new Error("کلید دسترسی نامعتبر است.");
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "خطا در ارتباط با سرور.");
      }
      return data;
    }

    function updateAuthUi() {
      const hasToken = Boolean(getToken());
      el("loginCard").classList.toggle("hidden", hasToken);
      el("appArea").classList.toggle("hidden", !hasToken);
      el("backupBtn").classList.toggle("hidden", !hasToken);
      el("logoutBtn").classList.toggle("hidden", !hasToken);
    }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
      }[c]));
    }

    async function loadDocs() {
      const container = el("docsList");
      try {
        const data = await apiFetch("/api/reference-docs");
        const docs = data.docs || [];
        if (docs.length === 0) {
          container.innerHTML = '<p class="subtitle">هنوز هیچ فایل مرجعی ذخیره نشده است.</p>';
          return;
        }
        container.innerHTML = "";
        for (const doc of docs) {
          const row = document.createElement("div");
          row.className = "doc-row";

          const info = document.createElement("div");
          info.innerHTML =
            "<strong>" + escapeHtml(doc.title) + "</strong>" +
            '<span class="badge">' + escapeHtml(doc.doc_type) + "</span>" +
            (doc.is_active ? "" : '<span class="badge inactive">غیرفعال</span>') +
            '<div class="doc-meta ltr">' +
            escapeHtml(doc.slug) + " • v" + doc.version + " • " + doc.char_count + " chars • " + escapeHtml(doc.updated_at) +
            "</div>";

          const btns = document.createElement("div");
          btns.className = "actions";
          btns.style.marginTop = "0";

          const editBtn = document.createElement("button");
          editBtn.className = "btn-secondary btn-sm";
          editBtn.textContent = "ویرایش";
          editBtn.onclick = async () => {
            try {
              const detail = await apiFetch("/api/reference-docs/" + encodeURIComponent(doc.slug));
              el("slugInput").value = detail.slug;
              el("titleInput").value = detail.title;
              el("typeSelect").value = detail.doc_type;
              el("contentInput").value = detail.content_md;
              el("activeCheck").checked = detail.is_active;
              window.scrollTo({ top: 0, behavior: "smooth" });
              showStatus("سند «" + detail.title + "» برای ویرایش بارگذاری شد.");
            } catch (err) {
              showStatus(err.message, false);
            }
          };

          const dlBtn = document.createElement("button");
          dlBtn.className = "btn-secondary btn-sm";
          dlBtn.textContent = "دانلود";
          dlBtn.onclick = async () => {
            try {
              const detail = await apiFetch("/api/reference-docs/" + encodeURIComponent(doc.slug));
              const blob = new Blob([detail.content_md], { type: "text/markdown;charset=utf-8" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = detail.slug + ".md";
              a.click();
              URL.revokeObjectURL(a.href);
            } catch (err) {
              showStatus(err.message, false);
            }
          };

          const delBtn = document.createElement("button");
          delBtn.className = "btn-danger btn-sm";
          delBtn.textContent = "حذف";
          delBtn.onclick = async () => {
            if (!confirm("سند «" + doc.title + "» حذف شود؟")) return;
            try {
              await apiFetch("/api/reference-docs/" + encodeURIComponent(doc.slug), { method: "DELETE" });
              showStatus("سند حذف شد.");
              loadDocs();
            } catch (err) {
              showStatus(err.message, false);
            }
          };

          btns.append(editBtn, dlBtn, delBtn);
          row.append(info, btns);
          container.appendChild(row);
        }
      } catch (err) {
        container.innerHTML = "";
        showStatus(err.message, false);
      }
    }

    function readSelectedFile(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result || "");
        el("contentInput").value = text;
        if (!el("slugInput").value.trim()) {
          el("slugInput").value = slugify(file.name);
        }
        if (!el("titleInput").value.trim()) {
          const headingMatch = text.match(/^#\s+(.+)$/m);
          el("titleInput").value = headingMatch ? headingMatch[1].trim() : file.name.replace(/\.(md|markdown|txt)$/i, "");
        }
        showStatus("فایل «" + file.name + "» آماده ذخیره است.");
      };
      reader.readAsText(file, "UTF-8");
    }

    el("loginBtn").onclick = async () => {
      const token = el("tokenInput").value.trim();
      if (!token) return showStatus("کلید را وارد کنید.", false);
      sessionStorage.setItem(TOKEN_KEY, token);
      updateAuthUi();
      clearStatus();
      await loadDocs();
    };

    el("logoutBtn").onclick = () => {
      sessionStorage.removeItem(TOKEN_KEY);
      el("tokenInput").value = "";
      updateAuthUi();
      clearStatus();
    };

    const dropzone = el("dropzone");
    dropzone.onclick = () => el("fileInput").click();
    el("fileInput").onchange = (e) => readSelectedFile(e.target.files[0]);
    dropzone.ondragover = (e) => { e.preventDefault(); dropzone.classList.add("drag"); };
    dropzone.ondragleave = () => dropzone.classList.remove("drag");
    dropzone.ondrop = (e) => {
      e.preventDefault();
      dropzone.classList.remove("drag");
      readSelectedFile(e.dataTransfer.files[0]);
    };

    el("saveBtn").onclick = async () => {
      const slug = el("slugInput").value.trim().toLowerCase();
      const title = el("titleInput").value.trim();
      const doc_type = el("typeSelect").value;
      const content_md = el("contentInput").value;
      const is_active = el("activeCheck").checked;
      if (!slug || !title || !content_md.trim()) {
        return showStatus("فیلدهای شناسه، عنوان و متن Markdown الزامی هستند.", false);
      }
      try {
        const saved = await apiFetch("/api/reference-docs/" + encodeURIComponent(slug), {
          method: "PUT",
          body: JSON.stringify({ title, doc_type, content_md, is_active }),
        });
        showStatus("سند «" + saved.title + "» با نسخه v" + saved.version + " ذخیره شد.");
        await loadDocs();
      } catch (err) {
        showStatus(err.message, false);
      }
    };

    el("clearBtn").onclick = () => {
      el("slugInput").value = "";
      el("titleInput").value = "";
      el("contentInput").value = "";
      el("typeSelect").value = "diet_plan";
      el("activeCheck").checked = true;
      el("fileInput").value = "";
    };

    el("refreshBtn").onclick = () => loadDocs();

    el("backupBtn").onclick = async () => {
      try {
        const res = await fetch("/api/backup", {
          headers: { Authorization: "Bearer " + getToken() },
        });
        if (res.status === 401) {
          sessionStorage.removeItem(TOKEN_KEY);
          updateAuthUi();
          throw new Error("کلید دسترسی نامعتبر است.");
        }
        if (!res.ok) {
          throw new Error("خطا در دریافت بکاپ.");
        }
        const blob = await res.blob();
        const disposition = res.headers.get("Content-Disposition") || "";
        const match = disposition.match(/filename="([^"]+)"/);
        const filename = match ? match[1] : "health-mcp-backup.json";
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        URL.revokeObjectURL(a.href);
        showStatus("فایل بکاپ «" + filename + "» دانلود شد.");
      } catch (err) {
        showStatus(err.message, false);
      }
    };

    updateAuthUi();
    if (getToken()) {
      loadDocs();
    }
  </script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  });
}
