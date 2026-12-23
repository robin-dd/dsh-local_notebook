import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

function loadEditorFunctions() {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const context = vm.createContext({
    window: { __ModuleLoader__: { load() {} } },
  })
  vm.runInContext(source, context)
  return context
}

test('Enter continues Markdown lists with the expected text and caret', () => {
  const { continueListItem } = loadEditorFunctions()
  assert.equal(typeof continueListItem, 'function')

  const cases = [
    {
      name: 'continues an unordered item',
      value: '- first',
      caret: 7,
      expected: { value: '- first\n- ', selectionStart: 10, selectionEnd: 10 },
    },
    {
      name: 'preserves indentation and bullet style',
      value: '  * nested',
      caret: 10,
      expected: { value: '  * nested\n  * ', selectionStart: 15, selectionEnd: 15 },
    },
    {
      name: 'increments an ordered item and preserves its delimiter',
      value: '  3) third',
      caret: 10,
      expected: { value: '  3) third\n  4) ', selectionStart: 16, selectionEnd: 16 },
    },
    {
      name: 'splits item text at the caret',
      value: '1. alpha beta\nafter',
      caret: 9,
      expected: { value: '1. alpha \n2. beta\nafter', selectionStart: 13, selectionEnd: 13 },
    },
    {
      name: 'clears an empty item instead of creating another one',
      value: '- first\n- ',
      caret: 10,
      expected: { value: '- first\n', selectionStart: 8, selectionEnd: 8 },
    },
    {
      name: 'leaves list-like lines inside fenced code to the native Enter behavior',
      value: '```\n- command\n```',
      caret: 13,
      expected: null,
    },
    {
      name: 'leaves ordinary text to the native Enter behavior',
      value: 'plain text',
      caret: 5,
      expected: null,
    },
    {
      name: 'leaves a non-collapsed selection to the native Enter behavior',
      value: '- first',
      caret: 2,
      selectionEnd: 5,
      expected: null,
    },
  ]

  for (const fixture of cases) {
    const actual = continueListItem(fixture.value, fixture.caret, fixture.selectionEnd ?? fixture.caret)
    assert.deepEqual(
      actual === null ? null : { ...actual },
      fixture.expected,
      fixture.name,
    )
  }
})

test('save coordinator serializes snapshots for one note in invocation order', async () => {
  const { createSaveCoordinator } = loadEditorFunctions()
  assert.equal(typeof createSaveCoordinator, 'function')

  const started = []
  const releases = []
  const save = createSaveCoordinator((id, payload) =>
    new Promise((resolve) => {
      started.push({ id, payload })
      releases.push(() => resolve({ note: { id, ...payload } }))
    }),
  )

  const first = save('note-1', { title: '', content: 'A' })
  const second = save('note-1', { title: '', content: 'B' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(started, [{ id: 'note-1', payload: { title: '', content: 'A' } }])

  releases[0]()
  await first
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(started, [
    { id: 'note-1', payload: { title: '', content: 'A' } },
    { id: 'note-1', payload: { title: '', content: 'B' } },
  ])

  releases[1]()
  const result = await second
  assert.equal(result.note.content, 'B')
})

test('save coordinator continues with the latest snapshot after a failure', async () => {
  const { createSaveCoordinator } = loadEditorFunctions()
  assert.equal(typeof createSaveCoordinator, 'function')

  const started = []
  const save = createSaveCoordinator(async (_id, payload) => {
    started.push(payload.content)
    if (payload.content === 'bad') throw new Error('save failed')
    return { note: { content: payload.content } }
  })

  const failed = save('note-1', { title: '', content: 'bad' })
  const recovered = save('note-1', { title: '', content: 'latest' })
  await assert.rejects(failed, /save failed/)
  const result = await recovered
  assert.equal(result.note.content, 'latest')
  assert.deepEqual(started, ['bad', 'latest'])
})
