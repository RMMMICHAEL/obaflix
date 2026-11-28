# Obaflix 2.0.2 - plano de entrega e criterios de liberacao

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
- [ ] OAuth de service account no servidor, flag desligada por padrao, endpoints autenticados/rate limit e isolamento dos tokens; consumo apos commit com retentativa.
- [ ] RTDN autenticada, conciliacao de pendentes/reembolsos/estornos e revogacao; validar cache, troca de conta e replay. Nunca encaminhar compras Play a Pix.
- [ ] Garantir que o preco real/mercado da Play corresponde ao produto; definir tratamento de impostos, regioes e valores financeiros reais antes de registrar vendas.
- [ ] Testar em banco real de homologacao (inclui locks, rollback e integridade), sem tocar producao.
- [ ] Nao ativar nenhuma rota de compra enquanto qualquer gate acima estiver pendente.

## 4. Checkout nativo Play
- [ ] Dependencia Billing suportada apenas na distribuicao Play; produto proposto obaflix_premium_30d (compra unica consumivel; quantidade 1).
- [ ] Obter ProductDetails e preco localizado da loja; usar ID opaco da conta vindo do backend.
- [ ] Reutilizar banner/tela Premium; separar Pix (APK externo) de Play. Nao liberar por estado local.
- [ ] Encaminhar purchaseToken ao servidor autenticado, tratar pendente/cancelado/offline e recuperar compras na retomada.
- [ ] Atualizar direitos em /api/billing/me; testar expirar apos 30 dias e voltar a exigir anuncios. Nao reduzir direitos de outros planos.
- [ ] Testar sandbox Play com contas de licenca e produto configurado, inclusive estorno, replay, troca de conta e compra duplicada.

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
