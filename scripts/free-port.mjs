// Frees the ports the server may have taken before it starts, so `npm start`
// always lands on port 4000 - the only local port the frontend treats as
// same-origin. js/config.js redirects every other local port back to 4000, so a
// leftover server squatting 4000 keeps serving the old build while the new one
// sits on 4001, invisible.
//
// backend/src/index.js rolls up to the next free port when 4000 is busy, which
// is how orphans accumulated on 4001, 4002 and beyond. Sweeping the whole
// candidate range stops them piling up.
//
// It only kills a process that is answering /api/health like this server does,
// so an unrelated program that happens to hold one of these ports is left
// untouched.
import { execSync } from 'node:child_process';

const PORT = Number(process.env.PORT || 4000);
// Matches MAX_PORT_JUMPS in backend/src/index.js: the ports a previous start
// could have rolled up onto.
const MAX_PORT_JUMPS = 20;
const PORTS = Array.from({ length: MAX_PORT_JUMPS }, (_, i) => PORT + i);

function pidsListeningOn(port) {
  const pids = new Set();
  try {
    const cmd = process.platform === 'win32'
      ? 'netstat -ano'
      : `lsof -ti tcp:${port} -sTCP:LISTEN`;
    const out = execSync(cmd, { encoding: 'utf8' });
    for (const line of out.split(/\r?\n/)) {
      if (process.platform === 'win32') {
        if (!line.includes('LISTENING')) continue;
        const parts = line.trim().split(/\s+/);
        const local = parts[1] || '';
        const pid = parts[parts.length - 1];
        if (local.split(':').pop() !== String(port)) continue;
        if (/^\d+$/.test(pid)) pids.add(pid);
      } else if (/^\d+$/.test(line.trim())) {
        pids.add(line.trim());
      }
    }
  } catch { /* nothing listening, or the tool is unavailable */ }
  return [...pids];
}

async function ourServerIsUp(port) {
  try {
    const res = await fetch(`http://localhost:${port}/api/health`, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return Boolean(data && data.status === 'ok');
  } catch { return false; }
}

function stop(pid) {
  if (process.platform !== 'win32') {
    try { execSync(`kill -9 ${pid}`, { stdio: 'ignore' }); return true; } catch { return false; }
  }
  try {
    execSync(`taskkill /F /PID ${pid}`, { stdio: 'ignore' });
    return true;
  } catch {
    try {
      execSync(`powershell -NoProfile -Command Stop-Process -Id ${pid} -Force`, { stdio: 'ignore' });
      return true;
    } catch { return false; }
  }
}

let stoppedAny = false;
const foreignPorts = [];

for (const port of PORTS) {
  const pids = pidsListeningOn(port).filter((pid) => pid !== String(process.pid));
  if (!pids.length) continue;
  if (!(await ourServerIsUp(port))) {
    foreignPorts.push(port);
    continue;
  }
  for (const pid of pids) {
    if (stop(pid)) {
      stoppedAny = true;
      console.log(`Freed port ${port}: stopped a previous Church Connect server (PID ${pid}).`);
    } else {
      console.log(`Could not stop PID ${pid} on port ${port}.`);
    }
  }
}

if (stoppedAny) {
  // Give the operating system a moment to release the sockets before binding.
  await new Promise((done) => setTimeout(done, 500));
} else if (!foreignPorts.length) {
  console.log(`Port ${PORT} is free.`);
}

if (foreignPorts.length) {
  console.log(`Port ${foreignPorts.join(', ')} is held by something that is not Church Connect - leaving it alone.`);
  if (foreignPorts.includes(PORT)) {
    console.log(`The app only talks to the API on port ${PORT}, so free that one before starting.`);
  }
}
