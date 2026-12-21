import { useEffect, useRef } from 'react'

const random = (min: number, max: number) => min + Math.random() * (max - min)
const tau = Math.PI * 2

function makeStar() {
  const brightness = Math.random() ** 4
  return {
    x: Math.random(), y: Math.random(),
    radius: 0.45 + brightness * 0.85,
    alpha: random(0.28, 0.65) + brightness * 0.33,
    phase: Math.random() * tau, period: random(3, 9),
  }
}

function paintStar(ctx: CanvasRenderingContext2D, star: ReturnType<typeof makeStar>, time: number) {
  const { radius, alpha, period, phase } = star
  const x = star.x * innerWidth
  const y = star.y * innerHeight
  const pulse = (1 + Math.sin(phase + time * tau / period)) / 2
  ctx.globalAlpha = alpha * (0.38 + 0.62 * pulse)
  ctx.fillStyle = '#f4f7ff'
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, tau)
  ctx.fill()
  if (radius < 1.22) return

  // A few brighter stars get soft halos and tapered diffraction spikes.
  const reach = 4 + pulse * 5
  const halo = ctx.createRadialGradient(x, y, 0, x, y, reach)
  halo.addColorStop(0, '#dceaff99')
  halo.addColorStop(1, '#dceaff00')
  ctx.fillStyle = halo
  ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2)
  ctx.fillStyle = '#ffffffaa'
  ctx.beginPath()
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? 0.85 : reach * 0.78
    ctx.lineTo(x + Math.cos(i * tau / 8) * r, y + Math.sin(i * tau / 8) * r)
  }
  ctx.fill()
}

function schedule(comet: boolean, now: number) {
  return {
    comet, start: now + (comet ? random(180, 300) : random(30, 90)),
    duration: comet ? random(9, 14) : random(0.75, 1.3),
    direction: Math.random() < 0.5 ? -1 : 1,
    x: random(0.1, 0.45), y: random(0.06, 0.55), slope: random(0.24, 0.55),
  }
}

function streak(ctx: CanvasRenderingContext2D, event: ReturnType<typeof schedule>, time: number) {
  const { start, duration, comet, direction, slope } = event
  const t = (time - start) / duration
  if (t < 0) return
  if (t >= 1) {
    Object.assign(event, schedule(comet, time))
    return
  }
  const distance = Math.min(innerWidth * 0.48, innerHeight * 0.72, comet ? 650 : 420)
  const x = innerWidth * event.x + distance * t
  ctx.save()
  ctx.translate(direction > 0 ? x : innerWidth - x, innerHeight * event.y + distance * t * slope)
  ctx.scale(direction, 1)
  ctx.rotate(Math.atan(slope))
  ctx.globalAlpha = Math.sin(t * Math.PI) * (comet ? 0.48 : 0.82)
  const length = Math.min(distance * t, comet ? 125 : 88)
  const tail = ctx.createLinearGradient(-length, 0, 0, 0)
  tail.addColorStop(0, '#dceaff00')
  tail.addColorStop(1, '#eef6ff')
  ctx.fillStyle = tail
  const spread = comet ? 5 : 0.7
  ctx.beginPath()
  ctx.moveTo(0, -0.7)
  ctx.lineTo(-length, -spread)
  ctx.lineTo(-length, spread)
  ctx.lineTo(0, 0.7)
  ctx.fill()
  ctx.shadowBlur = comet ? 8 : 3
  ctx.shadowColor = 'white'
  ctx.fillStyle = 'white'
  ctx.beginPath()
  ctx.arc(0, 0, comet ? 2 : 1, 0, tau)
  ctx.fill()
  ctx.restore()
}

export function Starfield() {
  const sky = useRef<HTMLCanvasElement>(null)
  const motion = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const base = sky.current?.getContext('2d')
    const overlay = motion.current?.getContext('2d')
    if (!base || !overlay) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const stars: ReturnType<typeof makeStar>[] = []
    const events = [schedule(false, 0), schedule(true, 0)]
    let count = 0
    let frame = 0
    let time = 0
    let previous = 0

    function draw(ctx: CanvasRenderingContext2D) {
      ctx.clearRect(0, 0, innerWidth, innerHeight)
      for (let i = 0; i < count; i += 4) paintStar(ctx, stars[i], time)
      ctx.globalAlpha = 1
      if (!reduced.matches) events.forEach(event => streak(ctx, event, time))
    }

    function tick(now: number) {
      if (now - previous >= 1000 / 30) {
        time += (now - previous) / 1000
        previous = now
        draw(overlay!)
      }
      frame = requestAnimationFrame(tick)
    }

    const sync = () => {
      cancelAnimationFrame(frame)
      draw(overlay)
      if (!document.hidden && !reduced.matches) {
        previous = performance.now()
        frame = requestAnimationFrame(tick)
      }
    }
    const resize = () => {
      const scale = Math.min(devicePixelRatio, 2)
      for (const ctx of [base, overlay]) {
        ctx.canvas.width = Math.ceil(innerWidth * scale)
        ctx.canvas.height = Math.ceil(innerHeight * scale)
        ctx.setTransform(scale, 0, 0, scale, 0, 0)
      }
      count = Math.min(2200, Math.round(innerWidth * innerHeight / 2300))
      while (stars.length < count) stars.push(makeStar())
      // Three quarters of the field only need painting on resize.
      for (let i = 0; i < count; i++) if (i % 4) paintStar(base, stars[i], 0)
      sync()
    }
    resize()
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', sync)
    reduced.addEventListener('change', sync)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', sync)
      reduced.removeEventListener('change', sync)
    }
  }, [])

  return <div className="starfield" aria-hidden="true">
    <canvas ref={sky} />
    <canvas ref={motion} />
  </div>
}
