# Migração OpenBot → OpenClaw na VPS

## Estado em 29/11/2026

- OpenClaw `2026.11.6` e backend DigiBusca estão saudáveis na VPS; o backend
  publicado e o Worker informam a mesma revisão ativa.
- O WhatsApp Web do OpenClaw está pareado, conectado e saudável, sem erro nem
  tentativas de reconexão. O Gateway continua sem porta pública e mantém seus
  dados em volumes persistentes.
- O runtime OpenClaw está habilitado no backend. A extensão `digibusca-sync` do
  commit `48fc0ba` está carregada na geração 4 do Gateway. O plugin registra
  cinco hooks, incluindo `before_dispatch`, que envia mensagens de contatos à
  ponte antes do despacho normal do modelo. O Gateway aceita sessões isoladas
  `digibusca-outreach:` com `deliver: false`; o prefixo padrão `hook:` permanece
  autorizado. O endpoint de saúde retornou HTTP 200.
- As variáveis e flags diretas de Gemini/OpenBot foram removidas do ambiente do
  backend e o container foi recriado pela publicação do CI, permanecendo
  saudável. A configuração do modelo que o OpenClaw usa internamente foi
  preservada.
- A API da Evolution está parada, com reinício automático desligado. Seu
  endpoint retorna HTTP 410. O PostgreSQL legado da Evolution permanece ligado
  somente porque o backup diário o usa para criar o dump criptografado; volumes
  antigos foram preservados.
- A consulta de produção de 29/11 não encontrou conversa nem mensagem para o
  E.164 informado no teste. Há uma conversa antiga com número semelhante e 58
  mensagens, que não comprova a sincronização atual. O plugin ignora
  intencionalmente o número configurado como `OPENCLAW_OPERATOR_E164`; o teste
  precisa ser repetido com outro celular, que o usuário ainda não tem disponível.
- A sessão `Ola tudo bem` vista na interface autenticada do Gateway registra a
  troca de cortesia em 27/11, entre 11:20 e 11:24 BRT, sem oferta de ajuda na
  primeira resposta. Ela ocorreu antes do commit `27147fe`, às 16:58 de 27/11,
  que incluiu a regra de abertura; portanto, não é evidência de falha após essa
  correção. A sessão interna `playbook-smoke-20261127-greeting` gerou “Opa! Como
  posso te ajudar hoje?” em 11 segundos. Foi um smoke test do agente, sem envio
  de WhatsApp.
- A auditoria estática da ponte estreitou a hipótese para a conversa sem linha
  no CRM: o hook só chama o backend quando reconhece o canal WhatsApp e o
  remetente não é `OPENCLAW_OPERATOR_E164`. A checagem do operador retorna sem
  bloquear o modelo; já uma recusa do backend retorna `handled: true`, então o
  agente não produziria a resposta normal. Como o Cristhian respondeu e a
  consulta não achou a linha, a inferência é que a ponte passou sem sincronizar
  (canal não reconhecido ou remetente excluído como operador). A versão
  `2026.11.6` do OpenClaw fornece `channel` e `senderId` ao evento
  `before_dispatch`, e `channelId` e `senderId` ao contexto; a extensão local
  lê esses campos [no contrato da versão](https://github.com/openclaw/openclaw/blob/v2026.11.6/src/plugins/hook-types.ts#L370-L397).
  Ainda falta comparar o número testado ao operador configurado ou observar
  essa ramificação no Gateway; não alterar o filtro do operador para contornar
  a falta de outro celular.
- O playbook no Git está na versão `2026.11.27.1` e instrui o agente a oferecer
  ajuda já na primeira resposta a uma saudação. O smoke test confirmou a
  resposta desejada, mas não comprovou a versão efetivamente montada no
  Gateway; o CI consultado não publica os arquivos do playbook. Não há indicação
  de que seja necessário alterar o texto do playbook agora. O fluxo de rascunho
  CRM foi validado pela sessão autenticada do DigiBusca: abertura, follow-up e
  orientação em 17 segundos, sem enviar nem salvar mensagem automaticamente.
- A migration `028_remove_legacy_ai_providers.sql` foi aplicada manualmente no
  Supabase de produção em 29/11. A primeira tentativa foi revertida por uma
  violação da constraint de `response_provider`; a versão corrigida preservou
  as 55 execuções históricas, removeu os valores e objetos legados e passou nas
  verificações. Uma consulta somente de leitura ao `supabase_migrations.schema_migrations`
  em 29/11 retornou exatamente quatro registros: `20261103155207
  whatsapp_reply_automation`, `20261103155252 whatsapp_automation_fk_indexes`,
  `20261109160000 whatsapp_automation_response_mode` e `20261109163130
  whatsapp_automation_response_mode_safety_reset`, correspondentes às migrations
  locais 011, 012, 014 e 015. As outras 24 migrations locais (001–010, 013 e
  016–028) não aparecem no ledger; isso inclui versões cuja aplicação em
  produção é relatada neste documento. A execução manual da 028 não inseriu uma
  linha no histórico. A auditoria de metadados também encontrou ausente a função
  `public.reserve_google_api_usage(text)`, usada pelo backend para impor o limite
  mensal do Google Places. Em 29/11, foi restaurada manualmente apenas a definição
  da função e suas permissões, usando o SQL local da migration 006. Uma consulta
  somente de leitura confirmou a função presente, execução permitida a
  `authenticated` e negada a `anon` (`true / true / false`). A função não foi
  chamada na validação e nenhum uso foi contabilizado. A migration 006 segue
  ausente do ledger; essa verificação pontual não reconcilia as migrations
  ausentes nem valida todo o esquema e o comportamento relacionado às cotas.
  A restauração não adicionou uma linha ao histórico. A CLI e
  `supabase/config.toml` não estão disponíveis
  neste checkout. Além disso, os arquivos locais usam IDs sequenciais de 3
  dígitos, enquanto o Supabase compara timestamps de migrations de 14 dígitos.
  Normalizar os prefixos e comparar o estado real do banco antes de reparar o
  ledger; não executar `supabase db push` nem inserir linhas por suposição.
- A reconciliação do catálogo de produção em 29/11 encontrou as 17 tabelas
  públicas esperadas, todas com RLS ativo, 19 índices esperados, 10 policies
  finais e as constraints de checagem do estado OpenClaw. As 18 funções do
  conjunto final estão presentes; as de fila, reserva por usuário, Calendar,
  follow-up e liquidação ficam restritas a `service_role`. `anon` não tem
  privilégios nas tabelas e `authenticated` não acessa tabelas de serviço. Os
  trechos SQL consultados confirmam dias úteis, janela 09:00–14:00, revisão de
  identidade, transporte `OPENCLAW_WEB` e liquidação idempotente vinculada a
  autorização explícita.
- A auditoria encontrou um perfil OpenClaw e uma configuração de prospecção
  ligados, apesar do reset da migration 024. Reapliquei no banco o reset das
  duas flags e da próxima data agendada. A leitura seguinte confirmou zero
  perfis ou configurações ativos, zero agendamentos e zero itens pendentes ou
  em envio/revisão. As 20 entregas históricas `sent` foram mantidas. Também
  foram confirmados o baseline Google de 403 requisições em `2026-09-01`, zero
  marcadores legados de consentimento, zero valores de provedor removido, zero
  tabelas/colunas antigas de OpenBot e Vault instalado.
- A checagem adicional do perfil encontrou uma aprovação de conteúdo antiga
  ainda preenchida após a desativação. Limpei `content_approved_at` conforme o
  reset da migration 015; a leitura posterior confirmou zero aprovações antigas.
  Também conferi 31 snapshots pelo PostgREST sem expor dados de clientes: todos
  têm `lead_data.id` correspondente a `lead_id`, e os snapshots não mínimos têm
  prazo de expiração.
- A função de trigger
  `public.enforce_whatsapp_prospecting_contact_review()` ainda tinha execução
  concedida por padrão a `PUBLIC`. Criei a migration local
  `029_restrict_contact_review_trigger_function.sql` para revogar essa
  execução de `PUBLIC`, `anon` e `authenticated`. Apliquei a revogação pelo SQL
  Editor do Supabase de produção em 29/11. A verificação confirmou execução
  efetiva negada a `anon`, `authenticated` e `service_role`; o trigger segue
  instalado. A mudança manual não criou entrada no ledger, que continua com
  quatro versões (011, 012, 014 e 015).
- Essa auditoria comprova o estado final observado e indicadores agregados,
  mas não a ordem em que as migrations foram executadas nem todas as
  transformações históricas. O ledger ainda tem quatro registros (011, 012,
  014 e 015); 24 migrations locais permanecem ausentes. Não preencher o ledger
  por suposição nem executar `supabase db push` antes da reconciliação
  migration por migration. A migration 029 foi executada manualmente, mas
  continua sem registro no ledger. Os prefixos sequenciais locais também não
  coincidem com os timestamps de 14 dígitos do Supabase.
- A fila de prospecção não foi acionada por esta implantação. Ela respeita os
  dias úteis, a janela das 9h às 14h (`America/Sao_Paulo`), os limites e os
  consentimentos já registrados.
- O timer diário de backup permanece ativo. A execução manual de 28/11 incluiu
  o snapshot OpenClaw verificado pelo CLI oficial; os quatro arquivos `.age`
  passaram por checksum e conferência do cabeçalho criptografado. A instância
  antiga do OpenBot WhatsApp foi excluída do conjunto de backup, mas seus dados
  não foram apagados.

## Arquivos de implantação

- `openclaw.compose.yaml`: Gateway principal do Cristhian, imagem oficial
  fixada por digest, estado persistente, sem porta pública e ligado ao backend
  DigiBusca pela rede privada. O entrypoint oficial do container é preservado.
- `openclaw-workspace/extensions/digibusca-sync`: plugin do OpenClaw que passa
  mensagens recebidas pela política do DigiBusca, bloqueia saídas sem uma
  resposta ativa ou reserva da fila e sincroniza o histórico após o envio.
- `openclaw-workspace/openclaw.config.example.json5`: configuração do MCP,
  permissões do plugin, política de ferramentas limitada e webhook privado que
  acorda o Cristhian para cada item autorizado da fila.
- `openclaw.env.example` e `openclaw-backend.env.example`: modelos separados
  para credenciais do Gateway e do backend.
- `openclaw-workspace/AGENTS.md`: perfil inicial do Cristhian em PT-BR.
- `backup-evolution.sh`: cria o dump do Postgres legado, arquiva o OpenBot Ops,
  cria e verifica o snapshot oficial do OpenClaw, transmite os dados diretamente
  para criptografia com `age` e conserva 14 dias. Não inclui a instância antiga
  do OpenBot WhatsApp.

## O que a troca resolve — e o que precisa ser integrado

O OpenClaw pode possuir a sessão WhatsApp Web e receber/enviar mensagens por QR.
Isso remove a Evolution como transportadora da sessão do WhatsApp. Ainda será
uma sessão WhatsApp Web que pode desconectar, precisar de novo pareamento ou
ficar sujeita às regras do WhatsApp.

O Cristhian no OpenClaw será o agente principal, ligado ao WhatsApp pelo QR.
O servidor MCP privado do DigiBusca e o plugin de sincronização já foram
preparados no código. O OpenClaw poderá consultar e atualizar a carteira,
buscar empresas sem site e preparar contatos pela fila. Para responder ou
iniciar um contato, o plugin pede autorização ao backend: resposta exige uma
conversa ativa, aprovações vigentes e ausência de pausa/descadastro; primeiro
contato exige um item reservado na fila e autorização do titular ou consentimento
explícito registrado pelo contato. Os dois estados ficam separados; opt-out
sempre bloqueia o envio.
O backend continua como camada de dados e regras, sem criar um segundo agente.

Quando a prospecção estiver ativa e a conexão for `OPENCLAW_WEB`, o backend
processará um único contato elegível por ciclo. Ele reserva o item e envia uma
execução isolada ao webhook interno do Gateway; o Cristhian usa a ferramenta
nativa do WhatsApp para mandar exatamente a mensagem preparada. O plugin autoriza
o destinatário/texto e conclui a fila somente após a confirmação do WhatsApp.
Resultados incertos viram `unknown` e não são reenviados automaticamente, para
evitar duplicidade. O webhook usa token próprio e só fica acessível pela rede
privada entre backend e Gateway.

O MCP atual do Dokploy é administrativo e não deve ser conectado ao Cristhian.
Isso não o separa do WhatsApp ou do DigiBusca: o único agente Cristhian recebe
as ferramentas de CRM e prospecção necessárias por uma conexão privada. O
Gateway e a VPS não ficam expostos na internet. O backend valida conta, fila,
opt-out, janela e limites; uma mensagem de cliente não pode ampliar esses
limites nem iniciar uma campanha em massa.

## Próximas verificações

1. Conferir no Gateway se os arquivos montados correspondem à versão
   `2026.11.27.1` do repositório. Se estiverem desatualizados, publicar juntos
   `AGENTS.md`, `SOUL.md`, `PLAYBOOK_VERSION` e `PLAYBOOK_CHANGELOG.md`, recriar
   somente o Gateway para atualizar os mounts de arquivo e verificar a versão
   antes de um novo teste de saudação.
2. Quando houver outro celular disponível, confirmar que o remetente não é o
   número `OPENCLAW_OPERATOR_E164` e validar a conversa com o mesmo E.164 no
   histórico do CRM. Se não aparecer, conferir os logs do hook sem registrar
   conteúdo de mensagens ou credenciais.
3. Comparar o estado real do banco com as 24 migrations locais ausentes do
   ledger e normalizar seus prefixos para timestamps antes de voltar a usar a
   CLI. A consulta de 29/11 confirmou quatro registros remotos, correspondentes
   às migrations 011, 012, 014 e 015, mas os timestamps remotos não coincidem
   com os IDs sequenciais dos arquivos locais. A CLI e `supabase/config.toml`
   não estão disponíveis neste checkout; não executar `supabase db push` nem
   preencher o histórico por suposição.
   Manter respostas automáticas e prospecção pausadas até validar a
   sincronização da conversa no CRM.

## Limite operacional da VPS

O plano da VPS tem 4 GB RAM e 2 vCPU. O Gateway OpenClaw está limitado a 1,5 GiB
e 0,75 CPU. Após a execução do backup, uma amostra mostrou ~863 MiB no Gateway,
1,9 GiB disponíveis no host e 738 MiB de swap em uso. O host não está no limite,
mas acompanhe memória e swap; o aviso de pressão registrado durante o backup
merece nova observação sob tráfego real.

O OpenClaw usa WhatsApp Web via Baileys e pareamento por QR, não a API oficial
da Meta. Essa é a sessão ativa da conta DigiBusca. O Gateway está saudável, o
WhatsApp aparece conectado sem reconexões e `digibusca-sync` está carregado.
Uma resposta real recebida após a correção do hook foi confirmada em 28/11.
Falta conferir a sincronização dessa conversa no histórico do DigiBusca.

## Backups

O arquivo `/var/backups/digibusca/evolution/20261128T195156Z` foi criado em
28/11. O CLI oficial verificou o snapshot OpenClaw antes da criptografia. Os
quatro arquivos `.age` passaram por SHA-256 e pelo cabeçalho
`age-encryption.org/v1`; todos estão `root:root`, modo `0600`. A rotina diária
retém 14 dias, e o timer segue ativo às 03:00 BRT. O snapshot contém a sessão
WhatsApp e credenciais: mantenha a chave privada fora da VPS e os arquivos
restritos; não os coloque no Git nem os envie a agentes.

## Transporte ativo

O OpenClaw é o único transporte WhatsApp em produção. A Evolution API está
parada e seu webhook antigo retorna HTTP 410. O Postgres da Evolution fica ativo
somente para preservar e copiar os dados legados no backup diário.
