/**
 * The session cookie settings. The session is only ever read on the server, so the browser's own scripts are not
 * allowed to see the cookie at all (httpOnly): script injected into a page could then not steal a login. It is sent
 * only over HTTPS in production (secure) and not on requests started by other sites (sameSite).
 */
export interface CookieSettings {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: boolean | "lax" | "strict" | "none";
  path?: string;
  maxAge?: number;
  expires?: Date;
  domain?: string;
  [key: string]: unknown;
}

export function hardenCookieOptions<T extends CookieSettings>(options: T | undefined, production = process.env.NODE_ENV === "production"): T & CookieSettings {
  return { ...(options ?? ({} as T)), httpOnly: true, secure: production, sameSite: "lax", path: "/" };
}
