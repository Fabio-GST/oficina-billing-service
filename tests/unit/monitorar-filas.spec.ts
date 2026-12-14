import { test } from '@japa/runner'
import type {
  AtributosDeTelemetria,
  NomeEventoDeTelemetria,
  Telemetria,
} from '#shared/use-cases/telemetria'
import { MonitorarFilas, type MedidorDeFila } from '#shared/use-cases/monitorar-filas'
import { MedidorSqs } from '#shared/frameworks-drivers/mensageria/medidor-sqs'

function telemetriaFake() {
  const eventos: { nome: NomeEventoDeTelemetria; atributos: AtributosDeTelemetria }[] = []
  const telemetria: Telemetria = {
    registrarEvento(nome, atributos) {
      eventos.push({ nome, atributos })
    },
  }
  return { telemetria, eventos }
}

const medidor = (visiveis: number, emProcessamento = 0): MedidorDeFila => ({
  medir: async () => ({ visiveis, emProcessamento }),
})

test.group('Monitoramento das filas', () => {
  test('registra a profundidade da fila e da DLQ', async ({ assert }) => {
    const { telemetria, eventos } = telemetriaFake()
    await new MonitorarFilas(
      'billing',
      [
        { papel: 'principal', medidor: medidor(3, 2) },
        { papel: 'dlq', medidor: medidor(1) },
      ],
      telemetria
    ).executar()
    assert.deepEqual(eventos, [
      {
        nome: 'FilaDeMensagens',
        atributos: { servico: 'billing', fila: 'principal', visiveis: 3, emProcessamento: 2 },
      },
      {
        nome: 'FilaDeMensagens',
        atributos: { servico: 'billing', fila: 'dlq', visiveis: 1, emProcessamento: 0 },
      },
    ])
  })

  test('uma fila ilegível não impede a medição da outra, e o erro volta ao laço', async ({
    assert,
  }) => {
    const { telemetria, eventos } = telemetriaFake()
    const quebrado: MedidorDeFila = {
      medir: async () => {
        throw new Error('AccessDenied')
      },
    }
    await assert.rejects(
      () =>
        new MonitorarFilas(
          'billing',
          [
            { papel: 'principal', medidor: quebrado },
            { papel: 'dlq', medidor: medidor(4) },
          ],
          telemetria
        ).executar(),
      'AccessDenied'
    )
    assert.deepEqual(
      eventos.map((e) => e.atributos.fila),
      ['dlq']
    )
  })

  test('MedidorSqs lê os atributos aproximados da fila', async ({ assert }) => {
    const enviados: any[] = []
    const respostas = [
      {
        Attributes: {
          ApproximateNumberOfMessages: '5',
          ApproximateNumberOfMessagesNotVisible: '2',
        },
      },
      {},
    ]
    const medidorSqs = new MedidorSqs('https://sqs/dlq', {
      send: (async (comando: any) => {
        enviados.push({ nome: comando.constructor.name, ...comando.input })
        return respostas.shift()
      }) as any,
    })
    assert.deepEqual(await medidorSqs.medir(), { visiveis: 5, emProcessamento: 2 })
    assert.deepEqual(await medidorSqs.medir(), { visiveis: 0, emProcessamento: 0 })
    assert.deepEqual(enviados[0], {
      nome: 'GetQueueAttributesCommand',
      QueueUrl: 'https://sqs/dlq',
      AttributeNames: ['ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible'],
    })
  })
})
