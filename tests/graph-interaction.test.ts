import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLog } from '../src/main/git-parsers'
import { buildCommitGraph } from '../src/renderer/src/components/graph/buildCommitGraph'
import {
  CLICK_SLOP,
  COLUMN_GAP,
  MIN_ZOOM,
  NODE_RADIUS,
  movedBeyondClick,
  nearestCommit,
  nodeScale
} from '../src/renderer/src/components/graph/graphInteraction'

test('graph: zooming out preserves visible dots without covering adjacent columns', () => {
  assert.ok(MIN_ZOOM < 0.5)
  assert.equal(nodeScale(1), 1)
  assert.equal(nodeScale(2), 1)
  let previous = 1
  for (const zoom of [0.75, 0.5, 0.25, 0.15, MIN_ZOOM]) {
    const scale = nodeScale(zoom)
    const diameter = 2 * NODE_RADIUS * zoom * scale
    assert.ok(scale >= previous && diameter >= 8 && diameter < COLUMN_GAP * zoom)
    previous = scale
  }
})

test('graph: tolerance uses screen pixels, excludes distant clicks and includes enlarged nodes', () => {
  const node = { position: { x: -311, y: 120 } }
  const x = node.position.x + NODE_RADIUS
  const y = node.position.y + NODE_RADIUS
  for (const zoom of [1, 0.5, 0.25, MIN_ZOOM]) {
    assert.equal(nearestCommit([node], { x, y: y + 17 / zoom }, zoom), node)
    assert.equal(nearestCommit([node], { x, y: y + 19 / zoom }, zoom), null)
    assert.equal(nearestCommit([node], { x: x + 14 / zoom, y: y + 14 / zoom }, zoom), null)
  }
  assert.equal(nearestCommit([node], { x: x + 12, y }, 2), node)
  assert.equal(nearestCommit([], { x, y }, 1), null)
})

test('graph: overlapping targets select the closest center in two dimensions', () => {
  const nodes = [-2, -1, 0, 1, 2].map((column) => ({
    position: { x: column * COLUMN_GAP - NODE_RADIUS, y: (column === 1 ? 92 : 0) - NODE_RADIUS }
  }))
  assert.equal(nearestCommit(nodes, { x: -51, y: 0 }, MIN_ZOOM), nodes[2])
  assert.equal(nearestCommit(nodes, { x: -59, y: 0 }, MIN_ZOOM), nodes[1])
  assert.equal(nearestCommit(nodes, { x: 70, y: 0 }, MIN_ZOOM), nodes[2])
  assert.equal(nearestCommit(nodes, { x: 70, y: 80 }, MIN_ZOOM), nodes[3])
})

test('graph: small pointer jitter is a click but a diagonal drag is not', () => {
  const start = { x: 300, y: 200 }
  assert.equal(movedBeyondClick(start, { x: 300 + CLICK_SLOP, y: 200 }), false)
  assert.equal(movedBeyondClick(start, { x: 303, y: 203 }), true)
})

test('graph: paging keeps anonymous nodes in place and distinct from a history branch', () => {
  const row = (id: string, refs: string, parent = ''): string =>
    [id.repeat(40), parent.repeat(40), 'Fixture', '', '2026-01-01T00:00:00Z', refs, id, '', ''].join('\0')
  const first = parseLog(row('a', 'HEAD', 'b') + row('b', 'main', 'c') + row('d', 'tag: v1'))
  const selected = first[0].hash
  const before = buildCommitGraph(first, selected)
  const page = parseLog(row('c', '') + row('e', 'older') + row('f', 'history'), first)
  const after = buildCommitGraph(first.concat(page), selected)
  for (const node of before.nodes) {
    const current = after.nodes.find((item) => item.id === node.id)
    assert.deepEqual(current?.position, node.position)
    assert.equal(current?.data?.color, node.data?.color)
    assert.equal(current?.data?.isSelected, node.id === selected)
    const point = { x: node.position.x + NODE_RADIUS, y: node.position.y + NODE_RADIUS }
    assert.equal(nearestCommit(after.nodes, point, MIN_ZOOM)?.id, node.id)
  }
  const lane = (id: string): number => after.nodes.find((item) => item.id === id.repeat(40))!.position.y
  assert.equal(lane('a'), lane('d'))
  assert.equal(lane('b'), lane('c'))
  assert.notEqual(lane('a'), lane('f'))
  assert.ok(after.edges.some((edge) => edge.source === page[0].hash && edge.target === first[1].hash))
})

test('graph: a branch named history never absorbs anonymous commits, even on the first page', () => {
  const [tip] = parseLog(['a'.repeat(40), '', 'Fixture', '', '', 'HEAD -> history', 'tip', '', ''].join('\0'))
  const [anonymous] = parseLog(['b'.repeat(40), '', 'Fixture', '', '', 'tag: v2', 'older', '', ''].join('\0'))
  const [other, head] = buildCommitGraph([tip, anonymous], tip.hash).nodes
  assert.ok(head.position.y < other.position.y)
  assert.notEqual(head.data?.color, other.data?.color)
})
