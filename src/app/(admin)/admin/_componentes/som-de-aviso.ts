// Som curto do painel de suporte (chat novo ou mensagem nova de cliente), gerado com Web Audio:
// sem arquivo de áudio. Dois bipes curtos e baixos. Se o navegador não deixar tocar (sem interação
// com a página ainda, ou sem Web Audio), fica em silêncio: o título da aba continua avisando.

type ComAudio = typeof globalThis & { webkitAudioContext?: typeof AudioContext }

let contexto: AudioContext | null = null

export function tocarSomDeAviso(): void {
  try {
    const Construtor = globalThis.AudioContext ?? (globalThis as ComAudio).webkitAudioContext
    if (!Construtor) return
    contexto ??= new Construtor()
    const audio = contexto
    if (audio.state === 'suspended') void audio.resume().catch(() => {})
    const inicio = audio.currentTime
    for (const [atraso, frequencia] of [
      [0, 880],
      [0.16, 1175],
    ] as const) {
      const oscilador = audio.createOscillator()
      const volume = audio.createGain()
      oscilador.type = 'sine'
      oscilador.frequency.value = frequencia
      volume.gain.setValueAtTime(0.0001, inicio + atraso)
      volume.gain.exponentialRampToValueAtTime(0.15, inicio + atraso + 0.02)
      volume.gain.exponentialRampToValueAtTime(0.0001, inicio + atraso + 0.14)
      oscilador.connect(volume)
      volume.connect(audio.destination)
      oscilador.start(inicio + atraso)
      oscilador.stop(inicio + atraso + 0.15)
    }
  } catch {
    // Sem som: o título da aba já mostra as não lidas.
  }
}
