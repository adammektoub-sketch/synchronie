// Synchronie — serveur local pour la séance
// Lance : npm install   puis   npm start
// Les téléphones ouvrent l'adresse affichée (même Wi-Fi ou partage de connexion que l'ordinateur).

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

const PORT = process.env.PORT || 8080;
const PAGE = path.join(__dirname, 'index.html');

function lanIPs() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
}
// Adresse que les téléphones doivent ouvrir. PUBLIC_URL permet de forcer une adresse
// (par exemple celle d'un hébergement en ligne : PUBLIC_URL=https://synchronie.onrender.com).
function joinBase() {
  const pub = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL; // Render fournit cette variable
  if (pub) return pub.replace(/\/$/, '');
  const ip = lanIPs()[0] || 'localhost';
  return `http://${ip}:${PORT}`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/info') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ url: joinBase() + '/' }));
  }
  if (url.pathname === '/qr.svg') {
    const team = ['R', 'B', 'J', 'V'].includes(url.searchParams.get('team')) ? url.searchParams.get('team') : null;
    const target = joinBase() + '/' + (team ? '?team=' + team : '');
    const svg = await QRCode.toString(target, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    return res.end(svg);
  }
  if (req.url === '/' || req.url.startsWith('/?') || req.url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    fs.createReadStream(PAGE).pipe(res);
  } else {
    res.writeHead(404); res.end('Introuvable');
  }
});

const wss = new WebSocketServer({ server, path: '/ws' });
let config = null; // derniers réglages envoyés par l'écran maître

function broadcast(msg, filter = () => true) {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === 1 && filter(c)) c.send(data);
}
function sendPeers() {
  const teams = { R: 0, B: 0, J: 0, V: 0 };
  for (const c of wss.clients) if (c.role === 'player' && teams[c.team] !== undefined) teams[c.team]++;
  broadcast({ type: 'peers', teams });
}

wss.on('connection', (ws) => {
  ws.role = 'idle'; ws.team = null;
  if (config) ws.send(JSON.stringify({ type: 'config', ...config }));
  sendPeers();

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    switch (m.type) {
      case 'ping': // synchronisation d'horloge : le serveur fait foi
        ws.send(JSON.stringify({ type: 'pong', t0: m.t0, ts: Date.now() }));
        break;
      case 'hello':
        ws.role = ['player', 'master'].includes(m.role) ? m.role : 'idle';
        ws.team = ['R', 'B', 'J', 'V'].includes(m.team) ? m.team : null;
        sendPeers();
        break;
      case 'config':
        if (ws.role !== 'master') return;
        config = { code: String(m.code).slice(0, 16), bpm: +m.bpm, bars: +m.bars, force: m.force || {}, piece: !!m.piece };
        broadcast({ type: 'config', ...config }, (c) => c !== ws);
        break;
      case 'tap': // relayé à l'écran maître, qui détecte le jeu commun
        if (ws.role !== 'player') return;
        broadcast({ type: 'tap', team: ws.team, pad: +m.pad, at: +m.at }, (c) => c.role === 'master');
        break;
    }
  });
  ws.on('close', sendPeers);
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = lanIPs();
  console.log('\nSynchronie est prête.');
  console.log(`Écran maître (cet ordinateur) : http://localhost:${PORT}`);
  for (const ip of ips) console.log(`Téléphones (même Wi-Fi)      : http://${ip}:${PORT}`);
  console.log(`Les QR codes de l'écran maître pointent vers : ${joinBase()}`);
  console.log('\nCtrl+C pour arrêter.\n');
});
