// Roda antes de cada arquivo de teste do projeto `interface` (jsdom).
import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

// Com a máquina do CI carregada, o `findBy...` passava do 1 s padrão e o teste falhava sem motivo
// (#450). O limite do teste inteiro continua em `vitest.config.mts`.
configure({ asyncUtilTimeout: 5_000 })

afterEach(() => cleanup())
