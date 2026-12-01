import { io } from 'socket.io-client';

function resolveSocketUrl() {
    if (process.env.REACT_APP_SOCKET_URL) {
        return process.env.REACT_APP_SOCKET_URL.replace(/\/+$/, '');
    }
    if (process.env.REACT_APP_API_URL) {
        return process.env.REACT_APP_API_URL.replace(/\/api(\/v1)?\/?$/i, '').replace(/\/+$/, '');
    }
    if (typeof window !== 'undefined') {
        const host = window.location.hostname;
        if (host === 'localhost' || host === '127.0.0.1') {
            return 'http://localhost:5000';
        }
    }
    return 'https://api.teamdekho.in';
}

function getAuthPayload() {
    try {
        const token =
            localStorage.getItem('auth_token') ||
            localStorage.getItem('accessToken') ||
            localStorage.getItem('lifelines_token') ||
            '';
        return token ? { token } : {};
    } catch (e) {
        return {};
    }
}

const socketUrl = resolveSocketUrl();
const activeRooms = new Set();
let rateLimitStreak = 0;

const socket = io(socketUrl, {
    transports: ['websocket', 'polling'],
    withCredentials: true,
    autoConnect: true,
    auth: getAuthPayload(),
    reconnection: true,
    reconnectionAttempts: 15,
    reconnectionDelay: 3000,
    reconnectionDelayMax: 30000,
    randomizationFactor: 0.5,
    timeout: 20000,
});

socket.on('connect', () => {
    rateLimitStreak = 0;
    socket.io.opts.reconnectionDelay = 3000;
    activeRooms.forEach((roomId) => {
        socket.emit('join', roomId);
    });
});

// Slow down reconnect attempts when server returns 429 Too Many Requests
socket.on('connect_error', (err) => {
    const msg = String(err?.message || '');
    const code = Number(err?.data?.status || err?.context?.status || 0);
    if (code === 429 || msg.includes('429')) {
        rateLimitStreak += 1;
        socket.auth = getAuthPayload();
        socket.io.opts.reconnectionDelay = Math.min(30000, 5000 * Math.pow(2, Math.min(rateLimitStreak, 3)));
    }
});

export const socketService = {
    on: (event, callback) => {
        socket.on(event, callback);
        return () => socket.off(event, callback);
    },
    off: (event, callback) => {
        socket.off(event, callback);
    },
    joinRoom: (roomId) => {
        if (!roomId) return;
        const normalized = String(roomId).trim();
        if (!normalized) return;
        activeRooms.add(normalized);
        if (socket.connected) {
            socket.emit('join', normalized);
        }
    },
    leaveRoom: (roomId) => {
        if (!roomId) return;
        const normalized = String(roomId).trim();
        activeRooms.delete(normalized);
        if (socket.connected) {
            socket.emit('leave', normalized);
        }
    },
    getSocket: () => socket,
    onSyncProgress: (callback) => {
        socket.on('syncProgress', callback);
        return () => socket.off('syncProgress', callback);
    },
    onLifelineSyncProgress: (callback) => {
        socket.on('lifelineSyncProgress', callback);
        return () => socket.off('lifelineSyncProgress', callback);
    },
    onWeakerLegReady: (callback) => {
        socket.on('weakerLegReady', callback);
        return () => socket.off('weakerLegReady', callback);
    },
    disconnect: () => {
        activeRooms.clear();
        socket.disconnect();
    },
    socket,
};

export default socketService;