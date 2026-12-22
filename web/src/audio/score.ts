// Shared with the SVG trace and portrait animation.
export const traversalMs = 1800
export const arrivalMs = (index: number, count: number) => 600 + traversalMs * index / (count - 1)

const pentatonic = [0, 2, 4, 7, 9]
export function melody(count: number) {
  // Keep even long paths within two octaves and resolve on C.
  const steps = count <= 6 ? 5 : 10
  return Array.from({ length: count }, (_, i) => {
    const degree = Math.round(i * steps / (count - 1))
    const semitones = 12 * Math.floor(degree / 5) + pentatonic[degree % 5]
    return { time: arrivalMs(i, count) / 1000, hz: 261.626 * 2 ** (semitones / 12) }
  })
}
