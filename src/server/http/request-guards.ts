import { NextResponse } from "next/server";

/**
 * Enforce JSON Content-Type on state-changing requests.
 */
export function requireJsonContentType(request: Request): NextResponse | null {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return NextResponse.json(
      {
        ok: false,
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "Content-Type must be application/json",
      },
      { status: 415 },
    );
  }
  return null;
}

function isStrictCsrf(): boolean {
  // Production always strict. Tests can set TOOLBOX_CSRF_STRICT=1 without
  // mutating read-only NODE_ENV.
  return process.env.NODE_ENV === "production" || process.env.TOOLBOX_CSRF_STRICT === "1";
}

/**
 * Same-origin check for browser state-changing requests.
 *
 * Production: require a matching Origin (or Sec-Fetch-Site same-origin/none).
 * Development/test: still reject explicit cross-origin; allow missing Origin
 * for local tooling when Sec-Fetch-Site is absent or same-origin/none.
 */
export function requireSameOrigin(request: Request): NextResponse | null {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const secFetchSite = request.headers.get("sec-fetch-site");

  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        return NextResponse.json(
          {
            ok: false,
            code: "CSRF_ORIGIN_MISMATCH",
            message: "Cross-origin state-changing requests are not allowed",
          },
          { status: 403 },
        );
      }
      return null;
    } catch {
      return NextResponse.json(
        { ok: false, code: "CSRF_ORIGIN_MISMATCH", message: "Invalid Origin header" },
        { status: 403 },
      );
    }
  }

  if (secFetchSite === "same-origin" || secFetchSite === "none") {
    return null;
  }

  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return NextResponse.json(
      {
        ok: false,
        code: "CSRF_FETCH_SITE",
        message: "Cross-site state-changing requests are not allowed",
      },
      { status: 403 },
    );
  }

  // No Origin and no usable Sec-Fetch-Site.
  if (isStrictCsrf()) {
    return NextResponse.json(
      {
        ok: false,
        code: "CSRF_ORIGIN_REQUIRED",
        message: "Origin or same-origin fetch metadata is required",
      },
      { status: 403 },
    );
  }

  return null;
}

export function guardStateChangingRequest(request: Request): NextResponse | null {
  return requireSameOrigin(request) ?? requireJsonContentType(request);
}

export const MAX_MUTATION_BYTES = 8 * 1024;

/** Bound the actual byte stream even for chunked requests or a misleading length. */
export async function readMutation(
  request: Request,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  const guard = guardStateChangingRequest(request);
  if (guard) return { ok: false, response: guard };

  const tooLarge = () => ({
    ok: false as const,
    response: NextResponse.json(
      { ok: false, code: "PAYLOAD_TOO_LARGE", message: "Request body exceeds 8 KiB" },
      { status: 413 },
    ),
  });
  if (Number(request.headers.get("content-length")) > MAX_MUTATION_BYTES) return tooLarge();

  const reader = request.body?.getReader();
  try {
    let size = 0;
    let text = "";
    const decoder = new TextDecoder();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_MUTATION_BYTES) {
        void reader.cancel().catch(() => {});
        return tooLarge();
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    // Several actions (including DELETE) take no parameters.
    const body = size ? JSON.parse(text) : {};
    if (body && typeof body === "object" && !Array.isArray(body)) return { ok: true, body };
  } catch {
    // Malformed JSON or an interrupted request.
  } finally {
    reader?.releaseLock();
  }
  return {
    ok: false,
    response: NextResponse.json(
      { ok: false, code: "INVALID_JSON", message: "Request body must be a JSON object" },
      { status: 400 },
    ),
  };
}
