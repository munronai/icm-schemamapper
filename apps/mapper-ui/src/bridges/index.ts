import type { MapperBridge } from '@icm-mapper/core';
import { HttpBridge } from './HttpBridge.js';
import { McpAppBridge } from './McpAppBridge.js';
import { MockBridge } from './MockBridge.js';

export type TransportKind = 'mcp-app' | 'web' | 'mock';

export function detectTransportKind(): TransportKind {
  if (typeof window === 'undefined') {
    return 'mock';
  }
  const params = new URLSearchParams(window.location.search);
  const explicit = params.get('mode');
  if (explicit === 'mock' || explicit === 'mcp-app' || explicit === 'web') {
    return explicit;
  }
  if (window.parent && window.parent !== window) {
    return 'mcp-app';
  }
  return 'web';
}

export function createMapperBridge(kind: TransportKind = detectTransportKind()): MapperBridge {
  switch (kind) {
    case 'mcp-app':
      return new McpAppBridge();
    case 'web':
      return new HttpBridge();
    case 'mock':
    default:
      return new MockBridge();
  }
}

export { HttpBridge, McpAppBridge, MockBridge };
