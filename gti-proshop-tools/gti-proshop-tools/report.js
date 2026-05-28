(function () {
  "use strict";

  const params = new URLSearchParams(location.search);
  const key = params.get("key") || "";
  // Try localStorage first (preferred for cross-tab handoff), fall back to sessionStorage.
  let raw = null;
  if (key) {
    raw = localStorage.getItem(key) || sessionStorage.getItem(key);
    if (raw) {
      // Clean up the saved payload so storage doesn't accumulate over time.
      try { localStorage.removeItem(key); sessionStorage.removeItem(key); } catch {}
    }
  }
  if (!raw) {
    document.getElementById("page-wrap").innerHTML =
      "<div class='page'><h2>Error</h2><p>Could not find report data. Please re-generate from the builder.</p></div>";
    return;
  }
  const payload = JSON.parse(raw);
  const header  = payload.header || {};
  const rows    = payload.rows   || [];

  const esc = (s) => (s == null ? "" : String(s))
    .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");

  const sampleSize = Math.max(1, parseInt(header.sampleSize || header.qty || "1", 10));

  // Build a printable dimension string including optional GD&T symbol,
  // "Is Datum" letter (bracketed), and datum references (braced).
  // Example: "[B] ⊥ 0.1 {A | B | C}"
  function dimDisplay(r) {
    let parts = [];
    if (r.isDatum)    parts.push(`[${r.isDatum.toUpperCase()}]`);
    if (r.gdt)        parts.push(r.gdt);
    if (r.dimension)  parts.push(r.dimension);
    if (r.datum)      parts.push(`{${r.datum}}`);
    return parts.join(" ");
  }

  const wrap = document.getElementById("page-wrap");

  // ──────────── Snapshot pages (one per PDF page) ────────────
  // Support both the new "snapshots" array and the legacy "snapshot" object
  // (so older saved payloads still render).
  let snapshotPages = [];
  if (Array.isArray(payload.snapshots) && payload.snapshots.length > 0) {
    snapshotPages = payload.snapshots;
  } else if (payload.snapshot && payload.snapshot.dataUrl) {
    snapshotPages = [{ ...payload.snapshot, pageNum: 1 }];
  }
  const totalPages = snapshotPages.length;
  snapshotPages.forEach((s, idx) => {
    if (!s.dataUrl) return;
    const snap = document.createElement("div");
    snap.className = s.landscape ? "page landscape" : "page";
    const pageLabel = totalPages > 1
      ? `Sheet ${s.pageNum} of ${totalPages}`
      : "";
    snap.innerHTML = `
      <div class="rpt-header">
        <div class="company-line">3000 Spring Industrial Drive, Powder Springs, GA 30127 · (770) 943-0555 · www.gtiprecision.com</div>
        <div class="title">Ballooned Drawing — Reference${pageLabel ? ` · ${esc(pageLabel)}` : ""}</div>
        <div class="title-sub">Part ${esc(header.partNum)} REV ${esc(header.partRev)} · ${esc(header.partName)} · WO ${esc(header.workOrder)}</div>
      </div>
      <div class="snapshot-wrap">
        <img class="snapshot-img" src="${s.dataUrl}" alt="Ballooned drawing page ${s.pageNum}">
      </div>
      <div class="footer-doc">Reference image${pageLabel ? ` (${esc(pageLabel)})` : ""} — see following pages for inspection details</div>
    `;
    wrap.appendChild(snap);
  });

  // ──────────── QC13 Sample Report ────────────
  const qc13 = document.createElement("div");
  qc13.className = "page";
  qc13.innerHTML = `
    <div class="rpt-header">
      <div class="company-line">3000 Spring Industrial Drive, Powder Springs, GA 30127 · (770) 943-0555 · www.gtiprecision.com</div>
      <div class="title">QC-13 Report</div>
    </div>

    <div class="info-grid">
      <div class="info-field"><div class="lbl">Part Number</div><div class="val">${esc(header.partNum)}</div></div>
      <div class="info-field"><div class="lbl">Rev</div><div class="val">${esc(header.partRev)}</div></div>
      <div class="info-field"><div class="lbl">Part Name</div><div class="val">${esc(header.partName)}</div></div>
      <div class="info-field"><div class="lbl">Trace / WO #</div><div class="val">${esc(header.workOrder)}</div></div>
      <div class="info-field"><div class="lbl">Customer</div><div class="val">${esc(header.customer)}</div></div>
      <div class="info-field"><div class="lbl">Cust. PO #</div><div class="val">${esc(header.custPO)}</div></div>
      <div class="info-field"><div class="lbl">Total QTY</div><div class="val">${esc(header.qty)}</div></div>
      <div class="info-field"><div class="lbl">Total Inspected</div><div class="val">${esc(header.sampleSize)}</div></div>
      <div class="info-field"><div class="lbl">LOT ID</div><div class="val">${esc(header.lotId)}</div></div>
      <div class="info-field"><div class="lbl">Units</div><div class="val">${esc(header.units)}</div></div>
      <div class="info-field"><div class="lbl">Inspector</div><div class="val">${esc(header.inspector)}</div></div>
    </div>

    <table class="qc13">
      <thead>
        <tr>
          <th style="width:50px;">Balloon</th>
          <th style="width:70px;">Zone</th>
          <th>Required Dimension</th>
          <th style="width:80px;">Upper Tol</th>
          <th style="width:80px;">Lower Tol</th>
          <th style="width:80px;">Results: Low</th>
          <th style="width:80px;">Results: High</th>
          <th style="width:70px;">Accept / Reject</th>
          <th style="width:70px;">Gauge</th>
          <th style="width:60px;">Flag</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((r, colIdx) => `
          <tr class="${r.flag === 'CRIT' ? 'critical' : (r.flag === 'GDT' ? 'gdt' : '')}">
            <td class="balloon-col">${esc(r.balloon)}</td>
            <td>${esc(r.zone)}</td>
            <td>${esc(dimDisplay(r))}</td>
            <td>${esc(r.upperTol)}</td>
            <td>${esc(r.lowerTol)}</td>
            <td class="qc13-low" data-col="${colIdx}"></td>
            <td class="qc13-high" data-col="${colIdx}"></td>
            <td class="qc13-accept" data-col="${colIdx}"></td>
            <td>${esc(r.gauge)}</td>
            <td class="flag-col">${esc(r.flag)}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>

    <div class="signature-row">
      <div class="sig-block"><div class="lbl">Inspected By</div><div class="line"></div></div>
      <div class="sig-block"><div class="lbl">Signature</div><div class="line"></div></div>
      <div class="sig-block"><div class="lbl">Date</div><div class="line"></div></div>
    </div>

    <div class="footer-doc">QC-13 Report · Generated by GTI ProShop Traveler extension</div>
  `;
  // QC13 will be appended LAST (after the matrix) so it prints as the final page.

  // ──────────── Dimension Matrix (editable measurements) ────────────
  // Columns = selected balloons, rows = N°1 .. N°<sampleSize>
  // Plus pre-header rows for Dim/Tol/Zone/Gauge/Flag.
  // Measurement cells are editable inputs. Pass/Fail is auto-calculated when possible.
  const matrixPage = document.createElement("div");
  matrixPage.className = "page landscape";

  // Storage key for measurements: scoped to part # + WO # so different jobs don't collide
  const storageKey = "gti-measurements-" +
    (header.partNum || "X") + "-" +
    (header.partRev || "X") + "-" +
    (header.workOrder || "X");

  // Restore any previously-saved measurements
  let savedMeasurements = {};
  try { savedMeasurements = JSON.parse(localStorage.getItem(storageKey) || "{}"); } catch {}

  let head = `<tr><th class="lbl">Balloon ID</th>`;
  rows.forEach(r => { head += `<th>${esc(r.balloon)}</th>`; });
  head += `</tr>`;

  function summaryRow(label, valueFn) {
    let s = `<tr class="summary"><td class="lbl">${esc(label)}</td>`;
    rows.forEach(r => {
      const flagCls = r.flag === "CRIT" ? "flag-CRIT" : (r.flag === "GDT" ? "flag-GDT" : "");
      s += `<td class="${flagCls}">${esc(valueFn(r))}</td>`;
    });
    s += `</tr>`;
    return s;
  }

  let summary = "";
  summary += summaryRow("Dim to Verify", r => dimDisplay(r));
  summary += summaryRow("Upper Tol",     r => r.upperTol);
  summary += summaryRow("Lower Tol",     r => r.lowerTol);
  summary += summaryRow("Zone",          r => r.zone);
  summary += summaryRow("Gauge",         r => r.gauge);
  summary += summaryRow("Flag",          r => r.flag);

  // Editable measurement rows
  let meas = "";
  for (let i = 1; i <= sampleSize; i++) {
    meas += `<tr><td class="lbl">N° ${i}</td>`;
    rows.forEach((r, colIdx) => {
      const flagCls = r.flag === "CRIT" ? "flag-CRIT" : (r.flag === "GDT" ? "flag-GDT" : "");
      const cellKey = `${i}|${colIdx}`;
      const savedVal = (savedMeasurements[cellKey] || "");
      if (r.gng) {
        // GO / NO GO gauge → dropdown instead of free text
        meas += `<td class="meas-cell gng-cell ${flagCls}">
          <select class="meas-input gng-select" data-row="${i}" data-col="${colIdx}" data-key="${cellKey}">
            <option value=""       ${savedVal === ""       ? "selected" : ""}></option>
            <option value="GO"     ${savedVal === "GO"     ? "selected" : ""}>GO</option>
            <option value="NO GO"  ${savedVal === "NO GO"  ? "selected" : ""}>NO GO</option>
          </select>
        </td>`;
      } else {
        meas += `<td class="meas-cell ${flagCls}"><input type="text" class="meas-input" data-row="${i}" data-col="${colIdx}" data-key="${cellKey}" value="${esc(savedVal)}"></td>`;
      }
    });
    meas += `</tr>`;
  }

  // Live summary rows: Low / High / Average — auto-calculated from typed values
  function summaryStatRow(label, cssClass) {
    let s = `<tr class="${cssClass}"><td class="lbl">${esc(label)}</td>`;
    rows.forEach((r, colIdx) => {
      s += `<td class="${cssClass}-cell" data-col="${colIdx}"></td>`;
    });
    s += `</tr>`;
    return s;
  }
  meas += summaryStatRow("Low",     "stat-low");
  meas += summaryStatRow("High",    "stat-high");
  meas += summaryStatRow("Average", "stat-avg");

  matrixPage.innerHTML = `
    <div class="rpt-header">
      <div class="company-line">3000 Spring Industrial Drive, Powder Springs, GA 30127 · (770) 943-0555 · www.gtiprecision.com</div>
      <div class="title">Dimensional Inspection Report</div>
      <div class="title-sub">Measurement Matrix — type measured values directly into cells. Auto-saved as you go.</div>
    </div>

    <div class="info-grid">
      <div class="info-field"><div class="lbl">Part Number</div><div class="val">${esc(header.partNum)} REV ${esc(header.partRev)}</div></div>
      <div class="info-field"><div class="lbl">Part Name</div><div class="val">${esc(header.partName)}</div></div>
      <div class="info-field"><div class="lbl">Trace / WO #</div><div class="val">${esc(header.workOrder)}</div></div>
      <div class="info-field"><div class="lbl">Cust. PO #</div><div class="val">${esc(header.custPO)}</div></div>
      <div class="info-field"><div class="lbl">Customer</div><div class="val">${esc(header.customer)}</div></div>
      <div class="info-field"><div class="lbl">QTY Total</div><div class="val">${esc(header.qty)}</div></div>
      <div class="info-field"><div class="lbl">Sample Size</div><div class="val">${esc(header.sampleSize)}</div></div>
      <div class="info-field"><div class="lbl">LOT ID</div><div class="val">${esc(header.lotId)}</div></div>
      <div class="info-field"><div class="lbl">Units</div><div class="val">${esc(header.units)}</div></div>
      <div class="info-field"><div class="lbl">Inspector</div><div class="val">${esc(header.inspector)}</div></div>
    </div>

    <div class="matrix-toolbar no-print">
      <span class="save-indicator" id="save-indicator">Auto-save: ready</span>
      <button id="clear-measurements" class="clear-btn">Clear All Measurements</button>
    </div>

    <table class="matrix">
      <thead>${head}</thead>
      <tbody>${summary}${meas}</tbody>
    </table>

    <div class="signature-row">
      <div class="sig-block"><div class="lbl">Inspected By</div><div class="line">${esc(header.inspector)}</div></div>
      <div class="sig-block"><div class="lbl">Signature</div><div class="line"></div></div>
      <div class="sig-block"><div class="lbl">Date</div><div class="line"></div></div>
    </div>

    <div class="footer-doc">Dimensional Inspection Report · Generated by GTI ProShop Traveler extension</div>
  `;
  wrap.appendChild(matrixPage);

  // ── Auto pass/fail logic ──
  // Parse a tolerance string like "+0.15", "-0.15", "0.005", ".005" into a signed number.
  function parseTol(s) {
    if (!s) return NaN;
    // Allow optional + or -, optional leading 0 (".005" is valid), optional decimal
    const m = String(s).trim().match(/^([+\-]?)\s*(\d*\.?\d+)$/);
    if (!m) return NaN;
    const sign = m[1] === "-" ? -1 : 1;
    return sign * parseFloat(m[2]);
  }
  // Parse a dimension's nominal value. Handles common patterns:
  //   "52.5 0.15"        → 52.5
  //   "0.562"            → 0.562
  //   ".562"             → 0.562   (← this was broken before; now fixed)
  //   "Ø66 +0.1 0"       → 66
  //   "2X R10 0.2"       → 10
  //   "+0.005"           → NaN     (it's just a tolerance, no nominal)
  //   ".005"             → NaN     (treated as just a tolerance — too ambiguous)
  function parseNominal(dim) {
    if (!dim) return NaN;
    let cleaned = String(dim).trim();
    // Strip leading "NX" prefix like "2X" or "3X"
    cleaned = cleaned.replace(/^\d+\s*X\s+/i, "");
    // Strip leading Ø, R, or M (thread-like)
    cleaned = cleaned.replace(/^[ØR]\s*/, "");
    // If the cleaned string STARTS with a + or - sign, it's a tolerance-only string —
    // don't try to compute pass/fail.
    if (/^[+\-]/.test(cleaned)) return NaN;
    // Match a decimal number at the START of the cleaned string.
    // Accepts both "52.5" and ".562" forms.
    const m = cleaned.match(/^(\d+\.?\d*|\.\d+)/);
    if (!m) return NaN;
    const num = parseFloat(m[1]);
    if (isNaN(num)) return NaN;
    return num;
  }
  // True GD&T symbols where the tolerance is "0 to upper" (deviation from perfect,
  // never negative). Excludes the "↔ Linear Dimension" pseudo-symbol — that's
  // treated as a regular linear ± dimension.
  // Keep this list in sync with GDT_SYMBOLS in builder.js (minus blank and ↔).
  const GDT_TRUE_SYMBOLS = ["⏥","⏤","○","⌭","⊥","∥","∠","⌖","⊕","◎","⌯","⌓","⌒","↗","⌰"];
  function isGdtRow(row) {
    return !!row.gdt && GDT_TRUE_SYMBOLS.indexOf(row.gdt) !== -1;
  }

  function checkPassFail(measuredStr, row) {
    // If the row is a GO/NO GO gauge, pass/fail is handled differently (not here).
    if (row.gng) return "";
    const meas = parseFloat(measuredStr);
    if (isNaN(meas)) return "";

    const up = parseTol(row.upperTol);
    if (isNaN(up)) return "";

    // GD&T-style tolerance: valid range is 0 → upper tol (always positive).
    // Negative deviation doesn't make sense for perpendicularity / runout / etc.
    if (isGdtRow(row)) {
      const limit = Math.abs(up);   // tolerance is always positive in this context
      return (meas >= 0 && meas <= limit) ? "pass" : "fail";
    }

    // Linear dimension: nominal ± tol
    const lo = parseTol(row.lowerTol);
    if (isNaN(lo)) return "";
    const nom = parseNominal(row.dimension);
    if (isNaN(nom)) return "";
    // Sanity check: if the measured value is wildly different from the nominal
    // (more than 100% off), the data is probably bad — refuse to color the cell
    // rather than show a misleading pass/fail.
    if (nom !== 0 && Math.abs(meas - nom) / Math.abs(nom) > 1.0) return "";
    const minVal = nom + Math.min(up, lo);
    const maxVal = nom + Math.max(up, lo);
    return (meas >= minVal && meas <= maxVal) ? "pass" : "fail";
  }

  // ── Save / restore ──
  let saveTimer = null;
  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveMeasurements, 400);
  }
  function saveMeasurements() {
    const data = {};
    document.querySelectorAll(".meas-input").forEach(inp => {
      const v = inp.value.trim();
      if (v) data[inp.dataset.key] = v;
    });
    try {
      localStorage.setItem(storageKey, JSON.stringify(data));
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, "0");
      const mm = String(now.getMinutes()).padStart(2, "0");
      const ss = String(now.getSeconds()).padStart(2, "0");
      const ind = document.getElementById("save-indicator");
      if (ind) ind.textContent = `Auto-saved at ${hh}:${mm}:${ss}`;
    } catch (err) {
      const ind = document.getElementById("save-indicator");
      if (ind) ind.textContent = "Save failed: " + err.message;
    }
  }

  // ── Recalculate per-column stats + update QC13 row ──

  // Count the number of decimal places in a string the user typed.
  // "5.000" → 3, "5" → 0, "0.5" → 1, ".005" → 3
  function decimalsOf(str) {
    const m = String(str).match(/\.(\d+)$/);
    return m ? m[1].length : 0;
  }

  // Format a number to a fixed number of decimal places.
  function fixDecimals(n, decimals) {
    if (!isFinite(n)) return "";
    return n.toFixed(decimals);
  }

  function recalcColumn(colIdx) {
    const row = rows[colIdx];
    const inputs = document.querySelectorAll(`.meas-input[data-col="${colIdx}"]`);

    const lowCell  = document.querySelector(`.stat-low-cell[data-col="${colIdx}"]`);
    const highCell = document.querySelector(`.stat-high-cell[data-col="${colIdx}"]`);
    const avgCell  = document.querySelector(`.stat-avg-cell[data-col="${colIdx}"]`);
    const qLow = document.querySelector(`.qc13-low[data-col="${colIdx}"]`);
    const qHi  = document.querySelector(`.qc13-high[data-col="${colIdx}"]`);
    const qAcc = document.querySelector(`.qc13-accept[data-col="${colIdx}"]`);

    if (row.gng) {
      // ── GO / NO GO gauge row ──
      const failedUnits = [];
      let goCount = 0, noGoCount = 0;
      inputs.forEach(inp => {
        const v = inp.value;
        const cell = inp.closest("td");
        cell.classList.remove("pass", "fail");
        if (v === "GO")       { goCount++;   cell.classList.add("pass"); }
        else if (v === "NO GO") { noGoCount++; cell.classList.add("fail"); failedUnits.push(inp.dataset.row); }
      });

      // Matrix bottom: blank for gauge rows
      if (lowCell)  lowCell.textContent  = "";
      if (highCell) highCell.textContent = "";
      if (avgCell)  avgCell.textContent  = "";

      // QC13 row: show "GO" and "NO GO" labels in Low/High cells (matches QC13 style)
      if (qLow && qHi && qAcc) {
        const anyEntered = goCount > 0 || noGoCount > 0;
        if (!anyEntered) {
          qLow.textContent = ""; qHi.textContent = "";
          qAcc.innerHTML = ""; qAcc.title = ""; qAcc.className = "qc13-accept";
        } else {
          qLow.textContent = "GO";
          qHi.textContent  = "NO GO";
          if (failedUnits.length === 0) {
            qAcc.innerHTML = "<span class='accept-pass'>✓</span>";
            qAcc.title     = `All ${goCount} unit(s) passed the GO / NO GO gauge`;
            qAcc.className = "qc13-accept accept-cell-pass";
          } else {
            qAcc.innerHTML = "<span class='accept-fail'>✗</span>";
            qAcc.title     = "NO GO on N° " + failedUnits.join(", N° ");
            qAcc.className = "qc13-accept accept-cell-fail";
          }
        }
      }
      return;
    }

    // ── Linear/numeric row ──
    // Track both numeric values (for min/max/avg math) AND the original typed
    // strings (so we can preserve exact precision like "5.000" without trimming).
    const values = [];       // { unit, val: number, str: original-typed-string }
    const failedUnits = [];
    inputs.forEach(inp => {
      const raw = inp.value.trim();
      const v = parseFloat(raw);
      const cell = inp.closest("td");
      cell.classList.remove("pass", "fail");
      if (isFinite(v)) {
        values.push({ unit: inp.dataset.row, val: v, str: raw });
        const result = checkPassFail(raw, row);
        if (result) {
          cell.classList.add(result);
          if (result === "fail") failedUnits.push(inp.dataset.row);
        }
      }
    });

    // Find the highest decimal-place count across all typed values in this column.
    // Average is formatted to that precision so it doesn't appear lower-precision
    // than the user's measurements.
    const maxDec = values.reduce((m, v) => Math.max(m, decimalsOf(v.str)), 0);

    // Helper: of all typed values, return the original string for the lowest/highest.
    // This preserves exact user-typed precision (e.g. "5.000" stays "5.000").
    function strOfExtreme(extremeVal) {
      const found = values.find(v => v.val === extremeVal);
      return found ? found.str : "";
    }

    // Matrix bottom: Low / High / Average
    if (values.length === 0) {
      if (lowCell)  lowCell.textContent  = "";
      if (highCell) highCell.textContent = "";
      if (avgCell)  avgCell.textContent  = "";
    } else {
      const nums = values.map(v => v.val);
      const lowN  = Math.min(...nums);
      const highN = Math.max(...nums);
      const avgN  = nums.reduce((a, b) => a + b, 0) / nums.length;
      if (lowCell)  lowCell.textContent  = strOfExtreme(lowN);
      if (highCell) highCell.textContent = strOfExtreme(highN);
      if (avgCell)  avgCell.textContent  = fixDecimals(avgN, maxDec);
    }

    // QC13 row
    if (qLow && qHi && qAcc) {
      if (values.length === 0) {
        qLow.textContent = ""; qHi.textContent = "";
        qAcc.innerHTML = ""; qAcc.title = ""; qAcc.className = "qc13-accept";
      } else {
        const nums = values.map(v => v.val);
        qLow.textContent = strOfExtreme(Math.min(...nums));
        qHi.textContent  = strOfExtreme(Math.max(...nums));
        // Only show ✓/✗ if we could actually determine pass/fail for all entered values.
        // If checkPassFail returned "" for everything (unparseable tolerance), don't claim a result.
        const couldEvaluate = checkPassFail(values[0].str, row) !== "";
        if (!couldEvaluate) {
          qAcc.innerHTML = "<span style='color:#888;font-size:11pt;'>?</span>";
          qAcc.title     = "Auto pass/fail couldn't determine tolerance — verify manually";
          qAcc.className = "qc13-accept";
        } else if (failedUnits.length === 0) {
          qAcc.innerHTML = "<span class='accept-pass'>✓</span>";
          qAcc.title     = "All measured values within tolerance";
          qAcc.className = "qc13-accept accept-cell-pass";
        } else {
          qAcc.innerHTML = "<span class='accept-fail'>✗</span>";
          qAcc.title     = "Failed on N° " + failedUnits.join(", N° ");
          qAcc.className = "qc13-accept accept-cell-fail";
        }
      }
    }
  }

  // ── Wire up the inputs ──
  document.querySelectorAll(".meas-input").forEach(inp => {
    const handler = () => {
      const colIdx = parseInt(inp.dataset.col, 10);
      recalcColumn(colIdx);
      scheduleSave();
    };
    inp.addEventListener("input", handler);
    inp.addEventListener("change", handler);
  });

  // Initial paint: recalc every column once for any restored values
  rows.forEach((_, colIdx) => recalcColumn(colIdx));

  // Clear button
  document.getElementById("clear-measurements").addEventListener("click", () => {
    if (!confirm("Clear all measured values?\n\nThis will erase every value you've typed in. Proceed?")) return;
    document.querySelectorAll(".meas-input").forEach(inp => { inp.value = ""; });
    rows.forEach((_, colIdx) => recalcColumn(colIdx));
    saveMeasurements();
  });

  // ──────────── Append QC13 as the LAST page ────────────
  wrap.appendChild(qc13);

  // ──────────── CSV exports ────────────
  function download(filename, content) {
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href     = url;
    a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
  function csvEsc(s) {
    s = s == null ? "" : String(s);
    if (/[",\n]/.test(s)) return '"' + s.replaceAll('"', '""') + '"';
    return s;
  }
  document.getElementById("csv-qc13").addEventListener("click", () => {
    const lines = [];
    lines.push(["Balloon","Zone","Required Dimension","GD&T","Is Datum","Datum Refs","Upper Tol","Lower Tol","Results Low","Results High","Accept/Reject","Gauge","Flag"].map(csvEsc).join(","));
    rows.forEach((r, colIdx) => {
      const qLow = document.querySelector(`.qc13-low[data-col="${colIdx}"]`);
      const qHi  = document.querySelector(`.qc13-high[data-col="${colIdx}"]`);
      const qAcc = document.querySelector(`.qc13-accept[data-col="${colIdx}"]`);
      const acc  = qAcc ? (qAcc.classList.contains("accept-cell-pass") ? "ACCEPT" :
                           qAcc.classList.contains("accept-cell-fail") ? "REJECT" : "") : "";
      lines.push([
        r.balloon, r.zone, r.dimension, r.gdt, r.isDatum || "", r.datum,
        r.upperTol, r.lowerTol,
        qLow ? qLow.textContent : "",
        qHi  ? qHi.textContent  : "",
        acc, r.gauge, r.flag
      ].map(csvEsc).join(","));
    });
    const part = (header.partNum || "report").replace(/[^A-Za-z0-9_-]/g, "_");
    download(`QC13_${part}.csv`, lines.join("\n"));
  });
  document.getElementById("csv-matrix").addEventListener("click", () => {
    const lines = [];
    const hdr = ["Balloon ID"].concat(rows.map(r => r.balloon));
    lines.push(hdr.map(csvEsc).join(","));
    const addSumRow = (label, fn) => lines.push([label].concat(rows.map(fn)).map(csvEsc).join(","));
    addSumRow("Dim to Verify", r => r.dimension);
    addSumRow("Upper Tol",     r => r.upperTol);
    addSumRow("Lower Tol",     r => r.lowerTol);
    addSumRow("Zone",          r => r.zone);
    addSumRow("Gauge",         r => r.gauge);
    addSumRow("Flag",          r => r.flag);
    for (let i = 1; i <= sampleSize; i++) {
      const rowVals = rows.map((r, colIdx) => {
        const inp = document.querySelector(`.meas-input[data-row="${i}"][data-col="${colIdx}"]`);
        return inp ? inp.value : "";
      });
      lines.push([`N° ${i}`].concat(rowVals).map(csvEsc).join(","));
    }
    const part = (header.partNum || "matrix").replace(/[^A-Za-z0-9_-]/g, "_");
    download(`DimMatrix_${part}.csv`, lines.join("\n"));
  });
  document.getElementById("print-btn").addEventListener("click", () => window.print());
})();
