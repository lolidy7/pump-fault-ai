const axisColor = "#dce6ed";
const baselineColor = "#b5c6d2";
const waveformColor = "#147773";
export const replaySeconds = 24;

export function channelLimit(channel) {
  const max = channel.max_g.reduce((peak, high, index) => (
    Math.max(peak, Math.abs(high), Math.abs(channel.min_g[index]))
  ), 0);
  if (!max) return 1;
  const order = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map(step => step * order).find(limit => limit >= max) ?? max;
}

export function drawWaveform(canvas, channel, limit, replay, elapsed) {
  const {width, height} = canvas.getBoundingClientRect();
  if (width < 1 || height < 1) return;
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (pixelWidth !== canvas.width) canvas.width = pixelWidth;
  if (pixelHeight !== canvas.height) canvas.height = pixelHeight;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const top = 4;
  const bottom = height - 4;
  const center = height / 2;
  const duration = replay?.duration_s ?? replaySeconds;
  const xFor = seconds => seconds / duration * width;
  const yFor = value => center - value / limit * (bottom - top) / 2;

  ctx.strokeStyle = axisColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= 8; i++) {
    const x = Math.min(width - .5, Math.max(.5, width * i / 8));
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
  }
  for (const y of [top, bottom]) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.strokeStyle = baselineColor;
  ctx.beginPath();
  ctx.moveTo(0, center);
  ctx.lineTo(width, center);
  ctx.stroke();

  if (channel && replay) {
    const count = Math.min(channel.min_g.length, Math.floor(elapsed / replay.bin_seconds + 1e-7));
    ctx.strokeStyle = waveformColor;
    ctx.lineWidth = Math.max(.85, width / channel.min_g.length);
    ctx.beginPath();
    for (let index = 0; index < count; index++) {
      const x = xFor((index + .5) * replay.bin_seconds);
      const y = yFor(channel.max_g[index]);
      ctx.moveTo(x, y);
      ctx.lineTo(x, Math.max(y + .65, yFor(channel.min_g[index])));
    }
    ctx.stroke();
  }

  if (replay && elapsed > 0 && elapsed < duration) {
    ctx.strokeStyle = "#253f58";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(xFor(elapsed), top);
    ctx.lineTo(xFor(elapsed), bottom);
    ctx.stroke();
  }
}
