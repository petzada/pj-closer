// O que o módulo de avisos usa de fora: provedor de WhatsApp, modelo de IA, transcrição de áudio e
// sorteio. Os testes trocam tudo por simulações (nunca chamam API real).
import { criarModelo } from '../../../shared/agente'
import type { ModeloDeIA } from '../../../shared/contratos/ia'
import type { MidiaBaixada, ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { provedorDoAmbiente } from '../../../shared/whatsapp'
import type { Ambiente } from '../ambiente'

export interface DependenciasDosAvisos {
  provedor(ambiente: Ambiente): ProvedorWhatsApp
  modelo(ambiente: Ambiente): ModeloDeIA
  /** Texto falado no áudio (vazio se não houver fala reconhecível). */
  transcrever(ambiente: Ambiente, audio: MidiaBaixada): Promise<string>
  /** Número em [0, 1), como `Math.random`. */
  aleatorio(): number
}

/** Modelo de transcrição do Workers AI (binding `AI` do motor). */
export const MODELO_DE_TRANSCRICAO = '@cf/openai/whisper'

interface ExecutorDeIA {
  run(modelo: string, entrada: { audio: number[] }): Promise<{ text?: string }>
}

/** Whisper no Workers AI. */
export async function transcreverComWhisper(
  ambiente: Pick<Ambiente, 'AI'>,
  audio: MidiaBaixada,
): Promise<string> {
  if (!ambiente.AI) throw new Error('Binding AI (Workers AI) não configurado no motor.')
  const ia = ambiente.AI as unknown as ExecutorDeIA
  const resultado = await ia.run(MODELO_DE_TRANSCRICAO, {
    audio: [...new Uint8Array(audio.bytes)],
  })
  return (resultado?.text ?? '').trim()
}

export const DEPENDENCIAS_PADRAO: DependenciasDosAvisos = {
  provedor: (ambiente) => provedorDoAmbiente(ambiente),
  modelo: (ambiente) => criarModelo(ambiente),
  transcrever: transcreverComWhisper,
  aleatorio: () => Math.random(),
}
