(function () {
  "use strict";

  // ───── PDF.js worker setup ─────
  if (typeof pdfjsLib === "undefined") {
    showStatus("error", "PDF.js failed to load.");
    return;
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.min.js");

  // ───── Constants ─────
  const GDT_SYMBOLS = [
    { sym: "",  name: "" },
    { sym: "↔", name: "Linear Dimension" },
    { sym: "⏥", name: "Flatness" },
    { sym: "⏤", name: "Straightness" },
    { sym: "○", name: "Circularity / Roundness" },
    { sym: "⌭", name: "Cylindricity" },
    { sym: "⊥", name: "Perpendicularity" },
    { sym: "∥", name: "Parallelism" },
    { sym: "∠", name: "Angularity" },
    { sym: "⌖", name: "Position (True Position)" },
    { sym: "◎", name: "Concentricity" },
    { sym: "⌯", name: "Symmetry" },
    { sym: "⌓", name: "Profile of a Line" },
    { sym: "⌒", name: "Profile of a Surface" },
    { sym: "↗", name: "Circular Runout" },
    { sym: "⌰", name: "Total Runout" }
  ];

  const DATUM_PRESETS = ["A", "A | B", "A | B | C", "B", "B | C", "C", "A | C"];

  // ───── DOM ─────
  const $ = (id) => document.getElementById(id);
  const statusEl = $("status");
  const tbody    = $("balloon-tbody");

  // ───── Read query params ─────
  const params = new URLSearchParams(location.search);
  const pdfUrl   = params.get("pdf")       || "";
  const customer = params.get("customer")  || "";
  const wo       = params.get("workOrder") || "";
  const partNum  = params.get("partNum")   || "";
  const partRev  = params.get("partRev")   || "";
  const partName = params.get("partName")  || "";
  const custPO   = params.get("custPO")    || "";
  const qty      = params.get("qty")       || "";

  // Pre-fill the form
  $("f-customer").value  = customer;
  $("f-workOrder").value = wo;
  $("f-partNum").value   = partNum;
  $("f-partRev").value   = partRev;
  $("f-partName").value  = partName;
  $("f-custPO").value    = custPO;
  if (qty) {
    $("f-qty").value = qty;
    $("f-sampleSize").value = qty;
  }

  // ───── Module-scope state (declared early so restore code can populate it) ─────
  let extractedRows = [];   // { balloon, dimension, upperTol, lowerTol, gdt, datum, zone, gauge, flag, gng, included }
  let loadedPdf    = null;  // PDFDocumentProxy from PDF.js (kept for snapshot rendering)

  // ───── Storage keys ─────
  // Two layers of saved data:
  //  1) WO session — keyed by WO #. Contains everything (rows + measurements).
  //     Used for "resume where you left off on the same job."
  //  2) Part template — keyed by Part #. Contains the row structure only (no
  //     measurements). Used so a new WO for the same part can reuse the layout.
  function woStorageKey(workOrder) {
    const w = (workOrder || "").trim();
    return w ? "gti-wo-session-" + w : null;
  }
  function partTemplateKey(p) {
    const pn = (p || "").trim();
    return pn ? "gti-part-template-" + pn : null;
  }
  const initialWoKey   = woStorageKey(wo);
  const initialPartKey = partTemplateKey(partNum);
  console.log("[GTI Traveler] Initial keys:", { wo: initialWoKey, part: initialPartKey });

  // Helper: strip measurement values out of rows so templates don't carry
  // shop-floor data between jobs. (Measurements live in their own storage
  // keyed by WO# in report.js, but for safety we also clean per-row flags
  // that shouldn't transfer.)
  function rowsForTemplate(rs) {
    return rs.map(r => ({
      balloon:   r.balloon,
      dimension: r.dimension,
      upperTol:  r.upperTol,
      lowerTol:  r.lowerTol,
      gdt:       r.gdt     || "",
      isDatum:   r.isDatum || "",
      datum:     r.datum   || "",
      zone:      r.zone    || "",
      gauge:     r.gauge   || "",
      flag:      r.flag    || "",
      gng:       !!r.gng,
      included:  r.included !== false
    }));
  }

  function snapshotHeader() {
    return {
      partNum:    $("f-partNum").value,
      partRev:    $("f-partRev").value,
      partName:   $("f-partName").value,
      workOrder:  $("f-workOrder").value,
      customer:   $("f-customer").value,
      custPO:     $("f-custPO").value,
      qty:        $("f-qty").value,
      sampleSize: $("f-sampleSize").value,
      lotId:      $("f-lotId").value,
      inspector:  $("f-inspector").value,
      units:      $("f-units").value
    };
  }

  // ───── Save: writes to BOTH the WO session and the Part template ─────
  function saveBuilderState() {
    const header = snapshotHeader();
    const woK    = woStorageKey(header.workOrder);
    const partK  = partTemplateKey(header.partNum);
    const now    = new Date().toISOString();

    // 1) Full WO session (includes everything; measurements live separately)
    if (woK) {
      const session = { header, rows: extractedRows, savedAt: now };
      try {
        localStorage.setItem(woK, JSON.stringify(session));
        console.log(`[GTI Traveler] Saved WO session (${extractedRows.length} rows) → ${woK}`);
      } catch (err) {
        console.error("[GTI Traveler] WO session save failed:", err);
      }
    }
    // 2) Part template — row structure only
    if (partK) {
      const tmpl = {
        partNum: header.partNum,
        partRev: header.partRev,             // the rev this template was last saved at
        partName: header.partName,
        rows: rowsForTemplate(extractedRows),
        savedAt: now
      };
      try {
        localStorage.setItem(partK, JSON.stringify(tmpl));
        console.log(`[GTI Traveler] Saved part template (${tmpl.rows.length} rows, rev ${tmpl.partRev}) → ${partK}`);
      } catch (err) {
        console.error("[GTI Traveler] Part template save failed:", err);
      }
    }
  }

  // Debounced version for the header text fields
  let builderSaveTimer = null;
  function scheduleBuilderSave() {
    if (builderSaveTimer) clearTimeout(builderSaveTimer);
    builderSaveTimer = setTimeout(saveBuilderState, 400);
  }

  // Wire up header field auto-save
  [
    "f-partNum","f-partRev","f-partName","f-workOrder","f-customer",
    "f-custPO","f-qty","f-sampleSize","f-lotId","f-inspector","f-units"
  ].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener("input", scheduleBuilderSave);
  });

  // Final safety net: save synchronously on tab close so any pending edits
  // (still in the 400ms debounce window) get persisted.
  window.addEventListener("beforeunload", () => {
    if (builderSaveTimer) {
      clearTimeout(builderSaveTimer);
      saveBuilderState();
    }
  });

  // ───── Restore decision tree ─────
  let restoredFromSave = false;
  try {
    // First priority: WO session — exact match means "resume the same job"
    let woRaw = initialWoKey ? localStorage.getItem(initialWoKey) : null;

    // If exact-key lookup failed, scan all WO sessions for a matching workOrder field
    // (defensive fallback in case the key got out of sync).
    if (!woRaw && wo) {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith("gti-wo-session-")) continue;
        try {
          const cand = JSON.parse(localStorage.getItem(k) || "{}");
          if (cand?.header?.workOrder && cand.header.workOrder.trim() === wo.trim()) {
            woRaw = localStorage.getItem(k);
            console.log("[GTI Traveler] Recovered WO session via fallback scan from key:", k);
            break;
          }
        } catch {}
      }
    }

    if (woRaw) {
      // Resume previous WO session
      const saved = JSON.parse(woRaw);
      console.log(`[GTI Traveler] Resuming WO session (${saved.rows?.length || 0} rows, saved ${saved.savedAt || "?"})`);
      applyHeader(saved.header || {});
      if (Array.isArray(saved.rows) && saved.rows.length > 0) {
        extractedRows = saved.rows;
        renderTable();
        restoredFromSave = true;
        const savedAt = saved.savedAt ? new Date(saved.savedAt).toLocaleString() : "earlier";
        showStatus("ok",
          `Resumed your previous session for this Work Order (${extractedRows.length} rows, saved ${savedAt}). ` +
          `Click '↻ Re-read PDF' to discard and start fresh.`);
      }
    } else if (initialPartKey) {
      // No prior WO session — check if we have a template for this Part #
      const tmplRaw = localStorage.getItem(initialPartKey);
      if (tmplRaw) {
        const tmpl = JSON.parse(tmplRaw);
        const tmplRev = (tmpl.partRev || "").trim();
        const curRev  = (partRev    || "").trim();
        const revMismatch = tmplRev && curRev && tmplRev !== curRev;

        if (revMismatch) {
          // Ask the user
          const useIt = confirm(
            `A saved inspection template exists for Part ${partNum}.\n\n` +
            `Template was last saved at Rev: ${tmplRev}\n` +
            `This Work Order is at Rev: ${curRev}\n\n` +
            `Use the existing template anyway?\n\n` +
            `• Click OK to use the existing template (you can review and edit any dimensions that changed for this rev)\n` +
            `• Click Cancel to start fresh by re-extracting from the PDF`
          );
          if (useIt) {
            applyTemplate(tmpl);
            restoredFromSave = true;
            showStatus("ok",
              `Loaded template from Part ${partNum} (last used at Rev ${tmplRev}). ` +
              `You're now on Rev ${curRev} — review and edit any dimensions that changed.`);
          } else {
            console.log("[GTI Traveler] User declined template at rev mismatch; will re-extract.");
          }
        } else {
          // Silent template restore (same rev or template has no rev recorded)
          applyTemplate(tmpl);
          restoredFromSave = true;
          showStatus("ok",
            `Loaded saved template for Part ${partNum} (${extractedRows.length} rows). ` +
            `Measurements are blank for this new job. Click '↻ Re-read PDF' to discard the template and start fresh.`);
        }
      } else {
        console.log("[GTI Traveler] No WO session and no part template — will extract from PDF.");
      }
    }
  } catch (err) {
    console.error("[GTI Traveler] Restore failed:", err);
    showStatus("error",
      "Could not restore your previous session — see browser console for details. " +
      "Will extract fresh from the PDF instead. (Open DevTools → Console, screenshot the red error, and send it.)");
    restoredFromSave = false;
  }

  function applyHeader(h) {
    $("f-partNum").value    = h.partNum    || $("f-partNum").value;
    $("f-partRev").value    = h.partRev    || $("f-partRev").value;
    $("f-partName").value   = h.partName   || $("f-partName").value;
    $("f-workOrder").value  = h.workOrder  || $("f-workOrder").value;
    $("f-customer").value   = h.customer   || $("f-customer").value;
    $("f-custPO").value     = h.custPO     || $("f-custPO").value;
    $("f-qty").value        = h.qty        || $("f-qty").value;
    $("f-sampleSize").value = h.sampleSize || $("f-sampleSize").value;
    $("f-lotId").value      = h.lotId      || "";
    $("f-inspector").value  = h.inspector  || "";
    $("f-units").value      = h.units      || $("f-units").value || "Metric";
  }

  function applyTemplate(tmpl) {
    // Keep the CURRENT job's header (WO #, Cust PO, qty, LOT, inspector, etc.) —
    // but adopt the template's row structure.
    extractedRows = (tmpl.rows || []).map(r => ({ ...r }));   // shallow clone
    renderTable();
    // Save right away so this WO has its own session going forward
    saveBuilderState();
  }

  // ───── Status helpers ─────
  function showStatus(kind, message) {
    statusEl.className = kind;
    statusEl.textContent = message;
  }
  function hideStatus() { statusEl.className = "hidden"; }

  // ───── View Drawing button ─────
  $("view-drawing-btn").addEventListener("click", () => {
    if (pdfUrl) window.open(pdfUrl, "_blank");
  });

  // ───── Re-read PDF button ─────
  $("reload-btn").addEventListener("click", () => {
    if (extractedRows.length > 0) {
      if (!confirm(
        "Re-read PDF will discard the current balloon data for this Work Order.\n\n" +
        "(Your saved Part template will be kept — it'll still be available for the next order of the same part.)\n\n" +
        "Proceed?"
      )) return;
    }
    try {
      const k = woStorageKey($("f-workOrder").value);
      if (k) localStorage.removeItem(k);
    } catch {}
    tbody.innerHTML = "";
    extractedRows = [];
    loadAndExtract();
  });

  // ───── Export Template button ─────
  // Saves the current part's template (rows only, no measurements) as a JSON file.
  // Useful for: backup before computer reset, sharing a template with a coworker,
  // or moving templates between machines until we have central sync.
  $("export-template-btn").addEventListener("click", () => {
    const partNumValue = ($("f-partNum").value || "").trim();
    if (!partNumValue) {
      alert("Please enter a Part Number before exporting the template.");
      return;
    }
    if (extractedRows.length === 0) {
      alert("Nothing to export — the balloon table is empty. Build the template first, then export.");
      return;
    }
    const exportObj = {
      kind:        "gti-traveler-template",
      version:     1,
      exportedAt:  new Date().toISOString(),
      partNum:     partNumValue,
      partRev:     ($("f-partRev").value  || "").trim(),
      partName:    ($("f-partName").value || "").trim(),
      rows:        rowsForTemplate(extractedRows)
    };
    const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: "application/json" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url;
    // Filename pattern: GTI_Template_<partNum>_Rev_<rev>_<YYYYMMDD>.json
    const safePart = partNumValue.replace(/[^A-Za-z0-9_-]/g, "_");
    const safeRev  = (exportObj.partRev || "X").replace(/[^A-Za-z0-9_-]/g, "_");
    const stamp    = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    a.download = `GTI_Template_${safePart}_Rev_${safeRev}_${stamp}.json`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  // ───── Import Template button ─────
  // Loads a previously-exported template JSON. Conflict handling per user spec:
  // when an existing template for that part is found, ask before replacing.
  $("import-template-btn").addEventListener("click", () => {
    $("import-file-input").click();
  });
  $("import-file-input").addEventListener("change", (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = "";   // reset so the same file can be picked twice if needed
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      let importObj;
      try {
        importObj = JSON.parse(e.target.result);
      } catch (err) {
        alert("This file isn't valid JSON. Please pick a template file exported by this extension.");
        return;
      }
      if (!importObj || importObj.kind !== "gti-traveler-template") {
        alert("This doesn't look like a GTI Traveler template file. (Missing the 'gti-traveler-template' marker.)");
        return;
      }
      if (!Array.isArray(importObj.rows) || importObj.rows.length === 0) {
        alert("The template file has no balloon rows.");
        return;
      }
      const importPart = (importObj.partNum || "").trim();
      if (!importPart) {
        alert("The template file is missing a Part Number.");
        return;
      }

      // Check for an existing template with the same Part #
      const existingKey = partTemplateKey(importPart);
      const existingRaw = existingKey ? localStorage.getItem(existingKey) : null;
      if (existingRaw) {
        let existing = {};
        try { existing = JSON.parse(existingRaw); } catch {}
        const existingRows = (existing.rows || []).length;
        const existingRev  = existing.partRev || "?";
        const existingDate = existing.savedAt ? new Date(existing.savedAt).toLocaleString() : "earlier";
        const proceed = confirm(
          `A template for Part ${importPart} already exists.\n\n` +
          `EXISTING:\n` +
          `  Rev: ${existingRev}\n` +
          `  Rows: ${existingRows}\n` +
          `  Last saved: ${existingDate}\n\n` +
          `INCOMING:\n` +
          `  Rev: ${importObj.partRev || "?"}\n` +
          `  Rows: ${importObj.rows.length}\n` +
          `  Exported: ${importObj.exportedAt ? new Date(importObj.exportedAt).toLocaleString() : "?"}\n\n` +
          `Replace the existing template with the imported one?\n\n` +
          `• OK = replace existing\n` +
          `• Cancel = keep existing, don't import`
        );
        if (!proceed) return;
      }

      // Apply the imported template to the live page
      extractedRows = importObj.rows.map(r => ({ ...r, included: r.included !== false }));
      // Optionally fill in part header fields from the import (only if blank locally)
      if (!$("f-partNum").value.trim())  $("f-partNum").value  = importObj.partNum  || "";
      if (!$("f-partRev").value.trim())  $("f-partRev").value  = importObj.partRev  || "";
      if (!$("f-partName").value.trim()) $("f-partName").value = importObj.partName || "";
      renderTable();
      saveBuilderState();   // persists into BOTH the WO session and the part template
      showStatus("ok",
        `Imported ${extractedRows.length} balloon${extractedRows.length === 1 ? "" : "s"} ` +
        `for Part ${importPart}${importObj.partRev ? ` Rev ${importObj.partRev}` : ""}. ` +
        `Template saved.`);
    };
    reader.onerror = () => alert("Failed to read the file.");
    reader.readAsText(file);
  });

  // ───── PDF extraction ─────
  // We extract every text fragment with its (x, y) coordinates.
  // Then:
  //   - Balloons = short text fragments that are just digits or digit.digit (e.g. "7", "11.2")
  //   - Dimensions = fragments matching common dimension patterns (with tolerances, GD&T, etc.)
  //   - Pair each balloon with the closest unused dimension fragment.

  async function loadAndExtract() {
    if (!pdfUrl) {
      showStatus("error", "No PDF URL provided.");
      return;
    }
    showStatus("loading", "Loading PDF…");

    let pdf;
    try {
      const resp = await fetch(pdfUrl, { credentials: "include" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const buf = await resp.arrayBuffer();
      pdf = await pdfjsLib.getDocument({ data: buf }).promise;
      loadedPdf = pdf;
    } catch (err) {
      showStatus("error", "Failed to fetch PDF: " + err.message);
      return;
    }

    showStatus("loading", `Extracting text from ${pdf.numPages} page(s)…`);

    // Collect every text item across all pages, keeping fontSize for filtering.
    // Also build pageSizes for later (zone computation + border-marker filter).
    const allFragments = [];   // { page, x, y, text, width, fontSize }
    const pageSizes = {};
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.0 });
      pageSizes[pageNum] = { width: viewport.width, height: viewport.height };
      const tc = await page.getTextContent();
      for (const item of tc.items) {
        const text = (item.str || "").trim();
        if (!text) continue;
        const x = item.transform[4];
        const yBottom = item.transform[5];
        const y = viewport.height - yBottom;
        const fontSize = Math.abs(item.transform[0] || item.transform[3] || 8);
        allFragments.push({
          page: pageNum, x, y, text,
          width: item.width || 0,
          fontSize
        });
      }
    }

    // ─── Auto-detect the "balloon font size" ───
    // Balloons in HighQA-style drawings are integers, all rendered at the same
    // (slightly larger than dimension text) font size. The OLD strategy of "pick
    // the font with the most integers" gets fooled by drawings where page-border
    // zone markers (A-D and 1-8 around the edge) outnumber the real balloons.
    //
    // NEW strategy:
    //   1) Exclude candidates within MARGIN_PT of any page edge (zone markers)
    //   2) Score each font size by how many integers starting from 1 are contiguous
    //      (1,2,3,4,5… reads like balloons; scattered 1,2,5,8,30 reads like noise)
    //   3) Pick the font size with the longest 1..N contiguous run

    const MARGIN_PT = 36;   // ~½" margin where page-border zone markers live
    const candByFs = {};
    for (const f of allFragments) {
      if (!/^\d{1,3}$/.test(f.text)) continue;
      const ps = pageSizes[f.page];
      if (!ps) continue;
      // Skip border-region candidates (these are zone markers, not balloons)
      if (f.x < MARGIN_PT || f.x > ps.width  - MARGIN_PT) continue;
      if (f.y < MARGIN_PT || f.y > ps.height - MARGIN_PT) continue;
      const sz = Math.round(f.fontSize * 10) / 10;
      (candByFs[sz] = candByFs[sz] || []).push(f);
    }
    function contigFromOne(values) {
      if (values.length === 0) return 0;
      const set = new Set(values);
      let cnt = 0;
      const max = Math.max(...values);
      for (let i = 1; i <= max; i++) {
        if (set.has(i)) cnt++;
        else break;
      }
      return cnt;
    }
    let balloonFontSize = 0, bestScore = 0;
    for (const [sz, list] of Object.entries(candByFs)) {
      const uniqVals = [...new Set(list.map(c => parseInt(c.text)))];
      const score = contigFromOne(uniqVals);
      if (score > bestScore) {
        bestScore = score;
        balloonFontSize = parseFloat(sz);
      }
    }

    // Balloons = integer text at the detected balloon font size (±0.6pt),
    // excluding page-edge zone markers, and filtering to the contiguous 1..N range
    // (so a stray "30" from an angular dimension at the same font size is ignored).
    let balloonFragments = [];
    if (balloonFontSize > 0) {
      // Build the 1..bestScore set of "real" balloon numbers we expect to see
      const expected = new Set();
      for (let i = 1; i <= bestScore; i++) expected.add(i);

      balloonFragments = allFragments.filter(f => {
        if (!/^\d{1,3}$/.test(f.text)) return false;
        if (Math.abs(f.fontSize - balloonFontSize) >= 0.6) return false;
        const ps = pageSizes[f.page];
        if (!ps) return false;
        if (f.x < MARGIN_PT || f.x > ps.width  - MARGIN_PT) return false;
        if (f.y < MARGIN_PT || f.y > ps.height - MARGIN_PT) return false;
        return expected.has(parseInt(f.text));
      });
    }

    // De-duplicate by balloon number (keep first occurrence)
    const seenNums = new Set();
    const uniqueBalloons = [];
    for (const b of balloonFragments) {
      if (seenNums.has(b.text)) continue;
      seenNums.add(b.text);
      uniqueBalloons.push(b);
    }
    uniqueBalloons.sort((a, b) => parseInt(a.text) - parseInt(b.text));

    // ─── Merge dimension fragments on the same line ───
    // HighQA exports the value, tolerance, and "Ø" etc. as separate text fragments.
    // Combine fragments that are close on the same y line into a single string.
    const balloonKey = new Set(
      balloonFragments.map(b => `${b.page}|${Math.round(b.x)}|${Math.round(b.y)}`)
    );
    const nonBalloons = allFragments
      .filter(f => !balloonKey.has(`${f.page}|${Math.round(f.x)}|${Math.round(f.y)}`))
      .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);

    const dims = [];
    const usedFrag = new Set();
    for (let i = 0; i < nonBalloons.length; i++) {
      if (usedFrag.has(i)) continue;
      const f = nonBalloons[i];
      let combined = f.text;
      let lastX = f.x + f.width;
      for (let j = i + 1; j < nonBalloons.length; j++) {
        if (usedFrag.has(j)) continue;
        const g = nonBalloons[j];
        if (g.page !== f.page) break;
        if (Math.abs(g.y - f.y) > 3) continue;
        if (g.x < lastX - 1) continue;
        if (g.x - lastX > 20) break;
        combined += " " + g.text;
        lastX = g.x + g.width;
        usedFrag.add(j);
      }
      if (looksLikeDimension(combined)) {
        dims.push({ page: f.page, x: f.x, y: f.y, text: combined.trim() });
      }
    }

    // ─── Pair each balloon with its closest dimension fragment ───
    const usedDimIdx = new Set();
    const rows = [];

    // Compute a virtual zone for each balloon (8 cols A-H across, 6 rows 1-6 down).
    function computeZone(page, x, y) {
      const sz = pageSizes[page];
      if (!sz) return "";
      const COLS = 8;          // A..H
      const ROWS = 6;          // 1..6
      // Clamp x/y inside page (some balloons might extend slightly past borders)
      const cx = Math.max(0, Math.min(sz.width  - 0.001, x));
      const cy = Math.max(0, Math.min(sz.height - 0.001, y));
      const colIdx = Math.floor((cx / sz.width)  * COLS);   // 0..COLS-1
      const rowIdx = Math.floor((cy / sz.height) * ROWS);   // 0..ROWS-1
      const colLetter = String.fromCharCode(65 + colIdx);   // 'A'..'H'
      const rowNumber = rowIdx + 1;                          // 1..6
      // Single-page drawings always use S1; multi-page use S<pageNum>.
      const sheet = pdf.numPages > 1 ? `S${page}` : "S1";
      return `${sheet}-${colLetter}${rowNumber}`;
    }

    for (const balloon of uniqueBalloons) {
      let bestIdx = -1, bestDist = Infinity;
      for (let i = 0; i < dims.length; i++) {
        if (usedDimIdx.has(i)) continue;
        const d = dims[i];
        if (d.page !== balloon.page) continue;
        const dist = Math.hypot(d.x - balloon.x, d.y - balloon.y);
        if (dist < bestDist) { bestDist = dist; bestIdx = i; }
      }
      let dimText = "";
      if (bestIdx >= 0 && bestDist < 150) {
        dimText = dims[bestIdx].text;
        usedDimIdx.add(bestIdx);
      }
      const parsed = parseDimension(dimText);
      rows.push({
        balloon:   balloon.text,
        dimension: dimText,
        upperTol:  parsed.upper,
        lowerTol:  parsed.lower,
        gdt:       "",
        isDatum:   "",          // letter if this dimension IS a datum (B, A, etc.)
        datum:     "",          // datum references (A | B | C)
        zone:      computeZone(balloon.page, balloon.x, balloon.y),
        gauge:     "",
        flag:      parsed.flag,
        gng:       false,
        included:  true
      });
    }

    extractedRows = rows;
    renderTable();
    saveBuilderState();

    if (rows.length === 0) {
      showStatus("error",
        "No balloons found in the PDF. The drawing may not be ballooned in the HighQA style. " +
        "Use '+ Add Row' to enter dimensions manually.");
    } else {
      showStatus("ok",
        `Extracted ${rows.length} balloon${rows.length === 1 ? "" : "s"} from the drawing. ` +
        `Review and fix any wrong dimensions, set Zone/Gauge for each, then click Generate.`);
    }
  }

  function looksLikeDimension(s) {
    if (!s) return false;
    if (s.length < 1) return false;
    if (!/\d/.test(s)) return false;
    if (/^[A-Z]+$/.test(s)) return false;   // skip "TYP", "REF" alone
    return (
      /^[Ø⌀R]?\s*\d+(\.\d+)?/.test(s) ||
      /^[+\-±]/.test(s) ||
      /^\d+X\b/i.test(s) ||
      /^M\d/.test(s) ||
      /\b(TYP|REF|MAX|MIN|THRU|TAP|BSC|PCD)\b/i.test(s) ||
      /\d+(\.\d+)?\s*[°]/.test(s)
    );
  }

  // Heuristic parser: pulls upper/lower tolerance values out of common formats:
  //   "52.5±0.15"        → upper +0.15, lower -0.15
  //   "52.5 0.15"        → upper +0.15, lower -0.15  (HighQA: ± is dropped by PDF.js)
  //   "39 +0.2 0"        → upper +0.2,  lower 0      (stacked tolerance)
  //   "Ø66 +0.1 0"       → upper +0.1,  lower 0
  //   "2X R10 0.2"       → upper +0.2,  lower -0.2
  //   "0.05"             → no tolerance found
  function parseDimension(s) {
    const out = { upper: "", lower: "", flag: "" };
    if (!s) return out;
    const text = s.replace(/\s+/g, " ").trim();

    // Explicit ± form
    let m = text.match(/[±]\s*([0-9]+(?:\.[0-9]+)?)/);
    if (m) {
      out.upper = "+" + m[1];
      out.lower = "-" + m[1];
    }
    // Stacked +x  0  form (e.g. "39 +0.2 0", "Ø66 +0.1 0")
    if (!out.upper) {
      m = text.match(/\+\s*([0-9]+(?:\.[0-9]+)?)\s+0\b/);
      if (m) { out.upper = "+" + m[1]; out.lower = "0"; }
    }
    // +x  /  -y form
    if (!out.upper) {
      m = text.match(/\+\s*([0-9]+(?:\.[0-9]+)?)\s*\/\s*-?\s*([0-9]+(?:\.[0-9]+)?)/);
      if (m) {
        out.upper = "+" + m[1];
        out.lower = m[2] === "0" ? "0" : "-" + m[2];
      }
    }
    // HighQA "value tol" format with ± dropped: "52.5 0.15" or "2X R10 0.2"
    if (!out.upper) {
      // Look for: ... [number ≥1 with optional decimal] [number <1 with decimal]
      m = text.match(/\b([0-9]+(?:\.[0-9]+)?)\s+(0?\.[0-9]+)\b\s*$/);
      if (m) {
        out.upper = "+" + m[2];
        out.lower = "-" + m[2];
      }
    }

    // GD&T / position tolerance flag
    if (/[⌖⌀⏥⏤◎⊥∠]|POS|TRUE\s*POS|FLAT|PERP|PARA|RUNOUT|CONC/i.test(text)) {
      out.flag = "GDT";
    }
    // Tight tolerance flag: anything ≤ 0.05
    const tolVal = parseFloat(out.upper.replace(/[+\-]/, ""));
    if (!isNaN(tolVal) && tolVal > 0 && tolVal <= 0.05) {
      out.flag = "CRIT";
    }
    return out;
  }

  // ───── Table rendering ─────
  function renderTable() {
    tbody.innerHTML = "";
    extractedRows.forEach((row, idx) => {
      tbody.appendChild(makeTableRow(row, idx));
    });
    updateCount();
  }

  function makeTableRow(row, idx) {
    const tr = document.createElement("tr");
    if (row.flag === "CRIT") tr.classList.add("critical");
    if (row.flag === "GDT")  tr.classList.add("gdt");
    if (row.included) tr.classList.add("included");

    const gdtOptions = GDT_SYMBOLS.map(g =>
      `<option value="${esc(g.sym)}" ${row.gdt === g.sym ? "selected" : ""}>${esc(g.sym ? `${g.sym}  ${g.name}` : "(none)")}</option>`
    ).join("");

    const datumPresetOptions = DATUM_PRESETS.map(d =>
      `<option value="${esc(d)}">${esc(d)}</option>`
    ).join("");

    tr.innerHTML = `
      <td class="checkbox-cell"><input type="checkbox" data-field="included" ${row.included ? "checked" : ""}></td>
      <td class="balloon-num"><input type="text" data-field="balloon" value="${esc(row.balloon)}" style="text-align:center;font-weight:700;background:#fffaf0;border:1px solid #d4a854;"></td>
      <td><input type="text" data-field="dimension" value="${esc(row.dimension)}"></td>
      <td><input type="text" data-field="upperTol"  value="${esc(row.upperTol)}"></td>
      <td><input type="text" data-field="lowerTol"  value="${esc(row.lowerTol)}"></td>
      <td>
        <select data-field="gdt" style="width:100%;padding:3px;font-size:12px;border:1px solid #ddd;border-radius:3px;background:#fff;">
          ${gdtOptions}
        </select>
      </td>
      <td>
        <input type="text" data-field="isDatum" value="${esc(row.isDatum || "")}" placeholder="e.g. B" maxlength="3" class="is-datum-input">
      </td>
      <td>
        <div style="display:flex;gap:2px;">
          <input type="text" data-field="datum" value="${esc(row.datum)}" placeholder="e.g. A | B | C" style="flex:1;min-width:0;">
          <select class="datum-quick" style="width:24px;padding:2px;font-size:11px;border:1px solid #ddd;border-radius:3px;background:#f0f0f0;cursor:pointer;" title="Quick fill">
            <option value="">▾</option>
            ${datumPresetOptions}
          </select>
        </div>
      </td>
      <td><input type="text" data-field="zone"      value="${esc(row.zone)}"      placeholder="e.g. S2-A1"></td>
      <td><input type="text" data-field="gauge"     value="${esc(row.gauge)}"     placeholder="e.g. CMM"></td>
      <td class="flag">
        <select data-field="flag" style="width:100%;padding:3px;font-size:11px;border:1px solid #ddd;border-radius:3px;background:#fff;">
          <option value=""     ${row.flag === ""     ? "selected" : ""}></option>
          <option value="CRIT" ${row.flag === "CRIT" ? "selected" : ""}>CRIT</option>
          <option value="GDT"  ${row.flag === "GDT"  ? "selected" : ""}>GDT</option>
          <option value="REF"  ${row.flag === "REF"  ? "selected" : ""}>REF</option>
          <option value="KEY"  ${row.flag === "KEY"  ? "selected" : ""}>KEY</option>
        </select>
      </td>
      <td class="checkbox-cell">
        <input type="checkbox" data-field="gng" ${row.gng ? "checked" : ""} title="GO / NO GO Gage">
      </td>
      <td>
        <div style="display:flex;gap:2px;justify-content:center;">
          <button class="split-row" title="Split this balloon into N sub-rows (e.g. 4X → 4.1, 4.2, 4.3, 4.4)" style="background:${/^\d+\s*X\s+/i.test(String(row.dimension || "")) ? "#f0e6f8" : "#fff"};border:1px solid ${/^\d+\s*X\s+/i.test(String(row.dimension || "")) ? "#5b1c8a" : "#aaa"};color:#5b1c8a;width:24px;height:24px;border-radius:3px;cursor:pointer;font-size:13px;line-height:1;padding:0;">✂</button>
          <button class="remove-row" title="Remove row" style="background:#fff;border:1px solid #ccc;color:#a00;width:24px;height:24px;border-radius:3px;cursor:pointer;font-size:12px;line-height:1;">✕</button>
        </div>
      </td>
    `;

    // Wire up listeners
    tr.querySelectorAll("input, select").forEach(inp => {
      const field = inp.dataset.field;
      if (!field) return;
      const eventName = (inp.type === "text" ? "input" : "change");
      inp.addEventListener(eventName, () => {
        if (field === "included") {
          row.included = inp.checked;
          tr.classList.toggle("included", inp.checked);
        } else if (field === "gng") {
          row.gng = inp.checked;
        } else {
          row[field] = inp.value;
          if (field === "flag") {
            tr.classList.remove("critical", "gdt");
            if (inp.value === "CRIT") tr.classList.add("critical");
            if (inp.value === "GDT")  tr.classList.add("gdt");
          }
        }
        updateCount();
        saveBuilderState();
      });
    });
    // Datum quick-fill
    const quick = tr.querySelector(".datum-quick");
    if (quick) {
      quick.addEventListener("change", () => {
        if (!quick.value) return;
        const datumInput = tr.querySelector('input[data-field="datum"]');
        if (datumInput) {
          datumInput.value = quick.value;
          row.datum = quick.value;
          saveBuilderState();
        }
        quick.value = ""; // reset for next use
      });
    }
    tr.querySelector(".remove-row").addEventListener("click", () => {
      const i = extractedRows.indexOf(row);
      if (i >= 0) extractedRows.splice(i, 1);
      renderTable();
      saveBuilderState();
    });

    // Split-into-N-rows button
    tr.querySelector(".split-row").addEventListener("click", () => {
      // Auto-detect "NX" prefix in the dimension (e.g. "4X 3.01±0.025" → 4)
      // to suggest as the default split count.
      let suggested = 4;
      const nxMatch = String(row.dimension || "").match(/^(\d+)\s*X\s+/i);
      if (nxMatch) suggested = parseInt(nxMatch[1], 10);

      const answer = prompt(
        `Split balloon "${row.balloon}" into how many sub-rows?\n\n` +
        `Each sub-row will be a copy of this row but numbered ${row.balloon}.1, ${row.balloon}.2, ...\n` +
        (nxMatch ? `(Detected "${nxMatch[1]}X" in the dimension — suggesting ${suggested}.)\n` : "") +
        `Enter a number between 2 and 99.`,
        String(suggested)
      );
      if (answer === null) return;   // cancelled
      const n = parseInt(answer, 10);
      if (!isFinite(n) || n < 2 || n > 99) {
        alert("Please enter a number between 2 and 99.");
        return;
      }

      // Build N sub-rows. Strip leading "NX" from the dimension since each sub-row
      // represents a single instance now, not "NX" of them.
      const baseBalloon = String(row.balloon || "").trim();
      const strippedDim = String(row.dimension || "").replace(/^\d+\s*X\s+/i, "");
      const subRows = [];
      for (let i = 1; i <= n; i++) {
        subRows.push({
          ...row,
          balloon:   baseBalloon ? `${baseBalloon}.${i}` : `${i}`,
          dimension: strippedDim,
          included:  true
        });
      }
      const idx = extractedRows.indexOf(row);
      if (idx < 0) return;
      extractedRows.splice(idx, 1, ...subRows);
      renderTable();
      saveBuilderState();
    });

    return tr;
  }

  function updateCount() {
    const total = extractedRows.length;
    const sel = extractedRows.filter(r => r.included).length;
    $("count-label").textContent = `${sel} of ${total} selected`;
  }

  function esc(s) {
    return (s == null ? "" : String(s))
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  // ───── Toolbar actions ─────
  $("select-all").addEventListener("click", () => {
    extractedRows.forEach(r => r.included = true);
    renderTable();
    saveBuilderState();
  });
  $("select-none").addEventListener("click", () => {
    extractedRows.forEach(r => r.included = false);
    renderTable();
    saveBuilderState();
  });
  $("select-critical").addEventListener("click", () => {
    extractedRows.forEach(r => r.included = (r.flag === "CRIT" || r.flag === "GDT"));
    renderTable();
    saveBuilderState();
  });
  $("add-row").addEventListener("click", () => {
    extractedRows.push({
      balloon: "", dimension: "", upperTol: "", lowerTol: "",
      gdt: "", isDatum: "", datum: "", zone: "", gauge: "", flag: "", gng: false, included: true
    });
    renderTable();
    saveBuilderState();
  });

  // ───── Snapshot helper ─────
  // Renders the first page of the PDF to a canvas and returns a JPEG data URL.
  // Renders every PDF page to a canvas and returns array of { dataUrl, landscape, pageNum }.
  // We use JPEG (quality 0.85) for compact storage. Long edge target = 1600px.
  async function renderPdfSnapshot() {
    if (!loadedPdf) return [];
    const pages = [];
    for (let pageNum = 1; pageNum <= loadedPdf.numPages; pageNum++) {
      try {
        const page = await loadedPdf.getPage(pageNum);
        const baseViewport = page.getViewport({ scale: 1.0 });
        const longEdge = Math.max(baseViewport.width, baseViewport.height);
        const targetPx = 1600;
        const scale = targetPx / longEdge;
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width  = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;

        pages.push({
          dataUrl:   canvas.toDataURL("image/jpeg", 0.85),
          landscape: viewport.width > viewport.height,
          pageNum
        });
      } catch (err) {
        console.warn(`Snapshot render failed for page ${pageNum}:`, err);
      }
    }
    return pages;
  }

  // ───── Generate Reports ─────
  $("generate-btn").addEventListener("click", async () => {
    const btn = $("generate-btn");
    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Rendering snapshots…";

    const snapshots = await renderPdfSnapshot();

    const payload = {
      header: {
        partNum:    $("f-partNum").value.trim(),
        partRev:    $("f-partRev").value.trim(),
        partName:   $("f-partName").value.trim(),
        workOrder:  $("f-workOrder").value.trim(),
        customer:   $("f-customer").value.trim(),
        custPO:     $("f-custPO").value.trim(),
        qty:        $("f-qty").value.trim(),
        sampleSize: $("f-sampleSize").value.trim(),
        lotId:      $("f-lotId").value.trim(),
        inspector:  $("f-inspector").value.trim(),
        units:      $("f-units").value.trim()
      },
      rows: extractedRows.filter(r => r.included),
      snapshots: snapshots    // array, one entry per PDF page
    };
    if (payload.rows.length === 0) {
      alert("No balloons selected. Check at least one row before generating reports.");
      btn.disabled = false;
      btn.textContent = originalText;
      return;
    }
    try {
      const key = "gti-report-payload-" + Date.now();
      localStorage.setItem(key, JSON.stringify(payload));
      const reportUrl = chrome.runtime.getURL("report.html") + "?key=" + encodeURIComponent(key);
      window.open(reportUrl, "_blank");
    } catch (err) {
      alert("Failed to store report data (the snapshot may be too large for browser local storage). " +
            "Try reducing the snapshot resolution, or report this error: " + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  });

  // ───── Kick off ─────
  // Only auto-extract if we didn't restore from a previous session.
  if (!restoredFromSave) loadAndExtract();
})();
