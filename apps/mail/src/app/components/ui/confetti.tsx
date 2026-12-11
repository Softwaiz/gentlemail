"use client"

import { useReducedMotion } from "motion/react"
import { useEffect, useRef } from "react"
import { createPortal } from "react-dom"

const COLOURS = ["#ebff01", "#ebff01", "#b8c900", "#7c4dff", "light-dark(#080b10,#ffffff)"]

/**
 * One burst of paper from both bottom corners, over everything, for a first time worth celebrating. It falls
 * and is gone in about three seconds, and never takes a click. Nothing with reduced motion.
 */
export function Confetti({ pieces = 150 }: { pieces?: number }) {
  const still = useReducedMotion()
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const g = canvas?.getContext("2d")
    if (!canvas || !g) return
    const w = innerWidth
    const h = innerHeight
    const dpr = Math.min(devicePixelRatio || 1, 2)
    canvas.width = w * dpr
    canvas.height = h * dpr
    // light-dark() means nothing to a canvas: ask the page what it comes to.
    const colours = COLOURS.map((c) => {
      canvas.style.color = c
      return getComputedStyle(canvas).color
    })
    // Thrown high enough to pass the middle of the screen, whatever its size.
    const power = Math.sqrt(h) * 84
    const bits = Array.from({ length: pieces }, (_, i) => {
      const left = i % 2 === 0
      const angle = (50 + Math.random() * 35) * (Math.PI / 180)
      const speed = power * (0.55 + Math.random() * 0.6)
      return {
        x: left ? -10 : w + 10,
        y: h + 10,
        vx: Math.cos(angle) * speed * (left ? 1 : -1) * Math.min(1, w / 1100 + 0.25),
        vy: -Math.sin(angle) * speed,
        size: 6 + Math.random() * 6,
        round: Math.random() < 0.25,
        turn: Math.random() * 6,
        spin: (Math.random() - 0.5) * 12,
        flip: Math.random() * 6,
        colour: colours[i % colours.length],
        wait: Math.random() * 0.18,
      }
    })
    let frame = 0
    let last = performance.now()
    let t = 0
    const draw = (at: number) => {
      const dt = Math.min((at - last) / 1000, 0.04)
      last = at
      t += dt
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      g.globalAlpha = Math.max(0, Math.min(1, (3.2 - t) / 0.6))
      for (const b of bits) {
        if (t < b.wait) continue
        const drag = Math.exp(-1.9 * dt)
        b.vx *= drag
        b.vy = b.vy * drag + 1150 * dt
        b.x += b.vx * dt
        b.y += b.vy * dt
        b.turn += b.spin * dt
        g.save()
        g.translate(b.x, b.y)
        g.rotate(b.turn)
        // Paper turning over as it falls.
        g.scale(1, Math.cos(b.flip + t * 9))
        g.fillStyle = b.colour
        if (b.round) {
          g.beginPath()
          g.arc(0, 0, b.size / 2, 0, 7)
          g.fill()
        } else g.fillRect(-b.size / 2, -b.size / 3, b.size, b.size / 1.5)
        g.restore()
      }
      if (t < 3.2) frame = requestAnimationFrame(draw)
      else g.clearRect(0, 0, w, h)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [still, pieces])
  if (still || typeof document === "undefined") return null
  return createPortal(<canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60] size-full" />, document.body)
}
