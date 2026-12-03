import React, { useState } from 'react';
import type {
  FieldMapping,
  MappingConfidence,
  MappingIR,
  MappingStatus,
  SchemaIR,
  TransformKind,
} from '@icm-mapper/core';

export interface MappingInspectorProps {
  source: SchemaIR;
  target: SchemaIR;
  mapping: MappingIR;
  selectedEdgeId: string | null;
  onSelectEdge: (edgeId: string) => void;
  onUpdateEdge: (
    edgeId: string,
    patch: Partial<Pick<FieldMapping, 'transform' | 'confidence' | 'status' | 'rationale'>>,
  ) => void;
  onRemoveOrRejectEdge: (edgeId: string, mode: 'reject' | 'delete') => void;
}

const TRANSFORM_KINDS: TransformKind[] = [
  'direct',
  'expression',
  'enum_map',
  'concat',
  'split',
  'constant',
  'type_cast',
];

function formatDefaultValueInput(val: unknown): string {
  if (val === undefined) {
    return '';
  }
  if (typeof val === 'string') {
    return val;
  }
  return JSON.stringify(val);
}

function parseDefaultValueInput(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return raw;
    }
  }
  return raw;
}

export const MappingInspector: React.FC<MappingInspectorProps> = ({
  source,
  target,
  mapping,
  selectedEdgeId,
  onSelectEdge,
  onUpdateEdge,
  onRemoveOrRejectEdge,
}) => {
  const selectedEdge = mapping.mappings.find((m) => m.id === selectedEdgeId) ?? null;
  const [enumMapError, setEnumMapError] = useState<string | null>(null);

  const summarizeEdge = (m: FieldMapping): string => {
    const src =
      m.sourceNodeIds.length === 0
        ? `const(${JSON.stringify(m.transform.defaultValue ?? '')})`
        : m.sourceNodeIds.map((id) => source.nodes[id]?.name ?? id).join(' + ');
    const tgt = m.targetNodeIds.map((id) => target.nodes[id]?.name ?? id).join(', ');
    return `${src} → ${tgt}`;
  };

  return (
    <aside className="inspector-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 13 }}>Mapping Inspector</strong>
        <span className="badge">{mapping.mappings.length} edges</span>
      </div>

      <div className="edge-list" aria-label="Mapping edges">
        {mapping.mappings.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`edge-list-item ${m.id === selectedEdgeId ? 'active' : ''}`}
            onClick={() => {
              setEnumMapError(null);
              onSelectEdge(m.id);
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {m.status === 'rejected' ? '[rejected] ' : ''}
              {summarizeEdge(m)}
            </span>
            <span className={`badge badge-${m.confidence}`} style={{ padding: '0 6px', fontSize: 10 }}>
              {m.transform.kind}
            </span>
          </button>
        ))}
      </div>

      {!selectedEdge ? (
        <div style={{ color: 'var(--muted)', fontSize: 12, padding: '8px 0' }}>
          Click a Bezier connector, constant pill, or edge in the list above to inspect and edit its transform.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          <div style={{ fontSize: 12, fontFamily: 'var(--mono)', color: 'var(--accent)' }}>
            {summarizeEdge(selectedEdge)}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className="badge">{selectedEdge.cardinality}</span>
            <span className="badge">{selectedEdge.origin}</span>
            <span className={`badge badge-${selectedEdge.confidence}`}>{selectedEdge.confidence}</span>
            <span className="badge">{selectedEdge.status}</span>
          </div>

          <div className="form-field">
            <label htmlFor="inspector-transform-kind">Transform Kind</label>
            <select
              id="inspector-transform-kind"
              value={selectedEdge.transform.kind}
              onChange={(e) =>
                onUpdateEdge(selectedEdge.id, {
                  transform: {
                    ...selectedEdge.transform,
                    kind: e.target.value as TransformKind,
                  },
                })
              }
            >
              {TRANSFORM_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="inspector-expression">Expression</label>
            <input
              id="inspector-expression"
              type="text"
              placeholder="e.g. lower($.customer.email)"
              value={selectedEdge.transform.expression ?? ''}
              onChange={(e) =>
                onUpdateEdge(selectedEdge.id, {
                  transform: {
                    ...selectedEdge.transform,
                    expression: e.target.value || undefined,
                  },
                })
              }
            />
          </div>

          <div className="form-field">
            <label htmlFor="inspector-default-val">Default / Constant Value</label>
            <input
              id="inspector-default-val"
              type="text"
              placeholder="e.g. USD"
              value={formatDefaultValueInput(selectedEdge.transform.defaultValue)}
              onChange={(e) =>
                onUpdateEdge(selectedEdge.id, {
                  transform: {
                    ...selectedEdge.transform,
                    defaultValue: parseDefaultValueInput(e.target.value),
                  },
                })
              }
            />
          </div>

          {selectedEdge.transform.kind === 'enum_map' && (
            <div className="form-field">
              <label htmlFor="inspector-enum-map">Enum Map (JSON)</label>
              <textarea
                id="inspector-enum-map"
                value={JSON.stringify(selectedEdge.transform.enumMap ?? {}, null, 2)}
                onChange={(e) => {
                  try {
                    const parsed = JSON.parse(e.target.value) as Record<string, string>;
                    setEnumMapError(null);
                    onUpdateEdge(selectedEdge.id, {
                      transform: {
                        ...selectedEdge.transform,
                        enumMap: parsed,
                      },
                    });
                  } catch {
                    setEnumMapError('Invalid JSON object for enumMap');
                  }
                }}
              />
              {enumMapError && <span style={{ color: '#f87171', fontSize: 11 }}>{enumMapError}</span>}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div className="form-field">
              <label htmlFor="inspector-confidence">Confidence</label>
              <select
                id="inspector-confidence"
                value={selectedEdge.confidence}
                onChange={(e) =>
                  onUpdateEdge(selectedEdge.id, {
                    confidence: e.target.value as MappingConfidence,
                  })
                }
              >
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="inspector-status">Status</label>
              <select
                id="inspector-status"
                value={selectedEdge.status}
                onChange={(e) =>
                  onUpdateEdge(selectedEdge.id, {
                    status: e.target.value as MappingStatus,
                  })
                }
              >
                <option value="proposed">proposed</option>
                <option value="accepted">accepted</option>
                <option value="modified">modified</option>
                <option value="rejected">rejected</option>
              </select>
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="inspector-rationale">Rationale</label>
            <textarea
              id="inspector-rationale"
              value={selectedEdge.rationale ?? ''}
              onChange={(e) =>
                onUpdateEdge(selectedEdge.id, {
                  rationale: e.target.value || undefined,
                })
              }
            />
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-success"
              onClick={() => onUpdateEdge(selectedEdge.id, { status: 'accepted' })}
            >
              Accept
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => onRemoveOrRejectEdge(selectedEdge.id, 'reject')}
            >
              Reject
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => onRemoveOrRejectEdge(selectedEdge.id, 'delete')}
            >
              Delete
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
