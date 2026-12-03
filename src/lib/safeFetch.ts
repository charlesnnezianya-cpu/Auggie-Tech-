export interface SafeFetchResult<T = any> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
  isJson: boolean;
  rawText: string;
}

/**
 * Safely fetches an API endpoint and parses JSON without throwing raw
 * SyntaxError ("Unexpected token ... is not valid JSON") when a server
 * or proxy returns plain text or HTML (such as Vercel's 500 text/plain error).
 */
export async function safeFetchJson<T = any>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<SafeFetchResult<T>> {
  let res: Response;
  try {
    res = await fetch(input, init);
  } catch (networkErr: any) {
    return {
      ok: false,
      status: 0,
      data: null,
      error:
        networkErr?.message && !/failed to fetch/i.test(networkErr.message)
          ? networkErr.message
          : 'Network error: unable to reach the payment server. Please check your connection and try again.',
      isJson: false,
      rawText: '',
    };
  }

  const rawText = await res.text().catch(() => '');
  const trimmed = rawText.trim();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  let parsed: any = null;
  let isJson = false;

  if (
    trimmed &&
    (contentType.includes('application/json') ||
      trimmed.startsWith('{') ||
      trimmed.startsWith('['))
  ) {
    try {
      parsed = JSON.parse(trimmed);
      isJson = true;
    } catch {
      isJson = false;
    }
  }

  if (!res.ok) {
    const jsonErr =
      parsed && typeof parsed === 'object'
        ? parsed.error || parsed.message
        : null;

    if (!isJson && trimmed) {
      console.error(
        `[API Error] Non-JSON HTTP ${res.status} from ${typeof input === 'string' ? input : 'request'}:`,
        trimmed.slice(0, 200)
      );
    }

    const fallbackMsg =
      res.status >= 500
        ? `Server error (${res.status}) while communicating with the checkout service. Please try again shortly.`
        : `Request failed (${res.status}). Please check your details and try again.`;

    return {
      ok: false,
      status: res.status,
      data: parsed,
      error: typeof jsonErr === 'string' && jsonErr.trim() ? jsonErr.trim() : fallbackMsg,
      isJson,
      rawText,
    };
  }

  if (!isJson) {
    if (trimmed) {
      console.error(
        `[API Error] Expected JSON but received non-JSON HTTP ${res.status}:`,
        trimmed.slice(0, 200)
      );
    }
    return {
      ok: false,
      status: res.status,
      data: null,
      error: 'The server returned an unexpected non-JSON response. Please try again shortly.',
      isJson: false,
      rawText,
    };
  }

  return {
    ok: true,
    status: res.status,
    data: parsed as T,
    error: null,
    isJson: true,
    rawText,
  };
}
