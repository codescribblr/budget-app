"use client";
import { useCallback, useEffect, useState } from "react";

class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function assistantRequest<T>(
  url: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch(url, { ...options, cache: "no-store" });
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null)
    throw new RequestError(
      body?.error || "The assistant could not be reached. Try again.",
      response.status,
    );
  return body;
}
export function useAssistantRead<T>(url: string | null, revision = "") {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    url: string;
    data?: T;
    error?: string;
  }>();
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    assistantRequest<T>(url, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ url, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setState((previous) => ({
            url,
            data:
              previous?.url === url &&
              ![401, 403, 404, 409].includes(error.status)
                ? previous.data
                : undefined,
            error: error.message,
          }));
      });
    return () => controller.abort();
  }, [url, attempt, revision]);
  return {
    data: state?.url === url ? state?.data : undefined,
    error: state?.url === url ? state?.error : undefined,
    refresh,
  };
}
