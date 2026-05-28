(function () {
  const cfg = window.PROSHOP_LABEL_CONFIG || {};
  if (!cfg.pageMatch?.test(location.href)) return;
  if (document.getElementById("apw-print-multipage-label-btn")) return;

  // ----------------- helpers -----------------
  const norm = (s) => (s || "").trim().replace(/\s+/g, " ");
  const txt  = (el) => norm(el?.innerText ?? el?.textContent ?? "");
  const equalsLabel = (a,b) => norm(a).replace(/:$/,"").toLowerCase() === norm(b).replace(/:$/,"").toLowerCase();
  const esc = (s) => (s || "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");

  const isTool = /\/procnc\/tools\//i.test(location.pathname);
  const isCots = /\/procnc\/ots\//i.test(location.pathname);
  const isWork = /\/procnc\/workorders\//i.test(location.pathname);
  const isFix  = /\/procnc\/fixtures\//i.test(location.pathname);

  function findPanelByTitle(title) {
    const all = document.querySelectorAll("section,div,article");
    for (const el of all) {
      const h = el.querySelector("h1,h2,h3,.MuiTypography-h6,.panel-title,.card-title");
      if (h && equalsLabel(txt(h), title)) return el;
    }
    return null;
  }

  // Read a value from a panel by parsing its text line-by-line.
  function readPanelLineValue(container, labelText) {
    const raw = (container?.innerText || "").replace(/\r/g, "");
    const lines = raw.split(/\n+/).map(s => s.trim()).filter(Boolean);

    for (let i = 0; i < lines.length; i++) {
      const before = lines[i].replace(/\s*:.*/, "");
      if (equalsLabel(before, labelText)) {
        const after = lines[i].replace(/^[^:]*:\s*/, "");
        if (after && !equalsLabel(after, labelText)) return after;
        const next = lines[i + 1] || "";
        if (next && !/:/.test(next)) return next;
        return "";
      }
    }
    return "";
  }

  function findAfterLabelStrict(container, labelText) {
    if (!container) container = document.body;
    const nodes = container.querySelectorAll("*");
    for (const el of nodes) {
      const t = txt(el);
      if (equalsLabel(t, labelText) || t.startsWith(labelText + ":")) {
        const td = el.closest("td,th");
        if (td && td.parentElement) {
          const cells = [...td.parentElement.children];
          const i = cells.indexOf(td);
          if (i >= 0 && i + 1 < cells.length) {
            const v = norm(cells[i + 1].value ?? cells[i + 1].innerText ?? cells[i + 1].textContent ?? "");
            return v;
          }
        }
        const n = el.nextElementSibling;
        const v = norm(n?.value ?? n?.innerText ?? n?.textContent ?? "");
        return v;
      }
    }
    return "";
  }

  function findRowValueIn(container, labelText) {
    if (!container) return "";
    for (const r of container.querySelectorAll("tr")) {
      const cells = [...r.children]; if (!cells.length) continue;
      const labelCell = cells.find(c => equalsLabel(txt(c), labelText) || txt(c).startsWith(labelText + ":"));
      if (labelCell) {
        const v = txt(cells[cells.indexOf(labelCell)+1]);
        if (v) return v;
      }
    }
    for (const el of container.querySelectorAll("*")) {
      const t = txt(el);
      if (equalsLabel(t, labelText) || t.startsWith(labelText + ":")) {
        if (el.nextElementSibling) { const v = txt(el.nextElementSibling); if (v) return v; }
        const row = el.closest("tr, .row, .grid, .MuiGrid-container, .field-row, .flex");
        if (row) {
          for (const c of row.querySelectorAll("td, .value, input, textarea, span, div")) {
            if (c === el) continue;
            const v = norm(c.value ?? c.innerText ?? c.textContent ?? "");
            if (v && !equalsLabel(v, labelText)) return v;
          }
        }
      }
    }
    return "";
  }

  function getImageUrl(list) {
    if (!list) list = "";
    for (const s of list.split(",")) {
      const sel = s.trim(); if (!sel) continue;
      const el = document.querySelector(sel); if (!el) continue;
      const img = el.tagName?.toLowerCase() === "img" ? el : el.querySelector("img");
      if (img?.src) return img.src;
    }
    const imgs = [...document.querySelectorAll("img")];
    const good = imgs.find(i => (i.width||0) >= 64 && (i.height||0) >= 64 && !/logo|icon/i.test(i.alt||""));
    return good ? good.src : "";
  }

  // ---- TOOL page ----
  function findEDPFromPurchasing() {
    const tables = document.querySelectorAll("table");
    for (const t of tables) {
      const head = t.querySelector("thead"); if (!head) continue;
      const headers = [...head.querySelectorAll("th,td")].map(h => txt(h));
      const edpIdx = headers.findIndex(h => /^EDP#?$/i.test(h));
      if (edpIdx === -1) continue;
      const row = t.querySelector("tbody tr"); if (!row) continue;
      const cells = [...row.children];
      const edpCell = cells[edpIdx] || cells[cells.length-1];
      if (!edpCell) continue;
      const link = edpCell.querySelector("a,[role='link']");
      let val = txt(link || edpCell);
      val = val.replace(/^[a-z]\.\s*/i, "");
      if (val) return val;
    }
    return "";
  }

  function extractToolFields() {
    const toolPanel = findPanelByTitle("Tool Details") || document.body;
    let ToolNumber = findRowValueIn(toolPanel, "Tool #");
    if (!ToolNumber) {
      const h = document.querySelector("h1,h2,.page-title,.MuiTypography-h4");
      const m = h ? txt(h).match(/([A-Za-z]-\d+)/) : null;
      if (m) ToolNumber = m[1];
    }
    const descPanel = findPanelByTitle("Description") || document.body;
    let Description = findRowValueIn(descPanel, "Description") || txt(descPanel.querySelector("input,textarea,.MuiTypography-body1"));
    if (Description) Description = Description.replace(/\s+/g," ").trim();
    const EDP = findEDPFromPurchasing();
    const LC_Storage = findRowValueIn(toolPanel, "Location");
    const ImageURL = getImageUrl(cfg.selectors?.image || "");
    return { ToolNumber, Description, EDP, LC_Storage, ImageURL };
  }

  function renderToolLabel(fields) {
    const { widthIn, heightIn } = (cfg.label || { widthIn: 3.5, heightIn: 1.1 });
    const w = window.open("", "_blank", `width=${Math.ceil(widthIn*120)},height=${Math.ceil(heightIn*120)}`);
    const doc = w.document;
    const leftColIn = widthIn/2;
    const css = `
      @page { size: ${widthIn}in ${heightIn}in; margin: 0; }
      html, body { margin: 0; padding: 0; }
      .label { width:${widthIn}in;height:${heightIn}in;box-sizing:border-box;padding:0.08in 0.12in;
        display:grid;grid-template-columns:${leftColIn}in 1fr;gap:0.08in;
        font-family: ui-sans-serif, system-ui, Segoe UI, Roboto, Helvetica, Arial; }
      .imgbox{display:flex;align-items:center;justify-content:center;overflow:hidden}
      .imgbox img{max-width:100%;max-height:100%;object-fit:contain}
      .content{display:flex;flex-direction:column;justify-content:center;gap:0.04in;min-width:0}
      .tool{font-weight:900;font-size:0.28in;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .desc{font-weight:600;font-size:0.15in;line-height:1.15;overflow-wrap:anywhere;
        display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .edp{font-size:0.12in;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .lc {font-weight:900;font-size:0.16in;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    `;
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
      <div class="label">
        <div class="imgbox">${fields.ImageURL ? `<img src="${esc(fields.ImageURL)}">` : ""}</div>
        <div class="content">
          <div class="tool">${esc(fields.ToolNumber || "")}</div>
          <div class="desc">${esc(fields.Description || "")}</div>
          <div class="edp">${fields.EDP ? `EDP: ${esc(fields.EDP)}` : ""}</div>
          <div class="lc">LC: ${esc(fields.LC_Storage || "")}</div>
        </div>
      </div></body></html>`;
    doc.open(); doc.write(html); doc.close();
  }

  // ---- COTS page ----
  // Returns options including po/item AND any Rack/Shelf values from the same row.
  function findPOOptionsFromInventory() {
    const tables = document.querySelectorAll("table");
    for (const t of tables) {
      const head = t.querySelector("thead"); if (!head) continue;
      const headers = [...head.querySelectorAll("th,td")].map(h => txt(h));
      const idx = headers.findIndex(h => /PO#\s*In\s*\/\s*Item#/i.test(h));
      if (idx === -1) continue;

      // Also locate optional Rack / Shelf columns in the same header row.
      const rackIdx  = headers.findIndex(h => /^rack$/i.test(h));
      const shelfIdx = headers.findIndex(h => /^shelf$/i.test(h));

      const rows = t.querySelectorAll("tbody tr");
      const opts = [];
      rows.forEach(r => {
        const cell = r.children[idx]; if (!cell) return;
        let raw = txt(cell).replace(/^[a-z]\.\s*/i, "").replace(/\s+/g, " ").trim();
        let po = "", item = "";
        const mPO   = raw.match(/(\d{5,})/);
        const mItem = raw.match(/#\s*(\d+)/);
        if (mPO)   po   = mPO[1];
        if (mItem) item = mItem[1];

        const rack  = (rackIdx  >= 0 && r.children[rackIdx])  ? txt(r.children[rackIdx])  : "";
        const shelf = (shelfIdx >= 0 && r.children[shelfIdx]) ? txt(r.children[shelfIdx]) : "";

        // Show cabinet/drawer in the picker so multiple inventory rows are distinguishable.
        let display = po ? (item ? `${po} — Item #${item}` : po) : raw;
        const locParts = [];
        if (rack)  locParts.push(`Cabinet ${rack}`);
        if (shelf) locParts.push(`Drawer ${shelf}`);
        if (locParts.length) display += `  (${locParts.join(" / ")})`;

        if (po || raw) opts.push({ po, item, rack, shelf, display, raw });
      });
      if (opts.length) return opts;
    }
    return [];
  }

  function chooseFromList(title, options) {
    if (!options.length) return null;
    if (options.length === 1) return options[0];
    const lines = options.map((o,i) => `${i+1}) ${o.display || o.raw}`).join("\n");
    const ans = prompt(`${title}\n\n${lines}\n\nEnter 1-${options.length} (default 1):`, "1");
    const n = Math.max(1, Math.min(options.length, parseInt(ans,10) || 1));
    return options[n-1];
  }

  // ---- NEW: inline LOT / Rack / Shelf override panel ----
  // Returns a Promise that resolves to { lot, rack, shelf } or null if Cancel.
  function showCotsOverridePanel(picked) {
    return new Promise((resolve) => {
      document.getElementById("apw-cots-override-overlay")?.remove();

      const overlay = document.createElement("div");
      overlay.id = "apw-cots-override-overlay";
      Object.assign(overlay.style, {
        position: "fixed", inset: "0", background: "rgba(0,0,0,0.45)",
        zIndex: 2147483647, display: "flex",
        alignItems: "center", justifyContent: "center",
        fontFamily: "ui-sans-serif, system-ui, Segoe UI, Roboto, Helvetica, Arial"
      });

      const panel = document.createElement("div");
      Object.assign(panel.style, {
        background: "#fff", borderRadius: "10px",
        boxShadow: "0 10px 40px rgba(0,0,0,0.35)",
        width: "360px", padding: "18px 20px",
        color: "#111"
      });

      const poLabel = picked?.po
        ? (picked.item ? `${picked.po} — Item #${picked.item}` : picked.po)
        : "(no PO selected)";

      panel.innerHTML = `
        <h3 style="margin:0 0 4px;font-size:16px;">Print COTS Label</h3>
        <div style="font-size:12px;color:#666;margin-bottom:14px;">PO: ${esc(poLabel)}</div>

        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
          <label style="width:60px;font-size:12px;color:#555;text-align:right;">LOT #:</label>
          <input id="apw-lot-input" type="text" placeholder="Type LOT # (optional)"
            style="flex:1;padding:6px 8px;font-size:13px;border:1px solid #ccc;border-radius:4px;">
        </div>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
          <label style="width:60px;font-size:12px;color:#555;text-align:right;">Cabinet:</label>
          <input id="apw-rack-input" type="text"
            style="flex:1;padding:6px 8px;font-size:13px;border:1px solid #ccc;border-radius:4px;">
        </div>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;">
          <label style="width:60px;font-size:12px;color:#555;text-align:right;">Drawer:</label>
          <input id="apw-shelf-input" type="text"
            style="flex:1;padding:6px 8px;font-size:13px;border:1px solid #ccc;border-radius:4px;">
        </div>

        <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;
          padding-top:10px;border-top:1px solid #eee;">
          <label style="width:60px;font-size:12px;color:#555;text-align:right;
            display:flex;align-items:center;justify-content:flex-end;gap:6px;cursor:pointer;">
            <input id="apw-tool-check" type="checkbox"
              style="width:14px;height:14px;cursor:pointer;margin:0;">
            Tool:
          </label>
          <input id="apw-tool-input" type="text" placeholder="Installation tool ID" disabled
            style="flex:1;padding:6px 8px;font-size:13px;border:1px solid #ccc;border-radius:4px;
              background:#f5f5f5;color:#999;">
        </div>

        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button id="apw-cancel-btn" style="
            background:#eee;color:#222;border:1px solid #ccc;
            padding:8px 14px;border-radius:6px;cursor:pointer;font-size:13px;">Cancel</button>
          <button id="apw-print-btn" style="
            background:#111;color:#fff;border:1px solid #111;
            padding:8px 16px;border-radius:6px;cursor:pointer;font-size:13px;font-weight:bold;">Print Label</button>
        </div>
      `;

      overlay.appendChild(panel);
      document.body.appendChild(overlay);

      const lotIn   = panel.querySelector("#apw-lot-input");
      const rackIn  = panel.querySelector("#apw-rack-input");
      const shelfIn = panel.querySelector("#apw-shelf-input");
      const toolCheck = panel.querySelector("#apw-tool-check");
      const toolIn    = panel.querySelector("#apw-tool-input");

      // Pre-fill Rack / Shelf from the chosen inventory row (still editable).
      rackIn.value  = picked?.rack  || "";
      shelfIn.value = picked?.shelf || "";

      // Tool field: disabled by default; enable when the checkbox is ticked.
      toolCheck.addEventListener("change", () => {
        if (toolCheck.checked) {
          toolIn.disabled = false;
          toolIn.style.background = "#fff";
          toolIn.style.color = "#111";
          toolIn.focus();
        } else {
          toolIn.disabled = true;
          toolIn.style.background = "#f5f5f5";
          toolIn.style.color = "#999";
        }
      });

      // Focus the LOT field — that's the new one the user types into.
      setTimeout(() => lotIn.focus(), 0);

      function cleanup() { overlay.remove(); }

      panel.querySelector("#apw-cancel-btn").addEventListener("click", () => {
        cleanup(); resolve(null);
      });
      panel.querySelector("#apw-print-btn").addEventListener("click", () => {
        const result = {
          lot:   lotIn.value.trim(),
          rack:  rackIn.value.trim(),
          shelf: shelfIn.value.trim(),
          tool:  (toolCheck.checked ? toolIn.value.trim() : "")
        };
        cleanup(); resolve(result);
      });

      // Enter = print, Esc = cancel
      panel.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); panel.querySelector("#apw-print-btn").click(); }
        if (e.key === "Escape") { e.preventDefault(); panel.querySelector("#apw-cancel-btn").click(); }
      });
      // Click outside to cancel
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) panel.querySelector("#apw-cancel-btn").click();
      });
    });
  }

  function extractCotsFields() {
    const cotsPanel = findPanelByTitle("COTS Details") || document.body;
    const COTSId = findRowValueIn(cotsPanel, "COTS Id");
    const AKA    = findRowValueIn(cotsPanel, "A.K.A.");
    const options = findPOOptionsFromInventory();
    const picked  = chooseFromList("Select PO / Item to print:", options);
    const PO      = picked?.po || "";
    const Item    = picked?.item || "";
    const Rack    = picked?.rack || "";
    const Shelf   = picked?.shelf || "";
    const ImageURL = getImageUrl(cfg.selectors?.image || "");
    return { COTSId, AKA, PO, Item, Rack, Shelf, ImageURL, _picked: picked };
  }

  function renderCotsLabel(fields) {
    const { widthIn, heightIn } = (cfg.label || { widthIn: 3.5, heightIn: 1.1 });
    // Narrower image column so all text shifts left, away from the printer's right-edge clip zone.
    const leftColIn = 1.40;
    // Extra right padding acts as a safety buffer for printers that clip the right side.
    const padTopIn = 0.06, padRightIn = 0.30, padBottomIn = 0.06, padLeftIn = 0.04;
    const gapIn    = 0.08;
    const fontFamily = "ui-sans-serif, system-ui, Segoe UI, Roboto, Helvetica, Arial";

    // Build the lines
    const poLine  = [
      fields.PO   ? `PO: ${fields.PO}` : "",
      fields.Item ? `Item: #${fields.Item}` : ""
    ].filter(Boolean).join("  |  ");

    // Shorter labels so the line fits at full font size more often
    const locParts = [];
    if (fields.LOT)   locParts.push(`LOT: ${fields.LOT}`);
    if (fields.Rack)  locParts.push(`C: ${fields.Rack}`);
    if (fields.Shelf) locParts.push(`D: ${fields.Shelf}`);
    const locLine = locParts.join(" | ");

    // Auto-shrink the loc line so LOT/Cabinet/Drawer never get cut off.
    // Text column width = label width − left image column − L/R padding − gap.
    const textColIn = Math.max(0.1, widthIn - leftColIn - padLeftIn - padRightIn - gapIn);
    function fits(text, weight, sizeIn, colW) {
      const probe = document.createElement("div");
      probe.style.cssText = `position:fixed;left:-9999px;top:-9999px;white-space:nowrap;`+
        `font-family:${fontFamily};font-weight:${weight};font-size:${sizeIn}in;`+
        `width:${colW}in;overflow:hidden;line-height:1.1`;
      probe.textContent = text; document.body.appendChild(probe);
      const ok = probe.scrollWidth <= probe.clientWidth + 0.5; probe.remove(); return ok;
    }
    function bestSize(text, weight, maxIn, minIn) {
      let s = maxIn;
      while (s > minIn && !fits(text, weight, s, textColIn)) s -= 0.005;
      return Math.max(minIn, s);
    }
    const locSize = locLine ? bestSize(locLine, 700, 0.12, 0.07) : 0.12;

    // Auto-shrink the AKA (description) line — allow up to 2 lines.
    function fitsWrapped(text, weight, sizeIn, colW, maxLines) {
      const probe = document.createElement("div");
      probe.style.cssText = `position:fixed;left:-9999px;top:-9999px;`+
        `font-family:${fontFamily};font-weight:${weight};font-size:${sizeIn}in;`+
        `width:${colW}in;line-height:1.15;overflow-wrap:anywhere;word-break:break-word`;
      probe.textContent = text; document.body.appendChild(probe);
      const lineH = sizeIn * 1.15 * 96; // px
      const maxH  = lineH * maxLines + 1;
      const ok = probe.scrollHeight <= maxH;
      probe.remove(); return ok;
    }
    function bestSizeWrapped(text, weight, maxIn, minIn, maxLines) {
      let s = maxIn;
      while (s > minIn && !fitsWrapped(text, weight, s, textColIn, maxLines)) s -= 0.005;
      return Math.max(minIn, s);
    }
    const akaText = fields.AKA || "";
    const akaSize = akaText ? bestSizeWrapped(akaText, 600, 0.12, 0.08, 2) : 0.12;

    // Auto-shrink the optional Tool line (only shown when user opted in).
    const toolText = fields.Tool ? `Tool: ${fields.Tool}` : "";
    const toolSize = toolText ? bestSize(toolText, 600, 0.11, 0.07) : 0.11;

    const w = window.open("", "_blank", `width=${Math.ceil(widthIn*120)},height=${Math.ceil(heightIn*120)}`);
    const doc = w.document;
    const css = `
      @page { size: ${widthIn}in ${heightIn}in; margin: 0; }
      html, body { margin: 0; padding: 0; }
      .label { width:${widthIn}in;height:${heightIn}in;box-sizing:border-box;
        padding:${padTopIn}in ${padRightIn}in ${padBottomIn}in ${padLeftIn}in;
        display:grid;grid-template-columns:${leftColIn}in 1fr;gap:${gapIn}in;
        font-family: ${fontFamily}; }
      .imgbox{display:flex;align-items:center;justify-content:center;overflow:hidden}
      .imgbox img{max-width:100%;max-height:100%;object-fit:contain}
      .content{display:flex;flex-direction:column;justify-content:center;gap:0.025in;min-width:0}
      .id{font-weight:900;font-size:0.22in;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .aka{font-weight:600;font-size:${akaSize}in;line-height:1.15;overflow-wrap:anywhere;word-break:break-word;
        display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .po{font-size:0.11in;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .loc{font-weight:700;font-size:${locSize}in;line-height:1.1;white-space:nowrap;overflow:hidden}
      .tool{font-weight:600;font-size:${toolSize}in;line-height:1.1;white-space:nowrap;overflow:hidden}
    `;
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
      <div class="label">
        <div class="imgbox">${fields.ImageURL ? `<img src="${esc(fields.ImageURL)}">` : ""}</div>
        <div class="content">
          <div class="id">${esc(fields.COTSId || "")}</div>
          <div class="aka">${esc(fields.AKA || "")}</div>
          <div class="po">${esc(poLine)}</div>
          <div class="loc">${esc(locLine)}</div>
          ${toolText ? `<div class="tool">${esc(toolText)}</div>` : ""}
        </div>
      </div></body></html>`;
    doc.open(); doc.write(html); doc.close();
  }

  // ---- WORK ORDER override panel ----
  // Lets the user edit the customer name before printing (shorten "Space Exploration
  // Technologies Corp." → "SpaceX", etc.). Returns { customer } or null on cancel.
  function showWorkOrderOverridePanel(scrapedCustomer) {
    return new Promise((resolve) => {
      document.getElementById("apw-wo-override-overlay")?.remove();

      const overlay = document.createElement("div");
      overlay.id = "apw-wo-override-overlay";
      Object.assign(overlay.style, {
        position: "fixed", inset: "0", background: "rgba(0,0,0,0.45)",
        zIndex: 2147483647, display: "flex",
        alignItems: "center", justifyContent: "center",
        fontFamily: "ui-sans-serif, system-ui, Segoe UI, Roboto, Helvetica, Arial"
      });

      const panel = document.createElement("div");
      Object.assign(panel.style, {
        background: "#fff", borderRadius: "10px",
        boxShadow: "0 10px 40px rgba(0,0,0,0.35)",
        width: "420px", padding: "18px 20px",
        color: "#111"
      });

      panel.innerHTML = `
        <h3 style="margin:0 0 4px;font-size:16px;">Print Work Order Label</h3>
        <div style="font-size:12px;color:#666;margin-bottom:14px;">
          Edit the customer name below if you'd like a shorter version on the label.
        </div>

        <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;">
          <label style="width:80px;font-size:12px;color:#555;text-align:right;">Customer:</label>
          <input id="apw-wo-customer-input" type="text"
            style="flex:1;padding:6px 8px;font-size:13px;border:1px solid #ccc;border-radius:4px;">
        </div>

        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button id="apw-wo-cancel-btn" style="
            background:#eee;color:#222;border:1px solid #ccc;
            padding:8px 14px;border-radius:6px;cursor:pointer;font-size:13px;">Cancel</button>
          <button id="apw-wo-print-btn" style="
            background:#111;color:#fff;border:1px solid #111;
            padding:8px 16px;border-radius:6px;cursor:pointer;font-size:13px;font-weight:bold;">Print Label</button>
        </div>
      `;

      overlay.appendChild(panel);
      document.body.appendChild(overlay);

      const customerIn = panel.querySelector("#apw-wo-customer-input");
      customerIn.value = scrapedCustomer || "";

      // Focus + select all so user can immediately retype if they want
      setTimeout(() => { customerIn.focus(); customerIn.select(); }, 0);

      function cleanup() { overlay.remove(); }

      panel.querySelector("#apw-wo-cancel-btn").addEventListener("click", () => {
        cleanup(); resolve(null);
      });
      panel.querySelector("#apw-wo-print-btn").addEventListener("click", () => {
        cleanup(); resolve({ customer: customerIn.value.trim() });
      });

      panel.addEventListener("keydown", (e) => {
        if (e.key === "Enter")  { e.preventDefault(); panel.querySelector("#apw-wo-print-btn").click(); }
        if (e.key === "Escape") { e.preventDefault(); panel.querySelector("#apw-wo-cancel-btn").click(); }
      });
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) panel.querySelector("#apw-wo-cancel-btn").click();
      });
    });
  }

  // ---- WORK ORDER page (CSP-safe auto-fit) ----
  function extractWorkOrderFields() {
    let WorkOrder = findRowValueIn(document.body, "Work Order #");
    let PartNumber = findRowValueIn(document.body, "Part #");
    let PartRev   = findRowValueIn(document.body, "Part Rev");
    let Customer  = findRowValueIn(document.body, "Customer");
    if (Customer) Customer = Customer.replace(/\s+/g, " ").trim();
    // PO comes from "Cust. PO #" row; includes the line item like "3605107 (#3)".
    let PORaw = findRowValueIn(document.body, "Cust. PO #") ||
                findRowValueIn(document.body, "Customer PO") ||
                findRowValueIn(document.body, "PO #") ||
                "";
    if (PORaw) PORaw = PORaw.replace(/\s+/g, " ").trim();

    // Split into PO# and Item# like the COTS label does, so it prints as
    // "PO: 3605107 | Item: #3" instead of "PO# (Line #): 3605107 (#3)".
    let PO = "", Item = "";
    if (PORaw) {
      const mPO   = PORaw.match(/(\d{5,})/);
      const mItem = PORaw.match(/#\s*(\d+)/);
      if (mPO)   PO   = mPO[1];
      if (mItem) Item = mItem[1];
      // Fallback: if regex didn't match (unusual format), keep the whole string as PO
      if (!PO && !Item) PO = PORaw;
    }

    if (!WorkOrder) {
      const m = location.pathname.match(/\/workorders\/\d+\/([^\/$]+)/i);
      if (m) WorkOrder = decodeURIComponent(m[1]).replace(/\$$/, "");
    }
    const ImageURL = getImageUrl(cfg.selectors?.workImage || cfg.selectors?.image || "");
    return { WorkOrder, PartNumber, PartRev, PO, Item, Customer, ImageURL };
  }

  function renderWorkOrderLabel(fields) {
    const { widthIn, heightIn } = (cfg.label || { widthIn: 3.5, heightIn: 1.1 });
    // Asymmetric padding: tight on left, extra buffer on right to avoid printer clip.
    const PAD_L = 0.12, PAD_R = 0.30;
    const fontFamily = "ui-sans-serif, system-ui, Segoe UI, Roboto, Helvetica, Arial";

    const textColIn = Math.max(0.1, widthIn - PAD_L - PAD_R);
    function fits(text, weight, sizeIn, colW) {
      const probe = document.createElement("div");
      probe.style.cssText = `position:fixed;left:-9999px;top:-9999px;white-space:nowrap;`+
        `font-family:${fontFamily};font-weight:${weight};font-size:${sizeIn}in;`+
        `width:${colW}in;overflow:hidden;line-height:1.05`;
      probe.textContent = text; document.body.appendChild(probe);
      const ok = probe.scrollWidth <= probe.clientWidth + 0.5; probe.remove(); return ok;
    }
    function bestSize(text, weight, maxIn, minIn) {
      let s = maxIn;
      while (s > minIn && !fits(text, weight, s, textColIn)) s -= 0.01;
      return Math.max(minIn, s);
    }

    // Four lines, all same size / same weight, left-aligned.
    const lines = [];
    if (fields.Customer) lines.push(fields.Customer);
    lines.push(`PN: ${fields.PartNumber || ""}${fields.PartRev ? ` | Rev: ${fields.PartRev}` : ""}`);
    const poText = [
      fields.PO   ? `PO: ${fields.PO}` : "",
      fields.Item ? `Item: #${fields.Item}` : ""
    ].filter(Boolean).join(" | ");
    if (poText) lines.push(poText);
    lines.push(`GTI WO: ${fields.WorkOrder || ""}`);

    // Pick a single font size that fits the LONGEST line, so all lines share it.
    let sharedSize = 0.20;
    for (const line of lines) {
      const s = bestSize(line, 500, sharedSize, 0.08);
      if (s < sharedSize) sharedSize = s;
    }

    const w = window.open("", "_blank", `width=${Math.ceil(widthIn*120)},height=${Math.ceil(heightIn*120)}`);
    const doc = w.document;
    const css = `
      @page { size: ${widthIn}in ${heightIn}in; margin: 0; }
      html, body { margin: 0; padding: 0; }
      .label{width:${widthIn}in;height:${heightIn}in;box-sizing:border-box;
        padding:0.06in ${PAD_R}in 0.06in ${PAD_L}in;
        display:flex;flex-direction:column;justify-content:center;align-items:flex-start;
        text-align:left;gap:0.04in;
        font-family:${fontFamily}}
      .line{white-space:nowrap;overflow:hidden;text-overflow:clip;line-height:1.1;
        font-weight:500;font-size:${sharedSize}in;max-width:100%}
    `;
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
      <div class="label">
        ${lines.map(l => `<div class="line">${esc(l)}</div>`).join("")}
      </div></body></html>`;
    doc.open(); doc.write(html); doc.close();
  }

  // ---- FIXTURE page ----
  function extractFixtureFields() {
    const details = findPanelByTitle("Fixture Details") || document.body;

    let FixtureNum = readPanelLineValue(details, "Fixture #") || "";
    if (!FixtureNum) {
      const m = location.pathname.match(/\/fixtures\/(\d+)/i);
      if (m) FixtureNum = m[1];
    }

    const Desc  = readPanelLineValue(details, "Description / Info") || "";
    const Rack  = readPanelLineValue(details, "Rack #")  || "";
    const Shelf = readPanelLineValue(details, "Shelf #") || "";
    const Left  = readPanelLineValue(details, "# From Left") || "";

    const ImageURL = getImageUrl(".Resources img, .resources img, .MuiCardMedia-root img, img");
    return { FixtureNum, Desc, Rack, Shelf, Left, ImageURL };
  }

  function renderFixtureLabel(fields) {
    const { widthIn, heightIn } = (cfg.label || { widthIn: 3.5, heightIn: 1.1 });
    const PAD_LR = 0.12, GAP = 0.08;
    let imgW = Math.min(1.10, Math.max(0.90, widthIn * 0.32));
    const imgMin = 0.80;
    const fontFamily = "ui-sans-serif, system-ui, Segoe UI, Roboto, Helvetica, Arial";

    const textColWidthIn = (img) => Math.max(0.1, widthIn - PAD_LR - PAD_LR - GAP - img);
    function fits(text, weight, sizeIn, colW) {
      const probe = document.createElement("div");
      probe.style.cssText = `position:fixed;left:-9999px;top:-9999px;white-space:nowrap;`+
        `font-family:${fontFamily};font-weight:${weight};font-size:${sizeIn}in;`+
        `width:${colW}in;overflow:hidden;line-height:1.05`;
      probe.textContent = text; document.body.appendChild(probe);
      const ok = probe.scrollWidth <= probe.clientWidth + 0.5; probe.remove(); return ok;
    }
    function bestSize(text, weight, maxIn, minIn, img) {
      const col = textColWidthIn(img); let s = maxIn;
      while (s > minIn && !fits(text, weight, s, col)) s -= 0.01;
      return { fits: fits(text, weight, s, col), size: Math.max(minIn, s) };
    }

    const line1 = `F-${fields.FixtureNum || ""}`;
    const desc  = (fields.Desc || "").trim();
    const line3 = `Rack #: ${fields.Rack || ""}  •  Shelf #: ${fields.Shelf || ""}  •  # From Left: ${fields.Left || ""}`;

    let l1 = bestSize(line1, 900, 0.28, 0.16, imgW);
    while (!l1.fits && imgW > imgMin) { imgW = Math.max(imgMin, imgW - 0.05); l1 = bestSize(line1, 900, 0.28, 0.16, imgW); }
    const l2 = bestSize(desc || "", 600, 0.16, 0.11, imgW);
    const l3 = bestSize(line3, 600, 0.14, 0.10, imgW);

    const w = window.open("", "_blank", `width=${Math.ceil(widthIn*120)},height=${Math.ceil(heightIn*120)}`);
    const doc = w.document;
    const css = `
      @page { size: ${widthIn}in ${heightIn}in; margin: 0; }
      :root { --imgw:${imgW}in; }
      html, body { margin: 0; padding: 0; }
      .label{width:${widthIn}in;height:${heightIn}in;box-sizing:border-box;padding:0.08in ${PAD_LR}in;
        display:grid;grid-template-columns:var(--imgw) 1fr;gap:${GAP}in;
        font-family:${fontFamily}}
      .imgbox{display:flex;align-items:center;justify-content:center;overflow:hidden;height:100%}
      .imgbox img{max-width:100%;max-height:100%;object-fit:contain}
      .content{display:flex;flex-direction:column;justify-content:center;gap:0.035in;min-width:0}
      .l1,.l2,.l3{white-space:nowrap;overflow:hidden;text-overflow:clip;line-height:1.05}
      .l1{font-weight:900;font-size:${l1.size}in}
      .l2{font-weight:600;font-size:${l2.size}in}
      .l3{font-weight:600;font-size:${l3.size}in}
    `;
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
      <div class="label">
        <div class="imgbox">${fields.ImageURL ? `<img src="${esc(fields.ImageURL)}">` : ""}</div>
        <div class="content">
          <div class="l1">${esc(line1)}</div>
          <div class="l2">${esc(desc)}</div>
          <div class="l3">${esc(line3)}</div>
        </div>
      </div></body></html>`;
    doc.open(); doc.write(html); doc.close();
  }

  // ---- button ----
  const btn = document.createElement("button");
  btn.id = "apw-print-multipage-label-btn";
  btn.textContent = (cfg.button?.text) ??
    (isFix ? "Print Fixture Label" :
     isCots ? "Print COTS Label" :
     isWork ? "Print Work Order Label" :
     "Print Storage Label");
  Object.assign(btn.style, {
    position: "fixed",
    zIndex: 2147483647,
    padding: "10px 14px",
    fontSize: "14px",
    fontWeight: "600",
    background: "#111", color: "#fff",
    border: "1px solid #444", borderRadius: "10px",
    boxShadow: "0 2px 10px rgba(0,0,0,0.25)",
    cursor: "pointer",
    right: cfg.button?.position?.right || "100px",
    bottom: cfg.button?.position?.bottom || "18px",
    width: "200px",
    textAlign: "center",
    boxSizing: "border-box",
  });
  btn.addEventListener("mouseenter", () => (btn.style.background = "#222"));
  btn.addEventListener("mouseleave", () => (btn.style.background = "#111"));
  document.documentElement.appendChild(btn);

  btn.addEventListener("click", async () => {
    if (isFix) {
      const f = extractFixtureFields(); renderFixtureLabel(f);
    } else if (isCots) {
      const f = extractCotsFields();
      // After PO/Item pick, show inline panel for LOT entry + Rack/Shelf override
      const overrides = await showCotsOverridePanel(f._picked);
      if (overrides === null) return; // user cancelled
      f.LOT   = overrides.lot;
      f.Rack  = overrides.rack;
      f.Shelf = overrides.shelf;
      f.Tool  = overrides.tool;
      renderCotsLabel(f);
    } else if (isWork) {
      const f = extractWorkOrderFields();
      const overrides = await showWorkOrderOverridePanel(f.Customer);
      if (overrides === null) return; // user cancelled
      f.Customer = overrides.customer;
      renderWorkOrderLabel(f);
    } else {
      const f = extractToolFields(); renderToolLabel(f);
    }
  });
})();
