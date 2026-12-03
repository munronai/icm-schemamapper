import React, { useMemo, useState } from 'react';
import type { SchemaIR, SchemaNode } from '@icm-mapper/core';
import { getMatchingNodeIds } from '../state/mappingState.js';

export interface SchemaTreePaneProps {
  side: 'source' | 'target';
  schema: SchemaIR;
  selectedNodeIds: string[];
  mappedNodeIds: Set<string>;
  unmappedRequiredIds: Set<string>;
  onToggleSelect: (nodeId: string) => void;
  registerRowRef: (side: 'source' | 'target', nodeId: string, el: HTMLDivElement | null) => void;
  onScrollTree: () => void;
}

function getChildIds(node: SchemaNode): string[] {
  const ids = [...node.children];
  if (node.itemsNodeId) {
    ids.push(node.itemsNodeId);
  }
  return ids;
}

export const SchemaTreePane: React.FC<SchemaTreePaneProps> = ({
  side,
  schema,
  selectedNodeIds,
  mappedNodeIds,
  unmappedRequiredIds,
  onToggleSelect,
  registerRowRef,
  onScrollTree,
}) => {
  const [search, setSearch] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const matchingIds = useMemo(() => getMatchingNodeIds(schema, search), [schema, search]);
  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  const toggleExpand = (e: React.MouseEvent, nodeId: string): void => {
    e.stopPropagation();
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  };

  const renderNode = (nodeId: string, depth: number): React.ReactNode => {
    const node = schema.nodes[nodeId];
    if (!node) {
      return null;
    }
    if (matchingIds && !matchingIds.has(nodeId)) {
      return null;
    }

    const childIds = getChildIds(node);
    const hasChildren = childIds.length > 0;
    const isExpanded = matchingIds !== null || !collapsedIds.has(nodeId);
    const isSelected = selectedSet.has(nodeId);
    const isMapped = mappedNodeIds.has(nodeId);
    const isUnmappedRequired = unmappedRequiredIds.has(nodeId);

    const rowClasses = [
      'tree-row',
      isSelected ? 'tree-row-selected' : '',
      isUnmappedRequired ? 'tree-row-unmapped-req' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <React.Fragment key={nodeId}>
        <div
          ref={(el) => registerRowRef(side, nodeId, el)}
          className={rowClasses}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          title={`${node.jsonPath}${node.description ? ` — ${node.description}` : ''}`}
          onClick={() => onToggleSelect(nodeId)}
          data-node-id={nodeId}
          data-side={side}
        >
          <div className="tree-row-left">
            {hasChildren ? (
              <button
                type="button"
                className="expand-btn"
                aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
                onClick={(e) => toggleExpand(e, nodeId)}
              >
                {isExpanded ? '▾' : '▸'}
              </button>
            ) : (
              <span className="expand-btn" style={{ opacity: 0.35 }}>
                •
              </span>
            )}
            <span className="field-name">
              {node.name}
              {node.required && <span className="req-star">*</span>}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {isUnmappedRequired && (
              <span className="badge badge-low" style={{ padding: '0 5px', fontSize: 10 }}>
                UNMAPPED
              </span>
            )}
            {isMapped && !isUnmappedRequired && (
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: side === 'source' ? 'var(--accent)' : 'var(--accent-target)',
                  display: 'inline-block',
                }}
                title="Mapped"
              />
            )}
            <span className="type-pill">
              {node.format ? `${node.type}<${node.format}>` : node.type}
            </span>
          </div>
        </div>
        {hasChildren &&
          isExpanded &&
          childIds.map((childId) => renderNode(childId, depth + 1))}
      </React.Fragment>
    );
  };

  const topLevelIds =
    schema.rootChildren.length > 0
      ? schema.rootChildren
      : Object.values(schema.nodes)
          .filter((n) => n.id !== schema.rootNodeId && !n.parentId)
          .map((n) => n.id);

  return (
    <div className="tree-pane">
      <div className="tree-pane-header">
        <div className="tree-pane-title">
          <span>
            {side === 'source' ? 'Source' : 'Target'}: {schema.title}
          </span>
          <span className="badge">{schema.sourceKind}</span>
        </div>
        <input
          type="search"
          className="search-input"
          placeholder={`Filter ${side} fields...`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="tree-scroll" onScroll={onScrollTree}>
        {topLevelIds.map((id) => renderNode(id, 0))}
      </div>
    </div>
  );
};
