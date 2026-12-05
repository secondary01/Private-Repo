// ===== 📋 LOG RING BUFFER — 📋 Logs screen ke liye asli logs =====
//
// console.* ko wrap karke aakhri 200 lines yahin rakho. Koi fake log
// nahi — jo console par aaya wahi Logs screen par dikhega.

export const LOG_BUFFER_SIZE = 200;
export const logBuffer = [];

export function logLine(level, message) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${level} ${String(message || '')}`.slice(0, 500);
  logBuffer.push(line);
  if (logBuffer.length > LOG_BUFFER_SIZE) logBuffer.splice(0, logBuffer.length - LOG_BUFFER_SIZE);
  return line;
}

export function installLogCapture() {
  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);
  console.log = (...args) => {
    logLine('LOG', args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
    origLog(...args);
  };
  console.warn = (...args) => {
    logLine('WARN', args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
    origWarn(...args);
  };
  console.error = (...args) => {
    logLine('ERR', args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
    origError(...args);
  };
  return { origLog, origWarn, origError };
}

export function recentLogs(count = 15) {
  return logBuffer.slice(-Math.max(1, count));
}
