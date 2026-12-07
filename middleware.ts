import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "./lib/supabase/middleware";

const PUBLIC_PATHS = [
  "/",
  "/login",
  "/ustaw-haslo",
  "/auth/callback",
  "/polityka-prywatnosci",
  "/regulamin",
];

function isServerAction(request: NextRequest) {
  return request.headers.has("next-action");
}

/** Dokładnie `text/plain`, bez charset — inaczej klient akcji pokazuje ogólny błąd. */
function actionFailure(message: string, status: number) {
  return new NextResponse(message, {
    status,
    headers: { "content-type": "text/plain" },
  });
}

function withSessionCookies(response: NextResponse, sessionResponse: NextResponse) {
  for (const cookie of sessionResponse.cookies.getAll()) {
    response.cookies.set(cookie);
  }
  return response;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.includes(".")
  ) {
    return NextResponse.next();
  }

  // Webhooki (Google Forms) — bez sesji, auth przez x-webhook-secret w route.
  if (pathname.startsWith("/api/webhooks/")) {
    return NextResponse.next();
  }

  const { supabase, user, supabaseResponse } = await updateSession(request);

  const isPublic = PUBLIC_PATHS.some(
    (path) => pathname === path || (path !== "/" && pathname.startsWith(`${path}/`)),
  );

  if (!user && !isPublic) {
    if (isServerAction(request)) {
      return withSessionCookies(
        actionFailure("Sesja wygasła. Odśwież stronę i zaloguj się ponownie.", 401),
        supabaseResponse,
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return withSessionCookies(NextResponse.redirect(url), supabaseResponse);
  }

  if (user && pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/panel";
    return withSessionCookies(NextResponse.redirect(url), supabaseResponse);
  }

  // Zalogowany ADMIN na /panel nie może wejść na panel korepetytora
  if (user && supabase && (pathname === "/panel" || pathname === "/")) {
    try {
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();

      if (profile?.role === "ADMIN" && pathname === "/panel") {
        const url = request.nextUrl.clone();
        url.pathname = "/admin";
        return withSessionCookies(NextResponse.redirect(url), supabaseResponse);
      }
    } catch {
      // ignore
    }
  }

  if (user && supabase && pathname.startsWith("/admin")) {
    try {
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();

      if (profile?.role !== "ADMIN") {
        if (isServerAction(request)) {
          return withSessionCookies(
            actionFailure("Brak uprawnień koordynatora.", 403),
            supabaseResponse,
          );
        }
        const url = request.nextUrl.clone();
        url.pathname = "/panel";
        return withSessionCookies(NextResponse.redirect(url), supabaseResponse);
      }
    } catch {
      // Supabase unreachable - allow request through; page may show its own error.
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
