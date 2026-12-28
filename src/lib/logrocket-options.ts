/** An address without what comes after the "?", which can hold a search or an amount. */
const addressOnly = (url: string) => url.split(/[?#]/)[0];

/**
 * Recordings show where someone went, what they tapped and what failed. The words and
 * numbers on the screen, in fields and in requests stay out of them.
 */
export const recordingOptions = {
  dom: {
    inputSanitizer: true, textSanitizer: true, disablePageTitles: true,
    // Labels for screen readers repeat names and amounts that are hidden everywhere else.
    hiddenAttributes: ["aria-label", "aria-description", "aria-valuetext", "title", "alt", "data-value"],
  },
  browser: { urlSanitizer: addressOnly },
  // Some pages write what they loaded or searched for to the console. Errors are still needed for bug reports.
  console: { isEnabled: { log: false, info: false, debug: false, warn: false, error: true } },
  network: {
    requestSanitizer: <T extends { url: string }>(request: T) => ({ ...request, url: addressOnly(request.url), headers: {}, body: undefined, referrer: undefined }),
    responseSanitizer: <T extends object>(response: T) => ({ ...response, headers: {}, body: undefined }),
  },
};
