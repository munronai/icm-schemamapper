import type { HtmlReportInput, SchemaIR } from '@icm-mapper/core';
import { collectSchemaFields } from './schemaMapDsl.js';
import { renderSchemaMapSvg } from './svgRenderer.js';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolvePath(schema: SchemaIR, nodeId: string): string {
  const node = schema.nodes[nodeId];
  return node?.jsonPath || node?.jsonPointer || node?.name || nodeId;
}

function escapeInlineScriptText(text: string): string {
  return text.replace(/<\/script/gi, '<\\/script');
}

/**
 * Render a completely self-contained HTML5 mapping report.
 * Contains zero external <script>, <link>, CDN, or Google Fonts URLs.
 */
export function renderFinalHtmlReport(input: HtmlReportInput): string {
  const { runId, source, target, mapping, validationReport, overlay, diagrams } = input;
  const generatedAt = input.generatedAt ?? new Date().toISOString();

  const activeMappings = mapping.mappings.filter((m) => m.status !== 'rejected');
  const targetNodes = collectSchemaFields(target);
  const totalTargetFields = Math.max(targetNodes.length, activeMappings.length + mapping.unmappedTarget.length);
  const mappedTargetIds = new Set(activeMappings.flatMap((m) => m.targetNodeIds));
  const coveragePct =
    totalTargetFields > 0
      ? Math.min(100, Math.round((mappedTargetIds.size / totalTargetFields) * 100))
      : 0;

  const unmappedRequiredTargets = mapping.unmappedTarget.filter((u) => u.required);
  const highCount = activeMappings.filter((m) => m.confidence === 'high').length;
  const mediumCount = activeMappings.filter((m) => m.confidence === 'medium').length;
  const lowCount = activeMappings.filter((m) => m.confidence === 'low').length;

  const svgMarkup = diagrams.svg && diagrams.svg.trim().startsWith('<svg')
    ? diagrams.svg
    : renderSchemaMapSvg(diagrams.schemaMapDsl);

  const overlayYaml = overlay?.yaml ?? '# No OpenAPI Overlay YAML generated for this run.';
  const allWarnings = [
    ...diagrams.warnings.map((w) => `Diagram: ${w}`),
    ...(overlay?.warnings ?? []).map((w) => `Overlay [${w.code}]: ${w.message}`),
  ];

  const rowsHtml = mapping.mappings
    .map((m) => {
      const srcLabel =
        m.cardinality === 'const' || m.sourceNodeIds.length === 0
          ? `const(${JSON.stringify(m.transform.defaultValue ?? null)})`
          : m.sourceNodeIds.map((id) => resolvePath(source, id)).join(', ');
      const tgtLabel = m.targetNodeIds.map((id) => resolvePath(target, id)).join(', ');
      const xfmDetail = m.transform.expression
        ? `${m.transform.kind}: ${m.transform.expression}`
        : m.transform.enumMap
          ? `${m.transform.kind}: ${JSON.stringify(m.transform.enumMap)}`
          : m.transform.defaultValue !== undefined
            ? `${m.transform.kind}: ${JSON.stringify(m.transform.defaultValue)}`
            : m.transform.kind;
      const rationale = m.rationale ?? '';
      const searchBlob = `${srcLabel} ${tgtLabel} ${xfmDetail} ${rationale} ${m.confidence} ${m.origin} ${m.status}`.toLowerCase();

      return (
        `<tr data-search="${escapeHtml(searchBlob)}" data-confidence="${escapeHtml(m.confidence)}" data-origin="${escapeHtml(m.origin)}">` +
          `<td><code>${escapeHtml(srcLabel)}</code></td>` +
          `<td><code>${escapeHtml(tgtLabel)}</code></td>` +
          `<td><span class="pill pill-neutral">${escapeHtml(m.cardinality)}</span></td>` +
          `<td><code>${escapeHtml(xfmDetail)}</code></td>` +
          `<td><span class="pill pill-${escapeHtml(m.confidence)}">${escapeHtml(m.confidence)}</span></td>` +
          `<td><span class="pill pill-origin-${escapeHtml(m.origin)}">${escapeHtml(m.origin)}</span></td>` +
          `<td><span class="pill pill-neutral">${escapeHtml(m.status)}</span></td>` +
          `<td class="rationale-cell">${escapeHtml(rationale || '—')}</td>` +
        `</tr>`
      );
    })
    .join('\n');

  const unmappedRequiredBanner =
    unmappedRequiredTargets.length > 0
      ? `<div class="alert-banner" role="alert">` +
          `<strong>Warning: ${unmappedRequiredTargets.length} Unmapped Required Target Field(s)</strong>` +
          `<ul>` +
          unmappedRequiredTargets
            .map(
              (u) =>
                `<li><code>${escapeHtml(resolvePath(target, u.nodeId))}</code>${u.reason ? ` — ${escapeHtml(u.reason)}` : ''}</li>`,
            )
            .join('') +
          `</ul>` +
        `</div>`
      : '';

  const warningsSection =
    allWarnings.length > 0
      ? `<div class="card warning-card"><h3>Export Warnings (${allWarnings.length})</h3><ul>${allWarnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></div>`
      : '';

  const validationBadge = validationReport
    ? `<span class="pill ${validationReport.valid ? 'pill-high' : 'pill-low'}">Validation: ${validationReport.valid ? 'PASS' : 'ISSUES'} (${validationReport.errors.length} err / ${validationReport.warnings.length} warn)</span>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Schema Mapping Report — ${escapeHtml(runId)}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b1120;
      --surface: #111827;
      --surface-2: #1e293b;
      --border: #334155;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --green: #10b981;
      --amber: #f59e0b;
      --red: #ef4444;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      line-height: 1.5;
    }
    .container { max-width: 1280px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
    header {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px 24px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
    }
    h1 { margin: 0; font-size: 20px; font-weight: 700; }
    .subtitle { color: var(--muted); font-size: 13px; margin-top: 4px; }
    .header-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 14px;
    }
    .kpi-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px;
    }
    .kpi-label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi-value { font-size: 26px; font-weight: 700; margin-top: 6px; }
    .kpi-sub { font-size: 12px; color: var(--muted); margin-top: 4px; }
    .alert-banner {
      background: #450a0a;
      border: 1px solid #ef4444;
      color: #fecaca;
      border-radius: 10px;
      padding: 14px 18px;
    }
    .alert-banner ul { margin: 8px 0 0 18px; padding: 0; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px;
    }
    .warning-card { border-color: var(--amber); background: #2d1b06; }
    .card-header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 14px;
    }
    .card-title { margin: 0; font-size: 16px; font-weight: 600; }
    .tabs { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn {
      background: var(--surface-2);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 13px;
      cursor: pointer;
      font-family: var(--sans);
    }
    .btn:hover { border-color: var(--accent); }
    .btn.active { background: #0c4a6e; border-color: var(--accent); color: #e0f2fe; font-weight: 600; }
    .svg-wrap { overflow-x: auto; border-radius: 8px; background: #0f172a; padding: 8px; border: 1px solid var(--border); }
    .svg-wrap svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }
    pre.code-box {
      margin: 0;
      padding: 14px;
      background: #0f172a;
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow-x: auto;
      font-family: var(--mono);
      font-size: 12.5px;
      line-height: 1.55;
      color: #e2e8f0;
      max-height: 460px;
    }
    .hidden { display: none !important; }
    .filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    input[type="search"], select {
      background: #0f172a;
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 10px;
      font-size: 13px;
      font-family: var(--sans);
    }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em; background: #0f172a; }
    code { font-family: var(--mono); font-size: 12px; color: #bae6fd; }
    .rationale-cell { color: var(--muted); max-width: 300px; }
    .pill {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      border: 1px solid transparent;
      white-space: nowrap;
    }
    .pill-high { background: #064e3b; color: #a7f3d0; border-color: #10b981; }
    .pill-medium { background: #78350f; color: #fde68a; border-color: #f59e0b; }
    .pill-low { background: #7f1d1d; color: #fecaca; border-color: #ef4444; }
    .pill-origin-llm { background: #1e1b4b; color: #c7d2fe; border-color: #6366f1; }
    .pill-origin-manual { background: #0c4a6e; color: #bae6fd; border-color: #38bdf8; }
    .pill-neutral { background: var(--surface-2); color: var(--muted); border-color: var(--border); }
    .copy-toast { font-size: 12px; color: var(--green); margin-left: 6px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Schema Mapping Report: ${escapeHtml(source.title)} &rarr; ${escapeHtml(target.title)}</h1>
        <div class="subtitle">Run <code>${escapeHtml(runId)}</code> &bull; Revision ${mapping.revision} &bull; Generated ${escapeHtml(generatedAt)}</div>
      </div>
      <div class="header-meta">
        ${validationBadge}
        <span class="pill pill-neutral">Contract v${escapeHtml(mapping.version)}</span>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Active Mappings</div>
        <div class="kpi-value">${activeMappings.length}</div>
        <div class="kpi-sub">${coveragePct}% target field coverage (${mappedTargetIds.size}/${totalTargetFields})</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Unmapped Required</div>
        <div class="kpi-value" style="color: ${unmappedRequiredTargets.length > 0 ? 'var(--red)' : 'var(--green)'}">${unmappedRequiredTargets.length}</div>
        <div class="kpi-sub">${mapping.unmappedTarget.length} total unmapped target, ${mapping.unmappedSource.length} source</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Revision Count</div>
        <div class="kpi-value">${mapping.revision}</div>
        <div class="kpi-sub">Run ID: ${escapeHtml(runId)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Confidence Breakdown</div>
        <div class="kpi-value">${highCount} / ${mediumCount} / ${lowCount}</div>
        <div class="kpi-sub">High / Medium / Low</div>
      </div>
    </section>

    ${unmappedRequiredBanner}
    ${warningsSection}

    <section class="card">
      <div class="card-header">
        <h2 class="card-title">Schema Mapping Diagram</h2>
        <div class="tabs">
          <button type="button" class="btn active" data-tab="svg">Visual SVG</button>
          <button type="button" class="btn" data-tab="schemamap">schemaMap DSL</button>
          <button type="button" class="btn" data-tab="blockbeta">block-beta DSL</button>
          <button type="button" class="btn" id="copy-dsl-btn">Copy Active DSL</button>
          <span id="dsl-copy-status" class="copy-toast"></span>
        </div>
      </div>
      <div id="panel-svg" class="svg-wrap">${svgMarkup}</div>
      <pre id="panel-schemamap" class="code-box hidden">${escapeHtml(diagrams.schemaMapDsl)}</pre>
      <pre id="panel-blockbeta" class="code-box hidden">${escapeHtml(diagrams.blockBetaDsl)}</pre>
    </section>

    <section class="card">
      <div class="card-header">
        <h2 class="card-title">Mapping Specification (${mapping.mappings.length})</h2>
        <div class="filters">
          <input type="search" id="mapping-search" placeholder="Filter by path, transform, rationale..." />
          <select id="confidence-filter" aria-label="Confidence filter">
            <option value="all">All Confidence</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <select id="origin-filter" aria-label="Origin filter">
            <option value="all">All Origins</option>
            <option value="llm">LLM</option>
            <option value="manual">Manual</option>
          </select>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Source</th>
              <th>Target</th>
              <th>Cardinality</th>
              <th>Transform</th>
              <th>Confidence</th>
              <th>Origin</th>
              <th>Status</th>
              <th>Rationale</th>
            </tr>
          </thead>
          <tbody id="mapping-tbody">
            ${rowsHtml || '<tr><td colspan="8" style="color:var(--muted);text-align:center;">No mappings defined.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h2 class="card-title">OpenAPI Overlay YAML</h2>
        <div class="tabs">
          <button type="button" class="btn" id="copy-overlay-btn">Copy YAML</button>
          <button type="button" class="btn" id="download-overlay-btn">Download overlay.yaml</button>
          <span id="overlay-copy-status" class="copy-toast"></span>
        </div>
      </div>
      <pre id="overlay-yaml-box" class="code-box">${escapeHtml(overlayYaml)}</pre>
    </section>
  </div>

  <script>
    (function () {
      var activeTab = 'svg';
      var schemaMapDsl = ${escapeInlineScriptText(JSON.stringify(diagrams.schemaMapDsl))};
      var blockBetaDsl = ${escapeInlineScriptText(JSON.stringify(diagrams.blockBetaDsl))};
      var overlayYaml = ${escapeInlineScriptText(JSON.stringify(overlayYaml))};

      var tabBtns = document.querySelectorAll('[data-tab]');
      var panels = {
        svg: document.getElementById('panel-svg'),
        schemamap: document.getElementById('panel-schemamap'),
        blockbeta: document.getElementById('panel-blockbeta')
      };

      tabBtns.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var next = btn.getAttribute('data-tab');
          if (!next) return;
          activeTab = next;
          tabBtns.forEach(function (b) { b.classList.toggle('active', b === btn); });
          Object.keys(panels).forEach(function (key) {
            if (panels[key]) panels[key].classList.toggle('hidden', key !== next);
          });
        });
      });

      function copyText(text, statusEl) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            if (statusEl) { statusEl.textContent = 'Copied!'; setTimeout(function () { statusEl.textContent = ''; }, 1800); }
          });
        } else {
          var ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
          if (statusEl) { statusEl.textContent = 'Copied!'; setTimeout(function () { statusEl.textContent = ''; }, 1800); }
        }
      }

      var copyDslBtn = document.getElementById('copy-dsl-btn');
      if (copyDslBtn) {
        copyDslBtn.addEventListener('click', function () {
          var payload = activeTab === 'blockbeta' ? blockBetaDsl : schemaMapDsl;
          copyText(payload, document.getElementById('dsl-copy-status'));
        });
      }

      var copyOverlayBtn = document.getElementById('copy-overlay-btn');
      if (copyOverlayBtn) {
        copyOverlayBtn.addEventListener('click', function () {
          copyText(overlayYaml, document.getElementById('overlay-copy-status'));
        });
      }

      var downloadOverlayBtn = document.getElementById('download-overlay-btn');
      if (downloadOverlayBtn) {
        downloadOverlayBtn.addEventListener('click', function () {
          var blob = new Blob([overlayYaml], { type: 'text/yaml;charset=utf-8' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = 'overlay.yaml';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        });
      }

      var searchInput = document.getElementById('mapping-search');
      var confFilter = document.getElementById('confidence-filter');
      var originFilter = document.getElementById('origin-filter');
      var rows = document.querySelectorAll('#mapping-tbody tr[data-search]');

      function applyFilters() {
        var q = (searchInput && searchInput.value ? searchInput.value : '').toLowerCase().trim();
        var conf = confFilter ? confFilter.value : 'all';
        var orig = originFilter ? originFilter.value : 'all';
        rows.forEach(function (row) {
          var text = row.getAttribute('data-search') || '';
          var rConf = row.getAttribute('data-confidence') || '';
          var rOrig = row.getAttribute('data-origin') || '';
          var show = (!q || text.indexOf(q) !== -1) && (conf === 'all' || rConf === conf) && (orig === 'all' || rOrig === orig);
          row.classList.toggle('hidden', !show);
        });
      }

      if (searchInput) searchInput.addEventListener('input', applyFilters);
      if (confFilter) confFilter.addEventListener('change', applyFilters);
      if (originFilter) originFilter.addEventListener('change', applyFilters);
    })();
  </script>
</body>
</html>`;
}
