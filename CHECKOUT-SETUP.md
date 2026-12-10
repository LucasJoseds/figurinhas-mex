# Checkout próprio – Pack de Stickers

Fluxo: `index.html` → `checkout.html?plan=basico|premium` → `gracias.html`.
Pagamentos: cartão (Stripe, campos dentro da página), SPEI e OXXO (XPag, API oficial `/cashin`).
Entrega: links do Google Drive na página `gracias.html` após o pagamento confirmado + email (Resend).

Preços e order bumps ficam só em `server/catalog.cjs` (o navegador nunca envia valores).
Plano Básico $69 · Premium $109 · 6 bumps ($19–$35) · combo "todas" $69.

## Variáveis de ambiente na Vercel (Production)

Obrigatórias para qualquer pagamento:
- `ORDER_ACCESS_SECRET` – texto aleatório longo (ex.: `openssl rand -hex 32`).
- `BLOB_STORE_ID` – criado ao conectar um **Blob store privado** ao projeto (Storage → Blob); a autenticação é por OIDC. Stores antigos com `BLOB_READ_WRITE_TOKEN` também funcionam.

Cartão (Stripe):
- `STRIPE_SECRET_KEY` (ou `STRIPE_RESTRICTED_KEY` com escrita em PaymentIntents)
- `STRIPE_PUBLISHABLE_KEY`
- `STRIPE_WEBHOOK_SECRET` – do endpoint `https://SEU-DOMINIO/api/stripe-webhook`
  com os eventos `payment_intent.succeeded`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`.
- Para testes: `STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_PUBLISHABLE_KEY`, `STRIPE_TEST_WEBHOOK_SECRET`
  (webhook de teste em `https://SEU-DOMINIO/api/stripe-webhook?mode=test`).

SPEI e OXXO (XPag):
- `XPAG_CLIENT_ID`, `XPAG_CLIENT_SECRET`. O webhook é enviado automaticamente em cada cobrança (`/api/xpag-webhook`).

Links de entrega (um por produto; só aparecem para quem pagou):
- `DELIVERY_URL_BASICO`, `DELIVERY_URL_PREMIUM`
- `DELIVERY_URL_FILTROS`, `DELIVERY_URL_VIDEOS`, `DELIVERY_URL_GUIONES`, `DELIVERY_URL_CANVA`, `DELIVERY_URL_CALENDARIO`, `DELIVERY_URL_METODO`

Email de acesso (opcional, recomendado):
- `ORDER_BUMPS` – `on` mostra as ofertas extras (order bumps) no checkout. Sem ela, ficam desligadas.
- `UTMIFY_API_TOKEN` – credencial de API da UTMify (Integrações → Webhooks → Credenciais de API). Envia as vendas (SPEI/OXXO gerado, pago, reembolsado, chargeback) para o dashboard.
- `RESEND_API_KEY`, `EMAIL_FROM` (ex.: `Stickers Pro <acceso@seudominio.com>`, domínio verificado no Resend), `EMAIL_REPLY_TO` (opcional).

Sem as variáveis de um método, ele aparece desativado no checkout.

## Testar sem cobrança
- `checkout.html?modo=prueba` usa o sandbox da XPag e as chaves de teste da Stripe.
- Na página de obrigado de um pedido de teste SPEI/OXXO aparece o botão "Simular pago".
- Pedidos de teste nunca mostram os links nem enviam email.
- `npm test` roda os testes automatizados (preços, tokens, webhooks, email).

## Segurança
- Total calculado no servidor; webhook confere valor, moeda, ambiente e pedido antes de marcar como pago.
- Cada pedido tem token HMAC; os links só saem com o token e status "paid". Reembolso/contestação removem o acesso.
- Repetir o envio não cria outra cobrança (mesma tentativa = mesmo pedido). Limite de 8 pedidos novos por IP a cada 10 min.
