// SPDX-License-Identifier: MIT
/**
 * PostHog exception capture for Cloudflare Workers (personless `/i/v0/e/`).
 * Lifted from the Agentic30 url-shortener (MIT, same authors). Redacts secrets and
 * basenames file paths before sending.
 */
type Properties = Record<string, unknown>;

interface ExceptionMeta {
  serviceName?: string;
  handled?: boolean;
  distinctId?: string;
  properties?: Properties;
}

interface CaptureEnv {
  POSTHOG_API_KEY?: string;
}

const SUFFIX_ONLY_KEYS = new Set([
  "payment_key",
  "billing_key",
  "customer_key",
  "event_key",
]);

const EMAIL_ONLY_KEYS = new Set(["email", "auth_email"]);

const REDACTED_KEY_PATTERNS = [
  /token/i,
  /secret/i,
  /authorization/i,
  /password/i,
  /signature/i,
  /api[_-]?key/i,
];

function emailDomain(value: string): string | undefined {
  const [, domain] = value.split("@");
  return domain?.trim().toLowerCase() || undefined;
}

function identifierSuffix(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(-6) : undefined;
}

function isAbsoluteLocalPath(value: string): boolean {
  return value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value);
}

function basenameKey(key: string): string {
  if (key.endsWith("_root")) return `${key.slice(0, -5)}_basename`;
  if (key.endsWith("_path")) return `${key.slice(0, -5)}_basename`;
  return `${key}_basename`;
}

function sanitizeEntry(key: string, value: unknown): Properties {
  const normalizedKey = key.toLowerCase();

  if (value == null) return {};

  if (EMAIL_ONLY_KEYS.has(normalizedKey) && typeof value === "string") {
    const domain = emailDomain(value);
    return domain ? { [`${key}_domain`]: domain } : {};
  }

  if (SUFFIX_ONLY_KEYS.has(normalizedKey)) {
    const suffix = identifierSuffix(value);
    return suffix ? { [`${key}_suffix`]: suffix } : { [`has_${key}`]: false };
  }

  if (REDACTED_KEY_PATTERNS.some((pattern) => pattern.test(normalizedKey))) {
    return { [key]: "[redacted]" };
  }

  if (
    typeof value === "string" &&
    /(?:root|path)$/i.test(key) &&
    isAbsoluteLocalPath(value)
  ) {
    const basename =
      value.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? value;
    return { [basenameKey(key)]: basename };
  }

  if (Array.isArray(value)) {
    return {
      [key]: value.map((item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? sanitizeProperties(item as Properties)
          : item,
      ),
    };
  }

  if (value && typeof value === "object") {
    return { [key]: sanitizeProperties(value as Properties) };
  }

  return { [key]: value };
}

function sanitizeProperties(input: Properties = {}): Properties {
  return Object.entries(input).reduce<Properties>((acc, [key, value]) => {
    Object.assign(acc, sanitizeEntry(key, value));
    return acc;
  }, {});
}

function normalizeError(error: unknown): {
  type: string;
  value: string;
  stack?: string;
} {
  if (error instanceof Error) {
    return {
      type: error.name || "Error",
      value: error.message,
      stack: error.stack,
    };
  }

  if (typeof error === "string") {
    return { type: "Error", value: error };
  }

  try {
    return { type: "Error", value: JSON.stringify(error) };
  } catch {
    return { type: "Error", value: String(error) };
  }
}

function parseFrames(stack?: string) {
  if (!stack) return [];
  const frames: Array<Record<string, unknown>> = [];
  for (const rawLine of stack.split("\n").slice(1, 8)) {
    const line = rawLine.trim();
    const match =
      /at\s+(.*?)\s+\((.*?):(\d+):(\d+)\)$/.exec(line) ||
      /at\s+(.*?):(\d+):(\d+)$/.exec(line);

    if (!match) continue;

    if (match.length === 5) {
      const [, fn, filename, lineno, colno] = match;
      frames.push({
        platform: "custom",
        lang: "javascript",
        function: fn || "<anonymous>",
        filename,
        lineno: Number(lineno),
        colno: Number(colno),
      });
      continue;
    }

    const [, filename, lineno, colno] = match;
    frames.push({
      platform: "custom",
      lang: "javascript",
      function: "<anonymous>",
      filename,
      lineno: Number(lineno),
      colno: Number(colno),
    });
  }
  return frames;
}

export function captureWorkerException(
  env: CaptureEnv,
  ctx: ExecutionContext | undefined,
  error: unknown,
  meta: ExceptionMeta = {},
): void {
  if (!env.POSTHOG_API_KEY) return;

  const normalized = normalizeError(error);
  const serviceName = meta.serviceName ?? "almanac-edge";
  const sanitizedProperties = sanitizeProperties(meta.properties ?? {});
  const payload = {
    token: env.POSTHOG_API_KEY,
    event: "$exception",
    properties: {
      distinct_id: meta.distinctId ?? `${serviceName}:${normalized.type}`,
      $exception_list: [
        {
          type: normalized.type,
          value: normalized.value,
          mechanism: {
            handled: meta.handled ?? true,
            synthetic: false,
          },
          stacktrace: {
            type: "raw",
            frames: parseFrames(normalized.stack),
          },
        },
      ],
      $exception_level: "error",
      service_name: serviceName,
      ...sanitizedProperties,
    },
  };

  const promise = fetch("https://us.i.posthog.com/i/v0/e/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => {});

  if (ctx) {
    ctx.waitUntil(promise);
  }
}
