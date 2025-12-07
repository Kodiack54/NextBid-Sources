/**
 * Worker WebSocket Client
 *
 * Maintains connection to admin dashboard for real-time status updates.
 */

const WebSocket = require('ws');
const { Logger } = require('../shared/logger');

const logger = new Logger('WorkerWS');

class WorkerWebSocketClient {
  constructor(workerId, adminUrl) {
    this.workerId = workerId;
    this.adminUrl = adminUrl;
    this.ws = null;
    this.connected = false;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 10;
    this.reconnectDelay = 5000;
    this.messageQueue = [];
    this.listeners = new Map();
    this.shouldReconnect = true;
  }

  /**
   * Connect to admin WebSocket server
   */
  connect() {
    if (this.ws && this.connected) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      try {
        const url = `${this.adminUrl}/ws/worker?id=${this.workerId}`;
        logger.info('Connecting to admin', { url });

        this.ws = new WebSocket(url);

        this.ws.on('open', () => {
          this.connected = true;
          this.reconnectAttempts = 0;
          logger.info('Connected to admin', { workerId: this.workerId });

          // Send registration message
          this.send({
            type: 'register',
            workerId: this.workerId,
            timestamp: Date.now()
          });

          // Flush queued messages
          this.flushQueue();

          resolve();
        });

        this.ws.on('message', (data) => {
          try {
            const message = JSON.parse(data.toString());
            this.handleMessage(message);
          } catch (error) {
            logger.error('Failed to parse message', { error: error.message });
          }
        });

        this.ws.on('close', () => {
          this.connected = false;
          logger.info('Disconnected from admin');

          if (this.shouldReconnect) {
            this.scheduleReconnect();
          }
        });

        this.ws.on('error', (error) => {
          logger.error('WebSocket error', { error: error.message });
          if (!this.connected) {
            reject(error);
          }
        });

      } catch (error) {
        logger.error('Failed to create WebSocket', { error: error.message });
        reject(error);
      }
    });
  }

  /**
   * Schedule reconnection attempt
   */
  scheduleReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      logger.error('Max reconnect attempts reached');
      return;
    }

    this.reconnectAttempts++;
    const delay = this.reconnectDelay * Math.pow(1.5, this.reconnectAttempts - 1);

    logger.info('Scheduling reconnect', {
      attempt: this.reconnectAttempts,
      delayMs: delay
    });

    setTimeout(() => {
      if (this.shouldReconnect && !this.connected) {
        this.connect().catch(error => {
          logger.error('Reconnect failed', { error: error.message });
        });
      }
    }, delay);
  }

  /**
   * Send message to admin
   */
  send(message) {
    const payload = {
      ...message,
      workerId: this.workerId,
      sentAt: Date.now()
    };

    if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(payload));
        return true;
      } catch (error) {
        logger.error('Failed to send message', { error: error.message });
        this.messageQueue.push(payload);
        return false;
      }
    } else {
      // Queue message for when we reconnect
      this.messageQueue.push(payload);
      return false;
    }
  }

  /**
   * Flush queued messages
   */
  flushQueue() {
    while (this.messageQueue.length > 0 && this.connected) {
      const message = this.messageQueue.shift();
      try {
        this.ws.send(JSON.stringify(message));
      } catch (error) {
        logger.error('Failed to send queued message', { error: error.message });
        this.messageQueue.unshift(message);
        break;
      }
    }
  }

  /**
   * Handle incoming message from admin
   */
  handleMessage(message) {
    logger.debug('Received message', { type: message.type });

    // Emit to listeners
    const listeners = this.listeners.get(message.type) || [];
    for (const listener of listeners) {
      try {
        listener(message);
      } catch (error) {
        logger.error('Listener error', { type: message.type, error: error.message });
      }
    }

    // Also emit to 'all' listeners
    const allListeners = this.listeners.get('all') || [];
    for (const listener of allListeners) {
      try {
        listener(message);
      } catch (error) {
        logger.error('Listener error', { error: error.message });
      }
    }
  }

  /**
   * Add message listener
   */
  on(type, callback) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(callback);

    // Return unsubscribe function
    return () => {
      const listeners = this.listeners.get(type) || [];
      this.listeners.set(type, listeners.filter(l => l !== callback));
    };
  }

  /**
   * Send status update
   */
  sendStatus(status) {
    return this.send({
      type: 'status',
      ...status
    });
  }

  /**
   * Send heartbeat
   */
  sendHeartbeat() {
    return this.send({
      type: 'heartbeat',
      timestamp: Date.now()
    });
  }

  /**
   * Close connection
   */
  close() {
    this.shouldReconnect = false;

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    this.connected = false;
    logger.info('WebSocket closed', { workerId: this.workerId });
  }
}

module.exports = { WorkerWebSocketClient };
