# 🕵️ InSnitch — Instagram Follow, Unfollow & Mutuals Radar

Um aplicativo Web moderno com design idêntico ao **Instagram** para monitorar e analisar o histórico de **seguidores**, **quem deixou de te seguir (unfollows)**, **amigos mútuos**, **verificados VIP** e **fantasmas** de qualquer perfil público do Instagram, com relatórios gerados por Inteligência Artificial (**Google Gemini**).

Plataforma analítica com **API FastAPI** e **diagnósticos automatizados com IA**: snapshots e diffs de seguidores, gráficos de evolução, histórico local em SQLite e extensão Chrome/Edge para sincronização em 1 clique.

**Stack:** Python, FastAPI, Google Gemini SDK, Pydantic, SQLite, Chart.js, extensão Chrome/Edge.

---

## ✨ Funcionalidades Principais

* 🎨 **Interface Idêntica ao Instagram Web**:
  * Temas **Escuro** (`#000000`) e **Claro** com alternância instantânea.
  * Animação de Stories/Avatar em tempo real durante as varreduras.
  * Hub de métricas em 2 níveis harmônicos (Movimentações Recentes + Diagnóstico da Base).
* 👥 **Rastreamento de Diffs e Movimentações**:
  * 🟢 **Novos Seguidores**: Detecta quem começou a te seguir desde a última checagem.
  * 🔴 **Quem Deixou de Seguir (Unfollows Deles)**: Lista exata de quem parou de te seguir.
  * 🚶‍♂️ **Você Deixou de Seguir**: Registra contas que você removeu da sua lista de seguindo.
  * 🤝 **Amigos Mútuos**: Identifica conexões recíprocas (ambos se seguem).
  * ⚠️ **Não Te Seguem de Volta**: Lista quem você segue mas não é correspondido.
  * ⭐ **Seus Fãs**: Usuários que te seguem mas você não segue de volta.
  * 💎 **VIP / Selo Azul**: Filtra seguidores com selo oficial de verificação.
  * 👻 **Fantasmas / Sem Foto**: Auditoria de perfis inativos ou sem imagem de avatar.
* 🤖 **Análise Inteligente com Google Gemini**:
  * Diagnósticos de crescimento, retenção e dicas estratégicas em linguagem natural.
* 📈 **Gráficos Interativos (Chart.js)**:
  * Curva de evolução de seguidores ao longo do tempo através dos snapshots locais.
* 💾 **Histórico Seguro (SQLite)**:
  * Todos os dados são salvos localmente no seu computador com total privacidade.
* 🧩 **Extensão InSnitch (Chrome / Edge)**:
  * Sincronização em 1 clique direto da sua navegação no Instagram sem riscos de bloqueio.

---

## 🚀 Como Iniciar

1. Certifique-se de que o Python está instalado.
2. Abra o terminal nesta pasta e execute:
   ```bash
   python run.py
   ```
3. O painel abrirá automaticamente no seu navegador padrão em `http://localhost:8000`.

---

## 🧩 Extensão para Chrome / Edge (Sincronização 1-Clique com Zero Bloqueios)

Criamos uma extensão oficial para o seu navegador que aproveita a sua sessão diária ativa no Instagram:

1. Acesse `chrome://extensions` (ou `edge://extensions`) no seu navegador.
2. Ative a chave **"Modo do desenvolvedor"** no canto superior direito.
3. Clique em **"Carregar sem compactação"** (ou *Load unpacked*) e selecione a pasta:
   ```
   C:\Users\user\IdeaProjects\Follow\extension
   ```
4. Pronto! Ao abrir qualquer perfil no Instagram, clique no ícone da extensão para sincronizar com 1 clique para o seu Dashboard local!

---

## ⚙️ Configurações Opcionais

No painel, clique no menu **Configurações** (engrenagem no canto inferior esquerdo) para:
* Adicionar sua **Google Gemini API Key** (para gerar análises automáticas personalizadas).
* Inserir seu cookie `sessionid` do Instagram se desejar alternar para o **Modo Real**.
* Ativar **Sincronizar com a Muse** e informar um GitHub token (veja abaixo).

---

## 🤖 Sincronizar com a Muse (notificações de unfollow no chat)

A Muse é a assistente que avisa no chat quando alguém deixa de seguir
ou bloqueia. Ela roda na nuvem: não alcança o `localhost:8000` e não tem
webhook público. A ponte é este repositório: a extensão (ou o backend)
envia o snapshot completo de seguidores para
`data/muse_snapshot.json` via GitHub Contents API, e a Muse lê esse
arquivo nas varreduras das **09h e 19h**, compara com o anterior e avisa
quem sumiu, com nome, @ e link do perfil.

### Como ativar

1. Crie um **fine-grained Personal Access Token** em
   https://github.com/settings/tokens?type=beta com acesso **somente**
   ao repositório `LuizAppelt/InSnitch` e permissão
   **Contents: Read and write**. Guarde-o só localmente.
2. **Na extensão** (recomendado): abra o perfil no Instagram, clique no
   ícone do InSnitch, marque **Sincronizar com a Muse** e cole o token.
   O token fica só em `chrome.storage.local` — nunca é enviado ao
   dashboard nem commitado. Depois sincronize em modo **Completo** ou
   **Seguidores** (o modo "Quem Segue" não traz seguidores e o sync é
   pulado de propósito, para não apagar o snapshot anterior).
3. **Ou no backend**: copie `.env.example` para `.env`, preencha
   `GITHUB_TOKEN=...` e `MUSE_SYNC_ENABLED=true`, ou informe o token nas
   Configurações do dashboard. Depois:
   ```bash
   curl -X POST http://127.0.0.1:8000/api/muse-sync \
     -H "Content-Type: application/json" \
     -d '{"username": "luiz.appelt"}'
   ```
   Para só conferir o JSON (sem enviar ao GitHub):
   `GET /api/profiles/luiz.appelt/muse-snapshot`.

### Formato do snapshot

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

### Por que a lista completa importa

A API que a Muse usava antes devolvia só **605** seguidores de
@luiz.appelt, enquanto o perfil mostra **672** e a lista na web traz
**673** — 68 seguidores só aparecem na web. A extensão lê a lista
completa com a sessão logada no Chrome (fetch dentro da página, com
`credentials: include` e o `csrftoken`), por isso o snapshot dela cobre
os 68 que a API não vê. Dedup é só por username exato: `dixx.docaju` e
`dixx_docaju` são duas contas diferentes e as duas entram na lista.

### Limitações honestas

* O endpoint `/api/v1/friendships/<id>/followers/` é interno e não
  documentado: a Meta pode mudar o formato, os hashes GraphQL ou passar
  a exigir verificação. Se a leitura voltar vazia, recarregue o
  Instagram logado e tente de novo; não tente burlar checkpoint.
* Navegar direto para o endpoint devolve `{"message":"useragent mismatch"}`.
  A extensão nunca faz isso: ela usa fetch dentro da página logada.
* Uma lista vazia nunca sobrescreve o snapshot anterior — nem na
  extensão, nem no backend — para não gerar falsos unfollows.
* Nunca commite `.env`, token, cookie `sessionid` ou o banco
  `data/*.db`. O token da Muse só vive no seu navegador / `.env` local.
