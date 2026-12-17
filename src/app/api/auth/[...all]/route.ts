import { obterAuth } from '@/lib/auth'

export function GET(requisicao: Request) {
  return obterAuth().handler(requisicao)
}

export function POST(requisicao: Request) {
  return obterAuth().handler(requisicao)
}
