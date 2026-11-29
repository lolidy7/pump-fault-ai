export class ReplayAudio {
  context = null;
  output = null;
  source = null;
  startedAt = 0;
  muted = false;

  unlock() {
    const AudioContext = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContext) return;
    try {
      if (!this.context) {
        const context = new AudioContext();
        const output = context.createGain();
        output.gain.value = this.muted ? 0 : 1;
        output.connect(context.destination);
        this.context = context;
        this.output = output;
      }
      // Resume during the Start machine click, before its network requests.
      this.context.resume().catch(() => {});
    } catch {
      // The visual replay can run on its own.
    }
  }

  async load(url) {
    if (!this.context || !url) return null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(url, {signal: controller.signal});
      if (!response.ok) return null;
      const bytes = await response.arrayBuffer();
      return await this.context.decodeAudioData(bytes);
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  start(buffer) {
    if (this.context?.state !== "running") return false;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.output);
    try {
      this.startedAt = this.context.currentTime;
      source.start(this.startedAt);
      this.source = source;
      return true;
    } catch {
      source.disconnect();
      return false;
    }
  }

  elapsed() {
    if (!this.source || this.context.state !== "running") return null;
    return this.context.currentTime - this.startedAt;
  }

  stop() {
    if (!this.source) return false;
    this.source.stop();
    this.source.disconnect();
    this.source = null;
    return true;
  }

  setMuted(muted) {
    this.muted = muted;
    this.output?.gain.setTargetAtTime(muted ? 0 : 1, this.context.currentTime, .015);
  }
}
