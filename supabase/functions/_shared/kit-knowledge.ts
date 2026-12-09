// Installation knowledge for each kit. Single source for the Copilot prompt
// and for the rule-based FAQ lookup (_shared/faq.ts). No runtime APIs here,
// so it can be unit-tested with plain Node.

// ── Kit knowledge base ───────────────────────────────────────────────────────
// Each kit's step-by-step implementation knowledge for the copilot
export const KIT_KNOWLEDGE: Record<string, { name: string; steps: string; tools: string; faqs: string }> = {
  kit_kit1: {
    name: "Atendente 24h no WhatsApp",
    steps: `PASSOS DE INSTALAÇÃO — KIT 1 ATENDENTE 24H:
1. Baixar a planilha de configuração em /kits/kit1-atendente-planilha.xlsx
2. Preencher a aba "Configuração": nome da empresa, setor, horário, serviços, preços, FAQ
3. Usar o template da aba "Instruções" para montar o system prompt do Claude
4. Baixar o blueprint em /kits/kit-atendente-blueprint.json
5. No Make.com: Cenários → Importar Blueprint → selecionar o arquivo JSON
6. No Z-API: criar conta em z-api.io, conectar o WhatsApp Business pelo QR code
7. No Make: configurar os 3 campos obrigatórios: ZAPI_INSTANCE_ID, ZAPI_TOKEN, ANTHROPIC_API_KEY
8. Colar o system prompt montado no passo 3 no campo indicado do cenário
9. No Z-API: Webhooks → On Message Received → colar a URL do webhook do Make
10. Ativar o cenário no Make e testar com outro número`,
    tools: `FERRAMENTAS NECESSÁRIAS:
- Make.com (gratuito — plano free suficiente até 1.000 operações/mês)
- Z-API (trial 5 dias gratuito em z-api.io — depois ~R$49/mês)
- Claude API (Anthropic) — ~R$0,01 por mensagem; chave em console.anthropic.com
- WhatsApp Business (número próprio já existente)`,
    faqs: `PROBLEMAS COMUNS:
- Bot respondendo a si mesmo em loop → ativar filtro isGroup=false E fromMe=false no Make
- Mensagens chegando mas não respondendo → verificar ANTHROPIC_API_KEY no Make (sem espaços)
- Z-API não recebe mensagens → reconectar o WhatsApp no painel do Z-API (QR code expira)
- Respostas genéricas → melhorar o system prompt com mais detalhes sobre a empresa`
  },
  kit_kit2: {
    name: "Follow-up Automático de Leads",
    steps: `PASSOS DE INSTALAÇÃO — KIT 2 FOLLOW-UP DE LEADS:
1. Baixar a planilha em /kits/kit2-followup-planilha.xlsx e copiar para o Google Drive
2. Anotar o ID da planilha (trecho entre /d/ e /edit na URL)
3. Baixar o blueprint em /kits/kit-followup-leads-blueprint.json
4. No Make: importar os 2 cenários do blueprint (Cenário A: boas-vindas, Cenário B: follow-up 24h/72h)
5. Conectar Google Sheets no Make com sua conta Google
6. Configurar ZAPI_INSTANCE_ID e ZAPI_TOKEN de cada cenário
7. No campo SPREADSHEET_ID dos cenários: colar o ID da sua planilha
8. Cenário A: disparar via webhook (colar URL no seu formulário/sistema de captação)
9. Cenário B: configurar schedule diário às 9h
10. Adicionar um lead de teste na planilha e executar o Cenário A manualmente para testar`,
    tools: `FERRAMENTAS NECESSÁRIAS:
- Make.com (gratuito)
- Google Sheets (gratuito)
- Z-API (~R$49/mês)
- WhatsApp Business (número próprio)`,
    faqs: `PROBLEMAS COMUNS:
- Cenário A não dispara → verificar se o webhook está ativo no Make (botão verde)
- Mensagem não chega ao lead → conferir formato do WhatsApp na planilha (+5511...)
- Follow-up enviado duas vezes → verificar se o status foi atualizado para "lembrete1_enviado"
- Google Sheets não conecta → revogar e reconectar a conta Google no Make`
  },
  kit_kit3: {
    name: "Agendamento Anti-No-Show",
    steps: `PASSOS DE INSTALAÇÃO — KIT 3 AGENDAMENTO ANTI-NO-SHOW:
1. Baixar a planilha em /kits/kit3-agendamento-planilha.xlsx e copiar para o Google Drive
2. Preencher a aba "Serviços e Horários" com seus serviços e duração
3. Baixar o blueprint em /kits/kit-agendamento-blueprint.json
4. No Make: importar os 2 cenários (Cenário A: lembrete 24h, Cenário B: lembrete 1h)
5. Configurar ZAPI_INSTANCE_ID, ZAPI_TOKEN e SPREADSHEET_ID em cada cenário
6. Cenário A: schedule diário às 8h (busca agendamentos para amanhã)
7. Cenário B: schedule a cada hora (busca agendamentos para a próxima hora)
8. Para cada novo agendamento: adicionar linha na planilha com Status = "agendado"
9. Testar: adicionar seu próprio número com data de amanhã, executar Cenário A manualmente`,
    tools: `FERRAMENTAS NECESSÁRIAS:
- Make.com (gratuito)
- Google Sheets (gratuito)
- Z-API (~R$49/mês)
- WhatsApp Business (número próprio)`,
    faqs: `PROBLEMAS COMUNS:
- Lembrete 24h não enviado → confirmar que o Status estava como "agendado" (não "Agendado" com maiúscula)
- Data não reconhecida → usar formato DD/MM/AAAA exatamente (ex: 26/05/2026)
- Horário não reconhecido → usar formato HH:MM exatamente (ex: 09:00, não 9h)
- Cenário B enviando fora do horário → verificar o filtro de janela de 50-70 minutos`
  },
  kit_kit4: {
    name: "Cobrança Amigável Automática",
    steps: `PASSOS DE INSTALAÇÃO — KIT 4 COBRANÇA AMIGÁVEL:
1. Baixar a planilha em /kits/kit-cobranca-planilha.xlsx e copiar para o Google Drive
2. Preencher: cliente, WhatsApp, valor, vencimento (DD/MM/AAAA), chave Pix, nº fatura
3. Baixar o blueprint em /kits/kit-cobranca-blueprint.json
4. No Make: importar os 2 cenários (Cenário A: vencimento, Cenário B: 3 e 7 dias)
5. Configurar ZAPI_INSTANCE_ID, ZAPI_TOKEN, SPREADSHEET_ID e SEU_NOME_EMPRESA
6. Cenário A: schedule diário às 8h
7. Cenário B: schedule diário às 9h
8. Para cada fatura: adicionar linha na planilha com Status = "pendente"
9. Testar: adicionar fatura com seu número e Vencimento = hoje, executar Cenário A`,
    tools: `FERRAMENTAS NECESSÁRIAS:
- Make.com (gratuito)
- Google Sheets (gratuito)
- Z-API (~R$49/mês)
- WhatsApp Business + chave Pix configurada`,
    faqs: `PROBLEMAS COMUNS:
- Cobrança não enviada → confirmar Status = "pendente" (minúsculo)
- Pix não aparece na mensagem → verificar coluna F da planilha (chave Pix sem espaços)
- Sequência enviada duas vezes → confirmar que Make atualizou o Status após cada envio
- Cliente pediu para parar → mudar Status para "cancelado" na planilha`
  },
  kit_kit5: {
    name: "Presença Social Automática",
    steps: `PASSOS DE INSTALAÇÃO — KIT 5 PRESENÇA SOCIAL:
1. Baixar a planilha em /kits/kit5-presenca-planilha.xlsx e copiar para o Google Drive
2. Preencher aba "Perfil da Empresa": tom de voz, público, hashtags, CTA, emojis
3. Preencher aba "Calendário": data, tipo de post, tema, canal (Status = "pendente")
4. Baixar o blueprint em /kits/kit-presenca-blueprint.json
5. No Make: importar o cenário
6. Configurar ANTHROPIC_API_KEY, SPREADSHEET_ID e colar o texto do "Perfil da Empresa" no campo PERFIL_EMPRESA
7. Schedule: 3x por semana (ex: Seg/Qua/Sex às 7h)
8. Ativar e executar uma vez manualmente para testar
9. Verificar coluna "Legenda Gerada" na planilha — a legenda deve aparecer em segundos
10. Opcional: conectar Buffer para publicação automática no Instagram`,
    tools: `FERRAMENTAS NECESSÁRIAS:
- Make.com (gratuito)
- Google Sheets (gratuito)
- Claude API (Anthropic) — ~R$0,01 por post
- Buffer (opcional, para publicação automática — plano gratuito para 1 canal)`,
    faqs: `PROBLEMAS COMUNS:
- Coluna "Legenda Gerada" vazia → verificar ANTHROPIC_API_KEY no Make
- Tom de voz errado → melhorar a aba "Perfil da Empresa" com mais exemplos do seu estilo
- Hashtags não aparecem → adicionar explicitamente no campo "Hashtags favoritas" do perfil
- Buffer não publica → reconectar conta Instagram no Buffer (token expira a cada 60 dias)`
  },
};
