import { StringSession } from 'telegram/sessions';

export const WSS_DC_HOSTS: Record<number, string> = {
  1: 'pluto.web.telegram.org',
  2: 'venus.web.telegram.org',
  3: 'aurora.web.telegram.org',
  4: 'vesta.web.telegram.org',
  5: 'flora.web.telegram.org',
};

export function getWebSocketDcHost(dcId: number): string | undefined {
  return WSS_DC_HOSTS[dcId];
}

/**
 * Backend auth and TCP clients emit StringSessions pointing at raw DC IPv4 addresses (e.g. 149.154.167.51:443).
 * Android WebView runs GramJS over WSS (useWSS: true), where Telegram TLS certificates only cover *.web.telegram.org.
 * Rewriting serverAddress/port to the matching *.web.telegram.org:443 host preserves dcId and authKey while fixing WSS TLS.
 */
export async function normalizeWebSocketSession(rawSession: string): Promise<string> {
  const trimmed = String(rawSession || '').trim();
  if (!trimmed || trimmed[0] !== '1') {
    return trimmed;
  }

  try {
    const session = new StringSession(trimmed);
    await session.load();
    const authKey = session.authKey;
    const keyBytes = authKey?.getKey();
    if (!authKey || !keyBytes || keyBytes.length === 0) {
      return trimmed;
    }

    const expectedHost = getWebSocketDcHost(session.dcId);
    if (!expectedHost) {
      return trimmed;
    }

    if (session.serverAddress !== expectedHost || session.port !== 443) {
      session.setDC(session.dcId, expectedHost, 443);
      const normalized = session.save();
      if (normalized) {
        return normalized;
      }
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}
