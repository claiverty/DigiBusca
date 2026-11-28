# Rascunhos de abordagem com OpenClaw

O DigiBusca pede um rascunho ao Gateway OpenClaw numa sessão isolada, usando apenas as informações do lead e o contexto que o usuário preencheu. O OpenClaw devolve o texto ao backend; o DigiBusca valida estrutura, fatos comerciais e limite de tamanho antes de exibir o resultado.

Esse fluxo não envia mensagens ao lead. A pessoa revisa o texto e decide se vai copiá-lo para a abordagem. Se o Gateway estiver indisponível ou a resposta não passar pelas validações, o painel oferece o modelo seguro local.

## Configuração

- O backend precisa ter `OPENCLAW_GATEWAY_HOOK_URL` e `OPENCLAW_GATEWAY_HOOK_TOKEN` configurados, junto dos valores de identidade e autorização já usados pela ponte OpenClaw.
- A configuração OpenClaw precisa permitir chaves de sessão solicitadas pelo hook e aceitar o prefixo `digibusca-outreach:`. Veja `ops/hostgator/openclaw-workspace/openclaw.config.example.json5`.
- A extensão `digibusca-sync` recebe o resultado final do agente e o envia à rota interna do backend usando o token da ponte. Essa sessão bloqueia chamadas a ferramentas, então o rascunho não pode enviar WhatsApp nem executar ações MCP.
- O Worker encaminha `/api/ai/outreach` e `/api/ai/outreach/:id` ao backend privado. O navegador consulta o estado até o rascunho concluir.

## Operação

1. Revise o lead, o serviço, a etapa da conversa e a resposta mais recente informada pelo usuário.
2. Se a etapa envolver preço, prazo ou outra condição, informe primeiro os termos já aprovados.
3. Clique em **Gerar com OpenClaw**, revise a abordagem e use **Usar na abordagem** apenas se o texto estiver correto.
4. Se o OpenClaw não responder, use **Usar modelo seguro** e revise o texto gerado localmente.

Os rascunhos válidos ficam em cache por lead e contexto. Eles não autorizam contato, não alteram consentimento e não entram na fila de prospecção.
