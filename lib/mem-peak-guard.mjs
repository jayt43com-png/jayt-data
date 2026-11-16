const MB = 1024 * 1024;

// Samples are RSS bytes, as returned by process.memoryUsage().rss.
export function trackPeak(sampleFn = () => process.memoryUsage().rss) {
  let startMB = null;
  let peakMB = null;

  function report() {
    return {
      peakMB,
      startMB,
      growthMB: peakMB === null ? null : peakMB - startMB,
      level: peakMB === null ? 'unknown' : peakMB >= 1500 ? 'warning' : 'ok',
    };
  }

  function checkpoint(label) {
    try {
      const bytes = sampleFn();
      if (typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0) {
        const mb = bytes / MB;
        if (startMB === null) startMB = mb;
        peakMB = peakMB === null ? mb : Math.max(peakMB, mb);
      }
    } catch {
      // Instrumentation must never interrupt the job.
    }
    return { label, ...report() };
  }

  return { checkpoint, report };
}
