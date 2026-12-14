import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import { ConflitoDeConcorrencia } from '#shared/use-cases/conflito-de-concorrencia'
import { contextoDe, criarMensagem, type Mensagem } from '#shared/use-cases/mensagem'
import {
  ProcessadorDeMensagens,
  type RegistroDeMensagensProcessadas,
} from '#shared/use-cases/processador-de-mensagens'
import {
  ConsumirMensagens,
  interpretar,
  type MensagemRecebida,
} from '#shared/use-cases/consumir-mensagens'
import { RastreamentoNulo } from '#shared/use-cases/rastreamento'
import { PublicadorSns } from '#shared/frameworks-drivers/mensageria/publicador-sns'
import { FilaSqs } from '#shared/frameworks-drivers/mensageria/fila-sqs'
import { Trabalhador } from '#shared/frameworks-drivers/mensageria/trabalhador'
import { capturarErro } from '#tests/helpers/erros'

const contexto = () => ({ sagaId: randomUUID(), ordemServicoId: randomUUID() })
const mensagem = (tipo = 'GerarOrcamento', dados: object = {}) =>
  criarMensagem(tipo, contexto(), dados) as Mensagem

/** Registro e unidade de trabalho em memória: o efeito só vale se a unidade confirmar. */
function montar() {
  const marcadas = new Set<string>()
  const efeitos: string[] = []
  const registro: RegistroDeMensagensProcessadas = {
    jaProcessada: async (id) => marcadas.has(id),
    marcar: async (id) => {
      if (marcadas.has(id)) throw new ConflitoDeConcorrencia()
      marcadas.add(id)
    },
  }
  const unidade = {
    async executar<T>(operacao: () => Promise<T>): Promise<T> {
      const antes = { marcadas: new Set(marcadas), efeitos: efeitos.length }
      try {
        return await operacao()
      } catch (erro) {
        marcadas.clear()
        for (const id of antes.marcadas) marcadas.add(id)
        efeitos.length = antes.efeitos
        throw erro
      }
    },
  }
  return { marcadas, efeitos, registro, unidade }
}

test.group('Envelope de mensagem', () => {
  test('criarMensagem preenche o envelope do contrato', ({ assert }) => {
    const ctx = { ...contexto(), causadaPor: randomUUID() }
    const m = criarMensagem('OrcamentoAprovado', ctx, {})
    assert.match(m.id, /^[0-9a-f-]{36}$/)
    assert.deepInclude(m, { tipo: 'OrcamentoAprovado', versao: 1, origem: 'billing', ...ctx })
    assert.isFalse(Number.isNaN(Date.parse(m.ocorridoEm)))
  })

  test('sem causa, o campo causadaPor não é enviado', ({ assert }) => {
    assert.notProperty(criarMensagem('OrcamentoAprovado', contexto(), {}), 'causadaPor')
  })

  test('contextoDe encadeia a resposta à mensagem recebida', ({ assert }) => {
    const recebida = mensagem()
    assert.deepEqual(contextoDe(recebida), {
      sagaId: recebida.sagaId,
      ordemServicoId: recebida.ordemServicoId,
      causadaPor: recebida.id,
    })
  })
})

test.group('Consumidor idempotente', () => {
  test('processa uma vez; a reentrega é descartada como duplicada', async ({ assert }) => {
    const { registro, unidade, efeitos } = montar()
    const processador = new ProcessadorDeMensagens(registro, unidade)
    processador.registrar({
      tipo: 'GerarOrcamento',
      manipular: async (m) => void efeitos.push(m.id),
    })
    const m = mensagem('GerarOrcamento')
    assert.equal(await processador.processar(m), 'processada')
    assert.equal(await processador.processar(m), 'duplicada')
    assert.deepEqual(efeitos, [m.id])
    assert.deepEqual(processador.tiposAceitos, ['GerarOrcamento'])
  })

  test('tipo sem manipulador é ignorado', async ({ assert }) => {
    const { registro, unidade } = montar()
    const processador = new ProcessadorDeMensagens(registro, unidade)
    assert.equal(await processador.processar(mensagem('OrcamentoAprovado')), 'ignorada')
  })

  test('falha do manipulador desfaz o efeito e não marca a mensagem', async ({ assert }) => {
    const { registro, unidade, efeitos } = montar()
    let tentativas = 0
    const processador = new ProcessadorDeMensagens(registro, unidade)
    processador.registrar({
      tipo: 'GerarOrcamento',
      manipular: async (m) => {
        efeitos.push(m.id)
        if (++tentativas === 1) throw new Error('falha transitória')
      },
    })
    const m = mensagem('GerarOrcamento')

    const erro = await capturarErro(() => processador.processar(m))
    assert.equal((erro as Error).message, 'falha transitória')
    assert.lengthOf(efeitos, 0)
    assert.isFalse(await registro.jaProcessada(m.id))

    // A fila reentrega e a segunda tentativa conclui.
    assert.equal(await processador.processar(m), 'processada')
    assert.lengthOf(efeitos, 1)
  })

  test('duas entregas simultâneas: a que perde a corrida é tratada como duplicada', async ({
    assert,
  }) => {
    // A outra entrega marca o id entre a verificação inicial e a gravação desta.
    let consultas = 0
    const registro: RegistroDeMensagensProcessadas = {
      jaProcessada: async () => consultas++ > 0,
      marcar: async () => {
        throw new ConflitoDeConcorrencia()
      },
    }
    const processador = new ProcessadorDeMensagens(registro, montar().unidade)
    processador.registrar({ tipo: 'GerarOrcamento', manipular: async () => {} })
    assert.equal(await processador.processar(mensagem('GerarOrcamento')), 'duplicada')
  })

  test('conflito de concorrência que não é duplicidade é propagado', async ({ assert }) => {
    const { registro, unidade } = montar()
    const processador = new ProcessadorDeMensagens(registro, unidade)
    processador.registrar({
      tipo: 'GerarOrcamento',
      manipular: async () => {
        throw new ConflitoDeConcorrencia()
      },
    })
    const erro = await capturarErro(() => processador.processar(mensagem('GerarOrcamento')))
    assert.instanceOf(erro, ConflitoDeConcorrencia)
  })
})

test.group('Consumo da fila', () => {
  const recebida = (corpo: unknown, atributos: Record<string, string> = {}) => {
    const estado = { confirmada: false }
    const item: MensagemRecebida = {
      corpo: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
      atributos,
      confirmar: async () => {
        estado.confirmada = true
      },
    }
    return { item, estado }
  }

  test('interpreta o envelope puro com os cabeçalhos de rastreamento', ({ assert }) => {
    const m = mensagem()
    const { item } = recebida(m, { traceparent: 'tp', newrelic: 'nr', tipo: m.tipo })
    assert.deepEqual(interpretar(item), {
      mensagem: m,
      rastreamento: { traceparent: 'tp', newrelic: 'nr' },
    })
  })

  test('interpreta a notificação do SNS (envelope em Message)', ({ assert }) => {
    const m = mensagem()
    const { item } = recebida({
      Type: 'Notification',
      Message: JSON.stringify(m),
      MessageAttributes: {
        traceparent: { Type: 'String', Value: 'tp-sns' },
        semValor: { Type: 'Binary' },
      },
    })
    assert.deepEqual(interpretar(item), { mensagem: m, rastreamento: { traceparent: 'tp-sns' } })

    const semAtributos = recebida({ Type: 'Notification', Message: JSON.stringify(m) })
    assert.deepEqual(interpretar(semAtributos.item).rastreamento, {})
  })

  test('recusa corpo fora do contrato', ({ assert }) => {
    assert.throws(() => interpretar(recebida({ id: 'x' }).item), /faltam tipo, versao/)
    assert.throws(() => interpretar(recebida('não é json').item))
  })

  test('confirma as processadas e deixa na fila as que falharam', async ({ assert }) => {
    const base = montar()
    const processador = new ProcessadorDeMensagens(base.registro, base.unidade)
    processador.registrar({
      tipo: 'GerarOrcamento',
      manipular: async (m) => {
        if ((m.dados as { falhar?: boolean }).falhar) throw new Error('não deu')
      },
    })
    const boa = recebida(mensagem())
    const comFalha = recebida(mensagem('GerarOrcamento', { falhar: true }))
    const invalida = recebida('{')
    const versaoNova = recebida({ ...mensagem(), versao: 2 })
    const deOutroServico = recebida(mensagem('OrcamentoAprovado'))

    const falhas: string[] = []
    const continuacoes: string[] = []
    const consumir = new ConsumirMensagens(
      {
        receber: async () => [
          boa.item,
          comFalha.item,
          invalida.item,
          versaoNova.item,
          deOutroServico.item,
        ],
      },
      processador,
      {
        capturar: () => ({}),
        continuar: (_c, nome, operacao) => {
          continuacoes.push(nome)
          return operacao()
        },
      },
      { falha: (_m, detalhes) => falhas.push(String((detalhes.err as Error).message)) }
    )

    assert.deepEqual(await consumir.executar(), { recebidas: 5, confirmadas: 2 })
    assert.isTrue(boa.estado.confirmada)
    assert.isTrue(deOutroServico.estado.confirmada)
    assert.isFalse(comFalha.estado.confirmada)
    assert.isFalse(invalida.estado.confirmada)
    assert.isFalse(versaoNova.estado.confirmada)
    assert.lengthOf(falhas, 3)
    assert.include(falhas[0], 'não deu')
    assert.include(falhas[2], 'Versão 2')
    assert.include(continuacoes, 'Mensagem/GerarOrcamento')
  })

  test('RastreamentoNulo não propaga nada e executa a operação', async ({ assert }) => {
    const nulo = new RastreamentoNulo()
    assert.deepEqual(nulo.capturar(), {})
    assert.equal(await nulo.continuar({}, 'x', async () => 7), 7)
  })
})

test.group('Adaptadores SNS e SQS', () => {
  test('publica no tópico com tipo, versão, saga e rastreamento como atributos', async ({
    assert,
  }) => {
    const enviados: any[] = []
    const publicador = new PublicadorSns('arn:aws:sns:us-east-1:000000000000:oficina-eventos-hml', {
      send: (async (comando: any) => enviados.push(comando.input)) as any,
    })
    const m = mensagem('ExecucaoEnfileirada', { posicaoNaFila: 1 })
    await publicador.publicar(m, { traceparent: '00-abc-def-01' })

    const [entrada] = enviados
    assert.equal(entrada.TopicArn, 'arn:aws:sns:us-east-1:000000000000:oficina-eventos-hml')
    assert.deepEqual(JSON.parse(entrada.Message), m)
    assert.deepEqual(entrada.MessageAttributes, {
      tipo: { DataType: 'String', StringValue: 'ExecucaoEnfileirada' },
      versao: { DataType: 'Number', StringValue: '1' },
      sagaId: { DataType: 'String', StringValue: m.sagaId },
      traceparent: { DataType: 'String', StringValue: '00-abc-def-01' },
    })
    assert.doesNotThrow(() => new PublicadorSns('arn'))
  })

  test('recebe por long polling e só apaga a mensagem ao confirmar', async ({ assert }) => {
    const enviados: any[] = []
    const fila = new FilaSqs('https://sqs/fila', {
      send: (async (comando: any) => {
        enviados.push({ nome: comando.constructor.name, ...comando.input })
        if (comando.constructor.name !== 'ReceiveMessageCommand') return {}
        return {
          Messages: [
            {
              Body: '{"a":1}',
              ReceiptHandle: 'recibo-1',
              MessageAttributes: {
                tipo: { DataType: 'String', StringValue: 'X' },
                binario: { DataType: 'Binary' },
              },
            },
            { ReceiptHandle: 'recibo-2' },
          ],
        }
      }) as any,
    })

    const [primeira, semCorpo] = await fila.receber()
    assert.deepInclude(enviados[0], {
      QueueUrl: 'https://sqs/fila',
      WaitTimeSeconds: 20,
      MaxNumberOfMessages: 10,
    })
    assert.equal(primeira.corpo, '{"a":1}')
    assert.deepEqual(primeira.atributos, { tipo: 'X' })
    assert.equal(semCorpo.corpo, '')
    assert.lengthOf(enviados, 1)

    await primeira.confirmar()
    assert.deepInclude(enviados[1], { nome: 'DeleteMessageCommand', ReceiptHandle: 'recibo-1' })
    assert.doesNotThrow(() => new FilaSqs('url'))
  })

  test('fila vazia devolve lista vazia', async ({ assert }) => {
    const fila = new FilaSqs('url', { send: (async () => ({})) as any }, 0)
    assert.deepEqual(await fila.receber(), [])
  })
})

test.group('Trabalhador de segundo plano', () => {
  const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

  test('repete as rodadas até ser parado e aguarda a rodada em curso', async ({ assert }) => {
    let rodadas = 0
    let emCurso = false
    const trabalhador = new Trabalhador(
      't',
      async () => {
        emCurso = true
        rodadas++
        await esperar(5)
        emCurso = false
      },
      { intervaloMs: 1, esperaAposErroMs: 1, aoFalhar: () => {} }
    )
    trabalhador.iniciar()
    trabalhador.iniciar() // segunda chamada não cria outro laço
    await esperar(40)
    await trabalhador.parar()
    assert.isFalse(emCurso)
    assert.isAbove(rodadas, 1)
    const aoParar = rodadas
    await esperar(20)
    assert.equal(rodadas, aoParar)
  })

  test('erro em uma rodada é registrado e o laço continua', async ({ assert }) => {
    const falhas: string[] = []
    let rodadas = 0
    const trabalhador = new Trabalhador(
      'publicador',
      async () => {
        if (++rodadas === 1) throw new Error('fora do ar')
      },
      {
        intervaloMs: 0,
        esperaAposErroMs: 1,
        aoFalhar: (nome, erro) => falhas.push(`${nome}: ${(erro as Error).message}`),
      }
    )
    trabalhador.iniciar()
    await esperar(30)
    await trabalhador.parar()
    assert.deepEqual(falhas, ['publicador: fora do ar'])
    assert.isAbove(rodadas, 1)
  })

  test('parar interrompe a espera entre rodadas sem aguardar o intervalo', async ({ assert }) => {
    const trabalhador = new Trabalhador('t', async () => {}, {
      intervaloMs: 60_000,
      esperaAposErroMs: 60_000,
      aoFalhar: () => {},
    })
    trabalhador.iniciar()
    await esperar(10)
    const inicio = Date.now()
    await trabalhador.parar()
    assert.isBelow(Date.now() - inicio, 1000)
    await trabalhador.parar() // parar de novo é inofensivo
  })
})
