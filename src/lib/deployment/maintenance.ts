import { APP_NAME } from "@/lib/branding";
import { NextRequest, NextResponse } from 'next/server';

const probePaths = new Set(['/api/health/live', '/api/health/ready', '/api/version', '/version.json']);
const headers = {
  'Cache-Control': 'no-store, max-age=0',
  'Retry-After': '60',
  'X-Robots-Tag': 'noindex, nofollow',
};

/** Admission control only: the database barrier and provider/job pause are separate gates. */
export function maintenanceResponse(request: NextRequest, mode: string | undefined): NextResponse | null {
  if (!mode || mode === 'off') return null;
  const read = ['GET', 'HEAD'].includes(request.method);
  if (read && probePaths.has(request.nextUrl.pathname)) return null;
  const message = 'We’re moving to our new home. Budget changes are temporarily paused. Please try again shortly.';
  if (!read || request.nextUrl.pathname.startsWith('/api/') || request.headers.get('rsc') === '1') {
    return NextResponse.json({ error: message, code: 'APP_MAINTENANCE' }, { status: 503, headers });
  }
  // No cookies/auth exchange, scripts, external assets, redirects or automatic
  // reload. Old tabs may still contain unsaved edits; do not discard them.
  return new NextResponse(request.method === 'HEAD' ? null : `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Maintenance · ${APP_NAME}</title>
  <style>
    :root { color-scheme:light dark; --paper:#f9f9f3; --ink:#173e30; --copy:#495c54; --forest:#245b47; --hills:#a3c4ad }
    @media(prefers-color-scheme:dark) {
      :root { --paper:#151e1a; --ink:#eff5ee; --copy:#bbcbbf; --forest:#99daba; --hills:#497663 }
    }
    body { margin:0; display:grid; min-height:100svh; place-items:center; background:var(--paper); color:var(--ink); font:17px/1.6 system-ui,sans-serif; text-align:center }
    main { max-width:30rem; padding:2rem 6% }
    svg { display:block; margin:0 auto 20px; width:185px }
    strong { font-size:22px; letter-spacing:-.05em }
    p { color:var(--copy); text-wrap:pretty; margin:1.2em 0 }
    h1 { font-size:clamp(30px,7vw,52px); letter-spacing:-.06em; line-height:1.1; font-weight:640; margin:.45em 0 }
    em { color:var(--forest); font:italic 1.1em Georgia,serif; text-decoration:underline .055em #e9a43b; text-underline-offset:.1em }
    a { display:inline-block; padding:12px 32px; background:var(--forest); color:var(--paper); border-radius:10px; text-decoration:none; font-weight:600 }
    a:focus-visible { outline:3px solid var(--forest); outline-offset:4px }
    .note { font-size:14px; max-width:25em; margin:1.4em auto }
  </style>
</head>
<body>
  <main>
    <svg viewBox="0 0 200 150" aria-hidden="true">
      <circle cx="106" cy="60" r="46" fill="#e9a43b"/>
      <path fill="var(--hills)" d="M5 105 66 42l30 30 32-23 68 56z"/>
      <path fill="var(--paper)" d="m49 60 17-18 20 20-17-7-4 6-5-6z"/>
      <path fill="var(--forest)" d="M0 112Q80 60 170 111M54 111Q127 74 200 111M34 99V88H21l8-14h-5l8-13h-4l9-19 10 19h-4l8 13h-6l9 14H40v11M158 103V90h-13l10-17h-6l10-16h-5l10-22 11 22h-6l10 16h-6l9 17h-17v13"/>
      <path stroke="var(--hills)" stroke-width="4" stroke-linecap="round" d="M35 121h128m-97 9h72m-55 9h32"/>
    </svg>
    <strong>${APP_NAME}</strong>
    <h1>We’ll be <em>right back.</em></h1>
    <p>${message}</p>
    <a href="">Try again</a>
    <p class="note">If you have unsaved changes in another tab, keep that tab open until maintenance ends.</p>
  </main>
</body>
</html>`, {
    status: 503,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff' },
  });
}
