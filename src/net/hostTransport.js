import { Peer } from 'peerjs';
import {
  PEER_PREFIX,
  ICE_SERVERS,
  generateRoomCode,
  buildJoinUrl,
  probeLanServer
} from './protocol.js';

export class HostTransport {
  constructor({ onReady, onClientMessage, onClientDisconnect, onStatus }) {
    this.onReady = onReady || (() => {});
    this.onClientMessage = onClientMessage || (() => {});
    this.onClientDisconnect = onClientDisconnect || (() => {});
    this.onStatus = onStatus || (() => {});

    this.roomCode = generateRoomCode();
    this.mode = null; // 'lan' | 'cloud'
    this.joinUrl = null;
    this.ws = null;
    this.peer = null;
    this.bc = null;
    this.peerConns = new Map(); // clientId -> DataConnection
    this.bcClients = new Set(); // clientId strings from BroadcastChannel
    this.wsClients = new Set(); // clientId strings from LAN WebSocket
    this.destroyed = false;
    this.retries = 0;
  }

  async start() {
    this.onStatus({ kind: 'connecting', label: 'Starting room...' });
    const lanInfo = await probeLanServer(1200);
    if (this.destroyed) return;

    if (lanInfo) {
      await this._startLan(lanInfo);
    } else {
      await this._startStaticPeerAndBc();
    }
  }

  _startLan(lanInfo) {
    return new Promise((resolve) => {
      this.mode = 'lan';
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}${lanInfo.wsPath || '/ws'}`;
      const baseJoin = lanInfo.joinBaseUrl || `${window.location.origin}${window.location.pathname}`;
      this.joinUrl = buildJoinUrl(this.roomCode, baseJoin);

      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.addEventListener('open', () => {
        if (this.destroyed) return;
        ws.send(JSON.stringify({ type: 'HOST_REGISTER', roomCode: this.roomCode }));
        this.onStatus({ kind: 'ready', label: 'Wi-Fi LAN' });
        this.onReady({
          roomCode: this.roomCode,
          joinUrl: this.joinUrl,
          transportLabel: 'Wi-Fi LAN'
        });
        resolve();
      });

      ws.addEventListener('message', (event) => {
        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        if (data.type === 'CLIENT_MSG' && data.clientId) {
          this.wsClients.add(data.clientId);
          this.onClientMessage(data.clientId, data.payload);
        } else if (data.type === 'CLIENT_DISCONNECT' && data.clientId) {
          this.wsClients.delete(data.clientId);
          this.onClientDisconnect(data.clientId);
        } else if (data.type === 'HOST_ROOM_TAKEN' && this.retries < 5) {
          this.retries += 1;
          this.roomCode = generateRoomCode();
          this.joinUrl = buildJoinUrl(this.roomCode, baseJoin);
          ws.send(JSON.stringify({ type: 'HOST_REGISTER', roomCode: this.roomCode }));
          this.onReady({
            roomCode: this.roomCode,
            joinUrl: this.joinUrl,
            transportLabel: 'Wi-Fi LAN'
          });
        }
      });

      ws.addEventListener('close', () => {
        if (this.destroyed) return;
        this.onStatus({ kind: 'warn', label: 'LAN disconnected — reconnecting...' });
        setTimeout(() => {
          if (!this.destroyed) this._startLan(lanInfo);
        }, 1800);
      });

      ws.addEventListener('error', () => {
        // Fallback if WebSocket unexpectedly refuses
        if (this.destroyed) return;
        this.onStatus({ kind: 'warn', label: 'LAN unavailable' });
      });
    });
  }

  _startStaticPeerAndBc() {
    this.mode = 'cloud';
    this._setupBroadcastChannel();
    this._setupPeerJs();
  }

  _setupBroadcastChannel() {
    if (this.bc) {
      try {
        this.bc.close();
      } catch {
        // Ignore
      }
      this.bc = null;
    }
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(`afterhours-room-${this.roomCode}`);
    this.bc = channel;
    channel.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'BC_PROBE') {
        channel.postMessage({ type: 'BC_HOST_HERE', roomCode: this.roomCode });
      } else if (msg.type === 'BC_CLIENT_MSG' && msg.clientId) {
        this.bcClients.add(msg.clientId);
        this.onClientMessage(msg.clientId, msg.payload);
      } else if (msg.type === 'BC_CLIENT_LEAVE' && msg.clientId) {
        this.bcClients.delete(msg.clientId);
        this.onClientDisconnect(msg.clientId);
      }
    });
  }

  _setupPeerJs() {
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }

    this.joinUrl = buildJoinUrl(this.roomCode);

    // Emit initial ready state quickly via BroadcastChannel while PeerJS negotiates
    this.onReady({
      roomCode: this.roomCode,
      joinUrl: this.joinUrl,
      transportLabel: 'Connecting live...'
    });

    const peerId = PEER_PREFIX + this.roomCode;
    const peer = new Peer(peerId, {
      config: { iceServers: ICE_SERVERS }
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      this.onStatus({ kind: 'ready', label: 'Live · Phones Ready' });
      this.onReady({
        roomCode: this.roomCode,
        joinUrl: this.joinUrl,
        transportLabel: 'Live WebRTC'
      });
    });

    peer.on('connection', (conn) => {
      const clientId = conn.metadata?.clientId || conn.peer;
      this.peerConns.set(clientId, conn);

      conn.on('data', (data) => {
        if (this.destroyed) return;
        if (data && data.type === 'PING') {
          try {
            conn.send({ type: 'PONG', t: data.t });
          } catch {
            // Ignore
          }
          return;
        }
        this.onClientMessage(clientId, data);
      });

      conn.on('close', () => {
        this.peerConns.delete(clientId);
        this.onClientDisconnect(clientId);
      });

      conn.on('error', () => {
        this.peerConns.delete(clientId);
        this.onClientDisconnect(clientId);
      });
    });

    peer.on('disconnected', () => {
      if (this.destroyed) return;
      this.onStatus({ kind: 'warn', label: 'Reconnecting room...' });
      try {
        peer.reconnect();
      } catch {
        // Ignore
      }
    });

    peer.on('error', (err) => {
      if (this.destroyed) return;
      if (err?.type === 'unavailable-id' && this.retries < 5) {
        this.retries += 1;
        this.roomCode = generateRoomCode();
        this._setupBroadcastChannel();
        this._setupPeerJs();
      } else {
        this.onStatus({ kind: 'warn', label: 'Same-tab ready · WebRTC retrying' });
      }
    });
  }

  sendTo(clientId, payload) {
    if (this.mode === 'lan') {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'HOST_SEND', clientId, payload }));
      }
      return;
    }

    if (this.peerConns.has(clientId)) {
      const conn = this.peerConns.get(clientId);
      if (conn && conn.open) {
        try {
          conn.send(payload);
        } catch {
          // Ignore send failure
        }
      }
    }

    if (this.bcClients.has(clientId) && this.bc) {
      this.bc.postMessage({ type: 'BC_HOST_SEND', clientId, payload });
    }
  }

  broadcast(payload) {
    if (this.mode === 'lan') {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'HOST_BROADCAST', payload }));
      }
      return;
    }

    for (const conn of this.peerConns.values()) {
      if (conn && conn.open) {
        try {
          conn.send(payload);
        } catch {
          // Ignore
        }
      }
    }

    if (this.bc) {
      this.bc.postMessage({ type: 'BC_HOST_BROADCAST', payload });
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }
    if (this.bc) {
      try {
        this.bc.close();
      } catch {
        // Ignore
      }
      this.bc = null;
    }
    this.peerConns.clear();
    this.bcClients.clear();
    this.wsClients.clear();
  }
}
