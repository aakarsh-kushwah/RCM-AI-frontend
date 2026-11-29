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

const socketUrl = resolveSocketUrl();

const socket = io(socketUrl, {
    transports: ['websocket', 'polling'],
    withCredentials: true,
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    randomizationFactor: 0.5,
    timeout: 20000,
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
        if (roomId) socket.emit('join', String(roomId));
    },
    leaveRoom: (roomId) => {
        if (roomId) socket.emit('leave', String(roomId));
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
        socket.disconnect();
    },
    socket,
};

export default socketService;