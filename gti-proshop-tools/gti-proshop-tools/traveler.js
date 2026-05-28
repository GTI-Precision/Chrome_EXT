(function () {
  // Only run on Work Order pages
  if (!/\/procnc\/workorders\//i.test(location.pathname)) return;
  if (document.getElementById("gti-print-traveler-btn")) return;

  // ───────── helpers ─────────
  const norm = (s) => (s || "").replace(/\u00A0/g, " ").trim().replace(/\s+/g, " ");
  const txt  = (el) => norm(el?.innerText ?? el?.textContent ?? "");
  const esc  = (s) => (s || "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll("\n","<br>");

  // Borrowed from ProShop Universal Label Maker scraping helpers.
  function readNameLabel(nameEl) {
    const clone = nameEl.cloneNode(true);
    clone.querySelectorAll(".help-icon-link").forEach(el => el.remove());
    return clone.innerText.replace(/\u00A0/g, " ").replace(/[:\s]+$/, "").trim();
  }

  function getMainAtt(fieldName) {
    const nameEl  = document.getElementById(`horizontalMainAtts_${fieldName}_name`);
    const valueEl = document.getElementById(`horizontalMainAtts_${fieldName}_value`);
    if (!valueEl) return { label: "", value: "", url: "" };
    const label = nameEl ? readNameLabel(nameEl) : fieldName;
    const link  = valueEl.querySelector("a:not(.help-icon-link)");
    return {
      label,
      value: link ? link.innerText.trim() : valueEl.innerText.replace(/\u00A0/g, " ").trim(),
      url:   link ? link.href : ""
    };
  }

  function getCardAtt(fieldName) {
    const nameEl  = document.getElementById(`mainAtts_${fieldName}_name`);
    const valueEl = document.getElementById(`mainAtts_${fieldName}_value`);
    if (!valueEl) return { label: "", value: "", url: "" };
    const label = nameEl ? readNameLabel(nameEl) : fieldName;
    const link = valueEl.querySelector('a:not(.help-icon-link):not([href="#"])');
    return {
      label,
      value: link ? link.innerText.trim() : valueEl.innerText.replace(/\u00A0/g, " ").trim(),
      url:   link ? link.href : ""
    };
  }

  function findFieldByLabel(labelText) {
    const search = labelText.toLowerCase().replace(/[:\s]+$/, "").trim();
    for (const row of document.querySelectorAll("tr")) {
      const cells = Array.from(row.querySelectorAll("td"));
      for (let i = 0; i < cells.length - 1; i++) {
        const raw   = cells[i].innerText.replace(/\u00A0/g, " ").trim();
        const clean = raw.replace(/[:\s]+$/, "").trim().toLowerCase();
        if (clean === search) {
          const valueCell = cells[i + 1];
          return valueCell.innerText.replace(/\u00A0/g, " ").trim();
        }
      }
    }
    return "";
  }

  // ───────── scraper for Work Order page ─────────
  function scrapeWorkOrder() {
    const wo = {
      customer:    getCardAtt("customer").value || "",
      workOrder:   getCardAtt("workOrderNumber").value || "",
      qty:         getCardAtt("quantityordered").value || "",
      partNum:     getCardAtt("partNumber").value || "",
      partRev:     getCardAtt("partRev").value || "",
      partName:    "",
      custPO:      "",      // includes line item, e.g. "3605107 (#3)"
      custDue:     getCardAtt("dueDate").value || "",
      material:    "",      // from "Part Stock"
      partImage:   ""
    };

    // Part Name has no ID — find by scanning card-att-name labels.
    for (const el of document.querySelectorAll(".card-att-name")) {
      if (norm(el.innerText) === "Part Name") {
        const next = el.nextElementSibling;
        if (next && next.classList.contains("card-att-value")) {
          wo.partName = norm(next.innerText);
        }
        break;
      }
    }

    // Customer PO + line item (#3) — appear together on the page.
    // Try the "Cust. PO #" label first; fallback to other common labels.
    let poBase = findFieldByLabel("Cust. PO #") ||
                 findFieldByLabel("Customer PO") ||
                 findFieldByLabel("PO #") ||
                 findFieldByLabel("PO#");
    if (poBase) {
      // The page shows the line item right next to PO (e.g. "3605107 (#3)").
      // findFieldByLabel returns the whole cell text already, so use as-is.
      wo.custPO = poBase.replace(/\s+/g, " ").trim();
    }

    // Material: from "Part Stock:" row
    let stock = findFieldByLabel("Part Stock") || findFieldByLabel("Part Stock:");
    if (stock) wo.material = stock.replace(/\s+/g, " ").trim();

    // Part image: first active carousel image (suppress if ITAR controlled)
    const itarControlled = (() => {
      for (const td of document.querySelectorAll("td.details-name")) {
        if (td.textContent.replace(/\u00A0/g, " ").includes("ITAR Controlled")) {
          const valueTd = td.nextElementSibling;
          return !!(valueTd && valueTd.querySelector(".checkmark-container"));
        }
      }
      return false;
    })();
    if (!itarControlled) {
      const img = document.querySelector("#estimatesRecordCarousel .carousel-item.active img");
      if (img) wo.partImage = img.src;
    }

    // Fallback: pull WO # from URL if scraper missed it (URL: /workorders/123/26-0088$)
    if (!wo.workOrder) {
      const m = location.pathname.match(/\/workorders\/\d+\/([^\/$]+)/i);
      if (m) wo.workOrder = decodeURIComponent(m[1]).replace(/\$$/, "");
    }

    // Operations table: find a table whose header row contains both "Op #" and
    // "Operation Description" columns. Pull every body row.
    wo.operations = scrapeOperationsTable();

    return wo;
  }

  function scrapeOperationsTable() {
    const tables = document.querySelectorAll("table");
    for (const t of tables) {
      // Header cells can be in <thead> OR in the first <tr>. Cover both.
      let headerCells = [];
      const thead = t.querySelector("thead");
      if (thead) {
        headerCells = [...thead.querySelectorAll("th,td")];
      } else {
        const firstRow = t.querySelector("tr");
        if (firstRow) headerCells = [...firstRow.querySelectorAll("th,td")];
      }
      if (!headerCells.length) continue;

      const headers = headerCells.map(h => norm(h.innerText).toLowerCase());
      const opIdx   = headers.findIndex(h => /^op\s*#?$/i.test(h));
      const descIdx = headers.findIndex(h => /^operation\s*description$/i.test(h) || /^description$/i.test(h));

      // Both columns must be present for this to be the Operations table.
      if (opIdx === -1 || descIdx === -1) continue;

      // Body rows: prefer tbody; fall back to all <tr> except the header row.
      let bodyRows;
      const tbody = t.querySelector("tbody");
      if (tbody) {
        bodyRows = [...tbody.querySelectorAll("tr")];
      } else {
        bodyRows = [...t.querySelectorAll("tr")].slice(1);
      }

      const ops = [];
      for (const r of bodyRows) {
        const cells = [...r.children];
        if (!cells.length) continue;
        const op   = norm(cells[opIdx]?.innerText);
        const desc = norm(cells[descIdx]?.innerText);
        if (!op && !desc) continue;       // skip blank rows
        if (!/^[A-Za-z0-9]/.test(op || desc)) continue; // skip separator rows
        ops.push({ op, description: desc });
      }
      if (ops.length) return ops;
    }
    return [];
  }

  // ───────── override panel ─────────
  // Resolves to { operations:[{op,machine},...], outsides:[string,...], materialLot, notes }
  // or null on cancel.
  function showTravelerOverridePanel(wo) {
    return new Promise((resolve) => {
      document.getElementById("gti-traveler-overlay")?.remove();

      const overlay = document.createElement("div");
      overlay.id = "gti-traveler-overlay";
      Object.assign(overlay.style, {
        position: "fixed", inset: "0", background: "rgba(0,0,0,0.45)",
        zIndex: 2147483647, display: "flex",
        alignItems: "flex-start", justifyContent: "center",
        fontFamily: "ui-sans-serif, system-ui, Segoe UI, Roboto, Helvetica, Arial",
        overflowY: "auto", padding: "20px 0"
      });

      const panel = document.createElement("div");
      Object.assign(panel.style, {
        background: "#fff", borderRadius: "10px",
        boxShadow: "0 10px 40px rgba(0,0,0,0.35)",
        width: "560px", padding: "20px 24px",
        color: "#111", margin: "auto"
      });

      panel.innerHTML = `
        <h3 style="margin:0 0 4px;font-size:18px;">Print Traveler</h3>
        <div style="font-size:12px;color:#666;margin-bottom:14px;line-height:1.4;">
          ${esc(wo.customer || "(no customer)")}<br>
          WO ${esc(wo.workOrder)} &nbsp;·&nbsp; Part ${esc(wo.partNum)} Rev ${esc(wo.partRev)}
          &nbsp;·&nbsp; Qty ${esc(wo.qty)}
        </div>

        <div style="font-size:13px;font-weight:bold;color:#222;margin:10px 0 6px;">Operations</div>
        <div style="font-size:11px;color:#666;margin-bottom:6px;">
          ${wo.operations.length
            ? `${wo.operations.length} operation${wo.operations.length === 1 ? "" : "s"} found on this Work Order. Uncheck any you don't want on the traveler.`
            : `No operations found on this page. Use "Add Custom Operation" below to enter them manually.`}
        </div>
        <div id="gti-ops-scraped" style="max-height:240px;overflow-y:auto;border:1px solid #e0e0e0;
          border-radius:4px;padding:6px 8px;margin-bottom:6px;"></div>
        <div id="gti-ops-custom"></div>
        <button type="button" id="gti-add-op" style="
          margin-top:4px;background:#f0f0f0;border:1px solid #ccc;color:#222;
          padding:5px 10px;font-size:12px;border-radius:4px;cursor:pointer;">+ Add Custom Operation</button>

        <div style="font-size:13px;font-weight:bold;color:#222;margin:18px 0 6px;">Outside Processing</div>
        <div id="gti-osp-rows"></div>
        <button type="button" id="gti-add-osp" style="
          margin-top:4px;background:#f0f0f0;border:1px solid #ccc;color:#222;
          padding:5px 10px;font-size:12px;border-radius:4px;cursor:pointer;">+ Add Outside Processing</button>

        <div style="display:flex;align-items:center;gap:8px;margin-top:18px;">
          <label style="width:110px;font-size:12px;color:#555;text-align:right;">Material LOT #:</label>
          <input id="gti-lot-input" type="text" placeholder="Optional"
            style="flex:1;padding:6px 8px;font-size:13px;border:1px solid #ccc;border-radius:4px;">
        </div>

        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:18px;">
          <button type="button" id="gti-cancel-btn" style="
            background:#eee;color:#222;border:1px solid #ccc;
            padding:8px 14px;border-radius:6px;cursor:pointer;font-size:13px;">Cancel</button>
          <button type="button" id="gti-print-btn" style="
            background:#111;color:#fff;border:1px solid #111;
            padding:8px 16px;border-radius:6px;cursor:pointer;font-size:13px;font-weight:bold;">Print Traveler</button>
        </div>
      `;

      overlay.appendChild(panel);
      document.body.appendChild(overlay);

      const opsScrapedContainer = panel.querySelector("#gti-ops-scraped");
      const opsCustomContainer  = panel.querySelector("#gti-ops-custom");
      const ospContainer        = panel.querySelector("#gti-osp-rows");

      // ── Scraped operations: render as checkboxes (all pre-checked) ──
      function makeOpCheckbox(op, description) {
        const row = document.createElement("label");
        row.style.cssText = "display:flex;align-items:flex-start;gap:8px;padding:3px 2px;font-size:12px;cursor:pointer;";
        row.innerHTML = `
          <input type="checkbox" class="gti-op-check" checked
            style="margin-top:2px;cursor:pointer;width:14px;height:14px;flex:none;">
          <span class="gti-op-label" style="line-height:1.3;">
            <strong>${esc(op || "(no #)")}</strong>${op && description ? " — " : ""}${esc(description || "")}
          </span>
        `;
        row.dataset.op = op;
        row.dataset.description = description;
        return row;
      }

      if (wo.operations.length === 0) {
        opsScrapedContainer.style.display = "none";
      } else {
        for (const o of wo.operations) {
          opsScrapedContainer.appendChild(makeOpCheckbox(o.op, o.description));
        }
      }

      // ── Custom operation rows (manual entry, like before) ──
      function makeOpRow(opVal = "", machineVal = "") {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:6px;margin-bottom:6px;";
        row.innerHTML = `
          <input type="text" class="gti-op-num" placeholder="Op # (e.g. 10, Stock Prep)"
            style="width:160px;padding:6px 8px;font-size:13px;border:1px solid #ccc;border-radius:4px;">
          <input type="text" class="gti-op-machine" placeholder="Machine / Description"
            style="flex:1;padding:6px 8px;font-size:13px;border:1px solid #ccc;border-radius:4px;">
          <button type="button" class="gti-remove-op" style="
            background:#fff;border:1px solid #ccc;color:#a00;width:26px;height:26px;
            border-radius:4px;cursor:pointer;font-size:14px;line-height:1;">✕</button>
        `;
        row.querySelector(".gti-op-num").value = opVal;
        row.querySelector(".gti-op-machine").value = machineVal;
        row.querySelector(".gti-remove-op").addEventListener("click", () => row.remove());
        return row;
      }

      function makeOspRow(val = "", removable = true) {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:6px;margin-bottom:6px;";
        row.innerHTML = `
          <input type="text" class="gti-osp-text" placeholder="e.g. Anodize MIL-A-8625F TYPE II BLACK"
            style="flex:1;padding:6px 8px;font-size:13px;border:1px solid #ccc;border-radius:4px;">
          ${removable ? `<button type="button" class="gti-remove-osp" style="
            background:#fff;border:1px solid #ccc;color:#a00;width:26px;height:26px;
            border-radius:4px;cursor:pointer;font-size:14px;line-height:1;">✕</button>` : ""}
        `;
        row.querySelector(".gti-osp-text").value = val;
        row.querySelector(".gti-remove-osp")?.addEventListener("click", () => row.remove());
        return row;
      }

      // Always start with one OSP row.
      ospContainer.appendChild(makeOspRow("", false));

      panel.querySelector("#gti-add-op").addEventListener("click", () => {
        opsCustomContainer.appendChild(makeOpRow());
        opsCustomContainer.lastChild.querySelector(".gti-op-num").focus();
      });
      panel.querySelector("#gti-add-osp").addEventListener("click", () => {
        ospContainer.appendChild(makeOspRow());
        ospContainer.lastChild.querySelector(".gti-osp-text").focus();
      });

      // Focus first checkbox (or LOT input if no ops scraped)
      setTimeout(() => {
        const firstCb = opsScrapedContainer.querySelector(".gti-op-check");
        if (firstCb) firstCb.focus();
        else panel.querySelector("#gti-lot-input")?.focus();
      }, 0);

      function cleanup() { overlay.remove(); }

      panel.querySelector("#gti-cancel-btn").addEventListener("click", () => {
        cleanup(); resolve(null);
      });
      panel.querySelector("#gti-print-btn").addEventListener("click", () => {
        // Operations: collect CHECKED scraped rows in order, then custom rows.
        const operations = [];
        for (const row of opsScrapedContainer.querySelectorAll("label")) {
          if (row.querySelector(".gti-op-check").checked) {
            operations.push({
              op:      row.dataset.op || "",
              machine: row.dataset.description || ""
            });
          }
        }
        for (const row of opsCustomContainer.children) {
          const op      = row.querySelector(".gti-op-num").value.trim();
          const machine = row.querySelector(".gti-op-machine").value.trim();
          if (op || machine) operations.push({ op, machine });
        }

        const outsides = [...ospContainer.children].map(r =>
          r.querySelector(".gti-osp-text").value.trim()
        ).filter(Boolean);

        const result = {
          operations,
          outsides,
          materialLot: panel.querySelector("#gti-lot-input").value.trim()
        };
        cleanup(); resolve(result);
      });

      // Esc to cancel (Enter NOT bound — user might be typing in textarea)
      panel.addEventListener("keydown", (e) => {
        if (e.key === "Escape") { e.preventDefault(); panel.querySelector("#gti-cancel-btn").click(); }
      });
    });
  }

  // ───────── renderer ─────────
  function renderTraveler(wo, overrides) {
    const logoUrl = chrome.runtime.getURL("icons/gti_logo.png");
    const pageUrl = location.href;
    const qrSrc   = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=0&data=${encodeURIComponent(pageUrl)}`;

    // Build the Operations rows. Use the user's Op # as part of the label
    // so e.g. "10" → "Operation: 10", "Stock Prep" → "Operation: Stock Prep".
    const opsHtml = overrides.operations.map(o => {
      const labelTail = o.op ? `: ${esc(o.op)}` : "";
      return `<tr>
        <td class="lbl">Operation${labelTail}</td>
        <td class="val">${esc(o.machine)}</td>
      </tr>`;
    }).join("");

    const ospHtml = overrides.outsides.map(text => `
      <tr>
        <td class="lbl">OutSide Processing:</td>
        <td class="val">${esc(text)}</td>
      </tr>
    `).join("");

    const partRevText = wo.partRev
      ? `${esc(wo.partNum)} - REV ${esc(wo.partRev)}`
      : esc(wo.partNum);

    // Image cell — only show if we have an image
    const imageHtml = wo.partImage
      ? `<img src="${esc(wo.partImage)}" alt="Part">`
      : `<div style="color:#999;font-style:italic;font-size:10pt;">No image</div>`;

    const css = `
      @page { size: 6in 9in; margin: 0.25in; }
      html, body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif;
        color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .page { width: 5.5in; }
      table.trav { width: 100%; border-collapse: collapse; }
      table.trav td { border: 1.2px solid #000; padding: 3px 6px;
        vertical-align: middle; font-size: 9.5pt; line-height: 1.15; }
      table.trav td.lbl { font-weight: 700; width: 1.6in; }
      table.trav td.val { font-weight: 400; }
      .customer-val { font-size: 10.5pt; font-weight: 700; }

      /* Image + QR side-by-side block */
      .img-qr-row td { padding: 0; vertical-align: top; }
      .img-cell { width: 2.6in; height: 1.6in; border: 1.2px solid #000;
        display: flex; align-items: center; justify-content: center; overflow: hidden; }
      .img-cell img { max-width: 95%; max-height: 95%; object-fit: contain; }
      .qr-cell { border: 1.2px solid #000; height: 1.6in;
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        padding: 4px; }
      .qr-cell img { width: 1.35in; height: 1.35in; object-fit: contain; }
      .qr-cell .qr-cap { font-size: 7.5pt; font-weight: 700; margin-top: 2px; letter-spacing: 0.02em; }

      /* Material footer */
      table.mat { width: 100%; border-collapse: collapse; margin-top: 0; }
      table.mat td { border: 1.2px solid #000; padding: 3px 6px; font-size: 9pt;
        vertical-align: middle; }
      table.mat td.lbl-c { font-weight: 700; text-align: center; }
      table.mat td.val-lot { font-size: 13pt; text-align: center; height: 0.38in; }
      table.mat td.val-mat { font-size: 8.5pt; }

      /* Doc # footer */
      table.doc { width: 100%; border-collapse: collapse; }
      table.doc td { border: 1.2px solid #000; padding: 3px 6px; font-size: 8.5pt;
        text-align: center; }
      table.doc td.lbl { font-weight: 700; }

      /* Logo footer */
      .logo-wrap { text-align: left; padding-top: 3px; }
      .logo-wrap img { height: 0.3in; }
    `;

    const html = `<!doctype html><html><head><meta charset="utf-8">
      <title>Traveler ${esc(wo.workOrder)}</title>
      <style>${css}</style>
    </head><body>
      <div class="page">

        <table class="trav">
          <tr><td class="lbl">Customer:</td>      <td class="val customer-val">${esc(wo.customer)}</td></tr>
          <tr><td class="lbl">Work Order #:</td>  <td class="val">${esc(wo.workOrder)}</td></tr>
          <tr><td class="lbl">QTY:</td>           <td class="val">${esc(wo.qty)}</td></tr>
          <tr><td class="lbl">Part # - REV:</td>  <td class="val">${partRevText}</td></tr>
          <tr><td class="lbl">PO # (LINE #):</td> <td class="val">${esc(wo.custPO)}</td></tr>
          <tr><td class="lbl">Part Name:</td>     <td class="val">${esc(wo.partName)}</td></tr>
          ${opsHtml}
          ${ospHtml}
          <tr><td class="lbl">Customer Due Date</td><td class="val">${esc(wo.custDue)}</td></tr>
        </table>

        <table class="trav img-qr-row" style="margin-top:0;border-spacing:0;">
          <tr>
            <td style="width:2.6in;padding:0;">
              <div class="img-cell">${imageHtml}</div>
            </td>
            <td style="padding:0;">
              <div class="qr-cell">
                <img src="${esc(qrSrc)}" alt="QR">
                <div class="qr-cap">SCAN FOR WORK ORDER</div>
              </div>
            </td>
          </tr>
        </table>

        <table class="mat">
          <tr>
            <td class="lbl-c">Material LOT#</td>
            <td class="lbl-c">Material Description</td>
          </tr>
          <tr>
            <td class="val-lot">${esc(overrides.materialLot)}</td>
            <td class="val-mat">${esc(wo.material)}</td>
          </tr>
        </table>

        <table class="doc">
          <tr>
            <td class="lbl">Document #</td>
            <td class="lbl">Document Creation Date</td>
          </tr>
          <tr>
            <td>F751-2</td>
            <td>October 12 2023</td>
          </tr>
        </table>

        <div class="logo-wrap"><img src="${logoUrl}" alt="GTI"></div>
      </div>
    </body></html>`;

    const w = window.open("", "_blank", "width=850,height=1100");
    w.document.open(); w.document.write(html); w.document.close();
  }

  // ───────── button ─────────
  const btn = document.createElement("button");
  btn.id = "gti-print-traveler-btn";
  btn.textContent = "Print Traveler";
  Object.assign(btn.style, {
    position: "fixed",
    zIndex: 2147483646,           // 1 below the label button so they don't collide
    padding: "10px 14px",
    fontSize: "14px",
    fontWeight: "600",
    background: "#0a3d7a", color: "#fff",   // GTI navy so it's visually distinct
    border: "1px solid #062a55", borderRadius: "10px",
    boxShadow: "0 2px 10px rgba(0,0,0,0.25)",
    cursor: "pointer",
    right: "100px",
    bottom: "68px",                // sit ~50px above the label button (which is at bottom:18px)
    width: "200px",
    textAlign: "center",
    boxSizing: "border-box",
  });
  btn.addEventListener("mouseenter", () => (btn.style.background = "#0e4d96"));
  btn.addEventListener("mouseleave", () => (btn.style.background = "#0a3d7a"));
  document.documentElement.appendChild(btn);

  btn.addEventListener("click", async () => {
    const wo = scrapeWorkOrder();
    const overrides = await showTravelerOverridePanel(wo);
    if (overrides === null) return;
    renderTraveler(wo, overrides);
  });

  // ───────── INSPECTION REPORT button ─────────
  // Sits above the Traveler button. Finds the Approved Print PDF link on the
  // page, then opens our builder page in a new tab with the PDF URL + WO info.
  const inspBtn = document.createElement("button");
  inspBtn.id = "gti-inspection-report-btn";
  inspBtn.textContent = "📋 Inspection Report";
  Object.assign(inspBtn.style, {
    position: "fixed",
    zIndex: 2147483646,
    padding: "10px 14px",
    fontSize: "14px",
    fontWeight: "600",
    background: "#5b1c8a", color: "#fff",   // purple to distinguish from the other two
    border: "1px solid #3e0f63", borderRadius: "10px",
    boxShadow: "0 2px 10px rgba(0,0,0,0.25)",
    cursor: "pointer",
    right: "100px",
    bottom: "118px",               // sit ~50px above the Traveler button (which is at bottom:68px)
    width: "200px",
    textAlign: "center",
    boxSizing: "border-box",
  });
  inspBtn.addEventListener("mouseenter", () => (inspBtn.style.background = "#7128a8"));
  inspBtn.addEventListener("mouseleave", () => (inspBtn.style.background = "#5b1c8a"));
  document.documentElement.appendChild(inspBtn);

  function findApprovedPrintUrl() {
    // Look for an "Approved Print" label, then find the nearest PDF link.
    // Try a few strategies.

    // Strategy A: find the literal text "Approved Print" then grab the nearest <a href="...pdf">
    const allEls = document.querySelectorAll("*");
    for (const el of allEls) {
      const t = (el.textContent || "").trim();
      if (/^Approved Print:?$/i.test(t) || /Approved Print:/i.test(t)) {
        // walk up a few parents looking for a sibling PDF link
        let scope = el;
        for (let i = 0; i < 4 && scope; i++) {
          const a = scope.querySelector?.('a[href*=".pdf"], a[href*=".PDF"]');
          if (a && a.href) return a.href;
          scope = scope.parentElement;
        }
      }
    }

    // Strategy B: any PDF link in the document whose URL has "Approved_Prints" in the path
    for (const a of document.querySelectorAll('a[href*="Approved_Print"], a[href*="approved_print"]')) {
      if (a.href) return a.href;
    }

    // Strategy C: last resort — any PDF link on the page
    const anyPdf = document.querySelector('a[href$=".pdf"], a[href*=".pdf?"]');
    return anyPdf ? anyPdf.href : "";
  }

  inspBtn.addEventListener("click", () => {
    const pdfUrl = findApprovedPrintUrl();
    if (!pdfUrl) {
      alert("Couldn't find an 'Approved Print' PDF link on this page.\n\n" +
            "Make sure the Work Order has an approved print attached.");
      return;
    }
    const wo = scrapeWorkOrder();
    const params = new URLSearchParams({
      pdf:       pdfUrl,
      customer:  wo.customer || "",
      workOrder: wo.workOrder || "",
      partNum:   wo.partNum || "",
      partRev:   wo.partRev || "",
      partName:  wo.partName || "",
      custPO:    wo.custPO || "",
      qty:       wo.qty || ""
    });
    try {
      const builderUrl = chrome.runtime.getURL("builder.html") + "?" + params.toString();
      window.open(builderUrl, "_blank");
    } catch (err) {
      // Most common cause: the extension was reloaded/updated while this ProShop
      // tab was already open, so the content script's chrome.runtime is dead.
      alert("The extension was reloaded since this tab was opened.\n\n" +
            "Please refresh this ProShop page (F5 or Ctrl+R), then click the button again.");
    }
  });
})();
