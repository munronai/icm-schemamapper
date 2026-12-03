export type { MapperBridge, MappingIR, ReviewActionPayload, SchemaIR } from '@icm-mapper/core';
export { App, type AppProps } from './App.js';
export {
  createMapperBridge,
  detectTransportKind,
  HttpBridge,
  McpAppBridge,
  MockBridge,
  type TransportKind,
} from './bridges/index.js';
export * from './state/mappingState.js';
