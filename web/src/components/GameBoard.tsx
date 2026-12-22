import { sounds } from '../audio/sounds'
import { arrivalMs, traversalMs } from '../audio/score'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { BaseEdge, getStraightPath, type EdgeProps, ReactFlow, ReactFlowProvider, Handle, Position, Controls, ControlButton, useNodesState, useReactFlow, type Node, type NodeProps, type Edge, type XYPosition } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { Candidate, Game } from '../game/engine'
import { Portrait, label } from './Portrait'
import { layout } from './layout'
import './board.css'

type StarNode = Node<{ item: Candidate; degree: number; root: boolean }, 'star'>

function Star({ data }: NodeProps<StarNode>) {
  const { item, degree, root } = data
  const title = label(item)
  return <div className={'star-node' + (root ? ' origin' : '')} title={title}>
    <Handle type="source" position={Position.Right} />
    <Handle type="target" position={Position.Left} />
    <div style={{ filter: `drop-shadow(0 0 ${4 + 5 * Math.log2(degree + 1)}px #c4deff55)` }}>
      <Portrait item={item} />
    </div>
    <div className="star-caption"><span>{title}</span>
      {item.type === 'movie' && <small>{item.releaseDate?.slice(0,4)}</small>}
    </div>
  </div>
}
const nodeTypes = { star: Star }
const duration = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 480

// Each winning edge is oriented in BFS order, independent of which guess created it.
function PathEdge({ sourceX, sourceY, targetX, targetY, data, ...props }: EdgeProps) {
  const [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY })
  return <>
    <BaseEdge {...props} path={path} labelX={labelX} labelY={labelY} />
    <g className="path-light" pointerEvents="none">
      <path d={path} pathLength="1" style={{ animationDelay: String(data?.delay) }} />
      <path className="spark" d={path} pathLength="1" style={{ animationDelay: String(data?.delay) }} />
    </g>
  </>
}
const edgeTypes = { path: PathEdge }

interface BoardProps { game: Game; celebrating: boolean }

function Board({ game, celebrating }: BoardProps) {
  const host = useRef<HTMLDivElement>(null)
  const positions = useRef(new Map<string, XYPosition>())
  const pins = useRef(new Set<string>())
  const flow = useReactFlow<StarNode>()
  const lastMoves = useRef<Game['moves']>()
  const [nodes, setNodes, onNodesChange] = useNodesState<StarNode>([])
  const [edges, setEdges] = useState<Edge[]>([])
  const [hover, setHover] = useState('')
  const [revision, reset] = useState(0)

  const fit = useCallback(() => {
    const el = host.current
    const points = [...positions.current.values()]
    if (!el || !points.length) return
    const xs = points.map(p => p.x)
    const ys = points.map(p => p.y)
    const left = Math.min(...xs) - 84
    const top = Math.min(...ys) - 48
    const width = Math.max(...xs) + 84 - left
    const height = Math.max(...ys) + 102 - top
    // Keep the header, control rail, captions and search outside the fitted bounds.
    const availableWidth = el.clientWidth - 58
    const availableHeight = el.clientHeight - 222
    const zoom = Math.max(.12, Math.min(1, availableWidth / width, availableHeight / height))
    void flow.setViewport({
      x: 8 + (availableWidth - width * zoom) / 2 - left * zoom,
      y: 70 + (availableHeight - height * zoom) / 2 - top * zoom,
      zoom,
    }, { duration: duration() })
  }, [flow])

  useLayoutEffect(() => {
    const el = host.current!
    let frame = 0
    let animation = 0
    let size = ''
    function refresh() {
      const { clientWidth: w, clientHeight: h } = el
      if (!w || !h || size === w+'x'+h) return
      const resized = !!size
      size = w+'x'+h
      const { points, links } = layout(game, w, h, positions.current, pins.current)
      const path = game.result?.path
      const delay = (i: number) => (arrivalMs(i, path?.length ?? 2)) + 'ms'
      const next = points.map(({ id, x, y, degree }): StarNode => {
        const item = game.nodes[id]!
        return { id, type: 'star', position: { x, y }, ariaLabel: label(item),
          className: path ? path.includes(id) ? (id === game.end ? 'winner destination' : 'winner') : 'dim' : '',
          style: path ? { animationDelay: delay(path.indexOf(id)) } : undefined,
          data: { item, degree, root: id === game.start || id === game.end } }
      })
      const before = positions.current
      const animate = lastMoves.current && lastMoves.current !== game.moves && duration() > 0
      lastMoves.current = game.moves
      positions.current = new Map(next.map(n => [n.id, n.position]))
      for (const id of pins.current) if (!positions.current.has(id)) pins.current.delete(id)
      cancelAnimationFrame(animation)
      if (animate) {
        const start = performance.now()
        const step = (now: number) => {
          const t = 1 - (1 - Math.min(1, Math.max(0, now - start) / 480)) ** 3
          setNodes(next.map(n => {
            const from = before.get(n.id)
            if (pins.current.has(n.id)) return { ...n, position: positions.current.get(n.id)! }
            if (!from) return n
            return { ...n, position: {
              x: from.x + (n.position.x - from.x) * t,
              y: from.y + (n.position.y - from.y) * t,
            } }
          }))
          if (t < 1) animation = requestAnimationFrame(step)
        }
        step(start)
      } else setNodes(next)
      setEdges(links.map(({ key, source, target }) => {
        const a = path?.indexOf(source.id) ?? -1
        const b = path?.indexOf(target.id) ?? -1
        const win = a >= 0 && b >= 0 && Math.abs(a-b) === 1
        const edge = game.edges[key]!
        return { id: key, source: win && a > b ? target.id : source.id,
          target: win && a > b ? source.id : target.id, type: win ? 'path' : 'straight',
          data: { role: edge.character, delay: delay(Math.min(a,b)) }, ariaLabel: edge.character,
          style: { stroke: win ? '#ffda87' : target.side ? '#dbc7ff' : '#bce4ff',
            strokeWidth: win ? 2 : 1.25, opacity: path && !win ? .22 : 1 } }
      }))
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const { x, y, zoom } = flow.getViewport()
        const outside = next.some(({ position: p }) =>
          p.x*zoom+x < 78 || p.x*zoom+x > w-78 || p.y*zoom+y < 100 || p.y*zoom+y > h-180)
        if (resized || outside || path || revision > 0 && !game.moves.length) {
          fit()
        }
      })
    }
    refresh()
    const observer = new ResizeObserver(refresh)
    observer.observe(el)
    return () => { observer.disconnect(); cancelAnimationFrame(frame); cancelAnimationFrame(animation) }
  }, [game, revision, flow, setNodes, fit])

  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (host.current?.closest('.parked-board')) return
      if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key.toLowerCase() === 'f') fit()
      if (event.key === '+') void flow.zoomIn()
      if (event.key === '-') void flow.zoomOut()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fit])
  // Ignore hydration and layout-only changes. A replay starts a new phrase.
  const moveCount = useRef(game.moves.length)
  useLayoutEffect(() => {
    const added = game.moves.length > moveCount.current
    moveCount.current = game.moves.length
    const width = host.current?.clientWidth || 1
    const pan = (id: string) => {
      const point = positions.current.get(id)
      if (!point) return 0
      const view = flow.getViewport()
      return ((point.x * view.zoom + view.x) / width - .5) * 1.25
    }
    if (game.result && (celebrating || (added && !duration()))) {
      sounds.victory(game.result.path.map(pan), !celebrating)
    } else if (added && !game.result) {
      const move = game.moves[game.moves.length - 1]
      sounds.added(game.nodes[move.nodeId]?.type === 'actor', pan(move.nodeId), move.edgeIds.length)
    }
  }, [game, celebrating, flow])

  useLayoutEffect(() => {
    if (celebrating) fit()
  }, [celebrating, fit])
  return <div className="board" ref={host} style={{ '--leg': traversalMs / ((game.result?.path.length ?? 2) - 1) + 'ms' } as React.CSSProperties}>
    <ReactFlow<StarNode> nodes={nodes} edges={edges.map(edge => edge.id === hover ? {
      ...edge, label: String(edge.data?.role || 'Cast'), labelStyle: { fill: '#fff', stroke: 'none', fontSize: 13 }, labelBgStyle: { fill: '#101623' },
    } : edge)}
      nodeOrigin={[.5,.5]} edgeTypes={edgeTypes} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
      onNodeDragStop={(_, node) => { positions.current.set(node.id, node.position); pins.current.add(node.id) }}
      onEdgeMouseEnter={(_, e) => setHover(e.id)} onEdgeMouseLeave={() => setHover('')}
      onEdgeClick={(_, e) => setHover(e.id)} onPaneClick={() => setHover('')}
      nodesConnectable={false} elementsSelectable={false} deleteKeyCode={null}
      minZoom={.12} maxZoom={2.5} zoomOnDoubleClick={false}>
      <Controls showInteractive={false} position="bottom-right" showFitView={false}>
        <ControlButton onClick={fit} title="Fit view" aria-label="Fit view">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2"><path fill="none" d="M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5"/></svg>
        </ControlButton>
      </Controls>
    </ReactFlow>
    <button className="reflow" title="Reset layout" aria-label="Reset layout" onClick={() => {
      pins.current.clear()
      positions.current.clear()
      reset(n => n + 1)

    }}>↻</button>
  </div>
}

export default function GameBoard({ game, celebrating }: BoardProps) {
  return <ReactFlowProvider><Board game={game} celebrating={celebrating} /></ReactFlowProvider>
}
