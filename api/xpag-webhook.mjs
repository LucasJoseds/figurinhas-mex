import orders from '../server/orders.cjs';
import xpag from '../server/xpag.cjs';
import fulfill from '../server/fulfill.cjs';
import utmify from '../server/utmify.cjs';
import leads from '../server/leads.cjs';

function json(status, body) { return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } }); }

export default {
  async fetch(req) {
    if (req.method !== 'POST') return json(405, { error: 'method' });
    try {
      const raw = Buffer.from(await req.arrayBuffer());
      if (raw.length > 32768) return json(413, { error: 'size' });
      const url = new URL(req.url);
      const test = url.searchParams.get('mode') === 'test';
      const provided = req.headers.get('x-webhook-signature');
      const signed = xpag.signature(raw, provided, test);
      // O sandbox da XPag não assina o callback: nesse caso só usamos o aviso para
      // consultar a transação na API; o status "pago" do callback não é aplicado.
      const sandboxLookup = test && !provided;
      if (!signed && !sandboxLookup) return json(401, { error: 'signature' });
      const data = JSON.parse(raw.toString('utf8'));
      if (data.type !== 'cashin' || !orders.validId(data.external_id)) return json(200, { received: true });
      const found = await orders.read(data.external_id);
      if (!found) return json(200, { received: true });
      if (found.data.test !== test || (test && data.sandbox !== true) || (!test && data.sandbox === true)) return json(400, { error: 'environment' });
      if (!found.data.transaction) return json(503, { error: 'retry' });
      if (!xpag.matches(found.data, data)) return json(400, { error: 'payment_mismatch' });
      let order = sandboxLookup ? await xpag.reconcile(found.data) : await xpag.apply(found.data.id, data);
      order = await utmify.sync(order);
      await leads.track(order);
      if (order?.status === 'paid') await fulfill.send(order, url.origin);
      return json(200, { received: true });
    } catch (error) {
      return json(error.message === 'payment_mismatch' ? 400 : 503, { error: 'webhook_unavailable' });
    }
  },
};
