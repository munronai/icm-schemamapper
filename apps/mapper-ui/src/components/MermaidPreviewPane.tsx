import React, { useEffect, useState } from 'react';
import mermaid from 'mermaid';
import {
  renderSchemaMapSvg,
  schemaMapPlugin,
} from '@icm-mapper/mermaid-schemamap';

export interface MermaidPreviewPaneProps {
  schemaMapDsl: string;
  blockBetaDsl: string;
}

let mermaidInitialized = false;

async function ensureMermaidReady(): Promise<void> {
  if (mermaidInitialized) {
    return;
  }
  mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'loose' });
  await mermaid.registerExternalDiagrams([schemaMapPlugin]);
  mermaidInitialized = true;
}

export const MermaidPreviewPane: React.FC<MermaidPreviewPaneProps> = ({
  schemaMapDsl,
  blockBetaDsl,
}) => {
  const [mode, setMode] = useState<'schemaMap' | 'block-beta'>('schemaMap');
  const [renderedSvg, setRenderedSvg] = useState<string>(() => renderSchemaMapSvg(schemaMapDsl));
  const [renderError, setRenderError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const activeDsl = mode === 'schemaMap' ? schemaMapDsl : blockBetaDsl;

  useEffect(() => {
    let cancelled = false;

    const renderDiagram = async (): Promise<void> => {
      setRenderError(null);
      if (mode === 'schemaMap') {
        // Immediate deterministic SVG render, then verify through Mermaid plugin if DOM supports it
        setRenderedSvg(renderSchemaMapSvg(schemaMapDsl));
        try {
          await ensureMermaidReady();
          const res = await mermaid.render(`sm-preview-${Date.now()}`, schemaMapDsl);
          if (!cancelled && res.svg) {
            setRenderedSvg(res.svg);
          }
        } catch {
          // Keep deterministic pure SVG fallback if Mermaid DOM render is unavailable (e.g. JSDOM)
        }
        return;
      }

      try {
        await ensureMermaidReady();
        const res = await mermaid.render(`bb-preview-${Date.now()}`, blockBetaDsl);
        if (!cancelled) {
          setRenderedSvg(res.svg);
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : String(err));
          setRenderedSvg('');
        }
      }
    };

    void renderDiagram();
    return () => {
      cancelled = true;
    };
  }, [mode, schemaMapDsl, blockBetaDsl]);

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(activeDsl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="mermaid-panel">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div className="view-tabs">
          <button
            type="button"
            className={`btn ${mode === 'schemaMap' ? 'btn-tab-active' : ''}`}
            onClick={() => setMode('schemaMap')}
          >
            schemaMap Custom Diagram
          </button>
          <button
            type="button"
            className={`btn ${mode === 'block-beta' ? 'btn-tab-active' : ''}`}
            onClick={() => setMode('block-beta')}
          >
            block-beta Fallback
          </button>
        </div>
        <button type="button" className="btn" onClick={() => void handleCopy()}>
          {copied ? 'Copied DSL!' : 'Copy DSL'}
        </button>
      </div>

      {renderError && (
        <div className="unmapped-strip">
          Mermaid render note: {renderError} (showing DSL source below)
        </div>
      )}

      {renderedSvg && (
        <div
          className="mermaid-render-box"
          dangerouslySetInnerHTML={{ __html: renderedSvg }}
        />
      )}

      <div>
        <div style={{ fontSize: 11.5, color: 'var(--muted)', marginBottom: 4 }}>
          {mode === 'schemaMap' ? 'schemaMap DSL' : 'Mermaid v11 block-beta DSL'}
        </div>
        <pre className="dsl-pre">{activeDsl}</pre>
      </div>
    </div>
  );
};
