import { Peer } from 'peerjs';
import {
  PEER_PREFIX,
  ICE_SERVERS,
  normalizeRoomCode,
  probeLanServer
} from './protocol.js';

export class ClientTransport {
  constructor({ roomCode, clientId, onOpen, onMessage, onClose, onStatus }) {
    this.roomCode = normalizeRoomCode(roomCode);
    this.clientId = clientId;
    this.onOpen = onOpen || (() => {});
    this.onMessage = onMessage || (() => {});
    this.onClose = onClose || (() => {});
    this.onStatus = onStatus || (() => {});

    this.mode = null; // 'lan' | 'bc' | 'peer'
    this.ws = null;
    this.bc = null;
    this.peer = null;
    this.conn = null;
    this.pingTimer = null;
    this.helpTimer = null;
    this.connected = false;
    this.destroyed = false;

    this._handleVisibility = () => {
      if (document.visibilityState === 'visible' && !this.connected && !this.destroyed) {
        this.reconnect();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._handleVisibility);
    }
  }

  async connect() {
    if (this.destroyed) return;
    this._clearTimers();
    this.onStatus({ kind: 'connecting', label: `Connecting to ${this.roomCode}...`, showHelp: false });

    this.helpTimer = setTimeout(() => {
      if (!this.connected && !this.destroyed) {
        this.onStatus({
          kind: 'warn',
          label: 'Still connecting — check room code or ensure you are on the same Wi-Fi as the TV.',
          showHelp: true
        });
      }
    }, 8000);

    const lanInfo = await probeLanServer(1200);
    if (this.destroyed) return;

    if (lanInfo) {
      this._connectLan(lanInfo);
      return;
    }

    const bcFound = await this._probeBroadcastChannel(180);
    if (this.destroyed) return;

    if (bcFound) {
      this._connectBroadcastChannel();
    } else {
      this._connectPeerJs();
    }
  }

  _connectLan(lanInfo) {
    this.mode = 'lan';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}${lanInfo.wsPath || '/ws'}`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.destroyed) return;
      ws.send(
        JSON.stringify({
          type: 'CLIENT_JOIN',
          roomCode: this.roomCode,
          clientId: this.clientId
        })
      );
      this._markConnected('Wi-Fi LAN');
      this._startHeartbeat();
    });

    ws.addEventListener('message', (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (data.type === 'PONG') return;
      if (data.type === 'HOST_MSG') {
        this.onMessage(data.payload);
      } else if (data.type === 'ROOM_NOT_FOUND') {
        try {
          ws.close();
        } catch {
          // Ignore
        }
        this.ws = null;
        this._probeBroadcastChannel(180).then((bcFound) => {
          if (this.destroyed || this.connected) return;
          if (bcFound) {
            this._connectBroadcastChannel();
          } else {
            this._connectPeerJs();
          }
        });
      }
    });

    ws.addEventListener('close', () => {
      if (this.destroyed || this.ws !== ws) return;
      this.connected = false;
      this._clearHeartbeat();
      this.onClose();
      this.onStatus({ kind: 'warn', label: 'Disconnected — tap Reconnect', showHelp: true });
    });

    ws.addEventListener('error', () => {
      if (this.destroyed || this.ws !== ws) return;
      this.onStatus({ kind: 'warn', label: 'Connection error — retrying...', showHelp: true });
    });
  }

  _probeBroadcastChannel(waitMs) {
    return new Promise((resolve) => {
      if (typeof BroadcastChannel === 'undefined') {
        resolve(false);
        return;
      }
      const ch = new BroadcastChannel(`afterhours-room-${this.roomCode}`);
      let settled = false;
      const done = (found) => {
        if (settled) return;
        settled = true;
        try {
          ch.close();
        } catch {
          // Ignore
        }
        resolve(found);
      };
      const timer = setTimeout(() => done(false), waitMs);
      ch.addEventListener('message', (event) => {
        if (event.data?.type === 'BC_HOST_HERE' && event.data?.roomCode === this.roomCode) {
          clearTimeout(timer);
          done(true);
        }
      });
      ch.postMessage({ type: 'BC_PROBE', roomCode: this.roomCode });
    });
  }

  _connectBroadcastChannel() {
    this.mode = 'bc';
    const ch = new BroadcastChannel(`afterhours-room-${this.roomCode}`);
    this.bc = ch;
    ch.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'BC_HOST_BROADCAST') {
        this.onMessage(msg.payload);
      } else if (msg.type === 'BC_HOST_SEND' && msg.clientId === this.clientId) {
        this.onMessage(msg.payload);
      }
    });
    this._markConnected('Local Tab');
  }

  _connectPeerJs() {
    this.mode = 'peer';
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }

    const peer = new Peer({
      config: { iceServers: ICE_SERVERS }
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      const conn = peer.connect(PEER_PREFIX + this.roomCode, {
        reliable: true,
        metadata: { clientId: this.clientId }
      });
      this.conn = conn;

      conn.on('open', () => {
        if (this.destroyed) return;
        this._markConnected('Live WebRTC');
        this._startHeartbeat();
      });

      conn.on('data', (data) => {
        if (this.destroyed) return;
        if (data && data.type === 'PONG') return;
        this.onMessage(data);
      });

      conn.on('close', () => {
        if (this.destroyed) return;
        this.connected = false;
        this._clearHeartbeat();
        this.onClose();
        this.onStatus({ kind: 'warn', label: 'Connection lost — tap Reconnect', showHelp: true });
      });

      conn.on('error', () => {
        if (this.destroyed) return;
        this.onStatus({ kind: 'warn', label: 'WebRTC error — tap Reconnect', showHelp: true });
      });
    });

    peer.on('error', (err) => {
      if (this.destroyed) return;
      const label =
        err?.type === 'peer-unavailable'
          ? `Room ${this.roomCode} not found yet — double-check the TV code.`
          : 'Connection hiccup — tap Reconnect.';
      this.onStatus({ kind: 'warn', label, showHelp: true });
    });
  }

  _markConnected(label) {
    this.connected = true;
    if (this.helpTimer) {
      clearTimeout(this.helpTimer);
      this.helpTimer = null;
    }
    this.onStatus({ kind: 'ready', label, showHelp: false });
    this.onOpen();
  }

  _startHeartbeat() {
    this._clearHeartbeat();
    this.pingTimer = setInterval(() => {
      if (!this.connected || this.destroyed) return;
      if (this.mode === 'lan' && this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'PING', t: Date.now() }));
      } else if (this.mode === 'peer' && this.conn?.open) {
        try {
          this.conn.send({ type: 'PING', t: Date.now() });
        } catch {
          // Ignore
        }
      }
    }, 4000);
  }

  _clearHeartbeat() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  _clearTimers() {
    this._clearHeartbeat();
    if (this.helpTimer) {
      clearTimeout(this.helpTimer);
      this.helpTimer = null;
    }
  }

  send(payload) {
    if (this.mode === 'lan' && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'CLIENT_MSG',
          roomCode: this.roomCode,
          clientId: this.clientId,
          payload
        })
      );
      return true;
    }
    if (this.mode === 'bc' && this.bc) {
      this.bc.postMessage({
        type: 'BC_CLIENT_MSG',
        clientId: this.clientId,
        payload
      });
      return true;
    }
    if (this.mode === 'peer' && this.conn?.open) {
      try {
        this.conn.send(payload);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  reconnect() {
    this.connected = false;
    this._closeSocketsOnly();
    this.connect();
  }

  _closeSocketsOnly() {
    this._clearTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    if (this.bc) {
      try {
        this.bc.postMessage({ type: 'BC_CLIENT_LEAVE', clientId: this.clientId });
        this.bc.close();
      } catch {
        // Ignore
      }
      this.bc = null;
    }
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // Ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }
  }

  destroy() {
    this.destroyed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._handleVisibility);
    }
    this._closeSocketsOnly();
  }
}
