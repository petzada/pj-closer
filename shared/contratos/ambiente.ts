// Recursos, variáveis e segredos dos Workers. Fonte: `wrangler.jsonc`, `motor/wrangler.jsonc` e o
// passo de segredos de `.github/workflows/deploy.yml`. Mudar aqui é
// tarefa serial.
import type { Ai, D1Database, Queue } from '@cloudflare/workers-types'
import type { EventoDoMotor } from './eventos'

/** O que os dois Workers têm. O código de `shared/` só pode depender disto. */
export interface AmbienteComum {
  DB: D1Database
  /** Produtor da fila de avisos (`pj-closer-avisos`). Só o motor consome. */
  FILA_AVISOS: Queue<EventoDoMotor>

  // Variáveis
  SITE_URL: string
  MOTOR_URL: string
  WHATSMIAU_BASE_URL: string
  /** Modelo de IA em uso (`IdDoModelo`). O fundador escolhe no marco A. */
  MODELO_DE_IA: string
  /**
   * Endereço da API da Woovi (Pix Automático). Em `vars` nos dois Workers: produção
   * (`https://api.woovi.com`), com as chaves reais (decisão do fundador, TS7e). Sem a variável, o
   * cliente da Woovi usa o endereço padrão dele, que é o mesmo.
   */
  WOOVI_API_URL?: string
  /**
   * Remetente dos e-mails (T47), `Nome <endereco@dominio>`, com o domínio verificado na
   * MillionSend. Em `vars` nos dois Workers. Sem ele, o e-mail fica desligado (melhor-esforço).
   */
  EMAIL_REMETENTE?: string
  /**
   * Commit publicado, gravado pelo deploy (`--var COMMIT:<sha>`, ver `.github/workflows/deploy.yml`)
   * e mostrado no `/saude` dos dois Workers. Fora do deploy (testes, desenvolvimento), fica vazio.
   */
  COMMIT?: string
  /**
   * `dev` no ambiente de desenvolvimento (`env.dev` dos dois `wrangler.jsonc`); ausente em
   * produção. Vai como `environment` ao Sentry, para os erros de dev não se misturarem.
   */
  AMBIENTE?: 'dev'

  // Segredos obrigatórios
  WHATSMIAU_API_KEY: string
  /** Segredo no caminho da rota de avisos do provedor de WhatsApp. */
  WHATSMIAU_WEBHOOK_SECRET: string
  /** Raiz privada das integrações de e-mail. */
  EMAIL_WEBHOOK_SECRET: string

  // Segredos que entram com as tasks que os usam. Até lá ficam vazios em produção, e o código que
  // depende deles precisa falhar com mensagem clara quando faltarem.
  GOOGLE_MAPS_API_KEY?: string
  ANTHROPIC_API_KEY?: string
  DEEPSEEK_API_KEY?: string
  SENTRY_DSN?: string
  ABACATEPAY_API_KEY?: string
  ABACATEPAY_WEBHOOK_SECRET?: string
  WOOVI_APP_ID?: string
  WOOVI_WEBHOOK_PUBLIC_KEY?: string
  /** Chave da API da MillionSend (envio de e-mail, T47). Sem ela, nenhum e-mail sai. */
  MILLIONSEND_API_KEY?: string
  /**
   * Bot do Telegram que avisa o fundador (assinatura nova, número de cliente que caiu) e a conversa
   * que recebe os avisos. Só o motor usa. Sem os dois, os avisos ficam na fila e o erro aparece no
   * painel do motor.
   */
  TELEGRAM_BOT_TOKEN?: string
  TELEGRAM_CHAT_ID?: string
  /**
   * agentes.chat, a central do fundador no suporte ao vivo (`shared/agentes-chat`). Só o motor usa.
   * `URL` (MCP atrás do Cloudflare Tunnel) e `AGENTE` (handle do agente que recebe os casos) ficam
   * em `vars`; o token do MCP e o token de serviço do Cloudflare Access (`ACESSO_ID` e
   * `ACESSO_SEGREDO`) são segredos. Sem eles, o atendente de IA responde normalmente, mas o caso
   * não chega ao fundador: a tela oferece o WhatsApp de suporte e o erro aparece no painel do motor.
   */
  AGENTES_CHAT_URL?: string
  AGENTES_CHAT_AGENTE?: string
  AGENTES_CHAT_TOKEN?: string
  AGENTES_CHAT_ACESSO_ID?: string
  AGENTES_CHAT_ACESSO_SEGREDO?: string
  /**
   * Chave da cifragem (AES-GCM) do que a fase A guarda cifrado no banco: o token da agenda do
   * responsável (`agendas_conectadas`, E6) e o segredo do webhook da conta (`webhooks`, E8). Os dois
   * Workers usam: a interface cifra ao conectar ou cadastrar; o motor decifra para falar com a
   * agenda e assinar a entrega. Formato: 32 bytes aleatórios em base64; subchave por uso (HKDF) e
   * texto cifrado `v1:...`, em `./cifragem`. Sem ela, conectar agenda e cadastrar webhook falham
   * com mensagem clara. Trocar a chave invalida o que já está cifrado.
   */
  CHAVE_DE_CIFRAGEM?: string
}

/** Worker `pj-closer-motor`. */
export interface AmbienteDoMotor extends AmbienteComum {
  /** Workers AI: transcrição de áudio com o Whisper. */
  AI: Ai
  /**
   * Cliente OAuth do Google, o mesmo do login da interface, para o motor renovar o token da agenda
   * do responsável (horários livres, evento com o Meet, RF32; E6). Opcionais no motor: sem eles, a
   * agenda falha com mensagem clara e o agente não oferece horário.
   */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
}

/** Worker `pj-closer-web` (interface). */
export interface AmbienteDaInterface extends AmbienteComum {
  /**
   * Banco da Receita (`pj-closer-receita`; no dev, `pj-closer-receita-dev`): recorte mensal das
   * empresas recém-abertas e as tabelas de municípios e CNAEs. Só leitura, pela porta
   * `daReceita` de `shared/db/dono.ts`. O motor não tem este binding.
   */
  RECEITA: D1Database
  AUTH_SECRET: string
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  /**
   * Chave pública (`pk_`) da AbacatePay, usada pelo tokenizador do cartão na tela. Opcional: sem
   * ela, a tela de pagamento com cartão precisa falhar com mensagem clara.
   */
  ABACATEPAY_PUBLIC_KEY?: string
  /**
   * Chave do HMAC-SHA-256 do IP no teto de uso antes do pagamento (`uso_por_ip`, RF4, seção 8;
   * E2). O banco guarda só o HMAC, nunca o IP. Sem ela, as ações com teto por IP (leitura do site,
   * redação, conversa simulada) falham com mensagem clara. Trocar a chave zera os contadores do
   * dia.
   */
  CHAVE_DO_IP?: string
}
