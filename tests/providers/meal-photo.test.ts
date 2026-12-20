import { crc32 } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { createNovaLite, type ConverseInput, type ConverseTransport, type NovaQuestion } from '../../server/providers/nova-lite'
import { memoryStore } from '../../server/store'
import { coachBudget } from '../../src/coach'
import { ana, owner } from '../coach/fixtures'

// Imágenes sintéticas de un píxel, sin datos de cámara.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC',
  'base64',
)
const jpeg = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMC' +
  'UoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgo' +
  'KCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAA' +
  'AA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z',
  'base64',
)

// Una de las pasadas empieza con el byte escapado FF 00.
const progressive = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMC' +
  'UoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgo' +
  'KCgoKCj/wgARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAVAQEBAAAAAAAAAAAAAAAAAA' +
  'AEBv/aAAwDAQACEAMQAAABuEw3/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAA' +
  'AAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAA' +
  'AAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/AP/E' +
  'ABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Qf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Qf//EAB' +
  'QQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAT8Qf//Z',
  'base64',
)

async function setup(limit = 5000) {
  const budget = coachBudget(memoryStore())
  await budget.setLimit(owner, 'global', limit)
  await budget.setLimit(owner, { familyId: 'norte' }, limit)
  const converse = vi.fn<ConverseTransport>().mockResolvedValue({
    stopReason: 'end_turn',
    output: { message: { role: 'assistant', content: [{ text: '¿Qué cantidad preparaste?' }] } },
    usage: { inputTokens: 300, outputTokens: 10, totalTokens: 310 },
  })
  const inputTokenBound = vi.fn<(request: ConverseInput) => number>().mockReturnValue(4096)
  const { ask } = createNovaLite({
    enabled: true, budget, converse, microsPerMillion: { input: 1_000_000, output: 1_000_000 },
    inputTokenBound,
  })
  return { ask, converse, budget, inputTokenBound }
}

describe('Foto de comida', () => {
  it.each([
    ['png', png], ['jpeg', jpeg], ['jpeg', progressive],
  ] as const)('envía solo los bytes validados de una vista %s y un texto, caso %#', async (format, expected) => {
    const { ask, converse, budget, inputTokenBound } = await setup()
    const bytes = Buffer.concat([Buffer.from('antes'), expected, Buffer.from('después')]).subarray(5, 5 + expected.length)
    const id = 'foto_ejemplo'
    const text = format === 'png' ? '¿Ves arroz?' : undefined
    const result = ask(ana, { type: 'photo', id, photo: { format, bytes }, text })
    bytes.fill(0)
    expect(await result).toMatchObject({ costMicros: 310, reply: '¿Qué cantidad preparaste?' })
    const [request] = converse.mock.calls[0]
    expect(inputTokenBound).toHaveBeenCalledExactlyOnceWith(request)
    expect(request.messages).toEqual([{ role: 'user', content: [
      { image: { format, source: { bytes: new Uint8Array(expected) } } },
      { text: text ?? '¿Qué alimentos ves en el plato?' },
    ] }])
    expect(request.system[0].text).toMatch(/confirmar ingredientes/)
    expect((await budget.usage(owner, 'norte')).family).toMatchObject({ held: 0, spent: 310 })
    await expect(ask(ana, { type: 'ask', id, text: 'Hola' })).rejects.toMatchObject({ status: 409 })
    expect(converse).toHaveBeenCalledTimes(1)
  })

  it('una foto no evade la pausa de conversación', async () => {
    const { ask, converse } = await setup(0)
    const photo = { format: 'jpeg', bytes: jpeg } as const
    await expect(ask(ana, { type: 'photo', id: 'foto_ejemplo', photo })).rejects.toMatchObject({ status: 429 })
    expect(converse).not.toHaveBeenCalled()
  })

  it('rechaza fotos grandes, dañadas, con metadatos o fuentes alternativas sin reservar', async () => {
    const { ask, converse, budget } = await setup()
    const reserve = vi.spyOn(budget, 'reserve')
    const wide = Buffer.from(png)
    wide.writeUInt32BE(2049, 16)
    wide.writeUInt32BE(crc32(wide.subarray(12, 29)), 29)
    const tall = Buffer.from(jpeg)
    tall.writeUInt16BE(2049, tall.indexOf(Buffer.from([0xff, 0xc0])) + 5)
    const withExif = Buffer.concat([
      jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 8]), Buffer.from('Exif\0\0'), jpeg.subarray(2),
    ])
    const badCrc = Buffer.from(png)
    badCrc[30] ^= 1
    for (const photo of [
      null, {}, { format: 'gif', bytes: png }, { format: 'jpeg', bytes: png },
      { format: 'png', bytes: 'https://example.test' }, { format: 'png', bytes: png, url: 'externa' },
      ...[wide, badCrc, png.subarray(0, -1), Buffer.alloc(0), Buffer.alloc(2 * 1024 * 1024 + 1)]
        .map(bytes => ({ format: 'png', bytes })),
      ...[tall, withExif, jpeg.subarray(0, -1), Buffer.concat([jpeg, png]), Buffer.from([0xff, 0xd8, 0xff, 0xd9])]
        .map(bytes => ({ format: 'jpeg', bytes })),
    ]) {
      const request = { type: 'photo', id: 'foto_ejemplo', photo } as NovaQuestion
      await expect(ask(ana, request)).rejects.toMatchObject({ status: 400 })
    }
    expect(reserve).not.toHaveBeenCalled()
    expect(converse).not.toHaveBeenCalled()
  })
})
