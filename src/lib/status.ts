export function isAutheliaPortal(body: string) {
  return /SPDX-FileCopyrightText:[^\n]{0,40}Authelia/i.test(body);
}

// Forward-auth (Traefik, Nginx) answers an anonymous request with a redirect to the portal: https://auth.x/?rd=<original>.
export function isPortalRedirect(status: number, location: string | undefined) {
  if (status < 300 || status >= 400 || !location) return false;
  try {
    return new URL(location, "http://x").searchParams.has("rd");
  } catch {
    return false;
  }
}
