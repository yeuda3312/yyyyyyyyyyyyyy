// Gmail, יומן ודרייב דרך Google REST
const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN } = process.env;
let cached = { token: '', until: 0 };

async function accessToken() {
  if (Date.now() < cached.until) return cached.token;
  if (!GOOGLE_REFRESH_TOKEN) throw new Error('Google is not configured');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: GOOGLE_REFRESH_TOKEN, grant_type: 'refresh_token' }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`google auth: ${j.error}`);
  cached = { token: j.access_token, until: Date.now() + (j.expires_in - 60) * 1000 };
  return cached.token;
}

async function api(url, options = {}) {
  const res = await fetch(`https://www.googleapis.com/${url}`, {
    ...options,
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`google ${res.status}`);
  return options.text ? res.text() : res.json();
}

export async function mails(query = 'in:inbox', max = 5) {
  const list = await api(`gmail/v1/users/me/messages?${new URLSearchParams({ q: query, maxResults: max })}`);
  return Promise.all((list.messages || []).map(async ({ id }) => {
    const m = await api(`gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
    const head = name => m.payload.headers.find(h => h.name === name)?.value || '';
    return { id, from: head('From').replace(/<.*>/, ''), subject: head('Subject'), snippet: m.snippet };
  }));
}

export function sendMail(to, subject, body) {
  const raw = [`To: ${to.replace(/[\r\n]/g, '')}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`,
    'Content-Type: text/plain; charset=UTF-8', '', body].join('\r\n');
  return api('gmail/v1/users/me/messages/send', {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url') }),
  });
}

export async function events() {
  const q = new URLSearchParams({ timeMin: new Date().toISOString(), maxResults: 8,
    singleEvents: true, orderBy: 'startTime' });
  const j = await api(`calendar/v3/calendars/primary/events?${q}`);
  return j.items.map(e => `${e.summary} ${e.start.dateTime || e.start.date}`);
}

export function addEvent(title, start) {
  const zone = 'Asia/Jerusalem';
  const end = new Date(new Date(`${start}Z`).getTime() + 30 * 60000).toISOString().slice(0, 19);
  return api('calendar/v3/calendars/primary/events', { method: 'POST', body: JSON.stringify({
    summary: title, start: { dateTime: start, timeZone: zone }, end: { dateTime: end, timeZone: zone },
  }) });
}

export async function driveRead(name) {
  const safe = name.replace(/[\\']/g, ' ').trim();
  const q = new URLSearchParams({ q: `name contains '${safe}' and trashed = false`, pageSize: 1 });
  const file = (await api(`drive/v3/files?${q}`)).files[0];
  if (!file) return '';
  const isDoc = file.mimeType === 'application/vnd.google-apps.document';
  if (!isDoc && !file.mimeType.startsWith('text/')) return `נמצא הקובץ ${file.name}, שאינו קובץ טקסט`;
  const path = isDoc ? 'export?mimeType=text/plain' : '?alt=media';
  const content = await api(`drive/v3/files/${file.id}${isDoc ? '/' : ''}${path}`, { text: true });
  return `${file.name}: ${content.slice(0, 4000)}`;
}
