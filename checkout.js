'use strict';
(function () {
  const form = document.getElementById('checkout-form');
  const payButton = document.getElementById('pay-button');
  const formError = document.getElementById('form-error');
  const cardStatus = document.getElementById('card-status');
  const params = new URLSearchParams(location.search);
  const testMode = params.get('modo') === 'prueba';
  const planKey = params.get('plan') === 'basico' ? 'basico' : 'premium';
  const environment = testMode ? 'test' : 'live';

  let config = null, busy = false;
  const selectedBumps = new Set();
  const card = { stripe: null, elements: null, element: null, ready: false, complete: false };

  document.getElementById('test-banner').hidden = !testMode;

  // ---------- utilidades ----------
  const money = n => '$' + n.toLocaleString('es-MX') + ' MXN';
  function attempt(reset) {
    try {
      if (reset) sessionStorage.removeItem('sp-attempt');
      let id = sessionStorage.getItem('sp-attempt');
      if (!id) { id = crypto.randomUUID(); sessionStorage.setItem('sp-attempt', id); }
      return id;
    } catch { return crypto.randomUUID(); }
  }
  function attribution() {
    const out = {};
    params.forEach((v, k) => { if (k.startsWith('utm_') || ['fbclid', 'sck', 'src', 'xcod'].includes(k)) out[k] = v; });
    return out;
  }
  function saveAccess(order, access) {
    const value = JSON.stringify({ id: order.id, token: access });
    try { sessionStorage.setItem('sp-order', value); localStorage.setItem('sp-order', value); } catch {}
  }
  function method() { return form.querySelector('input[name="method"]:checked')?.value || null; }

  // ---------- carrinho (mesma regra do servidor; o servidor recalcula) ----------
  function cart() {
    const cat = config.catalog;
    const plan = cat.plans[planKey];
    const keys = cat.bumps.map(b => b.key);
    const all = !!cat.all && keys.length > 0 && (selectedBumps.has('todas') || keys.every(k => selectedBumps.has(k)));
    const lines = [{ name: plan.name, amount: plan.amount }];
    if (all) lines.push({ name: 'Todas las ofertas extra', amount: cat.all.amount });
    else cat.bumps.forEach(b => { if (selectedBumps.has(b.key)) lines.push({ name: b.name, amount: b.amount }); });
    return { plan: planKey, bumps: all ? ['todas'] : keys.filter(k => selectedBumps.has(k)), lines, total: lines.reduce((s, l) => s + l.amount, 0) };
  }

  function renderSummary() {
    if (!config) return;
    const plan = config.catalog.plans[planKey];
    document.getElementById('plan-name').textContent = plan.name;
    document.getElementById('plan-desc').textContent = plan.description;
    const c = cart();
    const list = document.getElementById('lines');
    list.replaceChildren();
    c.lines.forEach(l => {
      const li = document.createElement('li');
      const name = document.createElement('span'); name.textContent = l.name;
      const val = document.createElement('b'); val.textContent = money(l.amount);
      li.append(name, val); list.append(li);
    });
    document.getElementById('total').textContent = money(c.total);
    if (card.elements) card.elements.update({ amount: c.total * 100 });
    syncSticky();
    if (leadSent) queueLead(600);
  }

  function renderBumps() {
    const wrap = document.getElementById('bumps');
    wrap.replaceChildren();
    if (!config.catalog.bumps.length || !config.catalog.all) return;
    const items = [...config.catalog.bumps, { ...config.catalog.all, isAll: true }];
    const keys = config.catalog.bumps.map(b => b.key);
    const allOn = selectedBumps.has('todas') || keys.every(k => selectedBumps.has(k));
    for (const b of items) {
      const on = b.isAll ? allOn : (allOn || selectedBumps.has(b.key));
      const box = document.createElement('div');
      box.className = 'ck-bump' + (b.isAll ? ' all' : '') + (on ? ' on' : '');
      const h = document.createElement('h4'); h.textContent = b.name;
      const p = document.createElement('p'); p.textContent = b.description;
      const pr = document.createElement('div'); pr.className = 'pr';
      const s = document.createElement('s'); s.textContent = 'De ' + money(b.anchor);
      const strong = document.createElement('b'); strong.textContent = 'Por solo ' + money(b.amount);
      pr.append(s, strong);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = on ? '✓ Agregada' : 'Agregar oferta';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.addEventListener('click', () => toggleBump(b.isAll ? 'todas' : b.key));
      box.append(h, p, pr, btn);
      wrap.append(box);
    }
  }

  function toggleBump(key) {
    const keys = config.catalog.bumps.map(b => b.key);
    const allOn = selectedBumps.has('todas') || keys.every(k => selectedBumps.has(k));
    if (key === 'todas') {
      selectedBumps.clear();
      if (!allOn) selectedBumps.add('todas');
    } else if (allOn) {
      // Estava com todas: desmarcar uma deixa as outras cinco.
      selectedBumps.clear();
      keys.filter(k => k !== key).forEach(k => selectedBumps.add(k));
    } else if (selectedBumps.has(key)) selectedBumps.delete(key);
    else selectedBumps.add(key);
    renderBumps(); renderSummary();
  }

  // ---------- formas de pagamento ----------
  function renderMethods() {
    const m = method();
    form.querySelectorAll('.ck-method').forEach(label => {
      const value = label.dataset.method, available = !!config?.methods?.[value];
      label.classList.toggle('on', value === m);
      label.classList.toggle('off', !available);
      label.querySelector('input').disabled = !available || busy;
    });
    ['CARD', 'SPEI', 'OXXO'].forEach(k => { document.getElementById('panel-' + k).hidden = k !== m; });
    updateButton();
  }
  // Barra fixa: aparece enquanto o botão real ainda está abaixo da tela (ex.: rolando as ofertas).
  const sticky = document.getElementById('sticky-pay');
  function syncSticky() {
    const sticky = document.getElementById('sticky-pay');
    if (!sticky) return;
    sticky.querySelector('.sp-total').textContent = config ? money(cart().total) : '';
    sticky.querySelector('button span').textContent = busy ? 'PROCESANDO…' : 'FINALIZAR PAGO';
  }
  if (sticky) {
    new IntersectionObserver(([e]) => {
      const below = !e.isIntersecting && e.boundingClientRect.top > 0;
      sticky.classList.toggle('show', below && window.scrollY > 200);
    }).observe(payButton);
    sticky.querySelector('button').addEventListener('click', () => {
      if (busy) return;
      if (!payButton.disabled) { form.requestSubmit(payButton); return; }
      const person = validate(); if (!person) return;
      const m = method();
      formError.textContent = !m ? 'Elige una forma de pago.' : (m === 'CARD' ? 'Completa los datos de tu tarjeta.' : '');
      document.querySelector('.ck-methods').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }
  function updateButton() {
    const m = method();
    payButton.disabled = busy || !config || !m || (m === 'CARD' && (!card.ready || !card.complete));
    payButton.querySelector('span').textContent = busy ? 'PROCESANDO…' : 'FINALIZAR PAGO';
    syncSticky();
  }
  form.addEventListener('change', e => {
    if (e.target.name === 'method') { formError.textContent = ''; renderMethods(); if (method() === 'CARD') prepareCard(); }
  });

  function stripeLoaded() {
    if (typeof window.Stripe === 'function') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.getElementById('stripe-js');
      const timer = setTimeout(() => reject(Error('stripe_unavailable')), 20000);
      s.addEventListener('load', () => { clearTimeout(timer); typeof window.Stripe === 'function' ? resolve() : reject(Error('stripe_unavailable')); }, { once: true });
      s.addEventListener('error', () => { clearTimeout(timer); reject(Error('stripe_unavailable')); }, { once: true });
    });
  }
  async function prepareCard() {
    if (card.elements || !config?.methods?.CARD) return;
    try {
      await stripeLoaded();
      card.stripe = window.Stripe(config.stripe.publishableKey, { locale: 'es' });
      card.elements = card.stripe.elements({
        mode: 'payment', amount: cart().total * 100, currency: 'mxn',
        appearance: {
          theme: 'stripe',
          variables: { colorPrimary: '#ff5a36', colorText: '#241c18', colorDanger: '#c03535', fontFamily: 'Inter, system-ui, sans-serif', borderRadius: '12px', fontSizeBase: '15px' },
          rules: { '.Input': { border: '1px solid #ece2d8', boxShadow: 'none', padding: '13px' }, '.Input:focus': { borderColor: '#ff5a36', boxShadow: '0 0 0 3px rgba(255,90,54,.12)' }, '.Label': { fontWeight: '600', fontSize: '14px' } },
        },
        fonts: [{ cssSrc: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap' }],
      });
      card.element = card.elements.create('payment', { layout: 'tabs', fields: { billingDetails: { name: 'never', email: 'never', address: 'never' } } });
      card.element.on('ready', () => { card.ready = true; cardStatus.textContent = 'Tus datos de tarjeta se procesan de forma segura con Stripe.'; updateButton(); });
      card.element.on('change', e => { card.complete = e.complete === true; updateButton(); });
      card.element.on('loaderror', () => { cardStatus.textContent = 'No pudimos cargar el formulario de tarjeta. Actualiza la página o usa SPEI/OXXO.'; });
      card.element.mount('#card-element');
    } catch {
      card.elements = null;
      cardStatus.textContent = 'No pudimos cargar el formulario de tarjeta. Actualiza la página o usa SPEI/OXXO.';
    }
  }

  // ---------- checkout abandonado: salva nome + email assim que estiverem válidos ----------
  const leadId = (() => {
    try {
      let v = sessionStorage.getItem('sp-lead');
      if (!/^ld_[a-f0-9]{32}$/.test(v || '')) {
        v = 'ld_' + [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
        sessionStorage.setItem('sp-lead', v);
      }
      return v;
    } catch { return null; }
  })();
  let leadSent = '', leadTimer = null;
  function sendLead() {
    if (!leadId || !config) return;
    const name = form.elements.name.value.trim().replace(/\s+/g, ' ');
    const email = form.elements.email.value.trim();
    if (name.length < 3 || !/^\S+@[^\s@]+\.[^\s@]+$/.test(email)) return;
    const body = { leadId, name, email, cart: { plan: planKey, bumps: cart().bumps }, environment, attribution: attribution() };
    const sig = JSON.stringify(body);
    if (sig === leadSent) return;
    leadSent = sig;
    fetch('/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sig, keepalive: true }).catch(() => { leadSent = ''; });
  }
  function queueLead(delay = 1200) { clearTimeout(leadTimer); leadTimer = setTimeout(sendLead, delay); }
  form.elements.name.addEventListener('input', () => queueLead());
  form.elements.email.addEventListener('input', () => queueLead());
  form.elements.name.addEventListener('blur', () => queueLead(0));
  form.elements.email.addEventListener('blur', () => queueLead(0));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sendLead(); });

  // ---------- validação ----------
  function fieldError(name, msg) {
    const label = form.elements[name].closest('.ck-field');
    label.classList.toggle('bad', !!msg);
    label.querySelector('.ck-err').textContent = msg || '';
  }
  function validate() {
    const v = {
      name: form.elements.name.value.trim().replace(/\s+/g, ' '),
      email: form.elements.email.value.trim(),
    };
    let ok = true;
    const set = (k, msg) => { fieldError(k, msg); if (msg) ok = false; };
    set('name', v.name.length >= 3 ? '' : 'Escribe tu nombre completo.');
    set('email', /^\S+@[^\s@]+\.[^\s@]+$/.test(v.email) ? '' : 'Escribe un correo válido para recibir tus stickers.');
    if (!ok) form.querySelector('.ck-field.bad input')?.focus();
    return ok ? v : null;
  }
  ['name', 'email'].forEach(n => form.elements[n].addEventListener('input', () => fieldError(n, '')));

  const MESSAGES = {
    name: 'Revisa tu nombre.', email: 'Revisa tu correo.',
    rate_limited: 'Hiciste varios intentos seguidos. Espera unos minutos e inténtalo de nuevo.',
    not_configured: 'Esta forma de pago no está disponible en este momento. Elige otra.',
  };

  async function createOrder(person) {
    const body = { ...person, cart: { plan: planKey, bumps: cart().bumps }, method: method(), attempt: attempt(), environment, attribution: attribution(), leadId };
    const r = await fetch('/api/create-order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (data.order && data.access) saveAccess(data.order, data.access);
    if (!r.ok) { if (data.order?.status === 'creation_failed') attempt(true); throw Error(data.error || 'payment_unavailable'); }
    return data;
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    formError.textContent = '';
    const person = validate();
    if (!person) return;
    const m = method();
    if (!m) { formError.textContent = 'Elige una forma de pago.'; return; }
    busy = true; renderMethods();
    try {
      if (window.fbq && !testMode) try { window.fbq('track', 'AddPaymentInfo', { value: cart().total, currency: 'MXN', payment_type: m }); } catch {}
      if (m === 'CARD') {
        const submitted = await card.elements.submit();
        if (submitted.error) { formError.textContent = submitted.error.message || 'Revisa los datos de tu tarjeta.'; return; }
        const data = await createOrder(person);
        if (data.order.status === 'paid') { location.assign('/gracias.html'); return; }
        const result = await card.stripe.confirmPayment({
          elements: card.elements,
          clientSecret: data.clientSecret,
          confirmParams: {
            return_url: location.origin + '/gracias.html',
            payment_method_data: { billing_details: { name: person.name, email: person.email, address: { country: 'MX', postal_code: '', state: '', city: '', line1: '', line2: '' } } },
          },
          redirect: 'if_required',
        });
        if (result.error) { formError.textContent = result.error.message || 'No pudimos completar el pago. Revisa los datos de tu tarjeta.'; return; }
        attempt(true);
        location.assign('/gracias.html');
        return;
      }
      const data = await createOrder(person);
      if (data.order.status === 'creation_failed') { attempt(true); throw Error('payment_unavailable'); }
      attempt(true);
      location.assign('/gracias.html');
    } catch (error) {
      formError.textContent = MESSAGES[error.message] || 'No pudimos procesar tu pago. Inténtalo de nuevo.';
    } finally {
      busy = false; renderMethods();
    }
  });
  window.addEventListener('pageshow', () => { busy = false; if (config) renderMethods(); });

  // ---------- início ----------
  // InitiateCheckout: uma vez por sessão, ao abrir o checkout (não dispara no modo de teste).
  function trackInitiate() {
    if (testMode || !window.fbq || !config) return;
    try {
      const key = 'sp-ic-' + planKey;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
      window.fbq('track', 'InitiateCheckout', { value: cart().total, currency: 'MXN', content_name: config.catalog.plans[planKey]?.name, num_items: 1 });
    } catch {}
  }
  fetch('/api/config' + (testMode ? '?environment=test' : ''))
    .then(r => { if (!r.ok) throw Error(); return r.json(); })
    .then(value => {
      config = value;
      document.getElementById('bumps-section').hidden = !config.catalog.bumps.length;
      renderBumps(); renderSummary(); trackInitiate();
      const first = ['CARD', 'SPEI', 'OXXO'].find(k => config.methods[k]);
      if (first) form.querySelector('input[value="' + first + '"]').checked = true;
      else formError.textContent = 'Los pagos no están disponibles en este momento. Inténtalo más tarde.';
      renderMethods();
      if (method() === 'CARD') prepareCard();
    })
    .catch(() => { formError.textContent = 'No pudimos cargar el checkout. Actualiza la página.'; });
})();
