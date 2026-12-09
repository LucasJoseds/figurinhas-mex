'use strict';
(function () {
  const $ = id => document.getElementById(id);
  let access = null, timer = null, checking = false, loaded = false, tracked = false;
  try { access = JSON.parse(sessionStorage.getItem('sp-order') || localStorage.getItem('sp-order') || 'null'); } catch {}

  const money = n => '$' + Number(n).toLocaleString('es-MX', { minimumFractionDigits: 2 }) + ' MXN';

  function rows(list) {
    const dl = $('pay-data');
    dl.replaceChildren();
    for (const [label, value, copy] of list) {
      if (!value) continue;
      const row = document.createElement('div'); row.className = 'ty-row';
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd');
      const span = document.createElement('span'); span.textContent = value; dd.append(span);
      if (copy) {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Copiar';
        b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(value); b.textContent = '¡Copiado!'; } catch { b.textContent = 'Selecciona y copia'; } });
        dd.append(b);
      }
      row.append(dt, dd); dl.append(row);
    }
  }
  function steps(list) {
    const ol = $('pay-steps'); ol.replaceChildren();
    for (const [title, text] of list) {
      const li = document.createElement('li');
      const b = document.createElement('b'); b.textContent = title;
      const s = document.createElement('span'); s.textContent = text;
      li.append(b, s); ol.append(li);
    }
  }

  function render(o) {
    loaded = true;
    $('test-banner').hidden = !o.test;
    const paid = o.status === 'paid';
    const pending = ['creating', 'pending', 'checking'].includes(o.status);
    const badge = $('badge');
    badge.textContent = paid ? '✓ Pago confirmado' : pending ? 'Esperando el pago' : o.status === 'refunded' ? 'Pago reembolsado' : o.status === 'disputed' ? 'Pago en revisión' : 'Pago no completado';
    badge.className = 'ty-badge' + (paid ? ' ok' : pending ? '' : ' bad');
    const first = (o.name || '').split(' ')[0];

    $('pay-box').hidden = true; $('deliv-box').hidden = true;
    $('retry').hidden = !['creation_failed', 'failed', 'expired', 'cancelled'].includes(o.status);
    $('refresh').hidden = !pending || o.method === 'CARD';
    $('simulate').hidden = !(o.test && o.status === 'pending' && o.method !== 'CARD');

    if (paid) {
      $('heading').textContent = '¡Gracias por tu compra' + (first ? ', ' + first : '') + '! 🎉';
      if (o.test) {
        $('message').textContent = 'El pago de prueba fue confirmado. En compras reales aquí aparecen los enlaces de acceso.';
      } else {
        $('message').textContent = 'Tu pago fue confirmado. Estos son tus accesos:';
        const ul = $('deliveries'); ul.replaceChildren();
        for (const d of o.deliveries || []) {
          const li = document.createElement('li');
          const s = document.createElement('strong'); s.textContent = d.name; li.append(s);
          if (d.url) { const a = document.createElement('a'); a.href = d.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Abrir acceso'; li.append(a); }
          else { const em = document.createElement('span'); em.textContent = 'Te enviaremos el enlace por correo.'; em.className = 'ty-help'; li.append(em); }
          ul.append(li);
        }
        $('deliv-help').textContent = o.emailSent
          ? 'También te enviamos estos enlaces a ' + o.email + '. Si no lo ves, revisa la carpeta de spam o promociones.'
          : 'Guarda esta página o los enlaces: puedes volver a abrirla desde este mismo navegador.';
        $('deliv-box').hidden = false;
        if (!tracked && window.fbq && !o.test) {
          tracked = true;
          // Uma vez por pedido (mesmo recarregando a página); eventID = id do pedido para deduplicar.
          try {
            if (!localStorage.getItem('sp-px-' + o.id)) {
              localStorage.setItem('sp-px-' + o.id, '1');
              window.fbq('track', 'Purchase', { value: o.amount, currency: 'MXN', content_type: 'product', contents: (o.lines || []).map(l => ({ id: l.key, quantity: 1, item_price: l.amount })) }, { eventID: o.id });
            }
          } catch {}
        }
      }
    } else if (o.status === 'pending' && o.method !== 'CARD' && (o.instructions?.clabe || o.instructions?.reference || o.instructions?.barcode)) {
      const i = o.instructions, oxxo = o.method === 'OXXO';
      $('heading').textContent = oxxo ? 'Paga en OXXO para recibir tu acceso' : 'Transfiere por SPEI para recibir tu acceso';
      $('message').textContent = 'Tu pedido está reservado. Tu acceso se libera automáticamente en cuanto se confirme el pago.';
      $('amount').textContent = money(o.amount);
      const img = $('barcode'); img.hidden = !(oxxo && i.barcode); if (oxxo && i.barcode) img.src = i.barcode;
      rows(oxxo ? [['Referencia OXXO', i.reference, true]] : [['CLABE', i.clabe, true], ['Banco', i.bank], ['Beneficiario', i.beneficiary], ['Concepto / referencia', i.reference, true]]);
      steps(oxxo
        ? [['Ve a cualquier tienda OXXO', 'Muestra en caja el código de barras o dicta la referencia.'], ['Paga en efectivo el monto exacto', 'La tienda puede cobrar una comisión adicional. Guarda tu ticket.'], ['Recibe tu acceso', 'OXXO puede tardar algunas horas en confirmar. Te avisamos por correo.']]
        : [['Copia la CLABE', 'Abre la app de tu banco y elige transferir por SPEI.'], ['Transfiere el monto exacto', 'Envía exactamente ' + money(o.amount) + ' en un solo pago. El beneficiario puede aparecer como XPag.'], ['Recibe tu acceso', 'Normalmente se confirma en minutos. Esta página se actualiza sola.']]);
      $('pay-help').textContent = 'No cierres esta página si puedes: se actualiza automáticamente cada pocos segundos.';
      $('pay-box').hidden = false;
    } else {
      const texts = {
        creating: ['Preparando tu pago', 'Estamos generando tus datos de pago. Un momento…'],
        checking: ['Comprobando tu pedido', 'Estamos confirmando la creación del pago. No generes otro pago todavía.'],
        pending: o.method === 'CARD' ? ['Confirmando tu pago', 'Estamos esperando la confirmación de tu tarjeta. Esto tarda solo unos segundos.'] : ['Preparando tu pago', 'Estamos generando tus datos de pago. Un momento…'],
        creation_failed: ['No pudimos generar tu pago', 'Vuelve al checkout para intentarlo de nuevo. No se realizó ningún cobro.'],
        expired: ['Tu referencia venció', 'No envíes dinero con estos datos. Vuelve al checkout para generar una nueva.'],
        failed: ['El pago no se completó', 'Vuelve al checkout para intentarlo de nuevo.'],
        cancelled: ['El pago fue cancelado', 'Vuelve al checkout para intentarlo de nuevo.'],
        refunded: ['Pago reembolsado', 'Este pedido fue reembolsado y el acceso ya no está disponible.'],
        disputed: ['Pago en revisión', 'El pago está en revisión. El acceso no está disponible por ahora.'],
      };
      const [h, m] = texts[o.status] || ['Consulta tu pedido', ''];
      $('heading').textContent = h; $('message').textContent = m;
    }
    if (!pending && timer) { clearInterval(timer); timer = null; }
  }

  async function check(refresh) {
    if (checking || !access) return;
    checking = true;
    try {
      const r = await fetch('/api/order?id=' + encodeURIComponent(access.id) + (refresh ? '&refresh=1' : ''), { headers: { Authorization: 'Bearer ' + access.token }, cache: 'no-store' });
      if (r.status === 404) throw Error('not_found');
      if (!r.ok) throw Error('unavailable');
      const data = await r.json();
      $('error').textContent = '';
      render(data.order);
    } catch (e) {
      $('error').textContent = e.message === 'not_found'
        ? 'No encontramos este pedido. Abre esta página en el mismo navegador donde compraste.'
        : loaded ? 'No pudimos actualizar el estado. Lo intentaremos de nuevo automáticamente.' : 'No pudimos cargar tu pedido todavía. Reintentando…';
    } finally { checking = false; }
  }

  $('refresh').addEventListener('click', () => check(true));
  $('simulate').addEventListener('click', async () => {
    $('simulate').disabled = true;
    try {
      const r = await fetch('/api/test-payment', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + access.token }, body: JSON.stringify({ id: access.id }) });
      if (!r.ok) throw Error();
      setTimeout(() => check(true), 1500);
    } catch { $('error').textContent = 'No pudimos simular el pago.'; }
    finally { $('simulate').disabled = false; }
  });

  if (access) {
    check(true);
    timer = setInterval(() => { if (!document.hidden) check(true); }, 8000);
  } else {
    $('badge').textContent = 'Sin pedido';
    $('heading').textContent = 'No encontramos tu pedido';
    $('message').textContent = 'Abre esta página desde el mismo navegador donde hiciste la compra, o revisa tu correo.';
  }
})();
