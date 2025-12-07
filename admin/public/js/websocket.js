/**
 * Admin WebSocket Client
 *
 * Maintains real-time connection to receive worker status updates.
 */

class AdminWebSocket {
  constructor() {
    this.ws = null;
    this.connected = false;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 10;
    this.listeners = new Map();
  }

  connect() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws/admin`;

    console.log('Connecting to WebSocket:', url);

    this.ws = new WebSocket(url);

    this.ws.onopen = () => {
      console.log('WebSocket connected');
      this.connected = true;
      this.reconnectAttempts = 0;
      this.emit('connected');
    };

    this.ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        this.handleMessage(message);
      } catch (error) {
        console.error('Failed to parse message:', error);
      }
    };

    this.ws.onclose = () => {
      console.log('WebSocket disconnected');
      this.connected = false;
      this.emit('disconnected');
      this.scheduleReconnect();
    };

    this.ws.onerror = (error) => {
      console.error('WebSocket error:', error);
    };
  }

  scheduleReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.log('Max reconnect attempts reached');
      return;
    }

    this.reconnectAttempts++;
    const delay = 5000 * Math.pow(1.5, this.reconnectAttempts - 1);

    console.log(`Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);

    setTimeout(() => {
      if (!this.connected) {
        this.connect();
      }
    }, delay);
  }

  handleMessage(message) {
    console.log('Received:', message.type, message);
    this.emit(message.type, message);
    this.emit('message', message);
  }

  send(message) {
    if (this.connected && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  on(type, callback) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(callback);

    return () => {
      const list = this.listeners.get(type) || [];
      this.listeners.set(type, list.filter(cb => cb !== callback));
    };
  }

  emit(type, data = {}) {
    const listeners = this.listeners.get(type) || [];
    for (const listener of listeners) {
      try {
        listener(data);
      } catch (error) {
        console.error('Listener error:', error);
      }
    }
  }
}

// Create global instance
const adminWS = new AdminWebSocket();

// Auto-connect when page loads
document.addEventListener('DOMContentLoaded', () => {
  adminWS.connect();
});
