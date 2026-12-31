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
import { GRAPH_LANE_GAP, layoutCommitDag } from '../src/renderer/src/components/graph/layoutCommitGraph'
import type { CommitDto } from '../src/shared/repository-types'

function makeRow(hash: string, parents: string[], refs = '', date = '2026-01-01T00:00:00Z'): string {
  return [hash, parents.join(' '), 'Fixture', '', date, refs, hash.slice(0, 7), '', ''].join('\0')
}

function makeHash(seed: string): string {
  return seed.padEnd(40, '0').slice(0, 40)
}

function parseFixture(rows: string[]): CommitDto[] {
  return parseLog(rows.join(''))
}

function assertDagInvariants(commits: CommitDto[]): ReturnType<typeof layoutCommitDag> {
  const layout = layoutCommitDag(commits, COLUMN_GAP, GRAPH_LANE_GAP)
  assert.equal(layout.nodes.length, commits.length)
  const byHash = new Map(layout.nodes.map((node) => [node.commit.hash, node]))
  // 1. x 严格非递减（满足 nearestCommit 二分查找前提）
  for (let i = 1; i < layout.nodes.length; i++) {
    assert.ok(layout.nodes[i].x >= layout.nodes[i - 1].x)
  }
  // 2. 任意两个节点绝不重叠
  const coords = new Set(layout.nodes.map((n) => `${n.x},${n.y}`))
  assert.equal(coords.size, layout.nodes.length)
  // 3. 每条已加载父子边严格从左（父）指向右（子）
  for (const edge of layout.edges) {
    const src = byHash.get(edge.sourceHash)!
    const dst = byHash.get(edge.targetHash)!
    assert.ok(src.x < dst.x, `edge ${edge.sourceHash} -> ${edge.targetHash} flowed backward`)
  }
  return layout
}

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
    position: { x: column * COLUMN_GAP - NODE_RADIUS, y: (column === 1 ? GRAPH_LANE_GAP : 0) - NODE_RADIUS }
  }))
  const midLeft = -COLUMN_GAP / 2
  assert.equal(nearestCommit(nodes, { x: midLeft + 4, y: 0 }, MIN_ZOOM), nodes[2])
  assert.equal(nearestCommit(nodes, { x: midLeft - 4, y: 0 }, MIN_ZOOM), nodes[1])
  assert.equal(nearestCommit(nodes, { x: COLUMN_GAP * 0.5, y: 0 }, MIN_ZOOM), nodes[2])
  assert.equal(nearestCommit(nodes, { x: COLUMN_GAP * 0.65, y: GRAPH_LANE_GAP - 8 }, MIN_ZOOM), nodes[3])
})

test('graph: small pointer jitter is a click but a diagonal drag is not', () => {
  const start = { x: 300, y: 200 }
  assert.equal(movedBeyondClick(start, { x: 300 + CLICK_SLOP, y: 200 }), false)
  assert.equal(movedBeyondClick(start, { x: 303, y: 203 }), true)
})

test('graph: paging keeps loaded nodes in place and keeps anonymous commits off active and history lanes', () => {
  const a = 'a'.repeat(40)
  const b = 'b'.repeat(40)
  const c = 'c'.repeat(40)
  const d = 'd'.repeat(40)
  const e = 'e'.repeat(40)
  const f = 'f'.repeat(40)
  const first = parseFixture([makeRow(a, [b], 'HEAD'), makeRow(b, [c], 'main'), makeRow(d, [], 'tag: v1')])
  const selected = first[0].hash
  const before = buildCommitGraph(first, selected)
  const page = parseLog([makeRow(c, []), makeRow(e, [], 'older'), makeRow(f, [], 'history')].join(''), first)
  const after = buildCommitGraph(first.concat(page), selected)

  for (const node of before.nodes) {
    const current = after.nodes.find((item) => item.id === node.id)
    assert.deepEqual(current?.position, node.position)
    assert.equal(current?.data?.color, node.data?.color)
    assert.equal(current?.data?.isSelected, node.id === selected)
    const point = { x: node.position.x + NODE_RADIUS, y: node.position.y + NODE_RADIUS }
    assert.equal(nearestCommit(after.nodes, point, MIN_ZOOM)?.id, node.id)
  }
  const lane = (hash: string): number => after.nodes.find((item) => item.id === hash)!.position.y
  assert.equal(lane(a), lane(b))
  assert.equal(lane(b), lane(c))
  assert.notEqual(lane(a), lane(d))
  assert.notEqual(lane(a), lane(f))
  assert.ok(after.edges.some((edge) => edge.source === c && edge.target === b))
})

test('graph: a branch named history never absorbs anonymous commits, even on the first page', () => {
  const [tip] = parseLog(makeRow('a'.repeat(40), [], 'HEAD -> history'))
  const [anonymous] = parseLog(makeRow('b'.repeat(40), [], 'tag: v2'))
  const [head, other] = buildCommitGraph([tip, anonymous], tip.hash).nodes
  const tipNode = head.id === tip.hash ? head : other
  const anonNode = head.id === anonymous.hash ? head : other
  assert.ok(tipNode.position.y < anonNode.position.y)
  assert.notEqual(tipNode.data?.color, anonNode.data?.color)
})

test('dag layout: sequential merged branches recycle lanes instead of growing vertically', () => {
  const rows: string[] = []
  let mainParent = makeHash('0')
  const count = 15
  for (let i = 1; i <= count; i++) {
    const feat = makeHash(`f${i.toString(16)}`)
    const merge = makeHash(`a${i.toString(16)}`)
    rows.unshift(makeRow(feat, [mainParent]))
    rows.unshift(makeRow(merge, [mainParent, feat], i === count ? 'HEAD -> main' : ''))
    mainParent = merge
  }
  rows.push(makeRow(makeHash('0'), []))
  const layout = assertDagInvariants(parseFixture(rows))
  assert.ok(layout.laneCount <= 2, `expected <= 2 recycled lanes, got ${layout.laneCount}`)
  const mainTip = layout.nodes.find((n) => n.commit.isHead)!
  assert.equal(mainTip.lane, 0)
})

test('dag layout: nested branch-in-branch and concurrent deleted branches stay separated', () => {
  const root = makeHash('01')
  const m1 = makeHash('02')
  const f1 = makeHash('11')
  const f2 = makeHash('12')
  const sub1 = makeHash('21')
  const mFeat = makeHash('13')
  const h1 = makeHash('31')
  const m2 = makeHash('03')
  const m3 = makeHash('04')
  const commits = parseFixture([
    makeRow(m3, [m2, h1], 'HEAD -> main'),
    makeRow(m2, [m1, mFeat]),
    makeRow(h1, [m1]),
    makeRow(mFeat, [f2, sub1]),
    makeRow(sub1, [f1]),
    makeRow(f2, [f1]),
    makeRow(f1, [m1]),
    makeRow(m1, [root]),
    makeRow(root, [])
  ])
  const layout = assertDagInvariants(commits)
  assert.ok(layout.laneCount <= 4, `expected compact lanes, got ${layout.laneCount}`)
  const byHash = new Map(layout.nodes.map((n) => [n.commit.hash, n]))
  // 并行的两条匿名支线（已合并、无分支名）必须分轨，不能都压到同一行
  assert.notEqual(byHash.get(h1)!.lane, byHash.get(f2)!.lane)
  assert.notEqual(byHash.get(sub1)!.lane, byHash.get(f2)!.lane)
  assert.equal(byHash.get(m3)!.lane, 0)
})

test('dag layout: octopus merge keeps all parent edges left-to-right', () => {
  const r = makeHash('1')
  const b1 = makeHash('2')
  const b2 = makeHash('3')
  const b3 = makeHash('4')
  const octo = makeHash('5')
  const commits = parseFixture([
    makeRow(octo, [b1, b2, b3], 'HEAD -> main'),
    makeRow(b3, [r]),
    makeRow(b2, [r]),
    makeRow(b1, [r]),
    makeRow(r, [])
  ])
  const layout = assertDagInvariants(commits)
  assert.equal(layout.edges.filter((e) => e.targetHash === octo).length, 3)
  assert.ok(layout.laneCount <= 3)
})

test('dag layout: clock-skewed history never places a parent right of its child', () => {
  const p = makeHash('a1')
  const c = makeHash('b1')
  const commits = parseFixture([
    makeRow(p, [], '', '2030-01-01T00:00:00Z'),
    makeRow(c, [p], 'HEAD -> main', '2020-01-01T00:00:00Z')
  ])
  const layout = assertDagInvariants(commits)
  const parent = layout.nodes.find((n) => n.commit.hash === p)!
  const child = layout.nodes.find((n) => n.commit.hash === c)!
  assert.ok(parent.x < child.x)
})
