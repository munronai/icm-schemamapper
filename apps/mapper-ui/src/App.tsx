import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  FieldMapping,
  MapperBridge,
  MapperSessionMode,
  MappingConfidence,
  MappingIR,
  SchemaIR,
} from '@icm-mapper/core';
import { serializeBlockBetaDsl, serializeSchemaMapDsl } from '@icm-mapper/mermaid-schemamap';
import { createMapperBridge, MockBridge } from './bridges/index.js';
import { MappingInspector } from './components/MappingInspector.js';
import { MermaidPreviewPane } from './components/MermaidPreviewPane.js';
import { SchemaTreePane } from './components/SchemaTreePane.js';
import {
  addManualMapping,
  computeCoverageStats,
  computeManualDiffSummary,
  inferCardinality,
  removeOrRejectMappingEdge,
  updateMappingEdge,
} from './state/mappingState.js';

interface EdgeGeometry {
  edge: FieldMapping;
  segments: Array<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    isConstant?: boolean;
  }>;
  midX: number;
  midY: number;
}

const CONFIDENCE_STROKE: Record<MappingConfidence, string> = {
  high: '#10b981',
  medium: '#f59e0b',
  low: '#ef4444',
};

export interface AppProps {
  bridge?: MapperBridge;
}

export const App: React.FC<AppProps> = ({ bridge: injectedBridge }) => {
  const [activeBridge, setActiveBridge] = useState<MapperBridge>(
    () => injectedBridge ?? createMapperBridge(),
  );
  const [source, setSource] = useState<SchemaIR | null>(null);
  const [target, setTarget] = useState<SchemaIR | null>(null);
  const [initialMapping, setInitialMapping] = useState<MappingIR | null>(null);
  const [mapping, setMapping] = useState<MappingIR | null>(null);
  const [mode, setMode] = useState<MapperSessionMode>('web');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const [activeView, setActiveView] = useState<'mapper' | 'mermaid'>('mapper');
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [userPrompt, setUserPrompt] = useState('');

  const [previewDsls, setPreviewDsls] = useState<{ schemaMapDsl: string; blockBetaDsl: string } | null>(
    null,
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const sourceRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const targetRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [layoutTick, setLayoutTick] = useState(0);
  const [edgeGeometries, setEdgeGeometries] = useState<EdgeGeometry[]>([]);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    activeBridge
      .loadSession()
      .then((session) => {
        if (cancelled) return;
        setSource(session.source);
        setTarget(session.target);
        setInitialMapping(structuredClone(session.mapping));
        setMapping(session.mapping);
        setMode(session.mode);
        setSelectedEdgeId(session.mapping.mappings[0]?.id ?? null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeBridge]);

  const registerRowRef = useCallback(
    (side: 'source' | 'target', nodeId: string, el: HTMLDivElement | null) => {
      const map = side === 'source' ? sourceRowRefs.current : targetRowRefs.current;
      if (el) {
        map.set(nodeId, el);
      } else {
        map.delete(nodeId);
      }
    },
    [],
  );

  const bumpLayout = useCallback(() => {
    setLayoutTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      setLayoutTick((t) => t + 1);
    });
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, [activeView, loading]);

  useLayoutEffect(() => {
    if (!mapping || activeView !== 'mapper') {
      return;
    }
    const stageEl = stageRef.current;
    if (!stageEl) {
      return;
    }
    const stageRect = stageEl.getBoundingClientRect();
    setStageSize({ width: stageRect.width, height: stageRect.height });

    const activeEdges = mapping.mappings.filter((m) => m.status !== 'rejected');
    const nextGeometries: EdgeGeometry[] = [];

    activeEdges.forEach((edge) => {
      const targetCoords: Array<{ x: number; y: number }> = [];
      for (const tid of edge.targetNodeIds) {
        const el = targetRowRefs.current.get(tid);
        if (el) {
          const r = el.getBoundingClientRect();
          if (r.height > 0) {
            targetCoords.push({
              x: r.left - stageRect.left,
              y: r.top - stageRect.top + r.height / 2,
            });
          }
        }
      }
      if (targetCoords.length === 0) {
        return;
      }

      const segments: EdgeGeometry['segments'] = [];
      if (edge.cardinality === 'const' || edge.sourceNodeIds.length === 0) {
        const tgt = targetCoords[0];
        segments.push({
          x1: Math.max(0, tgt.x - 110),
          y1: tgt.y,
          x2: tgt.x,
          y2: tgt.y,
          isConstant: true,
        });
      } else {
        const sourceCoords: Array<{ x: number; y: number }> = [];
        for (const sid of edge.sourceNodeIds) {
          const el = sourceRowRefs.current.get(sid);
          if (el) {
            const r = el.getBoundingClientRect();
            if (r.height > 0) {
              sourceCoords.push({
                x: r.right - stageRect.left,
                y: r.top - stageRect.top + r.height / 2,
              });
            }
          }
        }
        if (sourceCoords.length === 0) {
          return;
        }
        for (const sc of sourceCoords) {
          for (const tc of targetCoords) {
            segments.push({ x1: sc.x, y1: sc.y, x2: tc.x, y2: tc.y });
          }
        }
      }

      if (segments.length > 0) {
        const midSeg = segments[Math.floor(segments.length / 2)];
        nextGeometries.push({
          edge,
          segments,
          midX: (midSeg.x1 + midSeg.x2) / 2,
          midY: (midSeg.y1 + midSeg.y2) / 2,
        });
      }
    });

    setEdgeGeometries(nextGeometries);
  }, [mapping, activeView, layoutTick]);

  // Refresh Mermaid preview DSLs whenever Mermaid tab is opened or mapping changes
  useEffect(() => {
    if (!source || !target || !mapping || activeView !== 'mermaid') {
      return;
    }
    let cancelled = false;
    setPreviewDsls({
      schemaMapDsl: serializeSchemaMapDsl(source, target, mapping),
      blockBetaDsl: serializeBlockBetaDsl(source, target, mapping),
    });

    activeBridge
      .previewDiagrams(mapping)
      .then((res) => {
        if (!cancelled) {
          setPreviewDsls(res);
        }
      })
      .catch(() => {
        // Keep local client-side serialization if server preview endpoint is unavailable
      });

    return () => {
      cancelled = true;
    };
  }, [activeBridge, source, target, mapping, activeView]);

  const stats = useMemo(() => {
    if (!source || !target || !mapping) return null;
    return computeCoverageStats(source, target, mapping);
  }, [source, target, mapping]);

  const manualDiffSummary = useMemo(() => {
    if (!source || !target || !initialMapping || !mapping) return [];
    return computeManualDiffSummary(source, target, initialMapping, mapping);
  }, [source, target, initialMapping, mapping]);

  const mappedSourceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of mapping?.mappings ?? []) {
      if (m.status !== 'rejected') {
        m.sourceNodeIds.forEach((id) => ids.add(id));
      }
    }
    return ids;
  }, [mapping]);

  const mappedTargetIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of mapping?.mappings ?? []) {
      if (m.status !== 'rejected') {
        m.targetNodeIds.forEach((id) => ids.add(id));
      }
    }
    return ids;
  }, [mapping]);

  const unmappedRequiredTargetIds = useMemo(() => {
    return new Set(
      (mapping?.unmappedTarget ?? []).filter((u) => u.required).map((u) => u.nodeId),
    );
  }, [mapping]);

  const toggleSourceSelect = (nodeId: string): void => {
    setSelectedSourceIds((prev) =>
      prev.includes(nodeId) ? prev.filter((id) => id !== nodeId) : [...prev, nodeId],
    );
    bumpLayout();
  };

  const toggleTargetSelect = (nodeId: string): void => {
    setSelectedTargetIds((prev) =>
      prev.includes(nodeId) ? prev.filter((id) => id !== nodeId) : [...prev, nodeId],
    );
    bumpLayout();
  };

  const handleConnectSelected = (): void => {
    if (!source || !target || !mapping || selectedTargetIds.length === 0) {
      return;
    }
    const { nextMapping, createdEdge } = addManualMapping(source, target, mapping, {
      sourceNodeIds: selectedSourceIds,
      targetNodeIds: selectedTargetIds,
    });
    setMapping(nextMapping);
    setSelectedEdgeId(createdEdge.id);
    setSelectedSourceIds([]);
    setSelectedTargetIds([]);
    setStatusNotice({
      kind: 'ok',
      text: `Created ${createdEdge.cardinality} mapping (${createdEdge.transform.kind}).`,
    });
    bumpLayout();
  };

  const handleUpdateEdge = (
    edgeId: string,
    patch: Partial<Pick<FieldMapping, 'transform' | 'confidence' | 'status' | 'rationale'>>,
  ): void => {
    if (!source || !target || !mapping) return;
    setMapping(updateMappingEdge(source, target, mapping, edgeId, patch));
    bumpLayout();
  };

  const handleRemoveOrReject = (edgeId: string, actionMode: 'reject' | 'delete'): void => {
    if (!source || !target || !mapping) return;
    setMapping(removeOrRejectMappingEdge(source, target, mapping, edgeId, actionMode));
    if (actionMode === 'delete' && selectedEdgeId === edgeId) {
      setSelectedEdgeId(null);
    }
    bumpLayout();
  };

  const handleSaveDraft = async (): Promise<void> => {
    if (!mapping) return;
    setBusyAction(true);
    setStatusNotice(null);
    try {
      const res = await activeBridge.saveDraft(mapping);
      setStatusNotice({ kind: 'ok', text: `Draft saved at ${res.savedAt}` });
    } catch (err) {
      setStatusNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(false);
    }
  };

  const handleRequestRevision = async (): Promise<void> => {
    if (!mapping) return;
    setBusyAction(true);
    setStatusNotice(null);
    try {
      const res = await activeBridge.submitRevision({
        action: 'request_revision',
        updatedMapping: mapping,
        userPrompt,
        manualDiffSummary,
      });
      setStatusNotice({
        kind: 'ok',
        text: `Revision request submitted (${res.revisionFile}).`,
      });
    } catch (err) {
      setStatusNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(false);
    }
  };

  const handleApproveMapping = async (): Promise<void> => {
    if (!mapping) return;
    setBusyAction(true);
    setStatusNotice(null);
    try {
      const res = await activeBridge.approveMapping({
        action: 'approve',
        approvedMapping: mapping,
      });
      setStatusNotice({
        kind: 'ok',
        text: `Mapping approved (${res.approvedFile}).`,
      });
    } catch (err) {
      setStatusNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(false);
    }
  };

  const focusUnmappedTarget = (nodeId: string): void => {
    setSelectedTargetIds([nodeId]);
    const el = targetRowRefs.current.get(nodeId);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  if (loading) {
    return (
      <div className="mapper-shell">
        <div className="mapper-header">Loading schema mapping session...</div>
      </div>
    );
  }

  if (loadError || !source || !target || !mapping || !stats) {
    return (
      <div className="mapper-shell">
        <div className="unmapped-strip" role="alert">
          <span>Failed to load mapping session: {loadError ?? 'Unknown error'}</span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setActiveBridge(new MockBridge())}
          >
            Load Sample Demo Session
          </button>
        </div>
      </div>
    );
  }

  const candidateCardinality =
    selectedTargetIds.length > 0
      ? inferCardinality(selectedSourceIds.length, selectedTargetIds.length)
      : null;

  return (
    <div className="mapper-shell">
      <header className="mapper-header">
        <div className="header-left">
          <span className="header-title">
            {source.title} &rarr; {target.title}
          </span>
          <span className="badge">Run: {mapping.runId}</span>
          <span className="badge">Rev #{mapping.revision}</span>
          <span className={`badge ${mode === 'mcp-app' ? 'badge-mcp' : 'badge-web'}`}>
            {mode === 'mcp-app' ? 'MCP App' : 'Web'}
          </span>
          <span className="badge badge-high">
            Coverage: {stats.mappedTargetCount}/{stats.totalTargetCount} ({stats.coveragePct}%)
          </span>
          <span className="badge">
            H:{stats.highCount} M:{stats.mediumCount} L:{stats.lowCount}
          </span>
        </div>

        <div className="view-tabs" role="tablist" aria-label="Workspace view">
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'mapper'}
            className={`btn ${activeView === 'mapper' ? 'btn-tab-active' : ''}`}
            onClick={() => setActiveView('mapper')}
          >
            Visual Mapper
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'mermaid'}
            className={`btn ${activeView === 'mermaid' ? 'btn-tab-active' : ''}`}
            onClick={() => setActiveView('mermaid')}
          >
            Mermaid Preview
          </button>
        </div>
      </header>

      {stats.unmappedRequiredTargets.length > 0 && (
        <div className="unmapped-strip" role="alert">
          <strong>
            {stats.unmappedRequiredTargets.length} Unmapped Required Target
            {stats.unmappedRequiredTargets.length === 1 ? '' : 's'}:
          </strong>
          {stats.unmappedRequiredTargets.map((u) => {
            const node = target.nodes[u.nodeId];
            return (
              <button
                key={u.nodeId}
                type="button"
                className="unmapped-chip"
                title={u.reason ?? u.jsonPointer}
                onClick={() => focusUnmappedTarget(u.nodeId)}
              >
                {node?.jsonPath ?? u.jsonPointer}*
              </button>
            );
          })}
        </div>
      )}

      {activeView === 'mapper' ? (
        <>
          <div className="connect-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--muted)' }}>
                Selected: <strong>{selectedSourceIds.length}</strong> source,{' '}
                <strong>{selectedTargetIds.length}</strong> target
              </span>
              {candidateCardinality && (
                <span className="badge badge-web">Mode: {candidateCardinality}</span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={selectedTargetIds.length === 0}
                onClick={handleConnectSelected}
              >
                {selectedSourceIds.length === 0 && selectedTargetIds.length > 0
                  ? 'Add Constant Mapping'
                  : `Connect Selected${candidateCardinality ? ` (${candidateCardinality})` : ''}`}
              </button>
              <button
                type="button"
                className="btn"
                disabled={selectedSourceIds.length === 0 && selectedTargetIds.length === 0}
                onClick={() => {
                  setSelectedSourceIds([]);
                  setSelectedTargetIds([]);
                }}
              >
                Clear Selection
              </button>
            </div>
          </div>

          <div className="workspace-grid">
            <div className="dual-stage" ref={stageRef}>
              <SchemaTreePane
                side="source"
                schema={source}
                selectedNodeIds={selectedSourceIds}
                mappedNodeIds={mappedSourceIds}
                unmappedRequiredIds={new Set()}
                onToggleSelect={toggleSourceSelect}
                registerRowRef={registerRowRef}
                onScrollTree={bumpLayout}
              />

              <div className="gutter-column" aria-hidden="true" />

              <SchemaTreePane
                side="target"
                schema={target}
                selectedNodeIds={selectedTargetIds}
                mappedNodeIds={mappedTargetIds}
                unmappedRequiredIds={unmappedRequiredTargetIds}
                onToggleSelect={toggleTargetSelect}
                registerRowRef={registerRowRef}
                onScrollTree={bumpLayout}
              />

              {stageSize.width > 0 && stageSize.height > 0 && (
                <svg
                  className="connector-svg"
                  viewBox={`0 0 ${stageSize.width} ${stageSize.height}`}
                >
                  {edgeGeometries.map(({ edge, segments, midX, midY }) => {
                    const color = CONFIDENCE_STROKE[edge.confidence];
                    const isSelected = edge.id === selectedEdgeId;
                    const isManual = edge.origin === 'manual';
                    const badgeLabel =
                      edge.transform.kind === 'constant'
                        ? `const(${JSON.stringify(edge.transform.defaultValue ?? '')})`
                        : edge.transform.kind;
                    const pillW = Math.max(58, badgeLabel.length * 6.5 + 14);

                    return (
                      <g
                        key={edge.id}
                        onClick={() => setSelectedEdgeId(edge.id)}
                      >
                        {segments.map((seg, idx) => {
                          const dx = Math.max(36, (seg.x2 - seg.x1) * 0.48);
                          const d = seg.isConstant
                            ? `M ${seg.x1} ${seg.y1} L ${seg.x2} ${seg.y2}`
                            : `M ${seg.x1} ${seg.y1} C ${seg.x1 + dx} ${seg.y1}, ${seg.x2 - dx} ${seg.y2}, ${seg.x2} ${seg.y2}`;
                          return (
                            <path
                              key={`${edge.id}-${idx}`}
                              d={d}
                              fill="none"
                              stroke={color}
                              strokeWidth={isSelected ? 3.5 : 2}
                              strokeDasharray={isManual ? '6 3' : undefined}
                              opacity={isSelected ? 1 : 0.78}
                            />
                          );
                        })}
                        <rect
                          x={midX - pillW / 2}
                          y={midY - 10}
                          width={pillW}
                          height={20}
                          rx={10}
                          fill={isSelected ? color : '#0f172a'}
                          stroke={color}
                          strokeWidth={isSelected ? 2 : 1.2}
                        />
                        <text
                          x={midX}
                          y={midY + 3.5}
                          textAnchor="middle"
                          fill={isSelected ? '#0f172a' : '#f1f5f9'}
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                          fontSize="10"
                          fontWeight="700"
                        >
                          {badgeLabel}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>

            <MappingInspector
              source={source}
              target={target}
              mapping={mapping}
              selectedEdgeId={selectedEdgeId}
              onSelectEdge={setSelectedEdgeId}
              onUpdateEdge={handleUpdateEdge}
              onRemoveOrRejectEdge={handleRemoveOrReject}
            />
          </div>
        </>
      ) : (
        <MermaidPreviewPane
          schemaMapDsl={previewDsls?.schemaMapDsl ?? serializeSchemaMapDsl(source, target, mapping)}
          blockBetaDsl={previewDsls?.blockBetaDsl ?? serializeBlockBetaDsl(source, target, mapping)}
        />
      )}

      <section className="prompt-bar" aria-label="Review and Revision Controls">
        {manualDiffSummary.length > 0 && (
          <div className="diff-summary">
            <strong>Manual Edit Diff Summary ({manualDiffSummary.length}):</strong>
            <ul>
              {manualDiffSummary.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="prompt-row">
          <textarea
            className="prompt-textarea"
            aria-label="Revision prompt"
            placeholder="Describe mapping refinements or fixes for the LLM (e.g., 'Map shippingAddress.countryCode to billing.countryIso2 and set tenantId as constant')..."
            value={userPrompt}
            onChange={(e) => setUserPrompt(e.target.value)}
          />
          <div className="prompt-actions">
            <button
              type="button"
              className="btn"
              disabled={busyAction}
              onClick={() => void handleSaveDraft()}
            >
              Save Draft
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busyAction}
              onClick={() => void handleRequestRevision()}
            >
              Save Edits &amp; Request LLM Revision
            </button>
            <button
              type="button"
              className="btn btn-success"
              disabled={busyAction}
              onClick={() => void handleApproveMapping()}
            >
              Approve Mapping
            </button>
          </div>
        </div>

        {statusNotice && (
          <div
            role="status"
            style={{
              color: statusNotice.kind === 'ok' ? '#6ee7b7' : '#fca5a5',
              fontSize: 12.5,
              fontWeight: 500,
            }}
          >
            {statusNotice.text}
          </div>
        )}
      </section>
    </div>
  );
};
