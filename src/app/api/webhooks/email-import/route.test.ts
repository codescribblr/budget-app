import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ service: vi.fn(), process: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createServiceRoleClient: mocks.service }));
vi.mock('@/lib/automatic-imports/email-processor', () => ({ processEmailAttachments: mocks.process }));
import { POST } from './route';

const secretBytes = Buffer.from('synthetic-webhook-test-key-32byte!');
const secret = 'whsec_' + secretBytes.toString('base64');
const emailId = '00000000-0000-4000-8000-000000000001';
const event = { type: 'email.received', data: { email_id: emailId, to: ['setup-42@imports.example.test'] } };
function request(payload: unknown = event, age = 0, tamper = false) {
  const body = JSON.stringify(payload, null, 2);
  const timestamp = String(Math.floor(Date.now() / 1000) + age);
  const id = 'msg_synthetic';
  const signature = createHmac('sha256', secretBytes).update(`${id}.${timestamp}.${body}`).digest('base64');
  return new Request('https://budget-stage.jrwdev.com/api/webhooks/email-import', {
    method: 'POST', body: tamper ? body + ' ' : body,
    headers: { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` },
  });
}

describe('signed inbound email imports', () => {
  let network: ReturnType<typeof vi.fn>;
  let query: Record<string, ReturnType<typeof vi.fn>>;
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('RESEND_WEBHOOK_SECRET', secret);
    vi.stubEnv('RESEND_API_KEY', 're_synthetic_no_network');
    vi.stubEnv('RESEND_RECEIVING_DOMAIN', 'imports.example.test');
    vi.stubEnv('RESEND_RECEIVING_DOMAIN_ALIASES', '');
    vi.stubEnv('JARBACK_CONTACT_FORWARD_TO', '');
    query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(), single: vi.fn().mockResolvedValue({ data: { id: 42, account_id: 74, is_historical: true, error_count: 0, is_active: true, budget_accounts: { deleted_at: null } }, error: null }) };
    mocks.service.mockReturnValue({ from: vi.fn(() => query) });
    mocks.process.mockResolvedValue({ processed: 1, queued: 2, errors: [] });
    network = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.resend.com/emails/receiving/')) return Response.json({ data: [{ id: 'att-1', filename: 'fixture.csv', content_type: 'text/csv', download_url: 'https://inbound-cdn.resend.com/fixture.csv' }], has_more: false });
      if (url === 'https://inbound-cdn.resend.com/fixture.csv') return new Response('date,description,amount\n2026-01-01,café,2');
      throw Error('Unexpected network destination');
    });
    vi.stubGlobal('fetch', network);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it.each([-600, 600])('rejects expired/future signatures before network or database access (%s)', async age => {
    expect((await POST(request(event, age))).status).toBe(401);
    expect(network).not.toHaveBeenCalled(); expect(mocks.service).not.toHaveBeenCalled();
  });
  it('rejects modified or unsigned bytes before privileged work', async () => {
    expect((await POST(request(event, 0, true))).status).toBe(401);
    expect((await POST(new Request('https://example.test', { method: 'POST', body: JSON.stringify(event), headers: { 'content-type': 'application/json' } }))).status).toBe(401);
    expect(network).not.toHaveBeenCalled(); expect(mocks.service).not.toHaveBeenCalled();
  });
  it('fails closed without the signing secret and rejects unsigned multipart providers', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '');
    expect((await POST(request())).status).toBe(503);
    expect((await POST(new Request('https://example.test', { method: 'POST', body: new FormData() }))).status).toBe(415);
    expect(network).not.toHaveBeenCalled(); expect(mocks.service).not.toHaveBeenCalled();
  });
  it('acknowledges only signed Jarback contact mail without reading its attachments', async () => {
    const contacts = ['support@jarback.com', 'hello@jarback.com', 'Privacy@Jarback.com'];
    for (const to of [...contacts.map(address => [address]), contacts]) {
      const response = await POST(request({ ...event, data: { email_id: emailId, to } }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: true, ignored: true });
    }
    const contact = { ...event, data: { email_id: emailId, to: contacts } };
    expect((await POST(request(contact, 0, true))).status).toBe(401);
    expect((await POST(request({ ...event, data: { email_id: 'invalid', to: contacts } }))).status).toBe(400);
    for (const to of [[], ['support@jarback.com.invalid'],
      [...contacts, 'setup-invalid@imports.example.test'], [...contacts, ...event.data.to, 'setup-43@imports.example.test']]) {
      expect((await POST(request({ ...event, data: { email_id: emailId, to } }))).status).toBe(400);
    }
    expect(network).not.toHaveBeenCalled();
    expect(mocks.service).not.toHaveBeenCalled();
    expect(mocks.process).not.toHaveBeenCalled();
  });
  describe('contact forwarding', () => {
    const target = 'owner@example.test';
    const to = ['help@jarback.com', 'person@outside.example'];
    const message = {
      id: emailId, to, received_for: ['help@jarback.com'], from: 'Sender <sender@example.test>',
      reply_to: ['reply@example.test'], headers: {}, subject: 'Question',
      text: 'Can you help?', html: '<p>Can you help?</p>', attachments: [{ id: 'att-1' }],
    };
    const contact = { ...event, data: { ...event.data, to } };
    const deliveries: RequestInit[] = [];
    function mockDelivery(email = {}, failure = false) {
      const attachments = network.getMockImplementation() as (url: string) => Promise<Response>;
      network.mockImplementation(async (url: string, options: RequestInit) => {
        if (url === `https://api.resend.com/emails/receiving/${emailId}?html_format=cid`) {
          return Response.json({ ...message, ...email });
        }
        if (url === 'https://api.resend.com/emails') {
          deliveries.push(options);
          return failure ? Response.json({ message: 'provider detail' }, { status: 503 }) : Response.json({ id: 'sent' });
        }
        return attachments(url);
      });
    }
    beforeEach(() => {
      vi.stubEnv('JARBACK_CONTACT_FORWARD_TO', target);
      deliveries.length = 0;
    });
    it('forwards inline with attachments, an original reply address and one stable retry key', async () => {
      mockDelivery();
      for (let retry = 0; retry < 2; retry++) {
        const response = await POST(request(contact));
        expect(await response.json()).toEqual({ received: true, forwarded: true });
        const send = deliveries[retry];
        expect(new Headers(send.headers).get('idempotency-key')).toBe(`jarback-contact/${emailId}`);
        const body = JSON.parse(String(send.body));
        expect(body).toMatchObject({
          from: 'Jarback forwarding <forward@jarback.com>', to: [target],
          reply_to: 'reply@example.test', subject: '[Jarback] Question',
          headers: { 'X-Jarback-Forwarded': 'yes' },
          attachments: [{ filename: 'fixture.csv', content: Buffer.from('date,description,amount\n2026-01-01,café,2').toString('base64') }],
        });
        expect(body.cc).toBeUndefined(); expect(body.bcc).toBeUndefined();
        for (const part of [body.text, body.html]) {
          expect(part).toContain('sender@example.test');
          expect(part).toContain('help@jarback.com');
          expect(part).toContain('Can you help?');
        }
      }
      expect(deliveries[0].body).toBe(deliveries[1].body);
      expect(mocks.service).not.toHaveBeenCalled();
    });
    it.each(['admin', 'support', 'help', 'hello', 'privacy'])('accepts %s and defaults replies to the sender', async role => {
      const addresses = [role + '@jarback.com'];
      mockDelivery({ to: addresses, received_for: addresses, attachments: [], reply_to: [] });
      await POST(request({ ...event, data: { email_id: emailId, to: addresses } }));
      expect(JSON.parse(String(deliveries[0].body)).reply_to).toBe('sender@example.test');
    });
    it('never forwards to a supplied destination, an unknown address or a mixed bank recipient', async () => {
      expect((await POST(request(contact, 0, true))).status).toBe(401);
      for (const extra of [{ to: ['other@jarback.com'] }, { received_for: ['other@jarback.com'] },
        { cc: event.data.to }, { bcc: ['setup-7@jarback.com'] }, { received_for: ['setup_9@imports.example.test'] }]) {
        await POST(request({ ...contact, data: { ...contact.data, ...extra } }));
      }
      for (const invalid of ['hello@jarback.com', 'a@example.test,b@example.test', 'setup-42@imports.example.test']) {
        vi.stubEnv('JARBACK_CONTACT_FORWARD_TO', invalid);
        expect((await POST(request(contact))).status).toBe(502);
      }
      expect(network).not.toHaveBeenCalled();
    });
    it.each([{ from: target }, { headers: { 'Auto-Submitted': 'auto-generated' } }])(
      'keeps direct mail from the owner and automated account notices', async extra => {
        mockDelivery(extra);
        expect(await (await POST(request(contact))).json()).toEqual({ received: true, forwarded: true });
        expect(deliveries).toHaveLength(1);
      },
    );
    it.each([
      { from: 'Jarback <forward@jarback.com>' }, { headers: { 'Auto-Submitted': 'auto-replied' } },
      { headers: { 'X-Jarback-Forwarded': 'yes' } }, { bcc: event.data.to },
    ])('stops loops and checks fetched recipients before reading attachments', async extra => {
      mockDelivery(extra);
      expect(await (await POST(request(contact))).json()).toEqual({ received: true, ignored: true });
      expect(network).toHaveBeenCalledTimes(1);
      expect(deliveries).toHaveLength(0);
    });
    it('asks for a retry on temporary send failure without returning provider details', async () => {
      mockDelivery({}, true);
      const response = await POST(request(contact));
      expect(response.status).toBe(502);
      expect(await response.text()).not.toContain('provider detail');
    });
  });
  it('still processes a valid import when a contact address is also present', async () => {
    const to = ['support@jarback.com', ...event.data.to];
    expect((await POST(request({ ...event, data: { ...event.data, to } }))).status).toBe(200);
    expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ importSetupId: 42 }));
  });
  it('uses verified JSON, the receiving attachment API and a stable email identity', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(network.mock.calls[0][0]).toBe(`https://api.resend.com/emails/receiving/${emailId}/attachments`);
    expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ importSetupId: 42, accountId: 74, sourceBatchId: `email-${emailId}`, attachments: [expect.objectContaining({ filename: 'fixture.csv', content: expect.any(Buffer) })] }));
  });
  it('keeps existing forwarding addresses working after changing the primary domain', async () => {
    vi.stubEnv('RESEND_RECEIVING_DOMAIN', 'imports.jarback.com');
    vi.stubEnv('RESEND_RECEIVING_DOMAIN_ALIASES', 'old.example.test, IMPORTS.example.test ');
    for (const to of [['setup-42@imports.example.test'], ['setup_42@old.example.test'], ['setup-42@imports.jarback.com', 'setup-42@imports.example.test']]) {
      const response = await POST(request({ ...event, data: { ...event.data, to } }));
      expect(response.status).toBe(200);
      expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ importSetupId: 42 }));
    }
    expect(mocks.process).toHaveBeenCalledTimes(3);
  });
  it('rejects lookalike domains, conflicting setups and an alias without a primary', async () => {
    vi.stubEnv('RESEND_RECEIVING_DOMAIN_ALIASES', 'old.example.test');
    for (const to of [['setup-42@sub.old.example.test'], ['setup-42@old.example.test.invalid'], ['setup-42@old.example.test', 'setup-43@imports.example.test']]) {
      expect((await POST(request({ ...event, data: { ...event.data, to } }))).status).toBe(400);
    }
    vi.stubEnv('RESEND_RECEIVING_DOMAIN', '');
    expect((await POST(request())).status).toBe(503);
    expect(network).not.toHaveBeenCalled(); expect(mocks.service).not.toHaveBeenCalled();
  });
  it('rejects foreign recipients and unsafe email IDs before fetching attachments', async () => {
    for (const data of [{ ...event.data, to: ['setup-42@foreign.example'] }, { ...event.data, email_id: '../sent-mail' }, { ...event.data, to: ['setup-42@imports.example.test', 'setup-43@imports.example.test'] }]) {
      expect((await POST(request({ ...event, data }))).status).toBe(400);
    }
    expect(network).not.toHaveBeenCalled(); expect(mocks.service).not.toHaveBeenCalled();
  });
  it('does not acknowledge a partially downloaded or partially processed import as successful', async () => {
    network.mockImplementation(async () => new Response('', { status: 503 }));
    expect((await POST(request())).status).toBe(502);
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it('does not process earlier attachments when a later download fails', async () => {
    network.mockImplementation(async (url: string) => {
      if (url.startsWith('https://api.resend.com/')) return Response.json({ data: ['first', 'second'].map(id => ({ id, filename: id + '.csv', content_type: 'text/csv', download_url: 'https://inbound-cdn.resend.com/' + id })), has_more: false });
      return new Response('fixture', { status: url.endsWith('first') ? 200 : 503 });
    });
    expect((await POST(request())).status).toBe(502);
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it('follows receiving-attachment pagination without dropping later pages', async () => {
    network.mockImplementation(async (url: string) => {
      if (url.startsWith('https://api.resend.com/')) {
        const second = url.includes('after=first'); const id = second ? 'second' : 'first';
        return Response.json({ data: [{ id, filename: id + '.csv', content_type: 'text/csv', download_url: 'https://inbound-cdn.resend.com/' + id }], has_more: !second });
      }
      return new Response('fixture');
    });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.process.mock.calls[0][0].attachments).toHaveLength(2);
  });
  it('returns a failure when processing fails so the provider can retry', async () => {
    mocks.process.mockResolvedValue({ processed: 1, queued: 0, errors: ['Fixture parse failure'] });
    const response = await POST(request());
    expect(response.status).toBe(500); expect((await response.json()).success).toBe(false);
  });
  it.each([null, { id: 42, is_active: false, budget_accounts: { deleted_at: null } }])('does not download attachments for a missing or inactive setup', async (data) => {
    query.single.mockResolvedValue({ data, error: null });
    expect((await POST(request())).status).toBe(404);
    expect(network).not.toHaveBeenCalled();
  });
  it('accepts and drops an email for a deleted budget, so it is not sent again', async () => {
    query.single.mockResolvedValue({ data: { id: 42, is_active: true, budget_accounts: { deleted_at: '2026-12-01' } }, error: null });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, ignored: true });
    expect(network).not.toHaveBeenCalled(); expect(mocks.process).not.toHaveBeenCalled();
  });
});
