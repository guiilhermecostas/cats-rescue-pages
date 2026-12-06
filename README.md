# Cats Rescue — gerador de páginas

Transforma um vídeo do TikTok em uma página pública de arrecadação (uma por gato), com checkout próprio na Stripe.

## Como usar

1. Copie `.env.example` para `.env` e coloque `ANTHROPIC_API_KEY` (ou rode `ant auth login`).
2. `.venv` já tem yt-dlp + ffmpeg. Reinstalar: `python3 -m venv .venv && .venv/bin/pip install yt-dlp curl_cffi imageio-ffmpeg`.
3. `npm start` e abra http://localhost:3000. O painel em `/` só abre para os IPs de `ADMIN_IPS`; os demais veem "Not Found".
4. **Pagamento**: aba *Pagamento* → cole a chave secreta da Stripe (`sk_live_…` ou `sk_test_…`). Sem ela o botão Donate mostra "Donations are not open yet".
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
lib/stripe.mjs      chaves e criação da sessão de checkout
lib/donate.mjs      POST /checkout/session (público)
lib/render-simple.mjs  modelo de página com dados reais (padrão)
lib/render.mjs      modelo antigo (clone) — contém valores fictícios, evite
lib/checkout.mjs    páginas /<slug>/donate e /<slug>/thanks
admin/              painel (HTML + css/ + js/ em módulos ES, sem dependências)
assets/             css/js públicos (page.css, share.js, utm.js)
sites/              páginas publicadas        data/  chaves, jobs, lixeira (não versionar)
test/               testes (backend + navegador)
```

## Testes

- `npm test` — 60 testes de integração que sobem o servidor de verdade (com Stripe falsa e pastas temporárias): segurança, rotas públicas, painel, checkout, rastreio, edição de páginas.
- `npm run test:e2e` — 85 verificações no Chrome sem janela: percorre as 4 etapas, edição, Pagamento, teclado, acessibilidade, celular, modo escuro, movimento/transparência reduzidos e erros de console/CSP. Capturas em `E2E_OUT` (padrão: pasta temporária). Use `CHROME_BIN` se o Chrome estiver em outro caminho.

## Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `ANTHROPIC_API_KEY` | geração dos textos |
| `ADMIN_IPS` | IPs que acessam o painel (o seu IP residencial pode mudar) |
| `TRUST_PROXY` | `1` **somente** atrás de nginx/Cloudflare (lê `X-Forwarded-For`); com `1` sem proxy, qualquer um forjaria o IP |
| `PUBLIC_URL` | endereço público para a Stripe devolver o doador (vazio = usa o Host da requisição) |
| `STRIPE_SECRET_KEY` | opcional; normalmente a chave fica na aba Pagamento (`data/settings.json`, permissão 600) |
| `PAGE_TEMPLATE` | `simple` (padrão, só dados reais) |
| `CHECKOUT_RATE_MAX` | tentativas de checkout por minuto por IP (padrão 15) |
| `DATA_DIR`, `SITES_DIR`, `TEMPLATE_ASSETS_DIR` | trocam as pastas (usado pelos testes) |
| `ALLOWED_TIKTOK_ACCOUNTS`, `ORG_NAME`, `TIKTOK_PROFILE_URL`, `DONATION_URL`, `PORT` | identidade da ONG e porta |

## Segurança (resumo)

Painel só para IPs autorizados; escritas exigem mesma origem + JSON (anti-CSRF); CSP restritiva no painel, sem `innerHTML`; cabeçalhos `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`; arquivos estáticos protegidos contra `../`; chave Stripe nunca volta inteira para a tela; doador nunca vê erros internos; limite de tentativas no checkout; textos escapados nas páginas.
