// One continuous support interval, in plane coordinates [seconds, u, v, height].
export function contact(samples) {
  if (!Array.isArray(samples) || samples.length < 2) throw new RangeError('support interval')
  let previous = -Infinity
  const peak = {}
  function record(key, value, time) {
    if (!peak[key] || value > peak[key].value) peak[key] = { value, time }
  }
  for (const row of samples) {
    if (!Array.isArray(row) || row.length !== 4 || ![...row].every(Number.isFinite))
      throw new TypeError('finite support sample')
    const [time, u, v, height] = row
    if (time <= previous) throw new RangeError('sample order')
    previous = time
    const distance = Math.hypot(u - samples[0][1], v - samples[0][2])
    if (!Number.isFinite(distance)) throw new RangeError('distance overflow')
    record('drift', distance, time)
    record('lift', Math.max(0, height), time)
    record('depth', Math.max(0, -height), time)
  }
  return peak
}
