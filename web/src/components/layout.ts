import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force'
import type { Game, NodeId } from '../game/engine.ts'

type Point = { x: number; y: number }
type Star = SimulationNodeDatum & Point & { id: NodeId; side: number; degree: number }

export function layout(game: Game, width: number, height: number, previous: Map<string, Point>, pins: Set<string>) {
  const vertical = width <= 680
  const centers = vertical
    ? [{ x: width / 2, y: height * .37 }, { x: width / 2, y: height * .63 }]
    : [{ x: width / 4, y: height / 2 }, { x: width * .75, y: height / 2 }]
  const stars = new Map<NodeId, Star>()
  function add(id: NodeId, side: number, seed: Point, anchor = false) {
    const point = previous.get(id) ?? seed
    const star: Star = { id, side, degree: 0, x: point.x, y: point.y }
    if (anchor || pins.has(id)) {
      star.fx = point.x
      star.fy = point.y
    }
    stars.set(id, star)
  }
  add(game.start, 0, centers[0], true)
  add(game.end, 1, centers[1], true)
  const links = []
  // Each successful move attaches to at least one earlier node. Preserve the
  // original sides even after the winning move joins them.
  for (const [i, move] of game.moves.entries()) {
    const neighbors = move.edgeIds.map(key => {
      const edge = game.edges[key]!
      const other: NodeId = move.nodeId.startsWith('actor:') ? `movie:${edge.movieId}` : `actor:${edge.actorId}`
      return stars.get(other)!
    })
    const parent = neighbors[0]
    const bridge = neighbors.some(n => n.side !== parent.side)
    const angle = (i + parent.degree) * 2.4 - .8
    add(move.nodeId, parent.side, bridge ? { x: width / 2, y: height / 2 } : {
      x: parent.x + 190 * Math.cos(angle), y: parent.y + 190 * Math.sin(angle),
    })
    const star = stars.get(move.nodeId)!
    for (const [j, target] of neighbors.entries()) {
      star.degree++
      target.degree++
      links.push({ source: star, target, key: move.edgeIds[j] })
    }
  }
  const points = [...stars.values()]
  // Settle offscreen, then let the renderer interpolate to the final coordinates.
  forceSimulation(points).stop()
    .force('links', forceLink<Star, typeof links[number]>(links).distance(210).strength(.45))
    .force('charge', forceManyBody().strength(-950))
    .force('x', forceX<Star>(s => centers[s.side].x).strength(vertical ? .12 : .06))
    .force('y', forceY<Star>(s => centers[s.side].y).strength(vertical ? .06 : .12))
    .force('spacing', forceCollide(92).iterations(3))
    .alphaDecay(.065).tick(85)
  return { points, links }
}
