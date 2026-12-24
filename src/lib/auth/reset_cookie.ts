import { RESET_TICKET_TTL_SECONDS } from './email_codes';

export const RESET_TICKET_COOKIE = 'reset_ticket';
export const RESET_TICKET_PATH = '/api/v1/auth/password-reset';

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) {
    return null;
  }
  for (const part of header.split(';')) {
    const item = part.trim();
    const separator = item.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    if (item.slice(0, separator) === name) {
      return decodeURIComponent(item.slice(separator + 1));
    }
  }
  return null;
}

export function readResetTicket(request: Request): string | null {
  return readCookie(request, RESET_TICKET_COOKIE);
}

export function buildResetTicketCookie(ticket: string): string {
  return `${RESET_TICKET_COOKIE}=${encodeURIComponent(ticket)}; Path=${RESET_TICKET_PATH}; Max-Age=${RESET_TICKET_TTL_SECONDS}; HttpOnly; Secure; SameSite=Strict`;
}

export function clearResetTicketCookie(): string {
  return `${RESET_TICKET_COOKIE}=; Path=${RESET_TICKET_PATH}; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

export function clearSessionCookie(): string {
  return 'session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax';
}
