// Playbooks de setor (D4.1; PRD, glossário): contabilidade, SST e corretoras com perguntas e temas
// proibidos prontos, e o modo horizontal para qualquer B2B. A IA escolhe o playbook ao ler o site
// (RF4); quando ela não traz perguntas ou temas que sirvam, entram os do playbook. A pessoa corrige
// tudo no quadro 03 do onboarding. Gravado em `perfis_dos_vendedores.playbook` (texto).
import type { PerguntaDeQualificacao } from '../contratos/agentes'

export const PLAYBOOKS = ['contabilidade', 'sst', 'corretoras', 'horizontal'] as const
export type Playbook = (typeof PLAYBOOKS)[number]

export function ehPlaybook(valor: unknown): valor is Playbook {
  return typeof valor === 'string' && (PLAYBOOKS as readonly string[]).includes(valor)
}

export const NOME_DO_PLAYBOOK: Record<Playbook, string> = {
  contabilidade: 'Contabilidade',
  sst: 'Saúde e segurança do trabalho',
  corretoras: 'Corretora de seguros',
  horizontal: 'Outro setor B2B',
}

/** Perguntas de qualificação de reserva (RF27: 3 ou 4), por playbook. */
export const PERGUNTAS_DO_PLAYBOOK: Record<Playbook, PerguntaDeQualificacao[]> = {
  contabilidade: [
    { pergunta: 'Quem cuida da contabilidade e da folha hoje?', corte: null },
    { pergunta: 'Quantos funcionários a empresa tem?', corte: null },
    {
      pergunta: 'Você decide a troca de contador?',
      corte: 'Não segue se a pessoa não decide nem indica quem decide.',
    },
  ],
  sst: [
    { pergunta: 'Quem cuida do PGR e do PCMSO hoje?', corte: null },
    { pergunta: 'Quantos funcionários a empresa tem?', corte: null },
    {
      pergunta: 'Você decide a contratação desse serviço?',
      corte: 'Não segue se a pessoa não decide nem indica quem decide.',
    },
  ],
  corretoras: [
    { pergunta: 'A empresa já tem plano de saúde ou seguro para a equipe?', corte: null },
    { pergunta: 'Quantas pessoas entrariam no plano?', corte: null },
    {
      pergunta: 'Você decide a troca do plano ou do seguro?',
      corte: 'Não segue se a pessoa não decide nem indica quem decide.',
    },
  ],
  horizontal: [
    { pergunta: 'Como vocês resolvem isso hoje?', corte: null },
    { pergunta: 'Quantos funcionários a empresa tem?', corte: null },
    {
      pergunta: 'Você decide esse tipo de contratação?',
      corte: 'Não segue se a pessoa não decide nem indica quem decide.',
    },
  ],
}

/** Temas proibidos de reserva (RF28), por playbook. */
export const TEMAS_DO_PLAYBOOK: Record<Playbook, string[]> = {
  contabilidade: ['Preço', 'Prazo', 'Concorrentes'],
  sst: ['Preço', 'Prazo', 'Concorrentes'],
  corretoras: ['Preço', 'Cobertura', 'Carência'],
  horizontal: ['Preço', 'Prazo', 'Concorrentes'],
}
