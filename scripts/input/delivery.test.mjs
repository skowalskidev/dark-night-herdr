import assert from 'node:assert/strict'
import test from 'node:test'
import { createDelivery, recoveryDraft } from '../../mods/input-delivery.js'
const tick = () => new Promise(resolve => setImmediate(resolve))
const draft = text => ({ target: 't1', session: 't1', text, attachments: [] })

test('a stalled acknowledgement keeps submissions immutable and ordered', async () => {
  const sent = [], releases = [], delivered = [], states = []
  const delivery = createDelivery({ send: entry => { sent.push(entry); return new Promise(resolve => releases.push(resolve)) },
    onDelivered: entry => delivered.push(entry.text), onChange: state => states.push(state.pending) })
  const first = draft('first')
  delivery.submit(first)
  first.text = 'edited while pending'
  delivery.submit(draft('next'))
  await tick()
  assert.deepEqual(sent.map(item => item.text), ['first'])
  assert.equal(delivery.pending, 2)
  releases.shift()({ sent: true })
  await tick()
  assert.deepEqual(sent.map(item => item.text), ['first', 'next'])
  releases.shift()({ sent: true })
  await tick()
  assert.deepEqual(delivered, ['first', 'next'])
  assert.equal(delivery.pending, 0)
  assert.ok(states.includes(2))
})

test('uncertain delivery restores pending drafts once and never replays them', async () => {
  const sent = [], failures = []
  let rejectSend
  const delivery = createDelivery({ send: entry => { sent.push(entry.text); return new Promise((_, reject) => { rejectSend = reject }) },
    onFailure: failure => failures.push(failure) })
  delivery.submit(draft('first'))
  delivery.submit(draft('second'))
  await tick()
  rejectSend(new Error('unconfirmed'))
  await tick()
  assert.deepEqual(sent, ['first'])
  assert.equal(delivery.pending, 0)
  assert.equal(failures.length, 1)
  assert.deepEqual(recoveryDraft(failures[0].entries, draft('current')).text, 'first\nsecond\ncurrent')
  await tick()
  assert.deepEqual(sent, ['first'])
})

test('recovery retains attachment ownership and deduplicates chips by readable path', () => {
  const image = { path: '/private/image.png', name: 'Image' }
  assert.deepEqual(recoveryDraft([{ text: 'sent draft', attachments: [image] }],
    { text: 'new draft', attachments: [image] }), { text: 'sent draft\nnew draft', attachments: [image] })
})

test('Send now releases the original send once, preserving queue count and order', async () => {
  const sent = [], delivered = [], releases = []
  let acknowledge, finishRelease
  const delivery = createDelivery({
    send: entry => { sent.push(entry.text); return new Promise(resolve => { acknowledge = resolve }) },
    release: entry => { releases.push(entry.text); return new Promise(resolve => { finishRelease = resolve }) },
    onDelivered: entry => delivered.push(entry.text)
  })
  delivery.submit(draft('first'))
  delivery.submit(draft('second'))
  await tick()
  const release = delivery.force()
  assert.equal(delivery.force(), release)
  await tick()
  assert.equal(delivery.forcing, true)
  assert.deepEqual(releases, ['first'])
  assert.equal(delivery.pending, 2)
  acknowledge({ sent: true })
  await tick()
  finishRelease({ released: true })
  await release
  assert.deepEqual(sent, ['first', 'second'])
  assert.deepEqual(delivered, ['first'])
  assert.equal(delivery.pending, 1)
  acknowledge({ sent: true })
  await tick()
  await delivery.force()
  assert.equal(delivery.pending, 0)
  assert.deepEqual(delivered, ['first', 'second'])
  assert.deepEqual(releases, ['first'])
})

test('failed release keeps the original in flight and never recovers it as a retry', async () => {
  const sent = [], failures = []
  let acknowledge
  const delivery = createDelivery({ send: entry => { sent.push(entry.text); return new Promise(resolve => { acknowledge = resolve }) },
    release: async () => { throw Error('release unavailable') }, onFailure: error => failures.push(error) })
  delivery.submit(draft('once'))
  await tick()
  await assert.rejects(delivery.force(), /release unavailable/)
  assert.equal(delivery.pending, 1)
  assert.equal(delivery.forcing, false)
  assert.deepEqual(failures, [])
  acknowledge({ sent: true })
  await tick()
  assert.equal(delivery.pending, 0)
  assert.deepEqual(sent, ['once'])
})
