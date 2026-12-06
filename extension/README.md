# InSnitch — Extensão (Chrome / Edge)

Sincroniza seguidores e quem o perfil segue direto da sua navegação no
Instagram para o dashboard local InSnitch (`http://localhost:8000`), em
1 clique. Opcionalmente, sincroniza também com a **Muse** (assistente),
que avisa no chat quando alguém deixa de seguir / bloqueia.

## Instalar

1. Acesse `chrome://extensions` (ou `edge://extensions`).
2. Ative o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione
   esta pasta `extension/`.
4. Abra um perfil no Instagram (ex.: https://www.instagram.com/luiz.appelt/)
   logado, clique no ícone do InSnitch e em **Sincronizar com InSnitch**.

## Como a leitura funciona (leitura completa)

* A extensão roda **dentro da página logada** (`content.js`, `fetch`
  com `credentials: 'include'`), usando os cookies da sessão ativa e o
  `csrftoken`. Não pede senha e não navega direto para o endpoint da API
  (navegação direta devolve `{"message":"useragent mismatch"}`).
* Endpoint principal:
  `GET /api/v1/friendships/<user_id>/followers/?count=50&max_id=<cursor>&search_surface=follow_list_page`,
  com headers `X-IG-App-ID: 936619743392459`,
  `X-Requested-With: XMLHttpRequest` e `X-CSRFToken`. Há rotas de
  fallback (REST pura, `i.instagram.com`, GraphQL) caso a principal
  falhe, mas a primeira que devolver usuários vence.
* Paginação: 50 por página, pausa de **~800 ms** entre páginas, para
  quando `next_max_id` vier vazio/repetido ou a página não trouxer
  usuário novo. Limite de segurança: **5.000** usuários.
* Dedup só por **username exato** (minúsculo). `dixx.docaju` e
  `dixx_docaju` são duas contas diferentes e as duas são mantidas.
* Se o Instagram responder 401/403 ou devolver a página de login /
  checkpoint, a extensão mostra: recarregue o Instagram logado (F5) e
  tente de novo. Não há tentativa de burlar verificação.
* Uma lista vazia nunca é enviada como se fosse real: se o perfil tem
  mais de 10 seguidores e a leitura voltar 0, a sincronização é
  cancelada com erro claro.

## Sincronizar com a Muse (opcional)

A Muse não alcança `localhost:8000` e não tem webhook público. A ponte
é o GitHub: a extensão envia o snapshot completo para
`data/muse_snapshot.json` no repo `LuizAppelt/InSnitch`, e a Muse lê
esse arquivo nas varreduras das 09h e 19h e avisa no chat quem sumiu.

1. Crie um fine-grained Personal Access Token em
   https://github.com/settings/tokens?type=beta, com acesso **somente**
   ao `LuizAppelt/InSnitch` e permissão **Contents: Read and write**.
2. No popup da extensão, marque **Sincronizar com a Muse** e cole o
   token. Ele fica só em `chrome.storage.local` (nunca vai para o
   dashboard, nunca é commitado).
3. Sincronize em modo **Completo** ou **Seguidores**. O modo "Quem
   Segue" não traz seguidores, então o sync com a Muse é pulado de
   propósito — uma lista vazia nunca sobrescreve o snapshot anterior.
4. Confira o arquivo em
   https://github.com/LuizAppelt/InSnitch/blob/main/data/muse_snapshot.json
   — o `count` deve ficar perto do contador do perfil (ex.: ~672–673
   para @luiz.appelt, que a API antiga só via 605).

Formato enviado (`extension/muse_sync.js`, mesmo do backend):

```json
{
  "checked_at": "2026-12-06T12:00:00-03:00",
  "account": "luiz.appelt",
  "source": "insnitch-extension",
  "count": 673,
  "profile_follower_count": 672,
  "followers": [
    {"username": "ana", "full_name": "Ana", "profile_url": "https://www.instagram.com/ana/"}
  ]
}
```

## Arquivos

* `manifest.json` — Manifest V3; permissões `activeTab`, `scripting`,
  `storage`; hosts `instagram.com`, `api.github.com` (só para o sync
  com a Muse) e `localhost:8000`.
* `content.js` — coleta na página logada (perfil + seguidores/seguindo).
* `popup.html` / `popup.js` / `popup.css` — popup, envio ao dashboard
  (`POST /api/extension/import`) e opt-in da Muse.
* `muse_sync.js` — monta o snapshot da Muse e envia ao GitHub
  (GET do SHA atual + PUT na Contents API).
