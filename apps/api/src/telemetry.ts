/* eslint-disable @typescript-eslint/no-require-imports -- optional OpenTelemetry packages are loaded lazily on purpose */
import type { Env } from '@audit/config';

/** OpenTelemetry tracing is activated only when OTEL_EXPORTER_OTLP_ENDPOINT is set (OTLP/HTTP). */
export function startTelemetry(env: Env) {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) return;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NodeSDK } = require('@opentelemetry/sdk-node');
  const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
  const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http');
  const { ExpressInstrumentation } = require('@opentelemetry/instrumentation-express');
  const { PgInstrumentation } = require('@opentelemetry/instrumentation-pg');
  const sdk = new NodeSDK({
    serviceName: 'audit-api',
    traceExporter: new OTLPTraceExporter({
      url: `${env.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/$/, '')}/v1/traces`,
    }),
    instrumentations: [new HttpInstrumentation(), new ExpressInstrumentation(), new PgInstrumentation()],
  });
  sdk.start();
  process.on('SIGTERM', () => void sdk.shutdown());
}
