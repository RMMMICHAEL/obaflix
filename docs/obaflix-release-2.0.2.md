# Obaflix 2.0.2 - plano de entrega e criterios de liberacao

## Decisao comercial aprovada em 28/11/2026

- Premium: R$ 10 por 30 dias, sem renovacao automatica.
- Site e APK externo: preservar Blackcat/Pix existente.
- Play: Google Play Billing e Blackcat/Pix por meio do programa oficial de escolha de faturamento, somente nos mercados e contas elegiveis.
- Usar a interface de escolha da Play para o programa aplicavel; nunca substituir a escolha obrigatoria por um botao Pix independente.
- Se a adesao ao programa nao estiver confirmada ou a Play nao oferecer a escolha alternativa, manter apenas Play Billing quando homologado. Nao presumir elegibilidade com base no idioma/IP.
- Preservar uma unica conta e os mesmos direitos; nao criar outro plano nem duplicar receitas.

## 1. Site (PR #104)
- [x] Remover redirect do Vercel; manter dominio www, regras OAuth e APIs.
- [x] CTA Android oficial Google Play; preservar TV e Windows.
- [x] Testes Windows, lint e CI (test, tsc, lint, build).
- [ ] Aprovar merge/deploy; smoke em producao nos dominios, Google login e links.

## 2. Android nativo (snapshot 3af775f, Play AAB 163)
- [x] Configuracao Vercel para catalogo, extrator/player e paginas legais.
- [x] Remover fallback de catalogo para dominios antigos; preservar armazenamento R2 do APK externo.
- [ ] Validar testes Android, compilacao e emulador/aparelho, inclusive login Google, busca, reproducao, perfil, anuncios, termos e exclusao.
- [ ] Atualizar versionName 2.0.2 e versionCode superior ao maior publicado, confirmado no Console.
- [ ] Preservar applicationId com.obaflix e assinatura; nao substituir versao antiga WebView.

## 3. Backend Premium (Issue #105, PR #106, rascunho)
- [x] Confirmado catalogo de producao: seja-premium, 1000 centavos BRL por 30 dias.
- [x] Verificacao Google Publisher v2, identidade opaca, fingerprint, estados e produto.
- [ ] Validar transacao atomica de pedido e assinatura, concorrencia e migration aditiva em banco isolado. Nunca ativar pelo JSON do cliente.
- [x] OAuth de service account, rota autenticada /api/billing/play, limites, bloqueio por flags de liberacao e consumo apos commit (testes simulados).
- [ ] Homologar credenciais e isolamento dos tokens em ambiente real; tratar recuperacao duravel e reconciliacao antes de habilitar.
- [ ] RTDN autenticada, conciliacao de pendentes/reembolsos/estornos e revogacao; validar cache, troca de conta e replay. Nunca encaminhar compras Play a Pix.
- [ ] Garantir que o preco real/mercado da Play corresponde ao produto; definir tratamento de impostos, regioes e valores financeiros reais antes de registrar vendas.
- [ ] Testar em banco real de homologacao (inclui locks, rollback e integridade), sem tocar producao.
- [ ] Nao ativar nenhuma rota de compra enquanto qualquer gate acima estiver pendente.

## 4. Checkout nativo Play
- [ ] Dependencia Billing suportada apenas na distribuicao Play; produto proposto obaflix_premium_30d (compra unica consumivel; quantidade 1).
- [ ] Obter ProductDetails e preco localizado da loja; usar ID opaco da conta vindo do backend.
- [ ] Reutilizar banner/tela Premium; preservar Pix externo e integrar a escolha oficial da Play conforme a elegibilidade. Nao liberar por estado local.
- [ ] Encaminhar purchaseToken ao servidor autenticado, tratar pendente/cancelado/offline e recuperar compras na retomada.
- [ ] Atualizar direitos em /api/billing/me; testar expirar apos 30 dias e voltar a exigir anuncios. Nao reduzir direitos de outros planos.
- [x] Contrato sandbox: somente Preview com OBAFLIX_AMBIENTE=teste, UUID do marcador conferido na transacao, contas permitidas e resposta TEST do Google. Producao recusa compras de licenca.
- [ ] Testar sandbox Play com contas de licenca e produto configurado, inclusive estorno, replay, troca de conta e compra duplicada.

## 4A. Blackcat/Pix na distribuicao Play - escolha de faturamento

- [ ] Confirmar inscricao do app com.obaflix no programa aplicavel ao Brasil e termos vigentes; nao ativar por mera configuracao local.
- [ ] Escolher versao de Billing Library suportada na data de publicacao e integrar a API de escolha aplicavel ao programa (UserChoiceBillingListener/enableUserChoiceBilling quando correspondente).
- [ ] Exibir a escolha oficial; abrir checkout Blackcat apenas apos retorno de escolha alternativa da Play, com produto elegivel e externalTransactionToken.
- [ ] Vincular token externo a conta autenticada, produto, pedido e transacao Blackcat no servidor. Persistir de forma protegida, impedir replay, evitar PII e nunca logar tokens.
- [ ] Isolar rota alternativa autenticada do checkout Pix comum; manter bloqueio das rotas legadas para a distribuicao Play. O token nao comprova pagamento.
- [ ] Confirmar Pix exclusivamente pela API/webhook Blackcat validado; reutilizar regras de ativacao e impedir duplicacao da assinatura.
- [ ] Registrar na mesma transacao do pagamento uma tarefa persistente de reporte ao Google; usar externalTransactionId unico e estavel, sem dados pessoais, com valor/impostos reais e horario do pagamento.
- [ ] Reportar compras alternativas em ate 24 horas via externalTransactions.createexternaltransaction; confirmar resultado, reconciliar respostas ambiguas, retentar sem duplicacao e alertar antes do prazo.
- [ ] Reportar estornos pela API de reembolso de transacoes externas; cancelar somente o beneficio correspondente e manter trilha de auditoria.
- [ ] Separar receita bruta, taxas Blackcat, taxa Google e valor liquido; validar tributacao e faturamento antes de ativar. Nao aplicar a taxa de 11% como constante universal.
- [ ] Validar suporte ao cliente, disputas, informacoes de pagamento, requisitos do programa e politica de privacidade.
- [ ] Testar escolha indisponivel, conta/regiao inelegivel, token invalido/reutilizado, Pix pendente, pago, expirado, estornado, indisponibilidade de reporte e repeticao de webhook.
- [ ] Homologar em ambiente isolado e na faixa de teste interno Play antes de qualquer liberacao. Flags de compra Play e Pix alternativo independentes e desligadas por padrao.

## 5. Publicacao (gates)
- [ ] Confirmar configuracoes Play Console, produto, permissao API e RTDN; segredos somente no servidor e nunca no Git.
- [ ] Homologar API/preview e banco isolado; gerar AAB assinado, executar suite e smoke em dispositivo.
- [ ] Aprovar deploy backend, aplicar migration com backup e plano de reversao, validar flag desativada.
- [ ] Publicar teste interno Play; homologar fluxo completo; aprovar rollout e ativacao gradual.
- [ ] Monitorar erros de login, reproducao, cobranca e direitos. Desligar flag se houver falha; preservar compras ja pagas e reconciliar estornos.

Nenhum merge, migration de producao, cobranca ou upload publico e autorizado por este documento. Rascunhos nao devem ser tratados como release pronta.

Referencias:
- https://developer.android.com/google/play/billing/integrate
- https://developer.android.com/google/play/billing/lifecycle/one-time
- https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.productsv2
- https://support.google.com/googleplay/android-developer/answer/13821247?hl=pt-BR
- https://support.google.com/googleplay/android-developer/answer/12570971?hl=pt-BR
- https://developer.android.com/google/play/billing/alternative/alternative-billing-with-user-choice-in-app
- https://developer.android.com/google/play/billing/outside-gpb-backend


## Variaveis novas (nomes apenas, nunca valores no Git)
- Producao: OBAFLIX_PLAY_CHECKOUT_ENABLED, OBAFLIX_PLAY_RELEASE_HOMOLOGATED (ambas desligadas ate homologacao).
- Credenciais por ambiente: OBAFLIX_PLAY_ACCOUNT_SECRET (aleatorio, >=32 bytes, distinto por ambiente), OBAFLIX_PLAY_SERVICE_EMAIL, OBAFLIX_PLAY_SERVICE_PRIVATE_KEY.
- Preview de teste: OBAFLIX_PLAY_SANDBOX_ENABLED, OBAFLIX_PLAY_SANDBOX_ORIGIN, OBAFLIX_PLAY_SANDBOX_ACCOUNTS (IDs internos de teste separados por virgula), OBAFLIX_AMBIENTE=teste, OBAFLIX_AMBIENTE_ID (UUID do marcador), NEXTAUTH_URL igual a origem de preview.
- A conta do banco precisa poder ler o marcador de teste; sem marcador ou permissao, nenhum direito e concedido. Nenhuma credencial real foi configurada neste trabalho.
- O sandbox aceita somente compras de licenca identificadas como TEST pela API Google. Os registros de pagamento nesse banco isolado sao simulacao, nunca receita de producao.
- Android: branch local work/native-play-sdk-20261128, commit f0bf03b, SDK Billing 9.1.0 e checkout nativo guardado. Ainda precisa compilar/testar, configurar build oficial de teste interno apontando para Preview e integrar escolha alternativa oficial com Blackcat. O APK de reproducao e independente.
