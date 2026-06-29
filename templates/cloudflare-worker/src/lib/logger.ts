// SPDX-License-Identifier: MIT
/**
 * Cloudflare Workers OTLP logger — sends logs to PostHog's Logs HTTP API.
 * Lifted from the Agentic30 url-shortener (MIT, same authors). Uses env bindings
 * (not process.env) and optional ctx.waitUntil() to deliver logs after response.
 */

type Severity = "info" | "warn" | "error";

const SEVERITY_NUMBER: Record<Severity, number> = {
  info: 9,
  warn: 13,
  error: 17,
};

const SERVICE_NAME = "almanac-edge";

function toOtlpValue(v: unknown): Record<string, unknown> {
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "number")
    return Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v };
  if (typeof v === "boolean") return { boolValue: v };
  return { stringValue: JSON.stringify(v) };
}

function toOtlpAttributes(
  obj?: Record<string, unknown>,
): Array<{ key: string; value: Record<string, unknown> }> {
  if (!obj) return [];
  return Object.entries(obj).map(([key, value]) => ({
    key,
    value: toOtlpValue(value),
  }));
}

interface LoggerEnv {
  POSTHOG_API_KEY?: string;
}

interface Logger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export function createLogger(env: LoggerEnv, ctx?: ExecutionContext): Logger {
  const apiKey = env.POSTHOG_API_KEY;

  function send(
    severity: Severity,
    message: string,
    meta?: Record<string, unknown>,
  ): void {
    if (!apiKey) return;

    const host = "https://us.i.posthog.com";

    const body = {
      resourceLogs: [
        {
          resource: {
            attributes: [
              { key: "service.name", value: { stringValue: SERVICE_NAME } },
            ],
          },
          scopeLogs: [
            {
              logRecords: [
                {
                  timeUnixNano: String(BigInt(Date.now()) * BigInt(1_000_000)),
                  severityNumber: SEVERITY_NUMBER[severity],
                  severityText: severity.toUpperCase(),
                  body: { stringValue: message },
                  attributes: toOtlpAttributes(meta),
                },
              ],
            },
          ],
        },
      ],
    };

    const promise = fetch(`${host}/i/v1/logs?token=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => {});

    if (ctx) {
      ctx.waitUntil(promise);
    }
  }

  return {
    info(message, meta) {
      send("info", message, meta);
    },
    warn(message, meta) {
      send("warn", message, meta);
    },
    error(message, meta) {
      send("error", message, meta);
    },
  };
}
