// app/api/submit/route.js
// Next.js App Router Route Handler
// Reads WEBHOOK_URL server-side and proxies form data -- never expose webhook URL to browser.

const BLOCKED_ADDRESSES = ['9809 newhall road', '9809 newhall rd'];

function isBlockedAddress(address) {
  const normalized = (address || '').toLowerCase().trim();
  return BLOCKED_ADDRESSES.some((blocked) => normalized.includes(blocked));
}

// GoFunnel external / custom-webhook integration for Express Homebuyers NW.
// Forwards the lead (with gf_sid) for attribution, alongside the n8n webhook.
// Credential + bearer overridable via env; set the secret to '' to disable.
const GF_CREDENTIAL_ID =
  process.env.GOFUNNEL_WEBHOOK_CREDENTIAL_ID || 'ffa55adb-88a0-4a60-b4d4-480fbc31189a';
const GF_BEARER =
  process.env.GOFUNNEL_WEBHOOK_SECRET !== undefined
    ? process.env.GOFUNNEL_WEBHOOK_SECRET
    : '39277de8-c613-4989-aa4e-e6051e9e1ec3';

async function forwardToGoFunnel(request, body) {
  if (!GF_CREDENTIAL_ID || !GF_BEARER) return;
  try {
    const cookie = request.headers.get('cookie') || '';
    const m = cookie.match(/(?:^|; )gf_sid=([^;]*)/);
    const gfSid = (body.gf_sid || (m ? decodeURIComponent(m[1]) : '') || '').toString().trim();
    const str = (v) => (typeof v === 'string' && v ? v : undefined);
    const nameParts = ((body.name || '') + '').trim().split(/\s+/).filter(Boolean);
    const payload = {
      type: 'survey_submitted',
      email: str(body.email),
      phone: str(body.phone),
      firstName: str(body.firstName) || nameParts[0] || undefined,
      lastName: str(body.lastName) || (nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined),
      sid: gfSid || undefined,
      formId: 'express-homebuyers-nw-survey',
      formTitle: 'Express Homebuyers NW Survey',
      idempotencyKey: str(body.meta_event_id),
      leadQuestions: {
        property_type: str(body.propertyType),
        condition: str(body.condition),
        timeline: str(body.timeline),
        reason: str(body.reason),
        listed_on_market: str(body.listed) || str(body.listedOnMarket),
      },
      data: {
        address: body.address,
        state: body.state,
        city: body.city,
        utm_source: body.utm_source,
        utm_medium: body.utm_medium,
        utm_campaign: body.utm_campaign,
        utm_content: body.utm_content,
        utm_term: body.utm_term,
        fbclid: body.fbclid,
        gclid: body.gclid,
        referrer: body.referrer,
        landing_page: body.landing_page || body.landing_url,
      },
    };
    await fetch(`https://app.gofunnel.ai/api/v2/webhooks/external?credential_id=${GF_CREDENTIAL_ID}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GF_BEARER}` },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error('GoFunnel forward error:', err);
  }
}

export async function POST(request) {
  const webhookUrl = process.env.WEBHOOK_URL;
  if (!webhookUrl) {
    return Response.json({ error: 'Webhook not configured' }, { status: 500 });
  }
  try {
    const body = await request.json();

    if (isBlockedAddress(body.address)) {
      return Response.json({ success: true }, { status: 200 });
    }
    const [upstream] = await Promise.all([
      fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      forwardToGoFunnel(request, body),
    ]);
    const text = await upstream.text();
    return new Response(text, { status: upstream.status });
  } catch (err) {
    console.error('Submission proxy error:', err);
    return Response.json({ error: 'Submission failed' }, { status: 500 });
  }
}
