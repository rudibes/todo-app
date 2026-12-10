// Nagebootste Microsoft-login en Graph voor tests.
import http from 'node:http';

export function startFakeMs(port, { today }) {
  const state = { approved: false, tokenCalls: 0, graphCalls: [] };
  const base = `http://127.0.0.1:${port}`;
  const at = (ymd, h, m = 0) => `${ymd}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.0000000`;
  const tasks = {
    L1: [
      { id: 't1', title: 'Dakgoot schoonmaken', status: 'notStarted', importance: 'high', categories: ['Thuis'],
        createdDateTime: '2026-11-01T10:00:00Z', body: { contentType: 'text', content: 'Ladder lenen' },
        dueDateTime: { dateTime: '2026-12-14T23:00:00.0000000', timeZone: 'UTC' },
        recurrence: { pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday'] } },
        isReminderOn: true, reminderDateTime: { dateTime: '2026-12-15T08:00:00.0000000', timeZone: 'UTC' },
        checklistItems: [{ displayName: 'Ladder', isChecked: true }, { displayName: 'Emmer', isChecked: false }] },
      { id: 't2', title: 'Oude taak', status: 'completed', importance: 'normal', completedDateTime: { dateTime: '2026-10-01T10:00:00.0000000', timeZone: 'UTC' }, checklistItems: [] },
      { id: 't3', title: 'Bon bewaren', status: 'notStarted', importance: 'low', hasAttachments: true, checklistItems: [] },
    ],
    L2: [
      { id: 't4', title: 'Bellen met garage', status: 'notStarted', importance: 'normal', body: { contentType: 'html', content: '<p>Nummer:&nbsp;<b>0612</b></p><ul><li>apk</li></ul>' }, checklistItems: [] },
    ],
    L3: [],
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, base);
    const body = await new Promise(r => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => r(b)); });
    const json = (s, j) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    const p = url.pathname;
    if (p === '/auth/devicecode') {
      const f = new URLSearchParams(body);
      if (f.get('client_id') !== 'df80e968-1f5e-4504-beee-2b791f3cc324') return json(400, { error: 'invalid_client', error_description: 'AADSTS700016: unknown' });
      return json(200, { user_code: 'ABCD-EFGH', device_code: 'dc1', verification_uri: 'https://www.microsoft.com/link', expires_in: 900, interval: 1 });
    }
    if (p === '/auth/token') {
      state.tokenCalls++;
      const f = new URLSearchParams(body);
      if (f.get('grant_type').endsWith('device_code')) {
        if (!state.approved) return json(400, { error: 'authorization_pending' });
        return json(200, { access_token: 'at1', refresh_token: 'rt1', expires_in: 3600 });
      }
      if (f.get('grant_type') === 'refresh_token') return json(200, { access_token: 'at2', refresh_token: 'rt2', expires_in: 3600 });
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (!p.startsWith('/graph/')) return json(404, {});
    if (!/^Bearer at\d$/.test(req.headers.authorization || '')) return json(401, { error: { code: 'InvalidAuthenticationToken', message: 'no' } });
    const g = p.slice(6);
    state.graphCalls.push(g + url.search);
    if (g === '/me') return json(200, { displayName: 'Test Gebruiker', mail: 'test@example.com' });
    if (g === '/me/calendarView') {
      if (url.searchParams.get('page') === '2') {
        return json(200, { value: [{ id: 'e2', subject: 'Verjaardag oma', isAllDay: true, start: { dateTime: at(today, 0), timeZone: 'UTC' }, end: { dateTime: at(addDay(today), 0), timeZone: 'UTC' }, showAs: 'free', isReminderOn: false }] });
      }
      return json(200, {
        value: [
          { id: 'e1', subject: 'Tandarts', isAllDay: false, start: { dateTime: at(today, 12, 20), timeZone: 'UTC' }, end: { dateTime: at(today, 13, 0), timeZone: 'UTC' },
            location: { displayName: 'Dorpsstraat 1' }, showAs: 'busy', isReminderOn: true, reminderMinutesBeforeStart: 15, webLink: 'https://outlook.live.com/calendar/item/1' },
          { id: 'e3', subject: 'Afgezegd', isCancelled: true, isAllDay: false, start: { dateTime: at(today, 9), timeZone: 'UTC' }, end: { dateTime: at(today, 10), timeZone: 'UTC' } },
        ],
        '@odata.nextLink': `${base}/graph/me/calendarView?page=2`,
      });
    }
    if (g === '/me/todo/lists') {
      return json(200, { value: [
        { id: 'L1', displayName: '🏠 Huis', wellknownListName: 'none' },
        { id: 'L2', displayName: 'Taken', wellknownListName: 'defaultList' },
        { id: 'L3', displayName: 'Gemarkeerde e-mail', wellknownListName: 'flaggedEmails' },
      ] });
    }
    let m;
    if ((m = g.match(/^\/me\/todo\/lists\/(L\d)\/tasks$/))) {
      if (m[1] === 'L3' && url.searchParams.has('$expand')) return json(400, { error: { code: 'BadRequest', message: 'expand niet ondersteund' } });
      return json(200, { value: tasks[m[1]] || [] });
    }
    if ((m = g.match(/^\/me\/todo\/lists\/L1\/tasks\/t3\/attachments$/))) {
      return json(200, { value: [{ id: 'a1', name: 'bon.txt', contentType: 'text/plain', contentBytes: Buffer.from('kassabon 12,50').toString('base64') }] });
    }
    return json(404, { error: { code: 'NotFound', message: g } });
  });
  return new Promise(r => server.listen(port, '127.0.0.1', () => r({ server, state, base })));
}

function addDay(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}
