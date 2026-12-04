# fdsFlix

Player de filmes e séries: busca no **TMDB** e reprodução do stream via
**VidLink Pro**, sem iframes e sem pop-ups.

![Player funcionando](docs/screenshot.png)

## Produção

| O quê | URL |
| :--- | :--- |
| App + API (Render) | <https://fdsflix-80ya.onrender.com> |
| Documentação viva | <https://fdsflix-80ya.onrender.com/api> |

O **mesmo serviço do Render** entrega a interface e a API — a Vercel é opcional.
Basta abrir <https://fdsflix-80ya.onrender.com> para usar o site.

## Modo direto no navegador (extensão — 0 Render)

Para o vídeo sair **direto do CDN do provedor para o navegador**, sem passar
pelo `/api/proxy`/`/hls` do Render, o repositório inclui a extensão
[`extension/`](extension/README.md). Ela instala regras
`declarativeNetRequest` que trocam o `User-Agent`, removem o `Referer`,
adicionam CORS e bloqueiam anúncios. Ela também bloqueia pop-ups/abas externas
dos players sem forçar o sandbox (e fecha abas que ficarem em branco). O backend
só devolve um JSON de ~1 KB com a URL original (`/api/stream?...&direct=1`).

```bash
# Chrome/Edge → chrome://extensions → Modo do desenvolvedor
# → Carregar sem compactação → selecione a pasta extension/
```

Sem a extensão, nada muda: o fdsFlix continua usando o proxy/transcodificação
do Render. Com ela, o player tenta primeiro o vídeo direto e só cai no Render se
o CDN/provedor recusar. Detalhes e limitações: [extension/README.md](extension/README.md).

## Proxy AdShield (remover anúncios de um site alvo)

O repositório também inclui o **`adproxy/`**, um serviço separado (Express +
Cheerio) que proxia um site configurável em `TARGET_ORIGIN`, remove scripts,
iframes e contêineres de anúncio, reescreve CSS/JS/imagens/iframes/HLS e
mantém o player funcionando. Ele **não** interfere no player do fdsFlix.

```bash
cd adproxy
cp .env.example .env   # defina TARGET_ORIGIN e PROXY_SECRET
npm install
npm start              # http://localhost:3000
```

O AdShield **não faz parte do blueprint padrão** (o alvo real é o próprio
fdsFlix, que não tem anúncios no HTML). Para usar em outro site, crie um serviço
separado com `rootDir: adproxy`, `npm ci`, `npm start` e
`healthCheckPath: /_adshield/health`. Detalhes: [adproxy/README.md](adproxy/README.md).

### Proxy do player na Vercel (sem extensão)

O AdShield também pode rodar como **função serverless na Vercel** (sem VM e sem
Render) para proxiar **só o HTML do player VidLink**. Ele injeta o bloqueio de
`window.open`/pop-ups e remove anúncios do HTML; o vídeo continua vindo direto
do CDN. É a opção automática para os PCs que não podem instalar extensão.

No Render do fdsFlix, configure:

```env
ADSHIELD_BASE_URL=https://seu-adshield.vercel.app
```

O embed VidLink passa a usar esse proxy e o sandbox é dispensado para ele (o
runtime do AdShield bloqueia os pop-ups). Passo a passo:
[adproxy/VERCEL.md](adproxy/VERCEL.md).

### Vidsrc sem anúncio (opcional, mesma Vercel)

Com `VIDSRC_PROXY_URL=https://seu-adshield.vercel.app` no Render, o Vidsrc vira a
primeira fonte da cascata: o `adproxy` extrai o HLS e entrega playlist e segmentos
(o CDN amarra o token ao IP, então o navegador não toca direto). Sem iframe, sem
anúncio, e o Render só devolve JSON. **Para voltar ao fluxo anterior, apague a
variável.** Detalhes e limites: [adproxy/VERCEL.md](adproxy/VERCEL.md). Para somar a banda de
várias Vercels e acompanhar o consumo numa barra: [docs/VERCEL-POOL.md](docs/VERCEL-POOL.md).

> **Não aponte o AdShield para o site fdsFlix inteiro.** O HTML do fdsFlix não
> tem anúncios no HTML e o vídeo não passa por ele; use o AdShield como proxy
> do player, não da aplicação toda.

### AdFallback (filmes e séries, último recurso) — rodízio de nós

O Render Free tem 5 GB/mês de saída, então o `/api/stream` **pula** qualquer fonte cujo vídeo
teria que passar por ele. Na prática isso deixa o Vidsrc (pelas Vercels/Wasmers da pool) como
única fonte entregável: se a pool inteira engasga por um minuto, o filme que o VidLink Pro já
tinha achado não toca e o site responde 503.

O **AdFallback** resolve isso com um **segundo conjunto** de nós do `adproxy` (fora do pool),
ligados com `MEDIA_PROXY=1`. Eles buscam a playlist/arquivo com o token deles e entregam ao
navegador; o Render continua só devolvendo ~1 KB de JSON. É o mesmo **rodízio** do pool do
Vidsrc: vários nós, cada um com a própria cota, o filme inteiro sai de um nó só.

```env
# No Render
ADSHIELD_FALLBACK_URLS=https://adfallback-a.vercel.app,https://adfallback-b.wasmer.app
ADSHIELD_FALLBACK_KEY=chave-do-kit          # = MEDIA_PROXY_KEY embutida no nó
```

- **Reuso da infra:** os próprios nós do pool do Vidsrc podem fazer os dois papéis — reenvie neles o
  kit novo (que liga `MEDIA_PROXY=1`) e cole as mesmas URLs em `ADSHIELD_FALLBACK_URLS`. Um nó, dois
  papéis, a mesma cota; o consumo entra nos dois medidores.
- **Nós de build antigo** (sem `/_adshield/media`) também são aproveitados: o AdFallback usa o
  `/_adshield/r/<token>` deles para fontes HLS/mp4 que exigem **Referer** (AnimeFire e afins). Para
  VidLink (que recusa qualquer Referer) eles são pulados sem custo. Somar as URLs deles não atrapalha.
- **Kit pronto no site:** Configs → **“2b · AdFallback”** → baixar `.zip`. Ele já vem com
  `MEDIA_PROXY=1` e uma chave única embutidos; o `deploy-fallback.sh` publica na Vercel e o
  `Dockerfile` serve para Wasmer/VPS. Depois é só colar a URL e a chave no Render.
- **Desligado por padrão:** sem `ADSHIELD_FALLBACK_URLS`, nada muda. `ADSHIELD_FALLBACK=0`
  desliga sem apagar as URLs.
- **Só no fim da linha:** é chamado apenas quando a cascata termina sem nada entregável. Vale para
  filmes e séries. O caminho normal (Vidsrc na pool, borda Cloudflare, arquivo direto) continua
  sendo o primeiro e não muda.
- **Cobre todas as fontes:** VidLink Pro, AnimeFire, Embed.su etc. — a URL que a cascata achou
  é reescrita para passar pelo nó (playlist, chave, init map e segmentos, com `Range`).
- **Rodízio de verdade:** número em `ADSHIELD_FALLBACK_QUOTA_GB` (padrão 100) e, para nó que não
  é Vercel, `ADSHIELD_FALLBACK_QUOTAS=URL=GB`. O nó com mais folga é escolhido; nó que falhou
  (rede/5xx/tempo) vai para o fim por 90 s; o navegador informa os bytes de cada nó e alimenta a folga.
- **Teste controlado (área dev):** no painel Configs → “2b” (mesma senha de administrador, 118111) há o
  botão **Forçar por 15 min**: os filmes passam a sair sempre pelo AdFallback (a pool do Vidsrc é
  ignorada), para você ver o caminho no diagnóstico. Expira sozinho, não afeta séries e reiniciar o
  Render desliga. Para um título só: `?force=fallback` no `/api/stream` junto com `x-stats-key`.
- **Zero Render:** o vídeo sai do CDN para o nó e do nó para o navegador. Nó apontando para o
  próprio Render é recusado de propósito.
- **Não resolve tudo:** o CinePro embutido roda em `127.0.0.1` (fora do alcance do nó) e HEVC
  sem suporte no navegador ainda exigiria o ffmpeg do Render. Nesses dois casos o 503 continua,
  agora com o motivo no diagnóstico.

Manual e teste do nó: [adproxy/VERCEL.md](adproxy/VERCEL.md#segundo-projeto-adfallback-rodízio-de-nós).

## TV ao vivo (aba ao lado da lupa)

Canais de esportes, filmes, infantil e abertos com cascata própria de fontes, testadas de verdade antes de abrir. O
vídeo não passa pelo Render: HTTPS com CORS toca direto; o resto vai pela Vercel; páginas de player vão pelo AdShield
(sem anúncios). Como funciona, variáveis e limites: [docs/TV-AO-VIVO.md](docs/TV-AO-VIVO.md). **Reimplante cada Vercel do
pool** para ativar as rotas `/live/hls` e `/live/np`.

## Novelas (aba no menu, ligada pelo admin)

Catálogo de novelas com busca, temporadas e episódios em uma aba própria. O interruptor **Pública** fica no
cabeçalho do próprio painel (e também em **Site → "Aba Novelas"**): com ele desligado, só o admin vê a aba.
O vídeo é entregue pela **borda Cloudflare** (o mesmo Worker do relay): o Render só monta a playlist
(~KB) e os segmentos saem direto do Worker, com CORS — **0 byte no Render e sem nó do AdFallback**.
Sem borda, o admin ainda toca pelo Render e o visitante recebe um aviso neutro. Como a origem limita pedidos por IP (429), o servidor guarda o vídeo
resolvido por 6 h, junta pedidos iguais e repete a chamada pelo relay quando precisa. As abas **Catálogo / Logs** no topo (admin)
mostram o passo a passo da resolução, com ponto vermelho quando algo falha. Detalhes em `AGENTS.md`,
seção "Novelas".

## Dublados (aba em teste, ligada pelo admin)

Aba **Dublados** com os populares do TMDB (busque por nome ou **cole o link** de um filme do RedeCanais); ao abrir, o servidor procura
(slug + API do Dooplay) e lista os 6 servidores, com o `vidsrc.sh` marcado como dublado. Quando o RedeCanais limita a API, a aba ainda busca **outras fontes na web**
("assistir <título> online grátis dublado") e lista os canais dublados/legendados de outros sites.
O botão **“▶ Tocar dublado (extraído)”** extrai o HLS do player (Vidsrc, pedindo áudio PT-BR) e toca no
próprio painel, sem iframe e sem anúncios — testado tocando em Megamente e Duna. Os embeds do site ficam
como alternativa. Fica **desligada** para os visitantes até você ligar em
**Site → "Aba Dublados"**. Detalhes e o porquê de cada bloqueio: `AGENTS.md`, seção "Dublados".

## Como rodar

```bash
npm install
npm start
```

Abra <http://localhost:3000>.

> Requisito importante: **ffmpeg** instalado no sistema.
> ```bash
> sudo apt install ffmpeg     # Debian/Ubuntu
> sudo dnf install ffmpeg     # Fedora
> sudo pacman -S ffmpeg       # Arch
> ```
> O servidor usa o ffmpeg para converter o vídeo (o provedor entrega HEVC e a
> maioria dos navegadores no Linux/Windows não decodifica HEVC).

## O que estava quebrado (e o que foi feito)

| Problema | Causa | Correção |
| :--- | :--- | :--- |
| O vídeo nunca tocava | O CDN do provedor responde **HTTP 429** para qualquer requisição com `Referer`/`Origin` de outra origem. O navegador sempre envia esses cabeçalhos em `<video src="https://cdn...">`. | O vídeo agora passa por `/api/proxy`, que busca no CDN **sem** `Referer`/`Origin`, repassa `Range` (para buscar/avançar) e renova a URL assinada quando ela expira. |
| Tela preta mesmo com a URL certa | O provedor só entrega **HEVC** (`codecName: "hevc"`). Chrome no Linux, Firefox e Chromium não decodificam HEVC. | O servidor detecta o codec e converte para **H.264** em tempo real usando `ffmpeg`, servindo uma playlist **HLS** reproduzida pelo `hls.js` (local, em `public/vendor/`). |
| Legendas não apareciam | As legendas vêm em **SRT** (`application/x-subrip`), mas `<track>` só aceita **WebVTT**. | `/api/subtitle` baixa o SRT, converte para WebVTT e serve com `Content-Type: text/vtt`. |
| Player dependia de CDN externo | `hls.js` era carregado de `cdn.jsdelivr.net`. | `hls.js` agora é local (`public/vendor/hls.min.js`). |

Além disso, o CDN responde **HTTP 428** para `User-Agent` que comece com
`Mozilla` — o proxy usa um UA neutro. E se um navegador disser que suporta HEVC
mas reproduzir só o áudio (sem nenhum frame, `videoWidth === 0`), o player
detecta e refaz o pedido forçando a transcodificação para H.264.

## Cascata de Fallbacks (Multi-Provedor)

O fdsFlix utiliza uma **cascata de fallback inteligente**: ao buscar um título, o servidor testa os provedores em ordem de prioridade (o **VidLink Pro** é sempre o primeiro, como era antes) até encontrar uma URL de stream válida. Isso garante alta disponibilidade e cobertura que vai de lançamentos a novelas e filmes antigos.

| Provedor | Tipo | Foco |
| :--- | :--- | :--- |
| **VidLink Pro** | Extrator Nativo | Blockbusters e séries com múltiplas qualidades e legendas. |
| **CinePro Core** | API OMSS (`:3001`) | Agregador de 50+ provedores de streaming. |
| **CineWinx API** | Telegram Bridge (`:3002`) | Filmes antigos, clássicos e novelas brasileiras. |
| **Stream-Winx API** | FastAPI / Telethon (`:3004`) | Alternativa em Python para o canal CineWinx. |
| **Consumet API** | Scraper API (`:3003`) | FlixHQ, DramaCool (doramas e novelas asiáticas/latinas). |
| **Vidsrc Scraper** | Scraper HLS | VidSrc scraper via `@definisi/vidsrc-scraper`. |
| **Embed.su** | Scraper HLS | Bypass de Embed.su / vidsrc.rip. |
| **MegaMoviesLibre** | Libreflix API (`:3005`) | Produções brasileiras independentes e filmes cults de livre exibição. |

> Se os serviços auxiliares locais não estiverem rodando na máquina, a cascata passa por eles instantaneamente e usa os provedores online nativos (VidLink Pro, Vidsrc, etc.) sem travar nem degradar o tempo de resposta.

### Áudio dublado (PT-BR) — opcional

O provedor **Dublado PT** entra no fim da cascata e só existe quando `PT_DUB_API_BASE` está definido
(serviços comunitários tipo SuperFlixAPI usam formatos parecidos). Sem a variável ele **não aparece
nem no diagnóstico** — nada muda para quem já funciona. Formatos de resposta aceitos:
`{stream_url}`, `{url}`, `{data:{url}}`, `{sources:[{url}]}`, com `quality`/`qualidade` e
`subtitles`/`legendas`. Há também o **VidFast** nas opções de embed (iframe), útil no iPhone.

## Player alternativo (embed) — quando nenhuma fonte direta acha o título

Se a cascata direta não encontra o título, o player mostra uma barra com serviços de embed (Vidsrc, Vidsrc.cc, VidLink, VidFast, 2Embed, AutoEmbed, Embed.su). Eles abrem por ID do TMDB dentro de um `<iframe>`. **Nunca carregam sozinhos** (clique para abrir): são sites de terceiros, podem ter anúncios e não salvam o progresso. A lista fica em `EMBED_PROVIDERS` no `public/index.html`.

**Modo seguro (ligado por padrão):** o iframe roda com `sandbox` sem `allow-popups` e sem `allow-top-navigation`, então o player de terceiros não consegue abrir novas abas nem redirecionar a página. Alguns players detectam o sandbox e se recusam a tocar; nesse caso desligue a chave "Modo seguro" na barra (a escolha fica salva). Anúncios desenhados *dentro* do próprio player não dá para remover pelo site — para isso use um bloqueador (ex.: uBlock Origin) no navegador.

## CinePro Core embutido (50+ fontes) — opcional

No **Docker** (Render, VPS, compose) o fdsFlix baixa e compila o [CinePro Core](https://github.com/cinepro-org/core) e o sobe sozinho em `127.0.0.1:3001`. Quando o VidLink não acha o título, a cascata consulta o CinePro (`/v1/movies/:id`, `/v1/tv/:id/seasons/:s/episodes/:e`).

- O VidLink continua sendo o primeiro; o CinePro só entra se ele falhar. Nada muda para os títulos que já funcionavam.
- Vídeo, playlists HLS e legendas do CinePro saem por rotas **com token nosso** (`/api/proxy`, `/api/hls-proxy`, `/api/subtitle`). O `/v1/proxy` dele **não é exposto** (não assina as URLs; expor seria um proxy aberto).
- `GET /api/health` mostra `cinepro: { running, restarts, giveUp }`.
- **Validação de fontes:** o CinePro devolve várias fontes por título, e algumas têm a playlist liberada mas os segmentos recusados pela origem (403 em HTML). Antes de entregar ao player, o servidor baixa de verdade o começo do primeiro segmento de até 6 fontes em paralelo e usa a primeira que funcionar. Se nenhuma funcionar, devolve 404 limpo (e a barra de players alternativos aparece) em vez de deixar o player "armazenando buffer" para sempre.
- **Diagnóstico:** `GET /api/debug/hls` mostra, sem URLs nem tokens, a última consulta ao CinePro (cada fonte, aprovada ou não, e o motivo) e os últimos eventos da ponte HLS.
- **Memória:** é um segundo processo Node (~150–250 MB). No Render Free (512 MB) pode faltar RAM; se o serviço reiniciar, defina `CINEPRO_EMBEDDED=0`.
- **Licença:** PolyForm Noncommercial — só uso sem fins comerciais (veja `THIRD_PARTY.md`).
- Sem Docker (`npm start` local) nada disso roda e o comportamento é o de antes.

## Anime (AnimeFire, com dublado em português)

Para **animação japonesa** (TMDB: gênero Animação + origem JP), a cascata consulta o **AnimeFire** logo depois do VidLink. Não afeta filmes e séries comuns: para eles nem faz chamada.

- **Como acha o anime:** busca pelo título do TMDB (pt-BR, inglês e títulos alternativos), compara os nomes (ignora "Dublado", acentos e pontuação) e, em empate, prefere o que tem **dublado**.
- **Como acha o episódio:** converte temporada/episódio do TMDB para o número absoluto da série (soma das temporadas anteriores) e, se não achar, tenta temporada/episódio como o AnimeFire numera.
- **Áudio:** a faixa **dublada vem primeiro**; legendado é o reserva. Faixas marcadas offline são puladas.
- **Validação:** antes de entregar, o servidor baixa o começo do primeiro segmento. Se o CDN recusar, passa para a próxima fonte (CinePro etc.).
- **Segurança:** o vídeo sai pela ponte `/api/hls-proxy` com token, enviando o `Referer` que o CDN exige, **restrita ao domínio do CDN** (só https, sem IP literal, sem `localhost`, redirecionamentos conferidos salto a salto).
- **Diagnóstico:** `GET /api/debug/hls` mostra `ultimaConsultaAnime` (qual anime, episódio, áudio e o motivo se foi recusado).
- **Limitações honestas:** o AnimeFire lista títulos sem arquivo (episódios "offline"); animes que o TMDB divide em várias temporadas mas o AnimeFire em vários cadastros podem não casar; e se o site mudar a API, ajuste `ANIMEFIRE_API_BASE` / `ANIMEFIRE_SITE` ou desligue com `ANIMEFIRE_ENABLED=0`.
- O contrato da API foi mapeado a partir do [GoAnime](https://github.com/alvarorichard/GoAnime) (MIT). Veja `THIRD_PARTY.md`.

## Retomar de onde parou

O player guarda, no `localStorage` do navegador, **título, temporada/episódio e minuto** de cada coisa que você assiste. Nada vai para o servidor.

- Ao reabrir o site aparece **"Continuar assistindo"** (até 12 títulos, com barra de progresso). Clicar volta no episódio e no minuto certos (com 8 s de "rebobinada").
- Cada episódio lembra a própria posição: voltar ao episódio 5 retoma o episódio 5.
- Terminou o episódio? O "continuar" já aponta para o próximo. Filme concluído sai da lista.
- **Queda de conexão:** se a rede cair no meio, o player recria o stream do ponto onde parou — sozinho assim que a internet volta (até 5 tentativas, com espera crescente).
- Leve por desenho: grava no máximo a cada 5 s (e ao pausar/fechar a aba), guarda 40 títulos × 40 episódios e descarta o que tem mais de 120 dias.
- O progresso é por navegador/dispositivo (não sincroniza entre aparelhos).
- **Auto-próximo (opcional):** nas séries há uma chave **Auto-próximo** no player (desligada por padrão; a escolha fica salva). Ligada, ao terminar o episódio aparece uma contagem de 5 s (com **Cancelar**) e o próximo abre do início. Se o episódio seguinte não existir, tenta uma vez o episódio 1 da próxima temporada; se também não existir, para e avisa.

## Rotas da API

| Rota | Descrição |
| :--- | :--- |
| `GET /api/popular` | Populares (TMDB, cache de 30 min) |
| `GET /api/search?q=` | Busca no TMDB |
| `GET /api/stream?id=&type=&s=&e=&res=&start=&hevc=&direct=` | Escolhe stream direto ou HLS transcodificado, legendas e sessão; `direct=1` devolve a URL original para a extensão |
| `GET /api/proxy?t=` | Proxy do arquivo de vídeo (Range/206) |
| `GET /api/subtitle?t=&shift=` | Legenda em WebVTT (`shift` em segundos, opcional); o token da faixa "tradução automática" devolve a legenda já em PT-BR |
| `GET /api/season?id=&n=` | Episódios da temporada (nome, sinopse, duração, imagem) para a lista do player |
| `GET /hls/:id/index.m3u8` | Playlist HLS gerada pelo ffmpeg |
| `GET /api/health` | Status do servidor, ffmpeg e sessões ativas |

O parâmetro `hevc=1` é enviado pelo navegador quando ele declara suporte a HEVC;
nesses casos o servidor entrega o arquivo original (modo `direct`) e só usa
transcodificação quando necessário.

## Variáveis de ambiente (`.env`)

| Variável | Descrição | Padrão |
| :--- | :--- | :--- |
| `PORT` | Porta do servidor Express | `3000` |
| `TMDB_API_KEY` | Chave da API do TMDB (busca/populares) | — |
| `VIDLINK_KEY_HEX` | Chave XSalsa20 usada para cifrar o token do VidLink | já configurada |
| `VIDLINK_API_URL` | Endpoint do provedor | `https://vidlink.pro/api/b` |
| `PUBLIC_BASE_URL` | URL pública usada nas respostas (URLs absolutas) | derivada do request |
| `API_KEY` | Chave opcional para proteger a API | desativada |
| `ADSHIELD_FALLBACK_URLS` | Nós do AdFallback (adproxy com `MEDIA_PROXY=1`), separados por vírgula — rodízio do último recurso dos filmes | desligado |
| `ADSHIELD_FALLBACK_KEY` | Chave compartilhada com os nós (`MEDIA_PROXY_KEY` do kit) | vazia |
| `ADSHIELD_FALLBACK_QUOTA_GB` / `ADSHIELD_FALLBACK_QUOTAS` | Cota mensal de cada nó / cota por nó (`URL=GB`, tipo `VIDSRC_PROXY_QUOTAS`) | 100 GB |

## Estrutura

```
server.js              Express: rotas, montagem das respostas
lib/fallbackCascade.js Cascata de fallback multi-fonte (CinePro, CineWinx, Consumet, VidLink, Vidsrc, etc.)
lib/adshieldFallback.js AdFallback: rodízio de nós que entregam a mídia quando tudo mais falha
lib/novelasflix.js     Catálogo de novelas + resolução do HLS (aba Novelas)
lib/novelasMedia.js    Proxy de reserva da mídia das novelas (playlist/segmento)
lib/novelasEdge.js     Entrega das novelas pela borda Cloudflare (playlist + segmentos com CORS)
lib/streamExtractor.js Token cifrado + extração de qualidades e legendas
lib/proxy.js           Proxy de vídeo com Range e renovação da assinatura
lib/transcoder.js      Sessões HLS do ffmpeg (HEVC -> H.264) com limpeza automática
lib/subtitles.js       Conversão SRT -> WebVTT
adproxy/                Proxy AdShield (serviço separado; ver adproxy/README.md)
extension/              Extensão Chrome/Edge: vídeo direto no navegador + adblock
lib/registry.js        Tokens opacos para proxy e legendas
public/index.html      Interface (busca, catálogo e player)
public/novelas.js      Aba Novelas (grade, busca, episódios e player)
public/vendor/         hls.js local
public/config.js       URL do backend (gerado por scripts/write-config.js na Vercel)
scripts/write-config.js Gera o config.js a partir de API_BASE_URL
vercel.json            Build estático da Vercel (frontend)
Dockerfile             Backend com ffmpeg para Railway/Render/Fly.io/VPS
compose.yaml           App + healthcheck para rodar com docker compose
render.yaml            Blueprint do Render (fdsFlix Docker + AdShield Node)
deploy/oracle-setup.sh Setup da VM Oracle (Docker, firewall, Caddy)
docs/API.md            Documentação da API pública (usar em outros projetos)
docs/DEPLOY-ORACLE.md  Guia do Always Free (VM ARM + HTTPS grátis)
docs/DEPLOY-RENDER.md  Guia do Render + Vercel (passo a passo)
```

## Safari / iPhone

O CDN do VidLink entrega **HEVC com o sample entry `hev1`**, e o **Safari só toca HEVC marcado como `hvc1`**.
Por isso o filme abria no Chrome e não no iPhone. Duas correções (já no código):

- o detector de HEVC aceita a resposta `"maybe"` do Safari e assume suporte em Safari/iOS (antes ele
  concluía "sem HEVC" e o servidor tentava transcodificar sem necessidade);
- o nó do AdFallback troca os **4 bytes** `hev1` → `hvc1` dentro do `moov` **no próprio stream**
  (metadado, sem re-encode e sem gastar banda extra). O arquivo sai com o mesmo tamanho; o Safari toca.

O patch roda no nó, então **é preciso reenviar o kit** no nó de fallback para valer. Caminhos que
entregam HEVC `hev1` sem passar pelo nó (ex.: `/api/proxy` do Render) continuam limitados ao Chrome.

## Limitações

- A conversão HEVC → H.264 acontece em tempo real. Em CPUs modestas, 1080p pode
  engasgar; o teto padrão é **720p** e o modo automático usa **480p**. Para
  economizar CPU, o ffmpeg converte a partir da qualidade de origem mais baixa
  que ainda atende ao alvo (ex.: pedir 480p usa a origem 480p, não a 1080p).
- Enquanto a conversão não termina, a playlist é do tipo `EVENT`: dá para
  avançar/retroceder dentro do trecho já convertido. Ao terminar, vira VOD.
- O diretório `.tmp-hls/` guarda os segmentos temporários e é limpo
  automaticamente: ao fechar o player a sessão é encerrada, e sessões ociosas
  caem após 5 minutos.
- O campo **Início (min)** reinicia a conversão a partir do minuto informado —
  útil para conferir uma cena sem esperar o filme inteiro.

## Legendas

- **Automático:** ao usar o campo **Início (min)**, o backend desloca a legenda
  em `-start` segundos. Antes ela ficava exatamente o tempo do salto fora de
  sincronia (ex.: começar em 10 min deixava a legenda 600 s adiantada).
- **Idioma:** a barra abaixo do player tem um seletor **Legenda** (Desligada /
  Português / English / …), sincronizado com o menu CC. O padrão é **português (BR)**;
  quando o usuário escolhe outro idioma (ou desliga), a preferência fica salva no
  navegador (`localStorage`, chave `fdsflix.sub.pref`) e vale para todos os títulos.
- **Tradução automática (grátis, sem chave):** se a faixa não tem legenda em
  português, o servidor baixa a de origem (inglês de preferência), traduz **só o
  texto** de cada fala e serve como `Português (Brasil) · tradução automática`.
  Os tempos não são tocados, então a sincronia (e o ajuste manual) é idêntica à da
  original. Usa os endpoints gratuitos do Google Tradutor, com reserva automática
  entre eles; `LIBRETRANSLATE_URL` (opcional) adiciona uma instância LibreTranslate
  própria como 3º reserva. A tradução é feita só quando alguém abre a faixa e fica
  em cache. Se o provedor limitar, a legenda sai com o texto original nas falas que
  falharam (e não é guardada em cache, para tentar de novo). Código: `lib/translate.js`.
- **Manual:** a mesma barra tem o ajuste de **Sincronia**
  (`−0,5s` / `+0,5s` / campo livre / `0`). Valores positivos atrasam a legenda.
  O ajuste também é salvo por título e sobrevive a recarregar a página.
- O deslocamento é aplicado no servidor (`/api/subtitle?t=TOKEN&shift=1.5`), sem
  reiniciar o vídeo nem recarregar o stream.

## API pública (usar em outros projetos)

O backend também pode ser consumido por qualquer outro projeto. As respostas de
`/api/stream` já vêm com **URLs absolutas** (vídeo, playlist e legendas), então
basta tocar a URL devolvida.

```bash
curl "https://fdsflix-80ya.onrender.com/api/stream?id=603&type=movie&res=480&hevc=0"
```

```json
{
  "mode": "hls",
  "url": "https://fdsflix-80ya.onrender.com/hls/abc123/index.m3u8",
  "quality": 480,
  "captions": [{ "label": "Português", "srclang": "pt", "url": "https://fdsflix-80ya.onrender.com/api/subtitle?t=..." }]
}
```

Em outro projeto (navegador ou Node 18+):

```js
const res = await fetch('https://fdsflix-80ya.onrender.com/api/stream?id=603&type=movie&res=480&hevc=0');
const { mode, url, captions } = await res.json();
// mode === 'hls' -> toque com hls.js; mode === 'direct' -> <video src={url}>
```

- Documentação completa: [docs/API.md](docs/API.md)
- Documentação viva: <https://fdsflix-80ya.onrender.com/api>
- CORS liberado para qualquer origem
- `hevc=0` força H.264 (Chrome/Linux); `hevc=1` usa HEVC nativo (Safari/Windows)
- `API_KEY` (opcional): protege `/api/search`, `/api/popular` e `/api/stream`
  via header `x-api-key` ou `?key=`

## Deploy

### Modo atual: tudo no Render

O serviço `fdsflix` no Render roda o `Dockerfile` e serve **interface + API** na
mesma URL (<https://fdsflix-80ya.onrender.com>). Não é necessário criar nada na
Vercel.

Se quiser separar (UI na Vercel + API no Render), os arquivos `vercel.json` e
`scripts/write-config.js` já deixam isso pronto — veja `docs/DEPLOY-RENDER.md`.

### Por que não dá para rodar só na Vercel

O player depende de `ffmpeg` e de um **processo que gera a playlist HLS em disco
ao longo do tempo**. A Vercel roda funções serverless:

- não traz o binário do `ffmpeg`;
- o filesystem é somente leitura (só `/tmp`, efêmero e por instância);
- cada invocação é isolada — os segmentos gerados em uma não existem na outra;
- o limite de execução é de **300 s** no Hobby (800 s no Pro), e a instância
  escala a zero quando fica ociosa.

Ou seja: a Vercel serve bem o **frontend estático**, mas não o backend que
transcodifica e serve o vídeo.

### Arquitetura recomendada

```
Vercel  ──►  frontend estático (public/)
Railway / Render / Fly.io / VPS  ──►  Node + ffmpeg (este projeto inteiro)
```

#### 1. Backend (Railway, Render, Fly.io ou VPS)

O repositório já tem um `Dockerfile` com `ffmpeg` incluso e um `render.yaml`
(Blueprint) para subir no Render em poucos cliques.

- **Passo a passo do Render:** [docs/DEPLOY-RENDER.md](docs/DEPLOY-RENDER.md)
- **Passo a passo da Oracle (grátis):** [docs/DEPLOY-ORACLE.md](docs/DEPLOY-ORACLE.md)

Variáveis de ambiente do **backend**:

| Variável | Obrigatória | Descrição |
| :--- | :--- | :--- |
| `TMDB_API_KEY` | sim | chave do TMDB |
| `VIDLINK_KEY_HEX` | sim | chave XSalsa20 do VidLink |
| `VIDLINK_API_URL` | não | padrão `https://vidlink.pro/api/b` |
| `PUBLIC_BASE_URL` | não | URL pública do backend; se vazia usa `RENDER_EXTERNAL_URL` ou o request |
| `MAX_TRANSCODE_HEIGHT` | não | teto da conversão em pixels de altura (padrão `720`; use `360` no Free) |
| `MAX_SESSIONS` | não | conversões simultâneas (padrão `2`; use `1` no Free) |
| `API_KEY` | não | se definida, exige `x-api-key`/`?key=` nas rotas de entrada |
| `PORT` | não | Railway/Render injetam automaticamente |
| `NODE_ENV` | não | `production` |

> **Render Free = 0.1 CPU / 512 MB.** O cold start leva ~1 min (o app avisa na
> tela) e a conversão HEVC → H.264 **não acompanha em tempo real** nesse plano.
> Em navegadores que tocam HEVC (Safari, Windows com o codec) o modo `direct`
> não converte e o Free dá conta do proxy; no Chrome/Linux, prefira um plano com
> pelo menos 0.5–1 CPU (Render Starter/Standard, Railway, Fly.io) ou um VPS.

Teste: `https://SEU-BACKEND/api/health` deve responder
`{"ok":true,"ffmpeg":true,...}`.

O frontend mostra na tela o aviso **"Acordando o servidor…"** enquanto o Render
gratuito inicia, e um rodapé com o aviso de cold start quando `API_BASE_URL` está
configurada.

#### 2. Frontend (Vercel)

- Framework Preset: **Other**
- Build Command e Output Directory: já definidos no `vercel.json`
  (`node scripts/write-config.js` e `public`)

Variáveis de ambiente na **Vercel**:

| Variável | Obrigatória | Descrição |
| :--- | :--- | :--- |
| `API_BASE_URL` | sim | URL pública do backend (ex.: `https://fdsflix-api.up.railway.app`), sem barra no final |
| `API_KEY` | não | só se você ativou `API_KEY` no backend; fica visível no bundle (proteção leve) |

O `vercel.json` executa `scripts/write-config.js` no build, que gera
`public/config.js` com essa URL. As chaves (TMDB/VidLink) ficam **só no
backend** — a Vercel não precisa delas.

Se preferir não usar a variável, edite `public/config.js` à mão e remova o
`buildCommand` do `vercel.json`.

O backend libera CORS para qualquer origem, então o domínio da Vercel funciona
sem configuração extra.

> Se a sua intenção é subir tudo em um host só, use **Railway** ou **Render**
> (com o `Dockerfile`) e ignore a parte da Vercel — é bem mais simples.

#### Alternativa gratuita: Oracle Cloud Always Free

A Oracle dá uma VM ARM **2 OCPUs / 12 GB** (1.500 OCPU-horas + 9.000 GB-horas por
mês), com **10 TB/mês de saída** — de graça. É a opção mais forte para rodar o
`ffmpeg` sem pagar nada.

- Guia completo: [docs/DEPLOY-ORACLE.md](docs/DEPLOY-ORACLE.md)
- Setup automatizado da VM: `deploy/oracle-setup.sh`
- `compose.yaml` já pronto (app + healthcheck)
- HTTPS grátis com **Caddy + DuckDNS**

> Atenção: em 2026 a Oracle reduziu o Always Free de 4/24 para **2 OCPUs / 12 GB**.
> E ela pode recolher VMs ociosas; o guia explica como evitar (upgrade para
> Pay As You Go mantendo o Always Free em US$ 0).

| Onde | Envs |
| :--- | :--- |
| Vercel (frontend) | `API_BASE_URL` (e `API_KEY` se usada) |
| Render/Railway/Fly/VPS (backend) | `TMDB_API_KEY`, `VIDLINK_KEY_HEX`, `VIDLINK_API_URL` · opcionais: `API_KEY`, `MAX_TRANSCODE_HEIGHT`, `MAX_SESSIONS` |

### Segurança

- O arquivo `.env` **não** deve ir para o repositório (já está no `.gitignore`).
- O `.env.example` agora usa placeholders. Se você já publicou o repositório com
  a chave real do VidLink, **troque/rotacione essa chave**.
