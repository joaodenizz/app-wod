# woD — PWA de treinos

App próprio (Next.js 14), cópia do espaço Muse **woD** na identidade
JOÃO DENIZ. Logo **wD** (w minúsculo, D maiúsculo) na fonte Deniz Display;
nome do app: **woD**.

- **Aluno** (abre pelo link, sem conta): aba **Treinos** (treino liberado de
  hoje + WOD do CrossFit do dia, só o treino e as variações) e aba
  **Ranking**, com ícones de linha fina estilo Instagram.
- **Timer flutuante**: botão “Iniciar treino” sobre a tela do treino abre o
  timer em menu flutuante, já setado no formato/duração definidos pelo
  professor na montagem/liberação (For Time/AMRAP/EMOM/Tabata, preparação de
  10s, bipes, rounds/reps, pausar, anterior/próximo). Ao finalizar, o
  resultado (tempo/rounds) entra sozinho no registro — o aluno só confirma
  o nome e envia. Não há timer no fim da tela.
- **Professor** (link menor no topo, senha criada no 1º acesso): **Montar**
  (nome, formato, duração do timer, prescrição, observações; editar/excluir
  os montados), **Biblioteca** (Hero/SmartWOD/WOD Generator/Do professor/WOD
  CrossFit, com busca e filtro) e **Gerador** estilo SmartWOD. Libera treino
  por data com pontuação (padrão 100) e duração do timer, e vê a semana.
- **WOD do dia**: rota de servidor `/api/wod-do-dia` busca
  `crossfit.com/workout`, extrai só o treino e as variações
  (Intermediate/Beginner) — sem texto explicativo/stimulus — e o cliente
  guarda cache; se a fonte falhar, mantém o último WOD salvo.
- **PWA**: manifest standalone, ícones 192/512/maskable (+ apple 180),
  service worker com cache offline do shell/estáticos.

## Rodar local

```bash
npm install
npm run dev     # http://localhost:3000
npm run build   # build de produção
npm run icons   # regenera os ícones (precisa de python3 + Pillow)
```

Sem nenhuma configuração o app já funciona com **localStorage** (dados só
neste aparelho): montar, liberar, registrar e ranking completos.

## Banco entre aparelhos (Supabase)

1. Crie um projeto em [supabase.com](https://supabase.com) (pode ser o mesmo
   do outro app — as tabelas aqui têm prefixo `wod_` e não colidem).
2. SQL Editor → cole e rode [`supabase/wod.sql`](supabase/wod.sql)
   (idempotente; cria `wod_workouts`, `wod_schedule`, `wod_results`,
   `wod_settings` e as policies RLS).
3. Project Settings → API: copie **Project URL** e a chave **anon public**.
4. Configure as variáveis (local em `.env.local`, na Vercel em
   Settings → Environment Variables):

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://SEU-PROJETO.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon public key>
   ```

5. Redeploy. A partir daí treinos liberados, resultados, ranking e a senha
   do professor valem entre aparelhos. Sem as variáveis, volta ao
   localStorage automaticamente.

> Segurança (fase simples, documentada no SQL): leitura pública e escrita
> anon controlada — o app confere a senha do professor (hash SHA-256 em
> `wod_settings`) antes de montar/liberar, mas quem tiver a anon key
> consegue escrever direto na API. Não guarde nada sensível nessas tabelas.
> Para resetar a senha do professor, apague a linha `professor_password`
> em `wod_settings` no painel e crie outra no 1º acesso.

## Publicar na Vercel

1. Suba esta pasta para um repositório GitHub próprio (ex.: `app-wod`).
2. Vercel → Add New Project → importe o repositório (framework Next.js é
   detectado; `vercel.json` já fixa a região `gru1`).
3. Se for usar Supabase, declare as duas variáveis acima antes do deploy.
4. Deploy → mande o link para os alunos. No celular, “Adicionar à tela de
   início” instala o PWA (standalone, ícone wD).

## Biblioteca (Hero / SmartWOD / WOD Generator)

Os treinos vêm de JSONs estáticos em `src/data/`:

- `src/data/hero.json`
- `src/data/smartwod.json`
- `src/data/wodgenerator.json`

Cada arquivo é um array de itens `{ name, format, prescription, notes, url,
key }` (aliases aceitos: `title`, `type`, `description`/`workout`/`text`,
`sourceUrl`, `id`). Arquivo `[]` = fonte vazia por enquanto; basta
substituir o JSON e fazer novo deploy — nenhum código muda. Ao liberar um
treino da biblioteca, um snapshot dele vai para a agenda, então ele aparece
para o aluno mesmo sem existir no banco.

## Estrutura

```
src/app/            layout (PWA/manifest), página, globals.css (paleta JOÃO DENIZ)
src/app/api/wod-do-dia/route.ts   busca/parse do WOD no crossfit.com
src/components/App.tsx            telas do aluno e do professor
src/components/Timer.tsx          timer estilo SmartWOD + config do treino
src/lib/store.ts                  Supabase ou localStorage (mesma interface)
src/lib/library.ts                importa/normaliza os JSONs da biblioteca
src/data/*.json                   hero / smartwod / wodgenerator
public/                           manifest, sw.js, ícones, fonte Deniz Display
supabase/wod.sql                  schema + RLS (idempotente)
scripts/generate-icons.py         gera os ícones wD
```

Paleta: creme `#F4F0E8`, vermelho profundo `#A61A2D`, marinho `#2B3A6E`,
tinta `#1E2430`, caramelo `#C19064`, areia `#E3D5BE` (um azul por tela;
versões de contraste no modo escuro).
