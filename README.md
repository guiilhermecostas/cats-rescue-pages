# Cats Rescue — gerador de páginas

Transforma um vídeo do TikTok em uma página pública de arrecadação (uma por gato), com checkout próprio na Stripe.

## Como usar

1. Copie `.env.example` para `.env` e coloque `ANTHROPIC_API_KEY` (ou rode `ant auth login`).
2. `.venv` já tem yt-dlp + ffmpeg. Reinstalar: `python3 -m venv .venv && .venv/bin/pip install yt-dlp curl_cffi imageio-ffmpeg`.
3. `npm start` e abra http://localhost:3000. O painel em `/` só abre para os IPs de `ADMIN_IPS`; os demais veem "Not Found".
4. **Pagamento** (só Stripe): aba *Pagamento* → cole a chave **secreta** (`sk_…` ou restrita `rk_…`) e a **publicável** (`pk_…`), as duas do mesmo modo (teste ou ao vivo). Com as duas, cartão, Apple Pay e Google Pay aparecem direto na página de doação. Só com a secreta, o botão leva para a página de pagamento da Stripe. Sem chave, a página avisa "Donations are not open yet". Chave restrita precisa de escrita em *PaymentIntents* e *Checkout Sessions*. Teste antes com `pk_test_`/`sk_test_`.
   - **Apple Pay** só funciona em site https com domínio registrado: na mesma aba, em *Apple Pay*, digite o domínio e registre. Não dá para testar em `localhost`.
5. **Novo gato** (4 etapas): link do vídeo → escolha das fotos (slide 1 e slide 2) → título, meta e história → nome da página (ex.: `cat003`) e publicar. A página fica em `/cat003`.
6. **Páginas**: lista as páginas criadas e permite editar texto, meta, fotos, link/chave Stripe própria, modelo, ou excluir (vai para `data/trash`).

Parâmetros de rastreio (`utm_*`, `ttclid`, `fbclid`, `gclid`, `campaign_id`…) são guardados na visita e seguem até o checkout e para os metadados do pagamento na Stripe.

## Estrutura

```
server.mjs          roteador HTTP (fino)
lib/config.mjs      configuração e variáveis de ambiente
lib/http.mjs        cabeçalhos de segurança, CSP, IP admin, CSRF, limite de requisições, JSON
lib/admin-api.mjs   API do painel (/api/*): analisar, publicar, páginas, configurações
lib/pages.mjs       leitura/edição/exclusão de páginas e fotos
lib/stripe.mjs      chaves (secreta + publicável), PaymentIntent, sessão hospedada, domínio do Apple Pay
lib/donate.mjs      rotas públicas POST /checkout/intent, /checkout/session, /checkout/confirm
lib/meta-purchase.mjs  evento Purchase (Meta) enviado só depois de verificar o pagamento na Stripe
lib/render-simple.mjs  modelo de página com dados reais (padrão)
lib/render.mjs      modelo antigo (clone) — contém valores fictícios, evite
lib/checkout.mjs    páginas /<slug>/donate e /<slug>/thanks (preenche views/)
views/              HTML do checkout e da página de agradecimento
template/checkout/  CSS, fontes e imagens do checkout (o JS do modelo antigo não é servido)
admin/              painel (HTML + css/ + js/ em módulos ES, sem dependências)
assets/             css/js públicos (page.css, share.js, utm.js, checkout.js, thanks.js, meta-pixel.js)
sites/              páginas publicadas        data/  chaves, jobs, lixeira (não versionar)
test/               testes (backend + navegador)
```

## Testes

- `npm test` — 83 testes de integração que sobem o servidor de verdade (com Stripe falsa e pastas temporárias): segurança, rotas públicas, painel, checkout, rastreio, edição de páginas.
- `npm run test:e2e` — Chrome sem janela, em dois roteiros. Painel (87 verificações): 4 etapas, edição, Pagamento, teclado, acessibilidade, celular, modo escuro, erros de console/CSP. Checkout (50): valores, Stripe.js falso (cartão, Apple/Google Pay, erros, agradecimento, celular). A Stripe real **não** é chamada nos testes. Capturas em `E2E_OUT` (padrão: pasta temporária). Use `CHROME_BIN` se o Chrome estiver em outro caminho.

## Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `ANTHROPIC_API_KEY` | geração dos textos |
| `ADMIN_IPS` | IPs que acessam o painel (o seu IP residencial pode mudar) |
| `TRUST_PROXY` | nº de proxies à frente do servidor (0 a 5; padrão 0). Use `1` **somente** atrás de um proxy (Render, nginx, Cloudflare); sem proxy, qualquer um forjaria o IP |
| `PUBLIC_URL` | endereço público para a Stripe devolver o doador (vazio = usa o Host da requisição) |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` | opcionais; normalmente as chaves ficam na aba Pagamento (`data/settings.json`, permissão 600) |
| `META_PIXEL_ID`, `META_ACCESS_TOKEN` | pixel da Meta nas páginas; com o token, a compra é enviada pelo servidor só depois de paga |
| `DATABASE_URL` | liga a persistência no banco (Supabase/Postgres): páginas e configurações salvas pelo painel sobrevivem a deploys no Render, que não tem disco permanente. Use um usuário do banco que só enxergue o schema `cats_rescue`. Sem ela, o app usa só o disco |
| `PAGE_TEMPLATE` | `simple` (só dados reais, recomendado). Qualquer outro valor usa o modelo antigo "clone", que tem valores fictícios |
| `CHECKOUT_RATE_MAX` | tentativas de checkout por minuto por IP (padrão 15) |
| `DATA_DIR`, `SITES_DIR`, `TEMPLATE_ASSETS_DIR` | trocam as pastas (usado pelos testes) |
| `ALLOWED_TIKTOK_ACCOUNTS`, `ORG_NAME`, `TIKTOK_PROFILE_URL`, `DONATION_URL`, `PORT` | identidade da ONG e porta |

## Segurança (resumo)

Painel só para IPs autorizados; escritas exigem mesma origem + JSON (anti-CSRF); CSP restritiva no painel, sem `innerHTML`; cabeçalhos `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`; arquivos estáticos protegidos contra `../`; chave Stripe nunca volta inteira para a tela; doador nunca vê erros internos; limite de tentativas no checkout; textos escapados nas páginas.

## Persistência no banco

Com `DATABASE_URL`, o servidor continua usando arquivos, mas copia para o banco cada página (HTML, `meta.json`, fotos) e as configurações (`settings.json`, deduplicação do Meta). Ao ligar, restaura do banco; o que só existe no disco (ex.: páginas do git) é enviado na primeira subida. O banco é a fonte da verdade: se a página existe lá, vale a do banco, então edite pelo painel, não pelo git. Excluir marca a página como excluída (ela não volta com o git) e guarda os arquivos na lixeira do banco (`slug~trash~data`). Em produção, se o banco não responder ao ligar, o servidor não sobe em vez de servir um site vazio. Tabelas: `cats_rescue.site_files`, `deleted_sites`, `kv`.
