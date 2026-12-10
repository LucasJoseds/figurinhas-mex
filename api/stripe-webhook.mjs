import stripe from '../server/stripe.cjs';
import fulfill from '../server/fulfill.cjs';
import utmify from '../server/utmify.cjs';
import leads from '../server/leads.cjs';

function json(status, body) { return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } }); }

export default {
  async fetch(req) {
    if (req.method !== 'POST') return json(405, { error: 'method' });
    try {
      const raw = Buffer.from(await req.arrayBuffer());
      if (raw.length > 65536) return json(413, { error: 'size' });
      const url = new URL(req.url);
      const test = url.searchParams.get('mode') === 'test';
      if (!stripe.signature(raw, req.headers.get('stripe-signature'), test)) return json(401, { error: 'signature' });
      let order = await stripe.handle(JSON.parse(raw.toString('utf8')), test);
      order = await utmify.sync(order);
      await leads.track(order);
      if (order?.status === 'paid') await fulfill.send(order, url.origin);
      return json(200, { received: true });
    } catch (error) {
      return json(['payment_mismatch', 'environment', 'invalid_event'].includes(error.message) ? 400 : 503, { error: 'webhook_unavailable' });
    }
  },
};
